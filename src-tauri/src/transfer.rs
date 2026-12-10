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
