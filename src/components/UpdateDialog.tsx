import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export interface UpdateInfo { version: string; current: string; notes: string; date?: string | null; }

export default function UpdateDialog({ info, onClose }: { info: UpdateInfo; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const install = async () => {
    setBusy(true);
    setErr(null);
    try {
      await invoke("install_update"); // aplikasi restart otomatis setelah terpasang
    } catch (e: any) {
      setErr(String(e));
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>🎉 Versi baru tersedia — {info.version}</h2>
        <p className="hint">Versi Anda saat ini: {info.current}</p>
        {info.notes && <pre className="update-notes">{info.notes}</pre>}
        {err && <div className="error">{err}</div>}
        <div className="modal-actions">
          <button disabled={busy} onClick={onClose}>Nanti</button>
          <button className="primary" disabled={busy} onClick={install}>
            {busy ? "Mengunduh & memasang…" : "Update sekarang"}
          </button>
        </div>
      </div>
    </div>
  );
}
