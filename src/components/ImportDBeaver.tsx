import { useEffect, useMemo, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { readTextFile } from "@tauri-apps/plugin-fs";
import { useStore, SavedConnection } from "../store";
import { useI18n } from "../i18n";

type Parsed = { name: string; db_type: string; host: string; port: number; database: string | null; user: string };
type ImportStatus = "new" | "diff" | "same";

const normText = (v?: string | null) => (v ?? "").trim().toLowerCase();

function isSameDbeaverConn(entry: Parsed, saved: SavedConnection): boolean {
  if (saved.db_type !== entry.db_type) return false;
  const eName = normText(entry.name);
  const sName = normText(saved.name);
  if (sName !== eName && sName !== `${eName} (imported)`) return false;
  if (entry.db_type === "sqlite") {
    return (saved.database ?? "").trim() === (entry.database ?? "").trim();
  }
  if (normText(saved.host) !== normText(entry.host)) return false;
  if (saved.port !== entry.port) return false;
  if ((saved.user ?? "").trim() !== entry.user.trim()) return false;
  if ((saved.database ?? "").trim() !== (entry.database ?? "").trim()) return false;
  if (saved.ssh && saved.ssh.host.trim() !== "") return false;
  return true;
}

function getDbeaverStatus(entry: Parsed, savedList: SavedConnection[]): ImportStatus {
  if (savedList.some((c) => isSameDbeaverConn(entry, c))) return "same";
  const eName = normText(entry.name);
  if (savedList.some((c) => normText(c.name) === eName)) return "diff";
  return "new";
}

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
  const { L } = useI18n();
  const savedList = useStore((s) => s.savedList);
  const loadSaved = useStore((s) => s.loadSaved);
  const [path, setPath] = useState("");
  const [items, setItems] = useState<Parsed[] | null>(null);
  const [skipped, setSkipped] = useState(0);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const statuses = useMemo<ImportStatus[]>(
    () => (items ? items.map((e) => getDbeaverStatus(e, savedList)) : []),
    [items, savedList]
  );

  const importableIndexes = useMemo(
    () => statuses.reduce<number[]>((acc, st, i) => (st !== "same" ? [...acc, i] : acc), []),
    [statuses]
  );

  useEffect(() => {
    if (!items) return;
    setChecked((prev) => {
      const next = new Set<number>();
      for (const i of prev) {
        if (statuses[i] && statuses[i] !== "same") next.add(i);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [items, statuses]);

  const effectiveChecked = useMemo(
    () => [...checked].filter((i) => statuses[i] && statuses[i] !== "same"),
    [checked, statuses]
  );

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
      const latestSaved = useStore.getState().savedList;
      setItems(out);
      setSkipped(skip);
      setChecked(
        new Set(
          out
            .map((e, i) => (getDbeaverStatus(e, latestSaved) !== "same" ? i : -1))
            .filter((i) => i >= 0)
        )
      );
    } catch (e: any) {
      setItems(null);
      setErr(L("Failed to read data-sources.json: ", "Gagal membaca data-sources.json: ") + String(e));
    }
  };

  const toggle = (i: number) => {
    if (statuses[i] === "same") return;
    setChecked((s) => { const n = new Set(s); n.has(i) ? n.delete(i) : n.add(i); return n; });
  };

  const allImportableChecked =
    importableIndexes.length > 0 && effectiveChecked.length === importableIndexes.length;

  const toggleAll = () =>
    setChecked(allImportableChecked ? new Set() : new Set(importableIndexes));

  const doImport = async () => {
    if (!items || effectiveChecked.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      let n = 0;
      for (const i of effectiveChecked) {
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
      setMsg(
        L(
          `✔ ${n} connection(s) imported (enter password when connecting).${skipped ? ` ${skipped} skipped (unsupported driver).` : ""}`,
          `✔ ${n} koneksi diimport (password diisi ulang saat connect).${skipped ? ` ${skipped} dilewati (driver tak didukung).` : ""}`
        )
      );
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal conn-transfer" onClick={(e) => e.stopPropagation()}>
        <h2>{L("Import Connections from DBeaver", "Impor Koneksi dari DBeaver")}</h2>
        <p className="hint">
          {L(
            "Select data-sources.json from your DBeaver workspace (e.g. General/.dbeaver/data-sources.json). MySQL/MariaDB, PostgreSQL, and SQLite are supported. Passwords are not imported.",
            "Pilih file data-sources.json dari workspace DBeaver (mis. General/.dbeaver/data-sources.json). Hanya MySQL/MariaDB, PostgreSQL, dan SQLite yang didukung. Password tidak diimpor."
          )}
        </p>
        <div className="row">
          <button className="primary" onClick={pick}>{L("Select data-sources.json…", "Pilih data-sources.json…")}</button>
          <span className="muted ellipsis">{path}</span>
        </div>
        {items && items.length > 0 && (
          <>
            <div className="row ct-head">
              <label className={`check${importableIndexes.length === 0 ? " muted" : ""}`}>
                <input
                  type="checkbox"
                  disabled={importableIndexes.length === 0}
                  checked={allImportableChecked}
                  onChange={toggleAll}
                />
                {importableIndexes.length === 0
                  ? L(`All connections already match (${items.length})`, `Semua koneksi sudah sama (${items.length})`)
                  : importableIndexes.length === items.length
                    ? `${L("Select all", "Pilih semua")} (${items.length})`
                    : L(
                        `Select all new/different (${importableIndexes.length} of ${items.length})`,
                        `Pilih semua yang berbeda (${importableIndexes.length} dari ${items.length})`
                      )}
              </label>
              {skipped > 0 && <span className="muted small">{L(`${skipped} skipped (unsupported)`, `${skipped} dilewati (tak didukung)`)}</span>}
            </div>
            <div className="ct-list">
              {items.map((e, i) => {
                const st = statuses[i] ?? "new";
                const isSame = st === "same";
                return (
                  <label key={i} className={`check ct-item${isSame ? " ct-item-disabled" : ""}`}>
                    <input
                      type="checkbox"
                      disabled={isSame}
                      checked={!isSame && checked.has(i)}
                      onChange={() => toggle(i)}
                    />
                    <span className="ct-name">{e.name}</span>
                    <span className="muted">
                      {e.db_type}
                      {e.db_type === "sqlite"
                        ? ` · ${e.database ?? ""}`
                        : ` · ${e.user ? e.user + "@" : ""}${e.host}:${e.port}${e.database ? "/" + e.database : ""}`}
                    </span>
                    {isSame && <span className="ct-badge ct-badge-same">{L("Already exists", "Sudah ada")}</span>}
                    {st === "diff" && <span className="ct-badge ct-badge-diff">{L("Different", "Berbeda")}</span>}
                  </label>
                );
              })}
            </div>
          </>
        )}
        {items && items.length === 0 && (
          <div className="muted">{L("No supported connections in this file.", "Tidak ada koneksi yang didukung di file ini.")}{skipped ? ` (${skipped} ${L("skipped", "dilewati")})` : ""}</div>
        )}
        {err && <div className="error">{err}</div>}
        {msg && <div className="ok-box">{msg}</div>}
        <div className="modal-actions">
          <button onClick={onClose}>{L("Close", "Tutup")}</button>
          <button className="primary" disabled={busy || effectiveChecked.length === 0} onClick={doImport}>
            {busy ? L("Importing…", "Mengimpor…") : L(`Import ${effectiveChecked.length} connection(s)`, `Impor ${effectiveChecked.length} koneksi`)}
          </button>
        </div>
      </div>
    </div>
  );
}
