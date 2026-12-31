import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore } from "../store";
import { getRunSql, insertAtCursor } from "../editorBridge";
import { useI18n } from "../i18n";

type Provider = "openai" | "claude" | "gemini" | "custom";
const DEFAULT_MODEL: Record<Provider, string> = {
  openai: "gpt-4o-mini",
  claude: "claude-3-5-sonnet-latest",
  gemini: "gemini-1.5-flash",
  custom: "",
};
const LABEL: Record<Provider, string> = {
  openai: "OpenAI",
  claude: "Claude (Anthropic)",
  gemini: "Google Gemini",
  custom: "Custom (OpenAI-compatible)",
};

interface Settings { provider: Provider; baseUrl: string; models: Partial<Record<Provider, string>>; }
function loadSettings(): Settings {
  try {
    const v = JSON.parse(localStorage.getItem("opensyog.ai") || "{}");
    return { provider: v.provider ?? "openai", baseUrl: v.baseUrl ?? "", models: v.models ?? {} };
  } catch { return { provider: "openai", baseUrl: "", models: {} }; }
}
function saveSettings(s: Settings) { try { localStorage.setItem("opensyog.ai", JSON.stringify(s)); } catch { /* ignore */ } }

function dialectOf(dbType?: string) {
  return dbType === "postgres" ? "PostgreSQL" : dbType === "sqlite" ? "SQLite" : "MySQL";
}
function stripFences(t: string) {
  const m = t.match(/```(?:sql)?\s*([\s\S]*?)```/i);
  return (m ? m[1] : t).trim();
}

