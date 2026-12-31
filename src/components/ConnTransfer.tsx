import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import { SavedConnection, useStore } from "../store";
import { useI18n } from "../i18n";

interface SycsEntry {
  name: string;
  host: string;
  port: number;
  user: string;
  ssh: boolean;
  ssh_host: string;
  ssh_port: number;
  ssh_user: string;
}

type ImportStatus = "new" | "diff" | "same";

const normText = (v?: string | null) => (v ?? "").trim().toLowerCase();

function isSameSycsConn(entry: SycsEntry, saved: SavedConnection): boolean {
  if (saved.db_type !== "mysql") return false;
  const eName = normText(entry.name);
  const sName = normText(saved.name);
  if (sName !== eName && sName !== `${eName} (imported)`) return false;
  if (normText(saved.host) !== normText(entry.host)) return false;
  if (saved.port !== entry.port) return false;
  if ((saved.user ?? "").trim() !== entry.user.trim()) return false;

  const eHasSsh = Boolean(entry.ssh && entry.ssh_host.trim() !== "");
  const sHasSsh = Boolean(saved.ssh && saved.ssh.host.trim() !== "");
  if (eHasSsh !== sHasSsh) return false;
  if (eHasSsh && saved.ssh) {
    if (normText(saved.ssh.host) !== normText(entry.ssh_host)) return false;
    if ((saved.ssh.port || 22) !== (entry.ssh_port || 22)) return false;
    if ((saved.ssh.user ?? "").trim() !== entry.ssh_user.trim()) return false;
  }
  return true;
}

function getSycsStatus(entry: SycsEntry, savedList: SavedConnection[]): ImportStatus {
  if (savedList.some((c) => isSameSycsConn(entry, c))) return "same";
  const eName = normText(entry.name);
  if (savedList.some((c) => normText(c.name) === eName)) return "diff";
  return "new";
}

