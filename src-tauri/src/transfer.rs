use super::{Conn, QueryResult};
use std::fs::File;
use std::io::{BufRead, BufReader, Write};

macro_rules! wtry {
    ($e:expr) => {
        $e.map_err(|e: std::io::Error| e.to_string())?
    };
}

/// Dump satu tabel ke file SQL (CREATE + INSERT).
/// Berbasis information_schema untuk DDL sederhana + SELECT semua baris.
pub async fn dump_table(
    conn: &mut Conn,
    database: &str,
    table: &str,
    path: &str,
    is_mysql: bool,
) -> Result<u64, String> {
    let q = |name: &str| if is_mysql { format!("`{name}`") } else { format!("\"{name}\"") };
    let fq = format!("{}.{}", q(database), q(table));

    // DDL via SHOW CREATE TABLE (MySQL) atau information_schema (PG)
    let ddl = if is_mysql {
        let r = conn
            .query(&format!("SHOW CREATE TABLE {fq}"))
            .await?;
        r.rows
            .first()
            .and_then(|row| row.get(1))
            .map(|v| v.as_str().unwrap_or("").to_string())
            .unwrap_or_default()
    } else {
        format!("-- DDL untuk {table}: gunakan pg_dump untuk hasil akurat")
    };

    let rows = conn
        .query(&format!("SELECT * FROM {fq}"))
        .await?;

    let mut out = File::create(path).map_err(|e| e.to_string())?;
    wtry!(writeln!(out, "-- OpenSyog dump: {fq}"));
    wtry!(writeln!(out, "-- rows: {}", rows.rows.len()));
    if !ddl.is_empty() {
        wtry!(writeln!(out, "DROP TABLE IF EXISTS {fq};"));
        wtry!(writeln!(out, "{ddl};"));
    }

    let quote_v = |v: &serde_json::Value| -> String {
        match v {
            serde_json::Value::Null => "NULL".into(),
            serde_json::Value::Number(n) => n.to_string(),
            serde_json::Value::Bool(b) => if *b { "TRUE" } else { "FALSE" }.into(),
            other => format!("'{}'", other.as_str().unwrap_or("").replace('\'', "''")),
        }
    };

    let cols = rows.columns.iter().map(|c| q(c)).collect::<Vec<_>>().join(", ");
    for row in &rows.rows {
        let vals = row.iter().map(quote_v).collect::<Vec<_>>().join(", ");
        wtry!(writeln!(out, "INSERT INTO {fq} ({cols}) VALUES ({vals});"));
    }
    Ok(rows.rows.len() as u64)
}

/// Import CSV ke tabel. Kolom diambil dari header CSV.
/// quote_style: mysql pakai backtick, postgres pakai kutip ganda.
pub async fn import_csv(
    conn: &mut Conn,
    database: &str,
    table: &str,
    path: &str,
    is_mysql: bool,
) -> Result<u64, String> {
    let q = |name: &str| if is_mysql { format!("`{name}`") } else { format!("\"{name}\"") };
    let fq = format!("{}.{}", q(database), q(table));

    let file = File::open(path).map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(file);

    let mut header = String::new();
    reader.read_line(&mut header).map_err(|e| e.to_string())?;
    let columns: Vec<String> = parse_csv_line(&header)
        .into_iter()
        .map(|c| q(&c))
        .collect();
    let cols = columns.join(", ");

    let esc = |v: &str| format!("'{}'", v.replace('\'', "''"));

    let mut count = 0u64;
    for line in reader.lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let fields = parse_csv_line(&line);
        let vals = fields
            .iter()
            .map(|f| if f.is_empty() { "NULL".to_string() } else { esc(f) })
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!("INSERT INTO {fq} ({cols}) VALUES ({vals})");
        conn.query(&sql).await?;
        count += 1;
    }
    Ok(count)
}

