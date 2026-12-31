use super::{ColumnInfo, ColumnMeta, ConnParams, DbObjects, QueryResult, TableSchema};
use mysql_async::consts::ColumnFlags;
use mysql_async::prelude::*;
use mysql_async::{Conn as MysqlRawConn, OptsBuilder, Row, SslOpts, Value};

pub struct MysqlConn {
    conn: MysqlRawConn,
    opts: mysql_async::Opts,
    current_db: Option<String>,
}

fn build_opts(p: &ConnParams) -> OptsBuilder {
    let mut builder = OptsBuilder::default()
        .ip_or_hostname(p.host.clone())
        .tcp_port(p.port)
        .user(Some(p.user.clone()))
        .pass(Some(p.password.clone()))
        .db_name(p.database.clone());
    if p.ssl {
        builder = builder.ssl_opts(SslOpts::default().with_danger_accept_invalid_certs(true));
    }
    builder
}

fn value_to_json(v: Value) -> serde_json::Value {
    match v {
        Value::NULL => serde_json::Value::Null,
        Value::Int(i) => serde_json::Value::from(i),
        Value::UInt(u) => serde_json::Value::from(u),
        Value::Float(f) => serde_json::Value::from(f),
        Value::Double(d) => serde_json::Value::from(d),
        Value::Bytes(b) => serde_json::Value::String(String::from_utf8_lossy(&b).to_string()),
        Value::Date(y, mo, d, h, mi, s, us) => {
            serde_json::Value::String(format!("{y:04}-{mo:02}-{d:02} {h:02}:{mi:02}:{s:02}.{us:06}"))
        }
        Value::Time(neg, days, h, mi, s, us) => {
            let sign = if neg { "-" } else { "" };
            serde_json::Value::String(format!("{sign}{days} {h:02}:{mi:02}:{s:02}.{us:06}"))
        }
    }
}

fn rows_to_result(
    columns: Vec<String>,
    columns_meta: Vec<ColumnMeta>,
    rows: Vec<Vec<serde_json::Value>>,
    duration_ms: u64,
) -> QueryResult {
    QueryResult {
        columns,
        columns_meta,
        rows,
        rows_affected: 0,
        duration_ms,
        is_select: true,
    }
}

fn row_to_json(row: Row) -> Vec<serde_json::Value> {
    row.unwrap().into_iter().map(value_to_json).collect()
}

impl MysqlConn {
    pub async fn connect(p: &ConnParams) -> Result<Self, String> {
        let opts: mysql_async::Opts = build_opts(p).into();
        let conn = MysqlRawConn::new(opts.clone())
            .await
            .map_err(|e| format!("MySQL connect failed: {e}"))?;
        Ok(Self { conn, opts, current_db: p.database.clone() })
    }

    /// Set database default (USE db) agar query tanpa prefix db bisa jalan.
    /// Disimpan agar ter-apply ulang otomatis setelah reconnect.
    pub async fn use_database(&mut self, db: &str) -> Result<(), String> {
        self.ensure_alive().await?;
        let esc = db.replace('`', "``");
        self.conn
            .query_drop(format!("USE `{esc}`"))
            .await
            .map_err(|e| format!("USE {db} failed: {e}"))?;
        self.current_db = Some(db.to_string());
        Ok(())
    }

    /// Cek apakah error string merupakan error I/O / koneksi putus.
    fn is_io_error(e: &str) -> bool {
        let lo = e.to_lowercase();
        lo.contains("i/o error") || lo.contains("io error")
            || lo.contains("connection closed") || lo.contains("broken pipe")
            || lo.contains("connection reset") || lo.contains("unexpected eof")
    }

    /// Bangun ulang koneksi tanpa bergantung pada hasil ping.
    /// Setelah reconnect, database default (USE) dipasang ulang.
    async fn force_reconnect(&mut self) -> Result<(), String> {
        self.conn = MysqlRawConn::new(self.opts.clone())
            .await
            .map_err(|e| format!("MySQL reconnect failed: {e}"))?;
        if let Some(db) = self.current_db.clone() {
            let esc = db.replace('`', "``");
            let _ = self.conn.query_drop(format!("USE `{esc}`")).await;
        }
        Ok(())
    }

    /// Pastikan koneksi hidup; bila server sudah menutup (idle / wait_timeout),
    /// bangun ulang koneksi sekali agar query berikutnya tidak kena "broken pipe".
    /// Setelah reconnect, database default (USE) dipasang ulang.
    async fn ensure_alive(&mut self) -> Result<(), String> {
        if self.conn.ping().await.is_err() {
            self.force_reconnect().await?;
        }
        Ok(())
    }

