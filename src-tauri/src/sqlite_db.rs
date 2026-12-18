use super::{ColumnInfo, ConnParams, DbObjects, ForeignKeyInfo, QueryResult, TableSchema};
use rusqlite::Connection;
use std::sync::{Arc, Mutex};

/// Koneksi SQLite berbasis file. rusqlite bersifat sinkron, jadi setiap operasi
/// dijalankan di thread blocking (spawn_blocking) agar tidak memblok runtime async.
pub struct SqliteConn {
    db: Arc<Mutex<Connection>>,
}

/// Escape tanda kutip ganda untuk identifier yang disisipkan ke PRAGMA/SQL.
fn esc(name: &str) -> String {
    name.replace('"', "\"\"")
}

/// Konversi nilai SQLite -> JSON (string), konsisten dengan jalur Postgres.
fn val_to_json(v: rusqlite::types::ValueRef) -> serde_json::Value {
    use rusqlite::types::ValueRef::*;
    match v {
        Null => serde_json::Value::Null,
        Integer(n) => serde_json::Value::String(n.to_string()),
        Real(f) => serde_json::Value::String(f.to_string()),
        Text(t) => serde_json::Value::String(String::from_utf8_lossy(t).into_owned()),
        Blob(b) => serde_json::Value::String(format!("[blob {} bytes]", b.len())),
    }
}