fn parse_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut it = line.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' => {
                if in_quotes && it.peek() == Some(&'"') {
                    it.next();
                    cur.push('"');
                } else {
                    in_quotes = !in_quotes;
                }
            }
            ',' if !in_quotes => {
                out.push(cur.trim().to_string());
                cur = String::new();
            }
            '\r' => {}
            '\n' => break,
            _ => cur.push(c),
        }
    }
    out.push(cur.trim().to_string());
    out
}

// ===================== copy tables antar database/host =====================

fn sql_value(v: &serde_json::Value) -> String {
    match v {
        serde_json::Value::Null => "NULL".into(),
        serde_json::Value::Number(n) => n.to_string(),
        serde_json::Value::Bool(b) => if *b { "1" } else { "0" }.into(),
        other => format!("'{}'", other.as_str().unwrap_or("").replace('\\', "\\\\").replace('\'', "''")),
    }
}

fn qualify_ddl(ddl: &str, tgt_db: &str) -> String {
    let esc = tgt_db.replace('`', "``");
    if let Some(rest) = ddl.strip_prefix("CREATE TABLE ") {
        format!("CREATE TABLE `{esc}`.{rest}")
    } else {
        ddl.to_string()
    }
}

pub async fn copy_one_same(
    conn: &mut Conn,
    src_db: &str,
    tgt_db: &str,
    table: &str,
    structure_only: bool,
    drop_if_exists: bool,
) -> Result<u64, String> {
    let src = format!("`{}`.`{}`", src_db.replace('`', "``"), table.replace('`', "``"));
    let tgt = format!("`{}`.`{}`", tgt_db.replace('`', "``"), table.replace('`', "``"));
    if drop_if_exists {
        conn.query(&format!("DROP TABLE IF EXISTS {tgt}")).await?;
    }
    conn.query(&format!("CREATE TABLE {tgt} LIKE {src}")).await?;
    if structure_only {
        return Ok(0);
    }
    let r = conn.query(&format!("INSERT INTO {tgt} SELECT * FROM {src}")).await?;
    Ok(r.rows_affected)
}

pub async fn read_table_for_copy(
    conn: &mut Conn,
    src_db: &str,
    table: &str,
    structure_only: bool,
) -> Result<(String, Option<QueryResult>), String> {
    let fq = format!("`{}`.`{}`", src_db.replace('`', "``"), table.replace('`', "``"));
    let r = conn.query(&format!("SHOW CREATE TABLE {fq}")).await?;
    let ddl = r
        .rows
        .first()
        .and_then(|row| row.get(1))
        .map(|v| v.as_str().unwrap_or("").to_string())
        .unwrap_or_default();
    let data = if structure_only {
        None
    } else {
        Some(conn.query(&format!("SELECT * FROM {fq}")).await?)
    };
    Ok((ddl, data))
}

pub async fn write_table_for_copy(
    conn: &mut Conn,
    tgt_db: &str,
    table: &str,
    ddl: &str,
    data: Option<QueryResult>,
    drop_if_exists: bool,
    on_rows: &(dyn Fn(u64) + Send + Sync),
) -> Result<u64, String> {
    let tgt = format!("`{}`.`{}`", tgt_db.replace('`', "``"), table.replace('`', "``"));
    if drop_if_exists {
        conn.query(&format!("DROP TABLE IF EXISTS {tgt}")).await?;
    }
    conn.query(&qualify_ddl(ddl, tgt_db)).await?;
    let mut n = 0u64;
    if let Some(res) = data {
        if res.rows.is_empty() {
            return Ok(0);
        }
        let cols = res
            .columns
            .iter()
            .map(|c| format!("`{}`", c.replace('`', "``")))
            .collect::<Vec<_>>()
            .join(", ");
        for chunk in res.rows.chunks(500) {
            let values = chunk
                .iter()
                .map(|row| {
                    let vals = row.iter().map(sql_value).collect::<Vec<_>>().join(", ");
                    format!("({vals})")
                })
                .collect::<Vec<_>>()
                .join(", ");
            conn.query(&format!("INSERT INTO {tgt} ({cols}) VALUES {values}")).await?;
            n += chunk.len() as u64;
            on_rows(n);
        }
    }
    Ok(n)
}