    pub async fn server_version(&mut self) -> Result<String, String> {
        self.ensure_alive().await?;
        let r: Option<(String,)> = self
            .conn
            .query_first("SELECT VERSION()")
            .await
            .map_err(|e| e.to_string())?;
        Ok(r.map(|t| t.0).unwrap_or_default())
    }

    /// Jalankan query SQL; bila gagal dengan I/O error (koneksi putus saat idle),
    /// reconnect otomatis dan coba sekali lagi.
    pub async fn query(&mut self, sql: &str) -> Result<QueryResult, String> {
        self.ensure_alive().await?;
        match self.run_query(sql).await {
            Err(e) if Self::is_io_error(&e) => {
                // ping mungkin lolos tapi koneksi sudah mati; force reconnect lalu retry
                self.force_reconnect().await?;
                self.run_query(sql).await
            }
            other => other,
        }
    }

    async fn run_query(&mut self, sql: &str) -> Result<QueryResult, String> {
        let start = std::time::Instant::now();

        // Jalankan lewat query_iter untuk SEMUA statement, lalu tentukan apakah
        // statement mengembalikan result-set dari ADA/TIDAKNYA kolom (bukan tebak
        // kata kunci). Dengan ini CALL (stored procedure), SELECT dari view, SHOW,
        // EXPLAIN, dll. menampilkan tabel dengan benar.
        let mut qr = self
            .conn
            .query_iter(sql)
            .await
            .map_err(|e| format!("SQL error: {e}"))?;

        let (columns, columns_meta): (Vec<String>, Vec<ColumnMeta>) = match qr.columns() {
            Some(cols) => {
                let mut names = Vec::with_capacity(cols.len());
                let mut meta = Vec::with_capacity(cols.len());
                for c in cols.iter() {
                    names.push(c.name_str().to_string());
                    meta.push(ColumnMeta {
                        label: c.name_str().to_string(),
                        table: c.org_table_str().to_string(),
                        column: c.org_name_str().to_string(),
                        schema: c.schema_str().to_string(),
                        pk: c.flags().contains(ColumnFlags::PRI_KEY_FLAG),
                    });
                }
                (names, meta)
            }
            None => (Vec::new(), Vec::new()),
        };
        let is_select = !columns.is_empty();

        let mut rows = Vec::new();
        if is_select {
            while let Some(row) = qr.next().await.map_err(|e| e.to_string())? {
                rows.push(row_to_json(row));
            }
        }
        let affected = qr.affected_rows();
        // Habiskan sisa result-set (mis. paket OK setelah CALL) agar koneksi bersih.
        qr.drop_result().await.map_err(|e| e.to_string())?;

        if is_select {
            Ok(rows_to_result(columns, columns_meta, rows, start.elapsed().as_millis() as u64))
        } else {
            Ok(QueryResult {
                columns: vec![],
                columns_meta: vec![],
                rows: vec![],
                rows_affected: affected,
                duration_ms: start.elapsed().as_millis() as u64,
                is_select: false,
            })
        }
    }

    pub async fn list_databases(&mut self) -> Result<Vec<String>, String> {
        self.ensure_alive().await?;
        let result: Vec<(String,)> = self
            .conn
            .query("SHOW DATABASES")
            .await
            .map_err(|e| e.to_string())?;
        Ok(result.into_iter().map(|t| t.0).collect())
    }

    pub async fn list_objects(&mut self, database: &str) -> Result<DbObjects, String> {
        self.ensure_alive().await?;
        let tables_sql = format!(
            "SELECT table_name FROM information_schema.tables \
             WHERE table_schema='{database}' AND table_type='BASE TABLE' ORDER BY table_name"
        );
        let views_sql = format!(
            "SELECT table_name FROM information_schema.tables \
             WHERE table_schema='{database}' AND table_type='VIEW' ORDER BY table_name"
        );
        let procs_sql = format!(
            "SELECT routine_name FROM information_schema.routines \
             WHERE routine_schema='{database}' AND routine_type='PROCEDURE' ORDER BY routine_name"
        );
        let funcs_sql = format!(
            "SELECT routine_name FROM information_schema.routines \
             WHERE routine_schema='{database}' AND routine_type='FUNCTION' ORDER BY routine_name"
        );
        let trig_sql = format!(
            "SELECT trigger_name FROM information_schema.triggers \
             WHERE trigger_schema='{database}' ORDER BY trigger_name"
        );
        let events_sql = format!(
            "SELECT event_name FROM information_schema.events \
             WHERE event_schema='{database}' ORDER BY event_name"
        );

        let tables = self.names(&tables_sql).await?;
        let views = self.names(&views_sql).await?;
        let procedures = self.names(&procs_sql).await?;
        let functions = self.names(&funcs_sql).await?;
        let triggers = self.names(&trig_sql).await?;
        let events = self.names(&events_sql).await?;

        Ok(DbObjects {
            tables,
            views,
            procedures,
            functions,
            triggers,
            events,
        })
    }