fn read_columns(c: &Connection, table: &str) -> Result<Vec<ColumnInfo>, String> {
    let mut stmt = c
        .prepare(&format!("PRAGMA table_info(\"{}\")", esc(table)))
        .map_err(|e| e.to_string())?;
    // kolom PRAGMA table_info: 0 cid, 1 name, 2 type, 3 notnull, 4 dflt_value, 5 pk
    let rows = stmt
        .query_map([], |row| {
            let name: String = row.get(1)?;
            let dtype: Option<String> = row.get(2)?;
            let notnull: i64 = row.get(3)?;
            let dflt: Option<String> = row.get(4)?;
            let pk: i64 = row.get(5)?;
            Ok(ColumnInfo {
                name,
                data_type: dtype.unwrap_or_default(),
                nullable: notnull == 0,
                key: if pk > 0 { "PRI".to_string() } else { String::new() },
                default: dflt,
                comment: None,
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn read_fks(c: &Connection, table: &str) -> Result<Vec<ForeignKeyInfo>, String> {
    let mut stmt = c
        .prepare(&format!("PRAGMA foreign_key_list(\"{}\")", esc(table)))
        .map_err(|e| e.to_string())?;
    // kolom: 0 id, 1 seq, 2 table(ref), 3 from, 4 to, 5 on_update, 6 on_delete, 7 match
    let rows = stmt
        .query_map([], |row| {
            let ref_table: String = row.get(2)?;
            let from: String = row.get(3)?;
            let to: Option<String> = row.get(4)?;
            Ok(ForeignKeyInfo {
                column: from,
                ref_table,
                ref_column: to.unwrap_or_default(),
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn list_tables(c: &Connection) -> Result<Vec<String>, String> {
    let mut stmt = c
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

impl SqliteConn {
    pub async fn connect(p: &ConnParams) -> Result<Self, String> {
        // path file SQLite disimpan di field `database`.
        let path = p
            .database
            .clone()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "Path file SQLite belum diisi".to_string())?;
        let p2 = path.clone();
        let conn = tokio::task::spawn_blocking(move || Connection::open(&p2))
            .await
            .map_err(|e| format!("task join error: {e}"))?
            .map_err(|e| format!("SQLite open gagal: {e}"))?;
        Ok(Self {
            db: Arc::new(Mutex::new(conn)),
        })
    }

    /// Jalankan operasi sinkron pada koneksi di thread blocking.
    async fn with_conn<T, F>(&self, f: F) -> Result<T, String>
    where
        F: FnOnce(&Connection) -> Result<T, String> + Send + 'static,
        T: Send + 'static,
    {
        let db = self.db.clone();
        tokio::task::spawn_blocking(move || {
            let guard = db.lock().map_err(|_| "SQLite lock poisoned".to_string())?;
            f(&guard)
        })
        .await
        .map_err(|e| format!("task join error: {e}"))?
    }

    pub async fn server_version(&mut self) -> Result<String, String> {
        self.with_conn(|c| {
            let v: String = c
                .query_row("SELECT sqlite_version()", [], |r| r.get(0))
                .map_err(|e| e.to_string())?;
            Ok(format!("SQLite {v}"))
        })
        .await
    }

    pub async fn query(&mut self, sql: &str) -> Result<QueryResult, String> {
        let sql = sql.to_string();
        self.with_conn(move |c| {
            let start = std::time::Instant::now();
            let mut stmt = c.prepare(&sql).map_err(|e| format!("SQL error: {e}"))?;
            let ncol = stmt.column_count();
            if ncol > 0 {
                let columns: Vec<String> =
                    stmt.column_names().iter().map(|s| s.to_string()).collect();
                let mut out_rows: Vec<Vec<serde_json::Value>> = Vec::new();
                let mut rows = stmt.query([]).map_err(|e| format!("SQL error: {e}"))?;
                while let Some(row) = rows.next().map_err(|e| e.to_string())? {
                    let mut vals = Vec::with_capacity(ncol);
                    for i in 0..ncol {
                        let vr = row.get_ref(i).map_err(|e| e.to_string())?;
                        vals.push(val_to_json(vr));
                    }
                    out_rows.push(vals);
                }
                Ok(QueryResult {
                    columns,
                    columns_meta: vec![],
                    rows: out_rows,
                    rows_affected: 0,
                    duration_ms: start.elapsed().as_millis() as u64,
                    is_select: true,
                })
            } else {
                let affected = stmt.execute([]).map_err(|e| format!("SQL error: {e}"))?;
                Ok(QueryResult {
                    columns: vec![],
                    columns_meta: vec![],
                    rows: vec![],
                    rows_affected: affected as u64,
                    duration_ms: start.elapsed().as_millis() as u64,
                    is_select: false,
                })
            }
        })
        .await
    }

    pub async fn list_databases(&mut self) -> Result<Vec<String>, String> {
        self.with_conn(|c| {
            let mut stmt = c.prepare("PRAGMA database_list").map_err(|e| e.to_string())?;
            // kolom: 0 seq, 1 name, 2 file
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(1))
                .map_err(|e| e.to_string())?;
            let mut out = Vec::new();
            for r in rows {
                let n = r.map_err(|e| e.to_string())?;
                if n != "temp" {
                    out.push(n);
                }
            }
            if out.is_empty() {
                out.push("main".into());
            }
            Ok(out)
        })
        .await
    }

    pub async fn list_objects(&mut self, _database: &str) -> Result<DbObjects, String> {
        self.with_conn(|c| {
            let names = |sql: &str| -> Result<Vec<String>, String> {
                let mut stmt = c.prepare(sql).map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(|e| e.to_string())?;
                let mut out = Vec::new();
                for r in rows {
                    out.push(r.map_err(|e| e.to_string())?);
                }
                Ok(out)
            };
            Ok(DbObjects {
                tables: names(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
                )?,
                views: names("SELECT name FROM sqlite_master WHERE type='view' ORDER BY name")?,
                procedures: vec![],
                functions: vec![],
                triggers: names(
                    "SELECT name FROM sqlite_master WHERE type='trigger' ORDER BY name",
                )?,
                events: vec![],
            })
        })
        .await
    }

    pub async fn table_columns(
        &mut self,
        _database: &str,
        table: &str,
    ) -> Result<Vec<ColumnInfo>, String> {
        let table = table.to_string();
        self.with_conn(move |c| read_columns(c, &table)).await
    }

    pub async fn table_schemas(&mut self, _database: &str) -> Result<Vec<TableSchema>, String> {
        self.with_conn(|c| {
            let tables = list_tables(c)?;
            let mut out = Vec::new();
            for t in tables {
                let columns = read_columns(c, &t)?;
                let fks = read_fks(c, &t)?;
                out.push(TableSchema {
                    table: t,
                    table_comment: None,
                    columns,
                    foreign_keys: fks,
                });
            }
            Ok(out)
        })
        .await
    }

    pub async fn select_rows(
        &mut self,
        _database: &str,
        table: &str,
        limit: u32,
        offset: u32,
    ) -> Result<QueryResult, String> {
        let sql = format!(
            "SELECT * FROM \"{}\" LIMIT {} OFFSET {}",
            esc(table),
            limit,
            offset
        );
        self.query(&sql).await
    }
}
