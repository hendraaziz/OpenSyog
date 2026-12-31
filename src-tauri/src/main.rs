// Prevents additional console window on Windows (both debug and release)
#![windows_subsystem = "windows"]

use std::collections::HashMap;
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{Manager, State};
use tokio::sync::Mutex;

pub mod mysql_db;
pub mod postgres_db;
pub mod sqlite_db;
pub mod ai;
pub mod saved_conns;
pub mod ssh_tunnel;
pub mod sycs;
pub mod transfer;

use saved_conns::SavedConnection;
use ssh_tunnel::SshTunnel;

/// Parameter koneksi efektif untuk driver (sudah melewati SSH tunnel bila ada).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConnParams {
    pub db_type: String, // "mysql" | "postgres" | "sqlite"
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
    pub database: Option<String>,
    #[serde(default)]
    pub ssl: bool,
    /// SSH tunnel opsional untuk koneksi ad-hoc (dialog langsung).
    #[serde(default)]
    pub ssh: Option<crate::saved_conns::SshParams>,
}

pub enum Conn {
    Mysql(mysql_db::MysqlConn),
    Postgres(postgres_db::PgConn),
    Sqlite(sqlite_db::SqliteConn),
}

impl Conn {
    pub async fn query(&mut self, sql: &str) -> Result<QueryResult, String> {
        match self {
            Conn::Mysql(c) => c.query(sql).await,
            Conn::Postgres(c) => c.query(sql).await,
            Conn::Sqlite(c) => c.query(sql).await,
        }
    }
    pub async fn list_databases(&mut self) -> Result<Vec<String>, String> {
        match self {
            Conn::Mysql(c) => c.list_databases().await,
            Conn::Postgres(c) => c.list_databases().await,
            Conn::Sqlite(c) => c.list_databases().await,
        }
    }
    pub async fn list_objects(&mut self, database: &str) -> Result<DbObjects, String> {
        match self {
            Conn::Mysql(c) => c.list_objects(database).await,
            Conn::Postgres(c) => c.list_objects(database).await,
            Conn::Sqlite(c) => c.list_objects(database).await,
        }
    }
    pub async fn table_columns(&mut self, database: &str, table: &str) -> Result<Vec<ColumnInfo>, String> {
        match self {
            Conn::Mysql(c) => c.table_columns(database, table).await,
            Conn::Postgres(c) => c.table_columns(database, table).await,
            Conn::Sqlite(c) => c.table_columns(database, table).await,
        }
    }
    pub async fn table_schemas(&mut self, database: &str) -> Result<Vec<TableSchema>, String> {
        match self {
            Conn::Mysql(c) => c.table_schemas(database).await,
            Conn::Postgres(c) => c.table_schemas(database).await,
            Conn::Sqlite(c) => c.table_schemas(database).await,
        }
    }
    pub async fn select_rows(
        &mut self,
        database: &str,
        table: &str,
        limit: u32,
        offset: u32,
    ) -> Result<QueryResult, String> {
        match self {
            Conn::Mysql(c) => c.select_rows(database, table, limit, offset).await,
            Conn::Postgres(c) => c.select_rows(database, table, limit, offset).await,
            Conn::Sqlite(c) => c.select_rows(database, table, limit, offset).await,
        }
    }
    pub async fn server_version(&mut self) -> Result<String, String> {
        match self {
            Conn::Mysql(c) => c.server_version().await,
            Conn::Postgres(c) => c.server_version().await,
            Conn::Sqlite(c) => c.server_version().await,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ColumnMeta {
    /// Nama tampil (alias bila ada).
    pub label: String,
    /// Tabel asal kolom (kosong bila kolom ekspresi/agregat).
    pub table: String,
    /// Nama kolom asli di tabel (bisa beda dari alias).
    pub column: String,
    /// Schema/database asal.
    pub schema: String,
    /// True bila kolom primary key di tabel asalnya.
    pub pk: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct QueryResult {
    pub columns: Vec<String>,
    #[serde(default)]
    pub columns_meta: Vec<ColumnMeta>,
    pub rows: Vec<Vec<serde_json::Value>>,
    pub rows_affected: u64,
    pub duration_ms: u64,
    pub is_select: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct DbObjects {
    pub tables: Vec<String>,
    pub views: Vec<String>,
    pub procedures: Vec<String>,
    pub functions: Vec<String>,
    pub triggers: Vec<String>,
    pub events: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ColumnInfo {
    pub name: String,
    pub data_type: String,
    pub nullable: bool,
    pub key: String,
    pub default: Option<String>,
    #[serde(default)]
    pub comment: Option<String>,
}

/// Skema lengkap satu database: tabel → kolom + relasi FK (utk autocomplete & ikon relasi).
#[derive(Debug, Clone, Serialize)]
pub struct TableSchema {
    pub table: String,
    #[serde(default)]
    pub table_comment: Option<String>,
    pub columns: Vec<ColumnInfo>,
    /// relasi: kolom ini → tabel_kolom tujuan
    pub foreign_keys: Vec<ForeignKeyInfo>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ForeignKeyInfo {
    pub column: String,
    pub ref_table: String,
    pub ref_column: String,
}

struct LiveConn {
    conn: Conn,
    tunnel: Option<SshTunnel>,
    /// true bila koneksi dibuat dari profil tersimpan (password via keyring)
    from_saved: bool,
}

type ConnHandle = Arc<Mutex<LiveConn>>;

pub struct AppState {
    pub connections: Mutex<HashMap<String, ConnHandle>>,
}

async fn get_conn(id: &str, state: &State<'_, AppState>) -> Result<ConnHandle, String> {
    state
        .connections
        .lock()
        .await
        .get(id)
        .cloned()
        .ok_or_else(|| "Not connected".to_string())
}

/// Buka koneksi dari parameter ad-hoc (dialog langsung, password eksplisit).
#[tauri::command]
async fn connect(
    id: String,
    params: ConnParams,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let mut params = params;
    let tunnel = open_ssh_if_any(&mut params).await?;
    let mut conn = create_conn_with_tunnel(&params, &tunnel).await?;
    let version = conn.server_version().await?;
    state.connections.lock().await.insert(
        id,
        Arc::new(Mutex::new(LiveConn { conn, tunnel, from_saved: false })),
    );
    Ok(version)
}

/// Buka koneksi dari profil tersimpan; password diambil dari keyring.
#[tauri::command]
async fn connect_saved(
    id: String,
    saved_id: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let saved = saved_conns::resolve(&saved_id)
        .ok_or_else(|| format!("Connection profile not found: {saved_id}"))?;

    let mut params = ConnParams {
        db_type: saved.db_type.clone(),
        host: saved.host.clone(),
        port: saved.port,
        user: saved.user.clone(),
        password: saved_conns::get_password(&saved_id).unwrap_or_default(),
        database: saved.database.clone(),
        ssl: saved.ssl,
        ssh: None,
    };

    let tunnel = if let Some(ssh) = &saved.ssh {
        // Password SSH disimpan terpisah di keyring (key: conn-<id>-ssh) saat import/simpan;
        // connections.json tidak menyimpannya, jadi ambil dari keyring bila kosong.
        let mut ssh = ssh.clone();
        if ssh.private_key_path.is_none()
            && ssh.password.as_deref().unwrap_or("").is_empty()
        {
            ssh.password = keyring::Entry::new("OpenSyog", &format!("conn-{saved_id}-ssh"))
                .ok()
                .and_then(|e| e.get_password().ok())
                .filter(|p| !p.is_empty());
        }
        let t = ssh_tunnel::open_tunnel(&ssh, &params.host, params.port).await?;
        params.host = "127.0.0.1".into();
        params.port = t.local_port;
        Some(t)
    } else {
        None
    };

    let mut conn = create_conn_with_tunnel(&params, &tunnel).await?;
    let version = conn.server_version().await?;
    state.connections.lock().await.insert(
        id,
        Arc::new(Mutex::new(LiveConn { conn, tunnel, from_saved: true })),
    );
    Ok(version)
}

async fn create_conn_with_tunnel(
    params: &ConnParams,
    tunnel: &Option<SshTunnel>,
) -> Result<Conn, String> {
    match create_conn(params).await {
        Ok(c) => Ok(c),
        Err(e) => {
            if let Some(t) = tunnel {
                // Give the tunnel accept task a moment to record any direct-tcpip failure.
                tokio::task::yield_now().await;
                if let Some(ssh_err) = t.last_error() {
                    return Err(ssh_err);
                }
            }
            Err(e)
        }
    }
}

async fn create_conn(params: &ConnParams) -> Result<Conn, String> {
    match params.db_type.as_str() {
        "mysql" => Ok(Conn::Mysql(mysql_db::MysqlConn::connect(params).await?)),
        "postgres" => Ok(Conn::Postgres(postgres_db::PgConn::connect(params).await?)),
        "sqlite" => Ok(Conn::Sqlite(sqlite_db::SqliteConn::connect(params).await?)),
        other => Err(format!("Unsupported database type: {other}")),
    }
}

/// Buka SSH tunnel bila params.ssh ada; host/port dialihkan ke tunnel lokal.
async fn open_ssh_if_any(params: &mut ConnParams) -> Result<Option<SshTunnel>, String> {
    let Some(ssh) = params.ssh.take() else {
        return Ok(None);
    };
    let t = ssh_tunnel::open_tunnel(&ssh, &params.host, params.port).await?;
    params.host = "127.0.0.1".into();
    params.port = t.local_port;
    Ok(Some(t))
}

/// Test koneksi tanpa menyimpan: (SSH tunnel bila ada) → connect → versi server.
/// Notifikasi sukses membedakan tahap SSH dan DB.
#[tauri::command]
async fn test_connection(params: ConnParams) -> Result<String, String> {
    let mut params = params;
    let ssh_used = params.ssh.is_some();
    let tunnel = open_ssh_if_any(&mut params).await?;
    let mut conn = create_conn_with_tunnel(&params, &tunnel).await?;
    let version = conn.server_version().await?;
    Ok(if ssh_used {
        format!("SSH tunnel OK → {version}")
    } else {
        format!("Connected — {version}")
    })
}

/// Set database default (USE) pada koneksi aktif agar query tanpa prefix db jalan.
#[tauri::command]
async fn use_database(id: String, database: String, state: State<'_, AppState>) -> Result<(), String> {
    let conn = get_conn(&id, &state).await?;
    let mut live = conn.lock().await;
    match &mut live.conn {
        Conn::Mysql(c) => c.use_database(&database).await,
        // Postgres: database = koneksi tersendiri; tidak ada 'USE' runtime di sini.
        Conn::Postgres(_) => Ok(()),
        // SQLite: satu file = satu database; tidak ada 'USE'.
        Conn::Sqlite(_) => Ok(()),
    }
}

#[tauri::command]
async fn disconnect(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let removed = state.connections.lock().await.remove(&id);
    if let Some(handle) = removed {
        let mut live = handle.lock().await;
        if let Some(t) = live.tunnel.take() {
            t.abort();
        }
    }
    Ok(())
}

#[tauri::command]
async fn execute(
    id: String,
    sql: String,
    state: State<'_, AppState>,
) -> Result<QueryResult, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn.lock().await.conn.query(&sql).await;
    out
}

#[tauri::command]
async fn list_databases(id: String, state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn.lock().await.conn.list_databases().await;
    out
}

#[tauri::command]
async fn list_objects(
    id: String,
    database: String,
    state: State<'_, AppState>,
) -> Result<DbObjects, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn.lock().await.conn.list_objects(&database).await;
    out
}

/// Skema lengkap (kolom semua tabel + FK) untuk autocomplete & ikon relasi.
#[tauri::command]
async fn get_schema(
    id: String,
    database: String,
    state: State<'_, AppState>,
) -> Result<Vec<TableSchema>, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn.lock().await.conn.table_schemas(&database).await;
    out
}

#[tauri::command]
async fn table_columns(
    id: String,
    database: String,
    table: String,
    state: State<'_, AppState>,
) -> Result<Vec<ColumnInfo>, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn.lock().await.conn.table_columns(&database, &table).await;
    out
}

#[tauri::command]
async fn select_rows(
    id: String,
    database: String,
    table: String,
    limit: u32,
    offset: u32,
    state: State<'_, AppState>,
) -> Result<QueryResult, String> {
    let conn = get_conn(&id, &state).await?;
    let out = conn
        .lock()
        .await
        .conn
        .select_rows(&database, &table, limit, offset)
        .await;
    out
}

// ===================== persistensi koneksi =====================

#[tauri::command]
fn list_saved_connections() -> Vec<SavedConnection> {
    saved_conns::list()
}

#[tauri::command]
fn save_connection(conn: SavedConnection) -> Result<(), String> {
    saved_conns::save(&conn)
}

#[tauri::command]
fn delete_connection(id: String) -> Result<(), String> {
    saved_conns::delete(&id)
}

#[tauri::command]
fn store_connection_password(id: String, password: String) -> Result<(), String> {
    saved_conns::store_password(&id, &password)
}

#[tauri::command]
fn has_saved_password(id: String) -> bool {
    saved_conns::get_password(&id).is_some()
}

/// Ambil password tersimpan dari keyring (untuk prefill form edit).
#[tauri::command]
fn get_saved_password(id: String) -> Option<String> {
    saved_conns::get_password(&id)
}

/// Ambil password SSH tersimpan dari keyring terpisah.
#[tauri::command]
fn get_saved_ssh_password(id: String) -> Option<String> {
    keyring::Entry::new("OpenSyog", &format!("conn-{id}-ssh"))
        .ok()
        .and_then(|e| e.get_password().ok())
}

/// Simpan password SSH ke keyring terpisah.
use tauri_plugin_updater::UpdaterExt;

#[derive(serde::Serialize)]
struct UpdateInfo {
    version: String,
    current: String,
    notes: String,
    date: Option<String>,
}

/// Cek apakah ada versi lebih baru. None bila sudah terbaru.
#[tauri::command]
async fn check_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    match updater.check().await.map_err(|e| e.to_string())? {
        Some(u) => Ok(Some(UpdateInfo {
            version: u.version.clone(),
            current: u.current_version.clone(),
            notes: u.body.clone().unwrap_or_default(),
            date: u.date.map(|d| d.to_string()),
        })),
        None => Ok(None),
    }
}

/// Unduh + pasang update lalu restart aplikasi.
#[tauri::command]
async fn install_update(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    if let Some(update) = updater.check().await.map_err(|e| e.to_string())? {
        update
            .download_and_install(|_chunk, _total| {}, || {})
            .await
            .map_err(|e| e.to_string())?;
        app.restart();
    }
    Ok(())
}

#[tauri::command]
async fn ai_sql(req: ai::AiRequest) -> Result<String, String> {
    let key = saved_conns::get_ai_key(&req.provider).unwrap_or_default();
    ai::ai_complete(req, key).await
}

#[tauri::command]
fn store_ai_key(provider: String, key: String) -> Result<(), String> {
    saved_conns::store_ai_key(&provider, &key)
}

#[tauri::command]
fn has_ai_key(provider: String) -> Result<bool, String> {
    Ok(saved_conns::get_ai_key(&provider)
        .map(|k| !k.is_empty())
        .unwrap_or(false))
}

#[tauri::command]
fn delete_ai_key(provider: String) -> Result<(), String> {
    saved_conns::delete_ai_key(&provider)
}

#[tauri::command]
fn store_ssh_password(id: String, password: String) -> Result<(), String> {
    keyring::Entry::new("OpenSyog", &format!("conn-{id}-ssh"))
        .map_err(|e| e.to_string())?
        .set_password(&password)
        .map_err(|e| e.to_string())
}

// ===================== import/export koneksi (.sycs SQLyog-compatible) =====================

/// Baca file .sycs → daftar koneksi (password sudah di-decode, hanya utk preview).
#[tauri::command]
fn sycs_parse(path: String) -> Result<Vec<sycs::SycsEntry>, String> {
    sycs::parse_sycs(&path)
}

/// Import koneksi terpilih dari .sycs ke daftar koneksi tersimpan (+ keyring).
#[tauri::command]
fn sycs_import(path: String, indexes: Vec<usize>) -> Result<usize, String> {
    let entries = sycs::parse_sycs(&path)?;
    let mut imported = 0;
    for idx in indexes {
        if let Some(e) = entries.get(idx) {
            let mut conn = sycs::sycs_to_saved(e);
            // hindari nama duplikat: tambahkan suffix bila sudah ada
            let existing = saved_conns::list();
            if existing.iter().any(|c| c.name == conn.name) {
                conn.name = format!("{} (imported)", conn.name);
            }
            let pw = e.password.clone();
            let ssh_pw = conn.ssh.as_ref().and_then(|s| s.password.clone());
            saved_conns::save(&conn)?;
            if !pw.is_empty() {
                let _ = saved_conns::store_password(&conn.id, &pw);
            }
            // password SSH juga disimpan ke keyring dengan key terpisah
            if let (Some(s), Some(spw)) = (conn.ssh, ssh_pw) {
                if let Ok(entry) = keyring::Entry::new("OpenSyog", &format!("conn-{}-ssh", conn.id)) {
                    let _ = entry.set_password(&spw);
                }
                // simpan kembali ssh tanpa password plaintext? SSH password di keyring terpisah
                let mut s2 = s;
                s2.password = None;
                conn.ssh = Some(s2);
                saved_conns::save(&conn)?;
            }
            imported += 1;
        }
    }
    Ok(imported)
}

/// Export koneksi terpilih ke file .sycs (password diambil dari keyring).
#[tauri::command]
fn sycs_export(ids: Vec<String>, path: String) -> Result<usize, String> {
    let all = saved_conns::list();
    let mut conns = Vec::new();
    let mut passwords = Vec::new();
    for id in ids {
        if let Some(c) = all.iter().find(|c| c.id == id) {
            let mut c = c.clone();
            let pw = saved_conns::get_password(&c.id).unwrap_or_default();
            // ambil password SSH dari keyring terpisah bila ada
            if let Some(s) = c.ssh.as_mut() {
                if s.password.is_none() {
                    if let Ok(entry) = keyring::Entry::new("OpenSyog", &format!("conn-{}-ssh", c.id)) {
                        if let Ok(p) = entry.get_password() {
                            s.password = Some(p);
                        }
                    }
                }
            }
            conns.push(c);
            passwords.push(pw);
        }
    }
    sycs::export_sycs(&conns, &passwords, &path)?;
    Ok(conns.len())
}

// ===================== copy tables antar database/host =====================

#[tauri::command]
async fn copy_tables(
    app: tauri::AppHandle,
    source_id: String,
    source_db: String,
    tables: Vec<String>,
    target_id: String,
    target_db: String,
    structure_only: bool,
    drop_if_exists: bool,
    state: State<'_, AppState>,
) -> Result<String, String> {
    use tauri::Emitter;
    let total = tables.len();
    let emit = |phase: &str, idx: usize, table: &str, rows: u64| {
        let _ = app.emit(
            "copy-progress",
            serde_json::json!({ "phase": phase, "index": idx, "total": total, "table": table, "rows": rows }),
        );
    };
    let mut total_rows: u64 = 0;
    let mut done = 0usize;
    let mut err: Option<String> = None;
    if source_id == target_id {
        let conn = get_conn(&source_id, &state).await?;
        let mut live = conn.lock().await;
        // matikan FK check: tabel ber-relasi tetap dibuat walau tabel acuan belum ada
        let _ = live.conn.query("SET FOREIGN_KEY_CHECKS=0").await;
        for (i, t) in tables.iter().enumerate() {
            emit("start", i + 1, t, 0);
            match transfer::copy_one_same(&mut live.conn, &source_db, &target_db, t, structure_only, drop_if_exists).await {
                Ok(n) => {
                    total_rows += n;
                    done += 1;
                    emit("done", i + 1, t, n);
                }
                Err(e) => {
                    err = Some(format!("Table {t}: {e}"));
                    break;
                }
            }
        }
        let _ = live.conn.query("SET FOREIGN_KEY_CHECKS=1").await;
    } else {
        let src = get_conn(&source_id, &state).await?;
        let tgt = get_conn(&target_id, &state).await?;
        {
            let mut d = tgt.lock().await;
            let _ = d.conn.query("SET FOREIGN_KEY_CHECKS=0").await;
        }
        for (i, t) in tables.iter().enumerate() {
            emit("start", i + 1, t, 0);
            let read = {
                let mut s = src.lock().await;
                transfer::read_table_for_copy(&mut s.conn, &source_db, t, structure_only).await
            };
            let (ddl, data) = match read {
                Ok(v) => v,
                Err(e) => {
                    err = Some(format!("Read {t}: {e}"));
                    break;
                }
            };
            let write = {
                let mut d = tgt.lock().await;
                let on_rows = |rows: u64| emit("data", i + 1, t, rows);
                transfer::write_table_for_copy(&mut d.conn, &target_db, t, &ddl, data, drop_if_exists, &on_rows).await
            };
            match write {
                Ok(n) => {
                    total_rows += n;
                    done += 1;
                    emit("done", i + 1, t, n);
                }
                Err(e) => {
                    err = Some(format!("Write {t}: {e}"));
                    break;
                }
            }
        }
        {
            let mut d = tgt.lock().await;
            let _ = d.conn.query("SET FOREIGN_KEY_CHECKS=1").await;
        }
    }
    if let Some(e) = err {
        return Err(e);
    }
    Ok(format!("{done} table(s) copied to {target_db} ({total_rows} row(s))"))
}

// ===================== dump / import =====================

#[tauri::command]
async fn dump_table(
    id: String,
    database: String,
    table: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<u64, String> {
    let conn = get_conn(&id, &state).await?;
    let is_mysql = matches!(conn.lock().await.conn, Conn::Mysql(_));
    let out = {
        let mut live = conn.lock().await;
        transfer::dump_table(&mut live.conn, &database, &table, &path, is_mysql).await
    };
    out
}

#[tauri::command]
async fn dump_database(
    id: String,
    database: String,
    path: String,
    structure_only: bool,
    state: State<'_, AppState>,
) -> Result<transfer::DumpDbSummary, String> {
    let conn = get_conn(&id, &state).await?;
    let is_mysql = matches!(conn.lock().await.conn, Conn::Mysql(_));
    let mut live = conn.lock().await;
    transfer::dump_database(&mut live.conn, &database, &path, is_mysql, structure_only).await
}

#[tauri::command]
async fn execute_sql_file(
    id: String,
    database: Option<String>,
    path: String,
    continue_on_error: bool,
    state: State<'_, AppState>,
) -> Result<transfer::SqlFileSummary, String> {
    let conn = get_conn(&id, &state).await?;
    let is_mysql = matches!(conn.lock().await.conn, Conn::Mysql(_));
    let mut live = conn.lock().await;
    transfer::execute_sql_file(
        &mut live.conn,
        database.as_deref(),
        &path,
        is_mysql,
        continue_on_error,
    )
    .await
}

#[tauri::command]
async fn import_csv(
    id: String,
    database: String,
    table: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<u64, String> {
    let conn = get_conn(&id, &state).await?;
    let is_mysql = matches!(conn.lock().await.conn, Conn::Mysql(_));
    let out = {
        let mut live = conn.lock().await;
        transfer::import_csv(&mut live.conn, &database, &table, &path, is_mysql).await
    };
    out
}

fn main() {
    run()
}

/// Tulis baris log error ke file log lokal (app_data_dir/opensyog.log).
/// Best-effort: gagal menulis tidak boleh menjatuhkan aplikasi.
#[tauri::command]
fn log_error(app: tauri::AppHandle, line: String) -> Result<String, String> {
    use std::io::Write;
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("opensyog.log");
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState {
            connections: Mutex::new(HashMap::new()),
        })
        .invoke_handler(tauri::generate_handler![
            connect,
            connect_saved,
            test_connection,
            use_database,
            disconnect,
            execute,
            list_databases,
            list_objects,
            get_schema,
            table_columns,
            select_rows,
            list_saved_connections,
            save_connection,
            delete_connection,
            store_connection_password,
            has_saved_password,
            get_saved_password,
            get_saved_ssh_password,
            store_ssh_password,
            sycs_parse,
            sycs_import,
            sycs_export,
            copy_tables,
            dump_table,
            dump_database,
            execute_sql_file,
            import_csv,
            log_error,
            ai_sql,
            store_ai_key,
            has_ai_key,
            delete_ai_key,
            check_update,
            install_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
