import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, TableSchema, QueryResult } from "../store";
import { useI18n } from "../i18n";

interface DiffItem {
  id: string;
  kind: "create-table" | "drop-table" | "add-col" | "mod-col" | "drop-col";
  table: string;
  detail: string;
  sql: string;
  checked: boolean;
}

export default function SchemaSyncDialog({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const connections = useStore((s) => s.connections);
  const activeConnId = useStore((s) => s.activeConnId);
  const activeConn = connections.find((c) => c.id === activeConnId) ?? connections[0] ?? null;

  const [srcConnId, setSrcConnId] = useState(activeConn?.id ?? "");
  const [srcDb, setSrcDb] = useState(activeConn?.activeDatabase ?? activeConn?.databases[0] ?? "");
  const [tgtConnId, setTgtConnId] = useState(activeConn?.id ?? "");
  const [tgtDb, setTgtDb] = useState(
    activeConn?.databases.find((d) => d !== (activeConn?.activeDatabase ?? "")) ??
      activeConn?.databases[0] ??
      ""
  );

  const [diffs, setDiffs] = useState<DiffItem[]>([]);
  const [compared, setCompared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const srcConn = connections.find((c) => c.id === srcConnId) ?? null;
  const tgtConn = connections.find((c) => c.id === tgtConnId) ?? null;

  useEffect(() => {
    if (srcConn && !srcConn.databases.includes(srcDb)) {
      setSrcDb(srcConn.activeDatabase ?? srcConn.databases[0] ?? "");
    }
  }, [srcConnId]);

  useEffect(() => {
    if (tgtConn && !tgtConn.databases.includes(tgtDb)) {
      setTgtDb(tgtConn.activeDatabase ?? tgtConn.databases[0] ?? "");
    }
  }, [tgtConnId]);

  const isMysql = (tgtConn?.dbType ?? "mysql") === "mysql";
  const q = (n: string) => (isMysql ? `\`${n.replace(/`/g, "``")}\`` : `"${n.replace(/"/g, '""')}"`);

  const colDefSql = (col: TableSchema["columns"][number]) => {
    const nullSql = col.nullable ? "NULL" : "NOT NULL";
    let defSql = "";
    if (col.default !== null && col.default !== undefined) {
      const d = col.default;
      const lit =
        d === "CURRENT_TIMESTAMP" || d === "NOW()" || /^\d+(\.\d+)?$/.test(d)
          ? d
          : `'${d.replace(/'/g, "''")}'`;
      defSql = ` DEFAULT ${lit}`;
    }
    const cmt = col.comment && isMysql ? ` COMMENT '${col.comment.replace(/'/g, "''")}'` : "";
    return `${q(col.name)} ${col.data_type} ${nullSql}${defSql}${cmt}`;
  };

  const compare = async () => {
    if (!srcConnId || !srcDb || !tgtConnId || !tgtDb) {
      setErr("Select both Source and Target databases first.");
      return;
    }
    if (srcConnId === tgtConnId && srcDb === tgtDb) {
      setErr("Source and Target cannot be the exact same database.");
      return;
    }
    setBusy(true);
    setErr(null);
    setOk(null);
    setCompared(false);
    try {
      const [srcSchema, tgtSchema] = await Promise.all([
        invoke<TableSchema[]>("get_schema", { id: srcConnId, database: srcDb }),
        invoke<TableSchema[]>("get_schema", { id: tgtConnId, database: tgtDb }),
      ]);

      const tgtMap = new Map(tgtSchema.map((s) => [s.table.toLowerCase(), s]));
      const srcMap = new Map(srcSchema.map((s) => [s.table.toLowerCase(), s]));
      const items: DiffItem[] = [];

      // 1. Missing tables in Target -> CREATE TABLE
      for (const st of srcSchema) {
        if (!tgtMap.has(st.table.toLowerCase())) {
          let ddl = "";
          if (srcConn?.dbType === "mysql") {
            try {
              const r = await invoke<QueryResult>("execute", {
                id: srcConnId,
                sql: `SHOW CREATE TABLE \`${srcDb.replace(/`/g, "``")}\`.\`${st.table.replace(/`/g, "``")}\``,
              });
              const raw = String(r.rows?.[0]?.[1] ?? "");
              if (raw.startsWith("CREATE TABLE ")) {
                ddl = raw.replace(/^CREATE TABLE /, `CREATE TABLE ${q(tgtDb)}.`) + ";";
              }
            } catch {
              // fallback below
            }
          }
          if (!ddl) {
            const lines = st.columns.map((c) => `  ${colDefSql(c)}`);
            const pks = st.columns.filter((c) => c.key === "PRI" || c.key === "PRIMARY KEY").map((c) => q(c.name));
            if (pks.length) lines.push(`  PRIMARY KEY (${pks.join(", ")})`);
            ddl = `CREATE TABLE ${q(tgtDb)}.${q(st.table)} (\n${lines.join(",\n")}\n);`;
          }
          items.push({
            id: `create:${st.table}`,
            kind: "create-table",
            table: st.table,
            detail: `Create missing table (${st.columns.length} columns)`,
            sql: ddl,
            checked: true,
          });
        } else {
          // 2. Existing table -> compare columns
          const tt = tgtMap.get(st.table.toLowerCase())!;
          const tgtCols = new Map(tt.columns.map((c) => [c.name.toLowerCase(), c]));
          const srcCols = new Map(st.columns.map((c) => [c.name.toLowerCase(), c]));

          for (const sc of st.columns) {
            const tc = tgtCols.get(sc.name.toLowerCase());
            if (!tc) {
              items.push({
                id: `addcol:${st.table}.${sc.name}`,
                kind: "add-col",
                table: st.table,
                detail: `Add column ${sc.name} (${sc.data_type})`,
                sql: `ALTER TABLE ${q(tgtDb)}.${q(st.table)} ADD COLUMN ${colDefSql(sc)};`,
                checked: true,
              });
            } else {
              const typeDiff = sc.data_type.toLowerCase() !== tc.data_type.toLowerCase();
              const nullDiff = sc.nullable !== tc.nullable;
              const defDiff = (sc.default ?? null) !== (tc.default ?? null);
              if (typeDiff || nullDiff || defDiff) {
                const modSql = isMysql
                  ? `ALTER TABLE ${q(tgtDb)}.${q(st.table)} MODIFY COLUMN ${colDefSql(sc)};`
                  : `ALTER TABLE ${q(tgtDb)}.${q(st.table)} ALTER COLUMN ${q(sc.name)} TYPE ${sc.data_type};`;
                items.push({
                  id: `modcol:${st.table}.${sc.name}`,
                  kind: "mod-col",
                  table: st.table,
                  detail: `Modify ${sc.name}: ${tc.data_type} → ${sc.data_type}${nullDiff ? (sc.nullable ? " (NULL)" : " (NOT NULL)") : ""}`,
                  sql: modSql,
                  checked: true,
                });
              }
            }
          }

          for (const tc of tt.columns) {
            if (!srcCols.has(tc.name.toLowerCase())) {
              items.push({
                id: `dropcol:${st.table}.${tc.name}`,
                kind: "drop-col",
                table: st.table,
                detail: `Drop extra column ${tc.name} from target`,
                sql: `ALTER TABLE ${q(tgtDb)}.${q(st.table)} DROP COLUMN ${q(tc.name)};`,
                checked: false, // destructive -> unchecked by default
              });
            }
          }
        }
      }

      // 3. Extra tables in Target -> optional DROP TABLE (unchecked by default)
      for (const tt of tgtSchema) {
        if (!srcMap.has(tt.table.toLowerCase())) {
          items.push({
            id: `drop:${tt.table}`,
            kind: "drop-table",
            table: tt.table,
            detail: "Drop extra table in target",
            sql: `DROP TABLE ${q(tgtDb)}.${q(tt.table)};`,
            checked: false,
          });
        }
      }

      setDiffs(items);
      setCompared(true);
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const selectedDiffs = diffs.filter((d) => d.checked);
  const fullSyncSql =
    selectedDiffs.length === 0
      ? "-- No changes selected"
      : (isMysql ? "SET FOREIGN_KEY_CHECKS = 0;\n\n" : "") +
        selectedDiffs.map((d) => d.sql).join("\n\n") +
        (isMysql ? "\n\nSET FOREIGN_KEY_CHECKS = 1;" : "");

  const executeSync = async () => {
    if (selectedDiffs.length === 0) return;
    setBusy(true);
    setErr(null);
    setOk(null);
    let done = 0;
    try {
      if (isMysql) await invoke("execute", { id: tgtConnId, sql: "SET FOREIGN_KEY_CHECKS = 0" });
      for (const d of selectedDiffs) {
        await invoke("execute", { id: tgtConnId, sql: d.sql });
        done++;
      }
      if (isMysql) await invoke("execute", { id: tgtConnId, sql: "SET FOREIGN_KEY_CHECKS = 1" });
      setOk(`Schema sync completed: ${done} change(s) applied to ${tgtDb}.`);
      await useStore.getState().refreshConn(tgtConnId);
      if (tgtConn?.activeDatabase === tgtDb) {
        await useStore.getState().selectDatabase(tgtConnId, tgtDb);
      }
    } catch (e: any) {
      if (isMysql) await invoke("execute", { id: tgtConnId, sql: "SET FOREIGN_KEY_CHECKS = 1" }).catch(() => {});
      setErr(`Sync failed after ${done}/${selectedDiffs.length} change(s): ${e}`);
    } finally {
      setBusy(false);
    }
  };

  const badgeLabel: Record<DiffItem["kind"], { text: string; cls: string }> = {
    "create-table": { text: "CREATE TABLE", cls: "sync-tag-add" },
    "add-col": { text: "ADD COL", cls: "sync-tag-add" },
    "mod-col": { text: "MODIFY", cls: "sync-tag-mod" },
    "drop-col": { text: "DROP COL", cls: "sync-tag-drop" },
    "drop-table": { text: "DROP TABLE", cls: "sync-tag-drop" },
  };

  return (
    <div className="modal-backdrop">
      <div className="modal sync-modal">
        <div className="cd-stripe" />
        <div className="cd-header">
          <div className="cd-header-main">
            <h2>Schema Synchronization Tool</h2>
            <p className="cd-subtitle">
              Compare table structures between a Source and Target database, then apply selected DDL changes.
            </p>
          </div>
          <button type="button" className="cd-close" onClick={onClose} disabled={busy} aria-label={t("close")}>
            ×
          </button>
        </div>

        <div className="cd-body">
          <div className="sync-pickers">
            <div className="sync-side">
              <div className="cfg-section-title">Source (Reference)</div>
              <label className="cd-field">
                <span className="cd-label">Connection</span>
                <select value={srcConnId} onChange={(e) => setSrcConnId(e.target.value)}>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label className="cd-field">
                <span className="cd-label">Database</span>
                <select value={srcDb} onChange={(e) => setSrcDb(e.target.value)}>
                  {(srcConn?.databases ?? []).map((db) => (
                    <option key={db} value={db}>{db}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="sync-arrow">→</div>

            <div className="sync-side">
              <div className="cfg-section-title">Target (Will Be Updated)</div>
              <label className="cd-field">
                <span className="cd-label">Connection</span>
                <select value={tgtConnId} onChange={(e) => setTgtConnId(e.target.value)}>
                  {connections.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label className="cd-field">
                <span className="cd-label">Database</span>
                <select value={tgtDb} onChange={(e) => setTgtDb(e.target.value)}>
                  {(tgtConn?.databases ?? []).map((db) => (
                    <option key={db} value={db}>{db}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="button" className="cd-btn-primary" disabled={busy} onClick={compare}>
              {busy ? "Comparing…" : "Compare Schemas"}
            </button>
          </div>

          {compared && (
            <>
              {diffs.length === 0 ? (
                <div className="cd-status cd-status-ok">
                  <span className="cd-status-badge">✓</span>
                  <span>Both schemas are identical — no structural differences found.</span>
                </div>
              ) : (
                <div className="sync-results">
                  <div className="sync-diff-list">
                    <div className="sync-pane-head">
                      <span>Differences ({selectedDiffs.length}/{diffs.length} selected)</span>
                    </div>
                    <div className="sync-diff-scroll">
                      {diffs.map((d) => {
                        const b = badgeLabel[d.kind];
                        return (
                          <label key={d.id} className="sync-diff-item">
                            <input
                              type="checkbox"
                              checked={d.checked}
                              onChange={(e) =>
                                setDiffs((xs) =>
                                  xs.map((x) => (x.id === d.id ? { ...x, checked: e.target.checked } : x))
                                )
                              }
                            />
                            <span className={`sync-tag ${b.cls}`}>{b.text}</span>
                            <span className="sync-diff-tbl">{d.table}</span>
                            <span className="sync-diff-desc">{d.detail}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="sync-sql-pane">
                    <div className="sync-pane-head">
                      <span>Generated Sync SQL</span>
                      <button
                        type="button"
                        className="td-btn-chip"
                        onClick={() => {
                          void navigator.clipboard.writeText(fullSyncSql);
                          setCopied(true);
                          setTimeout(() => setCopied(false), 1500);
                        }}
                      >
                        {copied ? "✓ Copied" : "Copy SQL"}
                      </button>
                    </div>
                    <pre className="td-sql-code">{fullSyncSql}</pre>
                  </div>
                </div>
              )}
            </>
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
          <span className="cfg-saved-note">Destructive DROP actions are unchecked by default</span>
          <div className="cd-footer-right">
            <button type="button" className="cd-btn-secondary" onClick={onClose} disabled={busy}>
              {t("close")}
            </button>
            <button
              type="button"
              className="cd-btn-primary"
              disabled={busy || selectedDiffs.length === 0}
              onClick={executeSync}
            >
              {busy ? "Applying…" : `Execute Sync (${selectedDiffs.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

