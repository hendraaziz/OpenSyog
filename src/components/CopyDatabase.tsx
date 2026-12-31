import { useEffect, useState } from "react";
import { useStore } from "../store";
import { listen } from "@tauri-apps/api/event";
import { useI18n } from "../i18n";

export default function CopyDatabase() {
  const { L } = useI18n();
  const copyDialog = useStore((s) => s.copyDialog);
  const connections = useStore((s) => s.connections);
  const srcConn = connections.find((c) => c.id === copyDialog?.connId);
  const tables = srcConn?.objects?.tables ?? [];

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [targetId, setTargetId] = useState("");
  const [targetDb, setTargetDb] = useState("");
  const [structureOnly, setStructureOnly] = useState(false);
  const [dropIfExists, setDropIfExists] = useState(true);
  const [busy, setBusy] = useState(false);
  const [summary, setSummary] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ index: number; total: number; table: string; rows: number } | null>(null);

  useEffect(() => {
    if (!copyDialog) return;
    const t = srcConn?.objects?.tables ?? [];
    setSelected(new Set(copyDialog.preTable ? [copyDialog.preTable] : t));
    setTargetId(copyDialog.connId);
    setSummary(null);
    const dbs = connections.find((c) => c.id === copyDialog.connId)?.databases ?? [];
    setTargetDb(dbs.find((d) => d !== copyDialog.db) ?? dbs[0] ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copyDialog?.connId, copyDialog?.db, copyDialog?.preTable]);

  if (!copyDialog) return null;

  const targetConn = connections.find((c) => c.id === targetId);
  const targetDbs = targetConn?.databases ?? [];
  const allChecked = tables.length > 0 && selected.size === tables.length;
  const sameTarget = targetId === copyDialog.connId && targetDb === copyDialog.db;

  const toggle = (t: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(t)) n.delete(t); else n.add(t);
      return n;
    });

  const onTargetConn = (id: string) => {
    setTargetId(id);
    const dbs = connections.find((c) => c.id === id)?.databases ?? [];
    setTargetDb(dbs.find((d) => !(id === copyDialog.connId && d === copyDialog.db)) ?? dbs[0] ?? "");
  };

  const doCopy = async () => {
    if (!targetDb || selected.size === 0 || sameTarget) return;
    setBusy(true);
    setSummary(null);
    setProgress(null);
    const un = await listen<{ phase: string; index: number; total: number; table: string; rows: number }>(
      "copy-progress",
      (e) => setProgress({ index: e.payload.index, total: e.payload.total, table: e.payload.table, rows: e.payload.rows })
    );
    try {
      const msg = await useStore.getState().copyTables({
        sourceId: copyDialog.connId,
        sourceDb: copyDialog.db,
        tables: [...selected],
        targetId,
        targetDb,
        structureOnly,
        dropIfExists,
      });
      setSummary(msg);
      useStore.setState({ statusMessage: msg });
      useStore.getState().refreshConn(targetId);
    } catch (e: any) {
      setSummary(L(`Failed: ${e}`, `Gagal: ${e}`));
    } finally {
      un();
      setProgress(null);
    }
    setBusy(false);
  };

  return (
    <div className="modal-backdrop" onClick={() => useStore.getState().closeCopyDialog()}>
      <div className="modal copy-db" onClick={(e) => e.stopPropagation()}>
        <h2>{L("Copy Database / Table", "Salin Database / Tabel")}</h2>
        <p className="hint">{L("Copy objects (structure and/or data) to another database on the same or different host.", "Salin objek (struktur dan/atau data) ke database lain, pada koneksi yang sama maupun host/koneksi berbeda.")}</p>
        <div className="copy-grid">
          <div className="copy-src">
            <div className="copy-label">Source</div>
            <div className="muted small">{srcConn?.name} — {copyDialog.db}</div>
            <div className="copy-tree">
              <label className="copy-tree-head">
                <input
                  type="checkbox"
                  checked={allChecked}
                  onChange={() => setSelected(allChecked ? new Set() : new Set(tables))}
                />{" "}
                Tables ({tables.length})
              </label>
              <div className="copy-tree-list">
                {tables.map((t) => (
                  <label key={t} className="copy-tree-item">
                    <input type="checkbox" checked={selected.has(t)} onChange={() => toggle(t)} /> {t}
                  </label>
                ))}
                {tables.length === 0 && <div className="muted small">{L("No tables in this database.", "Tidak ada tabel di database ini.")}</div>}
              </div>
            </div>
          </div>
          <div className="copy-target">
            <div className="copy-label">Target</div>
            <label className="copy-field">
              Connection
              <select value={targetId} onChange={(e) => onTargetConn(e.target.value)}>
                {connections.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="copy-field">
              Database
              <select value={targetDb} onChange={(e) => setTargetDb(e.target.value)}>
                <option value="" disabled>{L("— select database —", "— pilih database —")}</option>
                {targetDbs.map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
            </label>
            <div className="copy-opts">
              <label><input type="radio" checked={!structureOnly} onChange={() => setStructureOnly(false)} /> {L("Structure and data", "Struktur dan data")}</label>
              <label><input type="radio" checked={structureOnly} onChange={() => setStructureOnly(true)} /> {L("Structure only", "Struktur saja")}</label>
            </div>
            <div className="copy-opts">
              <label><input type="checkbox" checked={dropIfExists} onChange={(e) => setDropIfExists(e.target.checked)} /> {L("Drop if exists in target", "Hapus (DROP) jika sudah ada di target")}</label>
            </div>
            {sameTarget && <div className="hint" style={{ color: "#c0392b" }}>{L("Target is the same as source — choose another database or connection.", "Target sama dengan sumber — pilih database atau koneksi lain.")}</div>}
          </div>
        </div>
        {busy && progress && (
          <div className="copy-progress">
            <div className="copy-progress-txt">
              {L(`Copying ${progress.index}/${progress.total}: ${progress.table} — ${progress.rows} rows`, `Menyalin ${progress.index}/${progress.total}: ${progress.table} — ${progress.rows} baris`)}
            </div>
            <div className="copy-bar">
              <div
                className="copy-bar-fill"
                style={{ width: `${Math.round((progress.index / Math.max(1, progress.total)) * 100)}%` }}
              />
            </div>
          </div>
        )}
        {summary && <pre className="copy-summary">{summary}</pre>}
        <div className="modal-actions">
          <button onClick={() => useStore.getState().closeCopyDialog()}>{L("Close", "Tutup")}</button>
          <button className="primary" disabled={busy || selected.size === 0 || !targetDb || sameTarget} onClick={doCopy}>
            {busy ? L("Copying…", "Menyalin…") : `${L("Copy", "Salin")} (${selected.size})`}
          </button>
        </div>
      </div>
    </div>
  );
}