/** Dialog Import/Export koneksi — kompatibel file .sycs SQLyog, checklist per koneksi. */
export default function ConnTransfer({ mode, onClose }: { mode: "import" | "export"; onClose: () => void }) {
  const { L } = useI18n();
  const savedList = useStore((s) => s.savedList);
  const loadSaved = useStore((s) => s.loadSaved);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<SycsEntry[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void loadSaved();
  }, [loadSaved]);

  const statuses = useMemo<ImportStatus[]>(
    () => (entries ? entries.map((e) => getSycsStatus(e, savedList)) : []),
    [entries, savedList]
  );

  const importableIndexes = useMemo(
    () => statuses.reduce<number[]>((acc, st, i) => (st !== "same" ? [...acc, i] : acc), []),
    [statuses]
  );

  // Hapus centang otomatis untuk koneksi yang sudah sama dengan daftar tersimpan
  useEffect(() => {
    if (!entries) return;
    setChecked((prev) => {
      const next = new Set<number>();
      for (const i of prev) {
        if (statuses[i] && statuses[i] !== "same") next.add(i);
      }
      return next.size === prev.size ? prev : next;
    });
  }, [entries, statuses]);

  const effectiveChecked = useMemo(
    () => [...checked].filter((i) => statuses[i] && statuses[i] !== "same"),
    [checked, statuses]
  );

  const pickFile = async () => {
    const sel = await open({
      filters: [{ name: L("SQLyog Connections", "Koneksi SQLyog"), extensions: ["sycs", "ini"] }],
    });
    if (!sel || typeof sel !== "string") return;
    setPath(sel);
    setMsg(null);
    try {
      const list = await invoke<SycsEntry[]>("sycs_parse", { path: sel });
      const latestSaved = useStore.getState().savedList;
      setEntries(list);
      setChecked(
        new Set(
          list
            .map((e, i) => (getSycsStatus(e, latestSaved) !== "same" ? i : -1))
            .filter((i) => i >= 0)
        )
      );
      setErr(null);
    } catch (e: any) {
      setEntries(null);
      setErr(String(e));
    }
  };

  const toggle = (i: number) => {
    if (statuses[i] === "same") return;
    setChecked((s) => {
      const n = new Set(s);
      if (n.has(i)) n.delete(i);
      else n.add(i);
      return n;
    });
  };

  const allImportableChecked =
    importableIndexes.length > 0 && effectiveChecked.length === importableIndexes.length;

  const toggleAll = () =>
    setChecked(allImportableChecked ? new Set() : new Set(importableIndexes));

  const doImport = async () => {
    if (effectiveChecked.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      const n = await invoke<number>("sycs_import", { path, indexes: effectiveChecked });
      await loadSaved();
      setMsg(L(`✔ ${n} connection(s) imported`, `✔ ${n} koneksi berhasil diimport`));
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickExport = async () => {
    const target = await save({
      defaultPath: "opensyog_connections.sycs",
      filters: [{ name: L("SQLyog/OpenSyog Connections", "Koneksi SQLyog/OpenSyog"), extensions: ["sycs"] }],
    });
    if (!target) return;
    setBusy(true);
    setErr(null);
    try {
      const ids = savedList.filter((c) => checkedIds.has(c.id)).map((c) => c.id);
      const n = await invoke<number>("sycs_export", { ids, path: target });
      setMsg(L(`✔ ${n} connection(s) exported to ${target}`, `✔ ${n} koneksi diexport ke ${target}`));
    } catch (e: any) {
      setErr(String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleSaved = (id: string) =>
    setCheckedIds((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const allSavedChecked = savedList.length > 0 && checkedIds.size === savedList.length;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal conn-transfer" onClick={(e) => e.stopPropagation()}>
        <h2>{mode === "import" ? L("Import Connections from SQLyog (.sycs)", "Impor Koneksi dari SQLyog (.sycs)") : L("Export Connections to .sycs File", "Ekspor Koneksi ke File .sycs")}</h2>

        {mode === "import" ? (
          <>
            <div className="row">
              <button className="primary" onClick={pickFile}>{L("Select .sycs file…", "Pilih file .sycs…")}</button>
              <span className="muted ellipsis">{path}</span>
            </div>
            {entries && entries.length > 0 && (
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
                      ? L(`All connections already match (${entries.length})`, `Semua koneksi sudah sama (${entries.length})`)
                      : importableIndexes.length === entries.length
                        ? `${L("Select all", "Pilih semua")} (${entries.length})`
                        : L(
                            `Select all new/different (${importableIndexes.length} of ${entries.length})`,
                            `Pilih semua yang berbeda (${importableIndexes.length} dari ${entries.length})`
                          )}
                  </label>
                </div>
                <div className="ct-list">
                  {entries.map((e, i) => {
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
                        <span className="muted">{e.user}@{e.host}:{e.port}{e.ssh ? ` · SSH ${e.ssh_user}@${e.ssh_host}` : ""}</span>
                        {isSame && <span className="ct-badge ct-badge-same">{L("Already exists", "Sudah ada")}</span>}
                        {st === "diff" && <span className="ct-badge ct-badge-diff">{L("Different", "Berbeda")}</span>}
                      </label>
                    );
                  })}
                </div>
              </>
            )}
            {entries && entries.length === 0 && <div className="muted">{L("No connections found in this file.", "Tidak ada koneksi di file ini.")}</div>}
          </>
        ) : (
          <>
            <div className="row ct-head">
              <label className="check">
                <input
                  type="checkbox"
                  checked={allSavedChecked}
                  onChange={() => setCheckedIds(allSavedChecked ? new Set() : new Set(savedList.map((c) => c.id)))}
                />
                {L("Select all", "Pilih semua")} ({savedList.length})
              </label>
            </div>
            <div className="ct-list">
              {savedList.length === 0 && <div className="muted">{L("No saved connections yet.", "Belum ada koneksi tersimpan.")}</div>}
              {savedList.map((c) => (
                <label key={c.id} className="check ct-item">
                  <input
                    type="checkbox"
                    checked={checkedIds.has(c.id)}
                    onChange={() => toggleSaved(c.id)}
                  />
                  <span className="ct-name">{c.name}</span>
                  <span className="muted">{c.user}@{c.host}:{c.port}{c.ssh ? ` · SSH ${c.ssh.user}@${c.ssh.host}` : ""}</span>
                </label>
              ))}
            </div>
          </>
        )}

        {err && <div className="error">{err}</div>}
        {msg && <div className="ok-box">{msg}</div>}

        <div className="modal-actions">
          <button onClick={onClose}>{L("Close", "Tutup")}</button>
          {mode === "import" ? (
            <button className="primary" disabled={busy || effectiveChecked.length === 0 || !path} onClick={doImport}>
              {busy ? L("Importing…", "Mengimpor…") : L(`Import ${effectiveChecked.length} connection(s)`, `Impor ${effectiveChecked.length} koneksi`)}
            </button>
          ) : (
            <button className="primary" disabled={busy || checkedIds.size === 0} onClick={pickExport}>
              {busy ? L("Exporting…", "Mengekspor…") : L(`Export ${checkedIds.size} connection(s)…`, `Ekspor ${checkedIds.size} koneksi…`)}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