    pub async fn table_schemas(&mut self, database: &str) -> Result<Vec<TableSchema>, String> {
        self.ensure_alive().await?;
        use super::ForeignKeyInfo;
        let cols: Vec<(String, String, String, String, Option<String>, String, Option<String>, Option<String>)> = self
            .conn
            .query(format!(
                "SELECT table_name, column_name, data_type, is_nullable, column_key, column_type, column_comment, column_default \
                 FROM information_schema.columns WHERE table_schema='{database}' \
                 ORDER BY table_name, ordinal_position"
            ))
            .await
            .map_err(|e| e.to_string())?;

        let fks: Vec<(String, String, String, String)> = self
            .conn
            .query(format!(
                "SELECT table_name, column_name, referenced_table_name, referenced_column_name \
                 FROM information_schema.key_column_usage \
                 WHERE table_schema='{database}' AND referenced_table_name IS NOT NULL"
            ))
            .await
            .map_err(|e| e.to_string())?;

        // komentar tabel
        let tcomments: Vec<(String, Option<String>)> = self
            .conn
            .query(format!(
                "SELECT table_name, table_comment FROM information_schema.tables \
                 WHERE table_schema='{database}' AND table_type='BASE TABLE'"
            ))
            .await
            .map_err(|e| e.to_string())?;

        let mut schemas: Vec<TableSchema> = Vec::new();
        for (t, name, _data_type, nullable, key, col_type, comment, default) in cols {
            let ci = ColumnInfo {
                name,
                data_type: col_type, // full type dgn panjang: varchar(255)
                nullable: nullable == "YES",
                key: key.unwrap_or_default(),
                default,
                comment,
            };
            match schemas.last_mut() {
                Some(s) if s.table == t => s.columns.push(ci),
                _ => schemas.push(TableSchema {
                    table: t,
                    table_comment: None,
                    columns: vec![ci],
                    foreign_keys: vec![],
                }),
            }
        }
        for (t, comment) in tcomments {
            if let Some(s) = schemas.iter_mut().find(|s| s.table == t) {
                s.table_comment = Some(comment.unwrap_or_default());
            }
        }
        for (t, col, rt, rc) in fks {
            if let Some(s) = schemas.iter_mut().find(|s| s.table == t) {
                s.foreign_keys.push(ForeignKeyInfo {
                    column: col,
                    ref_table: rt,
                    ref_column: rc,
                });
            }
        }
        Ok(schemas)
    }

    async fn names(&mut self, sql: &str) -> Result<Vec<String>, String> {
        let r: Vec<(String,)> = self.conn.query(sql).await.map_err(|e| e.to_string())?;
        Ok(r.into_iter().map(|t| t.0).collect())
    }

    pub async fn table_columns(&mut self, database: &str, table: &str) -> Result<Vec<ColumnInfo>, String> {
        self.ensure_alive().await?;
        let r: Vec<(String, String, String, Option<String>, Option<String>, Option<String>)> = self
            .conn
            .query(format!(
                "SELECT column_name, column_type, is_nullable, column_key, column_default, column_comment \
                 FROM information_schema.columns \
                 WHERE table_schema='{database}' AND table_name='{table}' ORDER BY ordinal_position"
            ))
            .await
            .map_err(|e| e.to_string())?;
        Ok(r.into_iter()
            .map(|(name, data_type, nullable, key, default, comment)| ColumnInfo {
                name,
                data_type,
                nullable: nullable == "YES",
                key: key.unwrap_or_default(),
                default,
                comment,
            })
            .collect())
    }

    pub async fn select_rows(
        &mut self,
        database: &str,
        table: &str,
        limit: u32,
        offset: u32,
    ) -> Result<QueryResult, String> {
        let sql = format!("SELECT * FROM `{database}`.`{table}` LIMIT {limit} OFFSET {offset}");
        self.query(&sql).await
    }
}
