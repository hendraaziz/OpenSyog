import { useStore } from "../store";
import { getRunSql } from "../editorBridge";

export default function Toolbar() {
  const connections = useStore((s) => s.connections);
  const activeConnId = useStore((s) => s.activeConnId);
  const activeTabId = useStore((s) => s.activeQueryTabId);
  const conn = connections.find((c) => c.id === activeConnId) ?? null;
  const canRun = Boolean(activeTabId && conn);

  return (
    <div className="toolbar2">
      {conn ? (
        <>
          <span className="tb-conn">
            {conn.dbType === "mysql" ? "🐬" : conn.dbType === "postgres" ? "🐘" : "🪶"} {conn.name}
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
      </div>

      <span className="spacer" />
      <span className="tb-info">
        {conn?.version ? <span className="tb-version">{conn.version}</span> : null}
      </span>
    </div>
  );
}