export default function AiAssistant({
  connId,
  onClose,
  docked = false,
  onToggleDock,
  width,
}: {
  connId: string | null;
  onClose: () => void;
  docked?: boolean;
  onToggleDock?: () => void;
  width?: number;
}) {
  const { L, lang } = useI18n();
  const conn = useStore((s) => s.connections.find((c) => c.id === connId));
  const [st, setSt] = useState<Settings>(loadSettings);
  const provider = st.provider;
  const model = st.models[provider] ?? DEFAULT_MODEL[provider];
  const [apiKey, setApiKey] = useState("");
  const [hasKey, setHasKey] = useState(false);
  const [nl, setNl] = useState("");
  const [out, setOut] = useState("");
  const [outKind, setOutKind] = useState<"sql" | "text">("sql");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  useEffect(() => { saveSettings(st); }, [st]);
  useEffect(() => {
    invoke<boolean>("has_ai_key", { provider }).then(setHasKey).catch(() => setHasKey(false));
    setApiKey("");
  }, [provider]);

  const setProvider = (p: Provider) => setSt((s) => ({ ...s, provider: p }));
  const setModel = (m: string) => setSt((s) => ({ ...s, models: { ...s.models, [provider]: m } }));
  const setBaseUrl = (u: string) => setSt((s) => ({ ...s, baseUrl: u }));

  const saveKey = async () => {
    try { await invoke("store_ai_key", { provider, key: apiKey }); setHasKey(apiKey.trim().length > 0); setApiKey(""); setErr(null); }
    catch (e: any) { setErr(String(e)); }
  };

  const testModel = async () => {
    setTesting(true); setTestMsg(null); setErr(null);
    try {
      // bila ada key baru diketik, simpan dulu agar yang diuji = yang akan dipakai
      if (apiKey.trim()) { await invoke("store_ai_key", { provider, key: apiKey }); setHasKey(true); setApiKey(""); }
      const r = await invoke<string>("ai_sql", {
        req: { provider, model, baseUrl: provider === "custom" ? st.baseUrl : null, system: "Connection test.", prompt: "Reply with exactly: OK" },
      });
      const sample = (r || "").trim().slice(0, 40);
      setTestMsg(L(`✔ Valid — provider responded${sample ? ` ("${sample}")` : ""}`, `✔ Valid — provider merespons${sample ? ` ("${sample}")` : ""}`));
    } catch (e: any) {
      setTestMsg(null);
      setErr(L("Test failed: ", "Tes gagal: ") + String(e));
    } finally {
      setTesting(false);
    }
  };

  const schemaText = () => {
    const schema = conn?.schema;
    if (!schema) return "";
    const lines: string[] = [];
    for (const t of schema) {
      const cols = t.columns
        .map((c) => `${c.name} ${c.data_type}${c.key === "PRI" ? " PK" : ""}`)
        .join(", ");
      lines.push(`${t.table}(${cols})`);
      if (lines.join("\n").length > 12000) break;
    }
    return lines.join("\n");
  };

  const call = async (system: string, prompt: string): Promise<string | null> => {
    setBusy(true); setErr(null);
    try {
      const res = await invoke<string>("ai_sql", {
        req: { provider, model, baseUrl: provider === "custom" ? st.baseUrl : null, system, prompt },
      });
      return res;
    } catch (e: any) { setErr(String(e)); return null; }
    finally { setBusy(false); }
  };

  const dia = dialectOf(conn?.dbType);

  const doGenerate = async () => {
    if (!nl.trim()) return;
    const sys = `You are an expert ${dia} SQL assistant. Given a database schema and a user request, output ONE valid ${dia} query. Return ONLY the SQL without explanation or markdown code fences.`;
    const r = await call(sys, `Schema:\n${schemaText()}\n\nRequest: ${nl.trim()}`);
    if (r != null) { setOut(stripFences(r)); setOutKind("sql"); }
  };
  const doExplain = async () => {
    const sql = (getRunSql() ?? "").trim();
    if (!sql) { setErr(L("No SQL statement in editor to explain.", "Tidak ada statement di editor untuk dijelaskan.")); return; }
    const sys = lang === "id"
      ? `Anda asisten SQL ahli untuk ${dia}. Jelaskan SQL berikut langkah demi langkah secara ringkas dalam bahasa Indonesia.`
      : `You are an expert ${dia} SQL assistant. Explain the following SQL concisely step by step in English.`;
    const r = await call(sys, `SQL:\n${sql}`);
    if (r != null) { setOut(r.trim()); setOutKind("text"); }
  };
  const doFix = async () => {
    const sql = (getRunSql() ?? "").trim();
    const error = useStore.getState().queryError ?? "";
    if (!sql) { setErr(L("No SQL statement in editor to fix.", "Tidak ada statement di editor untuk diperbaiki.")); return; }
    const sys = `You are an expert ${dia} SQL assistant. The SQL produced an error. Return ONLY the fixed SQL without explanation or markdown fences.`;
    const r = await call(sys, `Schema:\n${schemaText()}\n\nSQL:\n${sql}\n\nError: ${error || "(unknown — check syntax & object names)"}`);
    if (r != null) { setOut(stripFences(r)); setOutKind("sql"); }
  };

  const content = (
    <>
      <div className="ai-head">
        <h2>🤖 {L("SQL AI Assistant", "Asisten AI SQL")} {conn ? `— ${dia}` : ""}</h2>
        <div className="ai-head-acts">
          {onToggleDock && (
            <button
              type="button"
              className="ai-icon-btn"
              title={
                docked
                  ? L("Detach into floating window", "Copot ke jendela mengambang")
                  : L("Dock to right sidebar", "Tempel ke sidebar kanan")
              }
              onClick={onToggleDock}
            >
              {docked ? "⬈" : "⬋"}
            </button>
          )}
          <button
            type="button"
            className="ai-icon-btn"
            title={L("Close", "Tutup")}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      <div className="ai-body">
        <div className="row ai-row">
          <label className="ai-provider">
            Provider
            <select value={provider} onChange={(e) => setProvider(e.target.value as Provider)}>
              {(Object.keys(LABEL) as Provider[]).map((p) => (
                <option key={p} value={p}>{LABEL[p]}</option>
              ))}
            </select>
          </label>
          <button className="ai-gear" title={L("Provider & API key settings", "Pengaturan provider & API key")} onClick={() => setShowSettings((v) => !v)}>
            ⚙ {hasKey || provider === "custom" ? "" : L("set API key", "atur API key")}
          </button>
        </div>

        {showSettings && (
          <div className="ai-settings">
            <label>Model<input value={model} onChange={(e) => setModel(e.target.value)} placeholder={DEFAULT_MODEL[provider] || L("model name", "nama model")} /></label>
            {provider === "custom" && (
              <label>Base URL<input value={st.baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://host/v1 (e.g. Ollama: http://localhost:11434/v1)" /></label>
            )}
            <label>
              API key {hasKey && <span className="muted small">({L("saved", "tersimpan")})</span>}
              <span className="row nowrap">
                <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={hasKey ? L("••••• (replace)", "••••• (ganti)") : L("paste API key", "tempel API key")} />
                <button onClick={saveKey} disabled={!apiKey.trim()}>{L("Save key", "Simpan kunci")}</button>
              </span>
            </label>
            <p className="hint">{L("Only your database schema (table/column names & types) is sent — never row data. API keys are stored in the OS keyring. For local Ollama, choose Custom; API key can be blank.", "Hanya skema (nama tabel/kolom/tipe) yang dikirim ke provider — tidak ada data baris. API key disimpan di OS keyring. Untuk Ollama/lokal, pilih Custom; API key boleh kosong.")}</p>
            <div className="row nowrap ai-test">
              <button onClick={testModel} disabled={testing}>{testing ? L("Testing…", "Menguji…") : L("Test model & API key", "Tes model & API key")}</button>
              {testMsg && <span className="ok-inline">{testMsg}</span>}
            </div>
          </div>
        )}

        <label className="ai-nl">
          {L("Request (natural language → SQL)", "Permintaan (bahasa natural → SQL)")}
          <textarea rows={3} value={nl} onChange={(e) => setNl(e.target.value)} placeholder={L("e.g. show top 10 customers by total orders this month", "mis. tampilkan 10 pelanggan dengan total order terbesar bulan ini")} />
        </label>

        <div className="ai-actions">
          <button className="primary" disabled={busy || !nl.trim()} onClick={doGenerate}>✨ Generate SQL</button>
          <button disabled={busy} onClick={doExplain}>🔎 {L("Explain (editor statement)", "Explain (statement editor)")}</button>
          <button disabled={busy} onClick={doFix}>🛠 {L("Fix error (editor statement)", "Fix error (statement editor)")}</button>
          {busy && <span className="muted small">{L("processing…", "memproses…")}</span>}
        </div>

        {err && <div className="error">{err}</div>}

        {out && (
          <div className="ai-out">
            <pre>{out}</pre>
            <div className="modal-actions">
              <button onClick={() => navigator.clipboard.writeText(out)}>{L("Copy", "Salin")}</button>
              {outKind === "sql" && (
                <button
                  className="primary"
                  onClick={() => {
                    insertAtCursor(out + "\n");
                    if (!docked) onClose();
                  }}
                >
                  {L("Insert into editor", "Sisipkan ke editor")}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </>
  );

  if (docked) {
    return (
      <aside className="ai-sidebar" style={width ? { width } : undefined}>
        {content}
      </aside>
    );
  }

  return (
    <div className="modal-backdrop">
      <div className="modal wide ai-modal-detached" onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
}
