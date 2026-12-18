import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { useStore, SavedConnection } from "../store";

type Parsed = { name: string; db_type: string; host: string; port: number; database: string | null; user: string };

function mapProvider(p: string): string | null {
  const s = p.toLowerCase();
  if (s.includes("mariadb") || s.includes("mysql")) return "mysql";
  if (s.includes("postgre")) return "postgres";
  if (s.includes("sqlite")) return "sqlite";
  return null;
}

/** Import koneksi dari file data-sources.json DBeaver. Password tidak diimpor
 *  (DBeaver menyimpannya terenkripsi terpisah) — diisi ulang saat connect. */
export default function ImportDBeaver({ onClose }: { onClose: () => void }) {
  const loadSaved = useStore((s) => s.loadSaved);
  const [path, setPath] = useState("");
  const [items, setItems] = useState<Parsed[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    const sel = await open({ filters: [{ name: "DBeaver data-sources", extensions: ["json"] }] });
    if (!sel || typeof sel !== "string") return;
    setPath(sel);
    setErr(null);
    setMsg(null);
    try {
      const txt = await readTextFile(sel);
      const data = JSON.parse(txt);
      const conns = data.connections || {};
      const out: Parsed[] = [];
      let skip = 0;
      for (const id of Object.keys(conns)) {
        const c = conns[id] || {};
        const dbt = mapProvider(String(c.provider || c.driver || ""));
        if (!dbt) { skip++; continue; }
        const cfg = c.configuration || c;
        let database: string | null = cfg.database ?? null;
        let host = cfg.host ?? "";
        let port = parseInt(cfg.port) || (dbt === "postgres" ? 5432 : 3306);
        if (dbt === "sqlite") {
          let fp = cfg.database || "";
          const url = String(cfg.url || "");
          if (!fp && url.startsWith("jdbc:sqlite:")) fp = url.slice("jdbc:sqlite:".length);
          database = fp || null;
          host = "";
          port = 0;
        }
        out.push({
          name: c.name || id,
          db_type: dbt,
          host,
          port,
          database,
          user: cfg.user || cfg.username || "",
        });
      }
      setItems(out);
      setSkipped(skip);
      setChecked(new Set(out.map((_, i) => i)));
    } catch (e: any) {
      setItems(null);
      setErr("Gagal membaca data-sources.json: " + String(e));
    }
  };

  const toggle = (i: number) =>
    setChecked((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  const toggleAll = () =>
    setChecked((s) => (items && s.size === items.length ? new Set() : new Set(items?.map((_, i) => i))));

  const doImport = async () => {
    if (!items) return;
    setBusy(true);
    setErr(null);
    try {
      let n = 0;
      for (let i = 0; i < items.length; i++) {
        if (!checked.has(i)) continue;
        const it = items[i];
        const conn: SavedConnection = {
          id: crypto.randomUUID(),
          name: it.name,
          db_type: it.db_type,
          host: it.host,
          port: it.port,
          user: it.user,
          database: it.database,
          ssl: false,
          save_password: true,
          ssh: null,
          color: null,
        };
        await useStore.getState().saveConn(conn); // tanpa password
        n++;
      }
      await loadSaved();
      setMsg(`✔ ${n} koneksi diimport (password diisi ulang saat connect). ${skipped ? skipped + " dilewati (driver tak didukung)." : ""}`);
      setItems(null);
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal conn-transfer" onClick={(e) => e.stopPropagation()}>
        <h2>Import Koneksi dari DBeaver</h2>
        <p className="hint">
          Pilih file <b>data-sources.json</b> dari workspace DBeaver (mis. <code>General/.dbeaver/data-sources.json</code>).
          Hanya MySQL/MariaDB, PostgreSQL, dan SQLite yang didukung. Password tidak diimpor — isi ulang saat connect, lalu bisa disimpan.
        </p>
        <div className="row">
          <button className="primary" onClick={pick}>Pilih data-sources.json…</button>
          <span className="muted ellipsis">{path}</span>
        </div>
        {items && items.length > 0 && (
          <>
            <div className="row ct-head">
              <label className="check">
                <input type="checkbox" checked={checked.size === items.length} onChange={toggleAll} />
                Pilih semua ({items.length})
              </label>
              {skipped > 0 && <span className="muted small">{skipped} dilewati (tak didukung)</span>}
            </div>
            <div className="ct-list">
              {items.map((e, i) => (
                <label key={i} className="check ct-item">
                  <input type="checkbox" checked={checked.has(i)} onChange={() => toggle(i)} />
                  <span className="ct-name">{e.name}</span>
                  <span className="muted">
                    {e.db_type}
                    {e.db_type === "sqlite"
                      ? ` · ${e.database ?? ""}`
                      : ` · ${e.user ? e.user + "@" : ""}${e.host}:${e.port}${e.database ? "/" + e.database : ""}`}
                  </span>
                </label>
              ))}
            </div>
          </>
        )}
        {items && items.length === 0 && (
          <div className="muted">Tidak ada koneksi yang didukung di file ini.{skipped ? ` (${skipped} dilewati)` : ""}</div>
        )}
        {err && <div className="error">{err}</div>}
        {msg && <div className="ok-box">{msg}</div>}
        <div className="modal-actions">
          <button onClick={onClose}>Tutup</button>
          <button className="primary" disabled={busy || checked.size === 0} onClick={doImport}>
            {busy ? "Mengimport…" : `Import ${checked.size} koneksi`}
          </button>
        </div>
      </div>
    </div>
  );
}