// ===================== full database SQL dump & execute SQL file =====================

#[derive(Debug, Clone, serde::Serialize)]
pub struct DumpDbSummary {
    pub tables: u64,
    pub rows: u64,
}

/// Dump seluruh database (semua tabel + opsional data & view) ke satu file .sql.
pub async fn dump_database(
    conn: &mut Conn,
    database: &str,
    path: &str,
    is_mysql: bool,
    structure_only: bool,
) -> Result<DumpDbSummary, String> {
    let q = |name: &str| {
        if is_mysql {
            format!("`{}`", name.replace('`', "``"))
        } else {
            format!("\"{}\"", name.replace('"', "\"\""))
        }
    };

    let objects = conn.list_objects(database).await?;
    let mut out = File::create(path).map_err(|e| e.to_string())?;

    wtry!(writeln!(out, "-- OpenSyog Full Database SQL Dump"));
    wtry!(writeln!(out, "-- Database: {database}"));
    wtry!(writeln!(
        out,
        "-- Mode: {}",
        if structure_only { "Structure only" } else { "Structure + Data" }
    ));
    wtry!(writeln!(out));
    if is_mysql {
        wtry!(writeln!(out, "SET NAMES utf8mb4;"));
        wtry!(writeln!(out, "SET FOREIGN_KEY_CHECKS = 0;"));
        wtry!(writeln!(out));
    }

    let mut total_rows = 0u64;
    for table in &objects.tables {
        let fq = format!("{}.{}", q(database), q(table));
        wtry!(writeln!(out, "-- --------------------------------------------------"));
        wtry!(writeln!(out, "-- Table: {table}"));
        wtry!(writeln!(out, "-- --------------------------------------------------"));

        if is_mysql {
            let r = conn.query(&format!("SHOW CREATE TABLE {fq}")).await?;
            let ddl = r
                .rows
                .first()
                .and_then(|row| row.get(1))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !ddl.is_empty() {
                wtry!(writeln!(out, "DROP TABLE IF EXISTS {};", q(table)));
                wtry!(writeln!(out, "{ddl};"));
            }
        } else {
            wtry!(writeln!(out, "-- DDL for {table}: use pg_dump for exact PostgreSQL DDL"));
        }

        if !structure_only {
            let rows = conn.query(&format!("SELECT * FROM {fq}")).await?;
            if !rows.rows.is_empty() {
                let cols = rows.columns.iter().map(|c| q(c)).collect::<Vec<_>>().join(", ");
                for chunk in rows.rows.chunks(200) {
                    let vals = chunk
                        .iter()
                        .map(|row| {
                            let row_vals = row.iter().map(sql_value).collect::<Vec<_>>().join(", ");
                            format!("({row_vals})")
                        })
                        .collect::<Vec<_>>()
                        .join(",\n  ");
                    wtry!(writeln!(out, "INSERT INTO {} ({cols}) VALUES\n  {vals};", q(table)));
                }
                total_rows += rows.rows.len() as u64;
            }
        }
        wtry!(writeln!(out));
    }

    if is_mysql && !objects.views.is_empty() {
        for view in &objects.views {
            let fq = format!("{}.{}", q(database), q(view));
            if let Ok(r) = conn.query(&format!("SHOW CREATE VIEW {fq}")).await {
                if let Some(ddl) = r.rows.first().and_then(|row| row.get(1)).and_then(|v| v.as_str()) {
                    wtry!(writeln!(out, "-- View: {view}"));
                    wtry!(writeln!(out, "DROP VIEW IF EXISTS {};", q(view)));
                    wtry!(writeln!(out, "{ddl};\n"));
                }
            }
        }
    }

    if is_mysql {
        wtry!(writeln!(out, "SET FOREIGN_KEY_CHECKS = 1;"));
    }

    Ok(DumpDbSummary {
        tables: objects.tables.len() as u64,
        rows: total_rows,
    })
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct SqlFileSummary {
    pub executed: u64,
    pub total: u64,
    pub failed: u64,
    pub first_error: Option<String>,
}

/// Split isi file SQL menjadi daftar statement (mendukung quotes, komentar, dan DELIMITER).
fn split_sql_script(sql: &str) -> Vec<String> {
    let mut stmts = Vec::new();
    let mut cur = String::new();
    let mut delimiter = ";".to_string();
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut in_block_comment = false;

    for raw_line in sql.lines() {
        let trimmed = raw_line.trim();
        if !in_single && !in_double && !in_backtick && !in_block_comment {
            if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("DELIMITER ") {
                let next_delim = trimmed[10..].trim();
                if !next_delim.is_empty() {
                    delimiter = next_delim.to_string();
                    continue;
                }
            }
        }

        let chars: Vec<char> = raw_line.chars().collect();
        let mut i = 0usize;
        while i < chars.len() {
            let c = chars[i];
            let next = chars.get(i + 1).copied();

            if in_block_comment {
                if c == '*' && next == Some('/') {
                    in_block_comment = false;
                    i += 2;
                } else {
                    i += 1;
                }
                continue;
            }

            if !in_single && !in_double && !in_backtick {
                // line comments: -- or #
                if c == '#' || (c == '-' && next == Some('-') && chars.get(i + 2).map_or(true, |ch| ch.is_whitespace())) {
                    break;
                }
                // regular block comment /* ... */ (skip MySQL conditional /*! ... */)
                if c == '/' && next == Some('*') && chars.get(i + 2) != Some(&'!') {
                    in_block_comment = true;
                    i += 2;
                    continue;
                }
                // check delimiter match
                if !delimiter.is_empty() {
                    let rem: String = chars[i..].iter().collect();
                    if rem.starts_with(&delimiter) {
                        let s = cur.trim().to_string();
                        if !s.is_empty() {
                            stmts.push(s);
                        }
                        cur.clear();
                        i += delimiter.chars().count();
                        continue;
                    }
                }
            }

            if c == '\\' && (in_single || in_double) {
                cur.push(c);
                if let Some(nc) = next {
                    cur.push(nc);
                    i += 2;
                    continue;
                }
            } else if c == '\'' && !in_double && !in_backtick {
                if in_single && next == Some('\'') {
                    cur.push(c);
                    cur.push('\'');
                    i += 2;
                    continue;
                }
                in_single = !in_single;
            } else if c == '"' && !in_single && !in_backtick {
                in_double = !in_double;
            } else if c == '`' && !in_single && !in_double {
                in_backtick = !in_backtick;
            }

            cur.push(c);
            i += 1;
        }
        cur.push('\n');
    }

    let tail = cur.trim().to_string();
    if !tail.is_empty() {
        stmts.push(tail);
    }
    stmts
}

/// Eksekusi file .sql ke database aktif (import / restore SQL script).
pub async fn execute_sql_file(
    conn: &mut Conn,
    database: Option<&str>,
    path: &str,
    is_mysql: bool,
    continue_on_error: bool,
) -> Result<SqlFileSummary, String> {
    let content = std::fs::read_to_string(path).map_err(|e| format!("Failed to read SQL file: {e}"))?;
    if is_mysql {
        if let Some(db) = database {
            if !db.is_empty() {
                conn.query(&format!("USE `{}`", db.replace('`', "``"))).await?;
            }
        }
    }
    let stmts = split_sql_script(&content);
    let total = stmts.len() as u64;
    let mut executed = 0u64;
    let mut failed = 0u64;
    let mut first_error: Option<String> = None;

    for (idx, stmt) in stmts.iter().enumerate() {
        match conn.query(stmt).await {
            Ok(_) => executed += 1,
            Err(e) => {
                failed += 1;
                if first_error.is_none() {
                    let preview: String = stmt.chars().take(120).collect();
                    first_error = Some(format!("Statement #{}: {e} ({preview})", idx + 1));
                }
                if !continue_on_error {
                    break;
                }
            }
        }
    }

    Ok(SqlFileSummary {
        executed,
        total,
        failed,
        first_error,
    })
}
