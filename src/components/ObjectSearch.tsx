import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, QueryResult } from "../store";
import { insertAtCursor } from "../editorBridge";
import { useI18n } from "../i18n";

/** Pencarian objek lintas-database: nama tabel/kolom/view.
 *  MySQL/MariaDB -> semua database di server; PostgreSQL -> database terhubung;
 *  SQLite -> file (sqlite_master + pragma_table_info). Tanpa ubah backend. */
export default function ObjectSearch({ connId, onClose }: { connId: string; onClose: () => void }) {
  const { L } = useI18n();
  const conn = useStore((s) => s.connections.find((c) => c.id === connId));
  const [term, setTerm] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rows, setRows] = useState<{ schema: string; table: string; type: string; column: string | null }[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { inputRef.current?.focus(); }, []);

  useEffect(() => {
    const q = term.trim();
    if (!q || !conn) { setRows([]); setErr(null); return; }
    const h = setTimeout(() => void run(q), 300);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, conn?.id]);

  const run = async (q: string) => {
    if (!conn) return;
    setLoading(true);
    setErr(null);
    const like = `%${q.replace(/'/g, "''")}%`;
    let sql = "";
    if (conn.dbType === "mysql") {
      sql = `SELECT c.table_schema AS s, c.table_name AS t, t.table_type AS ty, c.column_name AS col
             FROM information_schema.columns c
             JOIN information_schema.tables t
               ON t.table_schema = c.table_schema AND t.table_name = c.table_name
             WHERE (c.table_name LIKE '${like}' OR c.column_name LIKE '${like}')
               AND c.table_schema NOT IN ('information_schema','mysql','performance_schema','sys')
             ORDER BY c.table_schema, c.table_name, c.ordinal_position
             LIMIT 1000`;
    } else if (conn.dbType === "postgres") {
      sql = `SELECT c.table_schema AS s, c.table_name AS t, t.table_type AS ty, c.column_name AS col
             FROM information_schema.columns c
             JOIN information_schema.tables t
               ON t.table_schema = c.table_schema AND t.table_name = c.table_name
             WHERE (c.table_name ILIKE '${like}' OR c.column_name ILIKE '${like}')
               AND c.table_schema NOT IN ('information_schema','pg_catalog')
             ORDER BY c.table_schema, c.table_name, c.ordinal_position
             LIMIT 1000`;
    } else {
      sql = `SELECT 'main' AS s, m.name AS t, m.type AS ty, p.name AS col
             FROM sqlite_master m JOIN pragma_table_info(m.name) p
             WHERE m.type IN ('table','view')
               AND (m.name LIKE '${like}' OR p.name LIKE '${like}')
             ORDER BY m.name
             LIMIT 1000`;
    }
    try {
      const res = await invoke<QueryResult>("execute", { id: connId, sql });
      const ci = (n: string) => res.columns.indexOf(n);
      const si = ci("s"), ti = ci("t"), tyi = ci("ty"), coli = ci("col");
      setRows(
        res.rows.map((r) => ({
          schema: String(r[si] ?? ""),
          table: String(r[ti] ?? ""),
          type: String(r[tyi] ?? ""),
          column: r[coli] == null ? null : String(r[coli]),
        }))
      );
    } catch (e: any) {
      setErr(String(e));
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const qlc = term.trim().toLowerCase();
  const groups: { schema: string; table: string; type: string; tableMatch: boolean; cols: string[] }[] = [];
  const idx = new Map<string, number>();
  for (const r of rows) {
    const key = r.schema + "\u0001" + r.table;
    let gi = idx.get(key);
    if (gi === undefined) {
      gi = groups.length;
      idx.set(key, gi);
      groups.push({
        schema: r.schema,
        table: r.table,
        type: r.type,
        tableMatch: r.table.toLowerCase().includes(qlc),
        cols: [],
      });
    }
    if (r.column && r.column.toLowerCase().includes(qlc)) groups[gi].cols.push(r.column);
  }

  const openTable = (schema: string, table: string) => {
    useStore.getState().loadTableData(connId, schema, table);
    useStore.getState().setBottomTab("table");
    onClose();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h2>🔎 {L("Search Objects", "Cari Objek")} — {conn?.name}</h2>
        <input
          ref={inputRef}
          className="os-input"
          placeholder={
            conn?.dbType === "mysql"
              ? L("table / column / view name (all databases)…", "nama tabel / kolom / view (semua database)…")
              : L("table / column / view name…", "nama tabel / kolom / view…")
          }
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}
        />
        {err && <div className="error">{err}</div>}
        <div className="os-results">
          {loading && <div className="muted small">{L("Searching…", "Mencari…")}</div>}
          {!loading && term.trim() && groups.length === 0 && !err && (
            <div className="muted small">{L("No matching objects found.", "Tidak ada yang cocok.")}</div>
          )}
          {groups.map((g) => (
            <div className="os-group" key={g.schema + "." + g.table}>
              <div className="os-table" onClick={() => openTable(g.schema, g.table)} title={L("Open table data", "Buka data tabel")}>
                <span className="os-ic">{g.type.toUpperCase().includes("VIEW") ? "👁" : "▦"}</span>
                <b>{g.table}</b>
                <span className="muted small"> {g.schema}</span>
                {g.tableMatch && <span className="os-badge">{L("name match", "nama cocok")}</span>}
              </div>
              {g.cols.length > 0 && (
                <div className="os-cols">
                  {g.cols.map((c) => (
                    <span
                      key={c}
                      className="os-col"
                      title={L("Click to insert column name into editor", "Klik: sisipkan nama kolom ke editor")}
                      onClick={() => insertAtCursor(c + " ")}
                    >
                      {c}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="modal-actions">
          <span className="muted small">{groups.length > 0 ? L(`${groups.length} object(s) found`, `${groups.length} objek ditemukan`) : ""}</span>
          <span className="spacer" />
          <button onClick={onClose}>{L("Close", "Tutup")}</button>
        </div>
      </div>
    </div>
  );
}
