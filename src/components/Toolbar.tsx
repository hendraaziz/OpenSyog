import { useState, useEffect } from "react";
import { useStore } from "../store";
import { getRunSql, insertAtCursor, getAllSql, replaceAllSql } from "../editorBridge";

export default function Toolbar() {
  const connections = useStore((s) => s.connections);
  const activeConnId = useStore((s) => s.activeConnId);
  const activeTabId = useStore((s) => s.activeQueryTabId);
  const conn = connections.find((c) => c.id === activeConnId) ?? null;
  const canRun = Boolean(activeTabId && conn);
  const snippets = useStore((s) => s.snippets);
  const [showSnip, setShowSnip] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">(
    () => (localStorage.getItem("opensyog.theme") === "dark" ? "dark" : "light")
  );
  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try { localStorage.setItem("opensyog.theme", theme); } catch { /* ignore */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));

  const explain = () => {
    if (!activeTabId) return;
    const sql = (getRunSql() ?? "").trim().replace(/;+\s*$/, "");
    if (!sql) return;
    const prefix = conn?.dbType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ";
    useStore.getState().runQuery(activeTabId, prefix + sql);
  };

  const doFormat = async () => {
    const sql = getAllSql();
    if (!sql || !sql.trim()) return;
    try {
      // @ts-ignore dependency opsional (jalankan: npm i sql-formatter)
      const mod: any = await import("sql-formatter");
      const language =
        conn?.dbType === "postgres" ? "postgresql" : conn?.dbType === "sqlite" ? "sqlite" : "mysql";
      const out = mod.format(sql, { language, keywordCase: "upper" });
      replaceAllSql(out);
      useStore.setState({ statusMessage: "SQL diformat" });
    } catch (e) {
      useStore.setState({ statusMessage: `Format gagal: ${e}` });
    }
  };

  return (
    <>
    <div className="toolbar2">
      {conn ? (
        <>
          <span className="tb-conn">
            {conn.color ? <span className="conn-dot" style={{ background: conn.color }} /> : null}{conn.dbType === "mysql" ? "🐬" : conn.dbType === "postgres" ? "🐘" : "🪶"} {conn.name}
          </span>
          <select
            className="tb-db"
            value={conn.activeDatabase ?? ""}
            onChange={(e) => useStore.getState().selectDatabase(conn.id, e.target.value)}
            title="Database aktif"
          >
            <option value="" disabled>— pilih database —</option>
            {conn.databases.map((db) => (
              <option key={db} value={db}>{db}</option>
            ))}
          </select>
        </>
      ) : (
        <span className="tb-conn muted2">Belum ada koneksi aktif</span>
      )}

      <span className="tb-sep" />

      <div className="tb-group">
        <button
          className="tb-btn exec"
          title="Jalankan statement di posisi kursor / teks terseleksi (F9)"
          disabled={!canRun}
          onClick={() => activeTabId && useStore.getState().runQuery(activeTabId, getRunSql() ?? undefined)}
        >
          <span className="tb-ic">▶</span>
          <span className="tb-lb">Execute</span>
        </button>
        <button
          className="tb-btn"
          title="Jalankan semua statement di tab (hasil per tab)"
          disabled={!canRun}
          onClick={() => activeTabId && useStore.getState().runAllQueries(activeTabId)}
        >
          <span className="tb-ic">⏩</span>
          <span className="tb-lb">All</span>
        </button>
        <button
          className="tb-btn"
          title="Tampilkan rencana eksekusi (EXPLAIN) statement aktif"
          disabled={!canRun}
          onClick={explain}
        >
          <span className="tb-ic">🔬</span>
          <span className="tb-lb">Explain</span>
        </button>
        <button
          className="tb-btn"
          title="Format / rapikan SQL (seluruh editor)"
          disabled={!activeTabId}
          onClick={doFormat}
        >
          <span className="tb-ic">✨</span>
          <span className="tb-lb">Format</span>
        </button>
      </div>

      <span className="tb-sep" />

      <div className="tb-group">
        <button
          className="tb-btn"
          title="Tab query baru (Ctrl+T)"
          disabled={!conn}
          onClick={() => conn && useStore.getState().newQueryTab(conn.id)}
        >
          <span className="tb-ic">＋</span>
          <span className="tb-lb">Query</span>
        </button>
        <button
          className="tb-btn"
          title="Refresh object browser (F5)"
          disabled={!conn}
          onClick={() => conn && useStore.getState().refreshConn(conn.id)}
        >
          <span className="tb-ic">⟳</span>
          <span className="tb-lb">Refresh</span>
        </button>
        <button
          className="tb-btn"
          title="Koneksi baru"
          onClick={() => window.dispatchEvent(new CustomEvent("opensyog:new-connection"))}
        >
          <span className="tb-ic">🔌</span>
          <span className="tb-lb">New</span>
        </button>
        <button
          className="tb-btn"
          title="Snippet SQL tersimpan"
          onClick={() => setShowSnip(true)}
        >
          <span className="tb-ic">📑</span>
          <span className="tb-lb">Snippets</span>
        </button>
        <button
          className="tb-btn"
          title="Asisten AI SQL (generate / explain / fix)"
          onClick={() => window.dispatchEvent(new CustomEvent("opensyog:ai-assistant"))}
        >
          <span className="tb-ic">🤖</span>
          <span className="tb-lb">AI</span>
        </button>
      </div>

      <span className="spacer" />
      <button
        className="tb-btn theme-toggle"
        title={theme === "dark" ? "Beralih ke tema terang" : "Beralih ke tema gelap"}
        onClick={toggleTheme}
      >
        <span className="tb-ic">{theme === "dark" ? "☀️" : "🌙"}</span>
      </button>
      <span className="tb-info">
        {conn?.version ? <span className="tb-version">{conn.version}</span> : null}
      </span>
    </div>
    {showSnip && (
      <div className="modal-backdrop" onClick={() => setShowSnip(false)}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>📑 Snippet SQL</h2>
          <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
            <button
              onClick={async () => {
                const sql = (getRunSql() ?? "").trim();
                if (!sql) return;
                const name = await useStore.getState().askInput("Nama snippet:");
                if (name) useStore.getState().addSnippet(name, sql);
              }}
            >
              ＋ Simpan statement aktif
            </button>
          </div>
          {snippets.length === 0 ? (
            <p className="hint">
              Belum ada snippet. Letakkan kursor / seleksi di statement, lalu "Simpan statement aktif".
            </p>
          ) : (
            <ul className="snippet-list">
              {snippets.map((sn) => (
                <li key={sn.id} className="snippet-item">
                  <span className="snippet-name" title={sn.sql}>{sn.name}</span>
                  <span className="snippet-acts">
                    <button
                      onClick={() => {
                        insertAtCursor(sn.sql + " ");
                        setShowSnip(false);
                      }}
                    >
                      Sisipkan
                    </button>
                    <button className="danger-text" title="Hapus snippet" onClick={() => useStore.getState().deleteSnippet(sn.id)}>
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="modal-actions">
            <button onClick={() => setShowSnip(false)}>Tutup</button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
