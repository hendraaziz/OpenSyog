import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { useStore } from "../store";
import { useI18n } from "../i18n";

export type SqlTransferMode = "backup" | "restore";

interface DumpDbSummary {
  tables: number;
  rows: number;
}

interface SqlFileSummary {
  executed: number;
  total: number;
  failed: number;
  first_error: string | null;
}

export default function SqlBackupRestoreDialog({
  mode,
  connId,
  initialDb,
  onClose,
}: {
  mode: SqlTransferMode;
  connId: string;
  initialDb?: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const conn = useStore((s) => s.connections.find((c) => c.id === connId)) ?? null;
  const [database, setDatabase] = useState(
    initialDb ?? conn?.activeDatabase ?? conn?.databases[0] ?? ""
  );
  const [filePath, setFilePath] = useState("");
  const [structureOnly, setStructureOnly] = useState(false);
  const [continueOnError, setContinueOnError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const pickFile = async () => {
    setErr(null);
    if (mode === "backup") {
      const p = await save({
        title: `Backup database "${database}" as SQL Dump`,
        defaultPath: `${database || "database"}_backup.sql`,
        filters: [{ name: "SQL Script", extensions: ["sql"] }],
      });
      if (p) setFilePath(p as string);
    } else {
      const p = await open({
        title: "Select SQL file to execute / import",
        multiple: false,
        filters: [
          { name: "SQL Script", extensions: ["sql"] },
          { name: "All Files", extensions: ["*"] },
        ],
      });
      if (p && typeof p === "string") setFilePath(p);
    }
  };

  const run = async () => {
    if (!filePath.trim()) {
      setErr(mode === "backup" ? "Choose a destination .sql file." : "Choose a .sql file to import.");
      return;
    }
    if (mode === "backup" && !database) {
      setErr("Select a database to back up.");
      return;
    }
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      if (mode === "backup") {
        const res = await invoke<DumpDbSummary>("dump_database", {
          id: connId,
          database,
          path: filePath,
          structureOnly,
        });
        setOk(`Backup completed: ${res.tables} table(s), ${res.rows} row(s) written to ${filePath}`);
        useStore.setState({ statusMessage: `SQL Dump saved (${res.tables} tables, ${res.rows} rows)` });
      } else {
        const res = await invoke<SqlFileSummary>("execute_sql_file", {
          id: connId,
          database: database || null,
          path: filePath,
          continueOnError,
        });
        if (res.failed > 0) {
          setErr(
            `Executed ${res.executed}/${res.total} statement(s), ${res.failed} failed. ${res.first_error ?? ""}`
          );
        } else {
          setOk(`Import completed: ${res.executed}/${res.total} statement(s) executed successfully.`);
        }
        useStore.setState({ statusMessage: `SQL import: ${res.executed}/${res.total} statements` });
        await useStore.getState().refreshConn(connId);
        if (database) await useStore.getState().selectDatabase(connId, database);
      }
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal cd-modal">
        <div className="cd-stripe" />
        <div className="cd-header">
          <div className="cd-header-main">
            <h2>{mode === "backup" ? "Backup Database as SQL Dump" : "Execute / Import SQL File"}</h2>
            <p className="cd-subtitle">
              {mode === "backup"
                ? "Export all tables, views, and rows of a database into a single .sql script."
                : "Import external .sql dump or script file directly into the selected database."}
            </p>
          </div>
          <button type="button" className="cd-close" onClick={onClose} disabled={busy} aria-label={t("close")}>
            ×
          </button>
        </div>

        <div className="cd-body">
          <label className="cd-field">
            <span className="cd-label">Database ({conn?.name})</span>
            <select value={database} onChange={(e) => setDatabase(e.target.value)} disabled={busy}>
              {mode === "restore" && <option value="">— None (use statements in file) —</option>}
              {(conn?.databases ?? []).map((db) => (
                <option key={db} value={db}>{db}</option>
              ))}
            </select>
          </label>

          <div className="cd-field">
            <span className="cd-label">{mode === "backup" ? "Output .sql File" : "Source .sql File"}</span>
            <div className="cd-input-group">
              <input
                type="text"
                className="cd-mono"
                value={filePath}
                onChange={(e) => setFilePath(e.target.value)}
                placeholder={mode === "backup" ? "C:\\backups\\database.sql" : "C:\\path\\to\\import.sql"}
                disabled={busy}
              />
              <button type="button" className="cd-browse-btn" onClick={pickFile} disabled={busy}>
                {t("browse")}
              </button>
            </div>
          </div>

          {mode === "backup" ? (
            <label className={"cd-toggle-card" + (structureOnly ? " checked" : "")}>
              <input
                type="checkbox"
                checked={structureOnly}
                onChange={(e) => setStructureOnly(e.target.checked)}
                disabled={busy}
              />
              <span className="cd-toggle-text">
                <span className="cd-toggle-title">Structure only (no INSERT data)</span>
                <span className="cd-toggle-desc">Export CREATE TABLE & VIEW definitions without table rows</span>
              </span>
            </label>
          ) : (
            <label className={"cd-toggle-card" + (continueOnError ? " checked" : "")}>
              <input
                type="checkbox"
                checked={continueOnError}
                onChange={(e) => setContinueOnError(e.target.checked)}
                disabled={busy}
              />
              <span className="cd-toggle-text">
                <span className="cd-toggle-title">Continue on error</span>
                <span className="cd-toggle-desc">Keep executing remaining SQL statements if one fails</span>
              </span>
            </label>
          )}

          {err && (
            <div className="cd-status cd-status-err" role="alert">
              <span className="cd-status-badge">!</span>
              <span>{err}</span>
            </div>
          )}
          {ok && (
            <div className="cd-status cd-status-ok" role="status">
              <span className="cd-status-badge">✓</span>
              <span>{ok}</span>
            </div>
          )}
        </div>

        <div className="cd-footer">
          <button type="button" className="cd-btn-ghost" onClick={onClose} disabled={busy}>
            {t("close")}
          </button>
          <div className="cd-footer-right">
            <button type="button" className="cd-btn-primary" disabled={busy} onClick={run}>
              {busy
                ? mode === "backup"
                  ? "Exporting…"
                  : "Executing…"
                : mode === "backup"
                ? "Start Backup"
                : "Execute SQL File"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

