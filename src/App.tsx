import { useEffect, useRef, useState } from "react";
import { useStore, SavedConnection } from "./store";
import { confirm as tauriConfirm } from "@tauri-apps/plugin-dialog";
import ObjectBrowser from "./components/ObjectBrowser";
import SqlEditor from "./components/SqlEditor";
import DataGrid from "./components/DataGrid";
import ConnectionDialog from "./components/ConnectionDialog";
import MenuBar from "./components/MenuBar";
import Toolbar from "./components/Toolbar";
import TableInfo from "./components/TableInfo";
import UserManagement from "./components/UserManagement";
import ConnTransfer from "./components/ConnTransfer";
import CopyDatabase from "./components/CopyDatabase";
import ObjectSearch from "./components/ObjectSearch";
import ImportDBeaver from "./components/ImportDBeaver";
import AiAssistant from "./components/AiAssistant";
import UpdateDialog, { UpdateInfo } from "./components/UpdateDialog";

export default function App() {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editConn, setEditConn] = useState<SavedConnection | null>(null);
  const [userMgmt, setUserMgmt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  // tinggi editor query (px) — bisa ditarik via splitter
  const [editorH, setEditorH] = useState<number | null>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const [transferMode, setTransferMode] = useState<"import" | "export" | null>(null);
  // modal pemilih koneksi saat app sudah terkoneksi (mirip welcome screen)
  const [connectModal, setConnectModal] = useState(false);
  const [histFilter, setHistFilter] = useState("");
  const [objSearch, setObjSearch] = useState(false);
  const [importDbeaver, setImportDbeaver] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [update, setUpdate] = useState<UpdateInfo | null>(null);
  const {
    connections,
    activeConnId,
    savedList,
    loadSaved,
    connectSaved,
    setActiveConn,
    closeConn,
    bottomTab,
    tableData,
    history,
    statusMessage,
    appError,
    setAppError,
    errorLog,
    promptState,
    queryMsg,
  } = useStore();
  const activeQTab = useStore((s) => s.queryTabs.find((t) => t.id === s.activeQueryTabId) ?? null);
  const copyDialog = useStore((s) => s.copyDialog);

  useEffect(() => {
    loadSaved();
    // saat sudah terkoneksi: "New Connection" buka modal connect (saved list + form baru);
    // saat belum: langsung form (welcome screen sudah menampilkan saved list)
    const open = () => {
      if (useStore.getState().connections.length > 0) setConnectModal(true);
      else setDialogOpen(true);
    };
    window.addEventListener("opensyog:new-connection", open);
    const um = () => setUserMgmt(true);
    window.addEventListener("opensyog:user-management", um);
    const imp = () => setTransferMode("import");
    const exp = () => setTransferMode("export");
    window.addEventListener("opensyog:import-connections", imp);
    window.addEventListener("opensyog:export-connections", exp);
    // matikan context menu bawaan webview (hindari menu "Reload" dll yang me-reset app)
    const noCtx = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("contextmenu", noCtx);
    const os = () => { if (useStore.getState().activeConnId) setObjSearch(true); };
    window.addEventListener("opensyog:object-search", os);
    const idb = () => setImportDbeaver(true);
    window.addEventListener("opensyog:import-dbeaver", idb);
    const ai = () => setAiOpen(true);
    window.addEventListener("opensyog:ai-assistant", ai);
    // Cek update otomatis saat startup (bisa dimatikan -> manual)
    if (localStorage.getItem("opensyog.autoUpdate") !== "off") {
      import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke<UpdateInfo | null>("check_update").then((u) => { if (u) setUpdate(u); }).catch(() => {})
      );
    }
    const cu = () => {
      import("@tauri-apps/api/core").then(async ({ invoke }) => {
        try {
          const u = await invoke<UpdateInfo | null>("check_update");
          if (u) setUpdate(u);
          else { const { message } = await import("@tauri-apps/plugin-dialog"); await message("Anda sudah memakai versi terbaru.", { title: "OpenSyog", kind: "info" }); }
        } catch (e) {
          const { message } = await import("@tauri-apps/plugin-dialog");
          await message("Gagal cek update: " + String(e), { title: "OpenSyog", kind: "error" });
        }
      });
    };
    window.addEventListener("opensyog:check-update", cu);
    const tau = async () => {
      const off = localStorage.getItem("opensyog.autoUpdate") === "off";
      localStorage.setItem("opensyog.autoUpdate", off ? "on" : "off");
      const { message } = await import("@tauri-apps/plugin-dialog");
      await message(`Cek update otomatis saat buka: ${off ? "AKTIF" : "NONAKTIF"}.`, { title: "OpenSyog", kind: "info" });
    };
    window.addEventListener("opensyog:toggle-autoupdate", tau);
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        if (useStore.getState().activeConnId) setObjSearch(true);
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("contextmenu", noCtx);
      window.removeEventListener("opensyog:object-search", os);
      window.removeEventListener("opensyog:import-dbeaver", idb);
      window.removeEventListener("opensyog:ai-assistant", ai);
      window.removeEventListener("opensyog:check-update", cu);
      window.removeEventListener("opensyog:toggle-autoupdate", tau);
      window.removeEventListener("keydown", key);
      window.removeEventListener("opensyog:new-connection", open);
      window.removeEventListener("opensyog:user-management", um);
      window.removeEventListener("opensyog:import-connections", imp);
      window.removeEventListener("opensyog:export-connections", exp);
    };
  }, []);

  const activeConn = connections.find((c) => c.id === activeConnId) ?? null;

  /** Drag splitter antara SQL editor dan area bawah (datagrid) — ubah tinggi editor. */
  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = centerRef.current;
    if (!container) return;
    const move = (ev: MouseEvent) => {
      const top = container.getBoundingClientRect().top;
      const h = Math.min(Math.max(ev.clientY - top, 60), container.clientHeight - 120);
      setEditorH(h);
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  const doConnectSaved = async (savedId: string) => {
    try {
      setError(null);
      await connectSaved(savedId);
    } catch (e: any) {
      setError(String(e));
    }
  };

  return (
    <div className="app">
      <div className="menubar">
        <span className="brand">OpenSyog</span>
        <MenuBar />
        <span className="spacer" />
        {connections.map((c) => (
          <span
            key={c.id}
            className={"conn-chip" + (c.id === activeConnId ? " active" : "")}
            onClick={() => setActiveConn(c.id)}
            title={c.version}
          >
            {c.color ? <span className="conn-dot" style={{ background: c.color }} /> : null}{c.dbType === "mysql" ? "🐬" : c.dbType === "postgres" ? "🐘" : "🪶"} {c.name}
            <button
              className="chip-x"
              title="Disconnect"
              onClick={(e) => {
                e.stopPropagation();
                closeConn(c.id);
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>

      {(error || appError) && (
        <div className="error-banner">
          <span className="eb-msg">{appError ?? error}</span>
          <span className="spacer" />
          <button className="mini" onClick={() => setLogOpen(true)} title="Lihat log error lengkap">
            Log
          </button>
          <button
            className="mini"
            title="Tutup banner"
            onClick={() => {
              setAppError(null);
              setError(null);
            }}
          >
            ×
          </button>
        </div>
      )}

      {connections.length === 0 ? (
        <div className="welcome">
          <h1>OpenSyog</h1>
          <p>MySQL / MariaDB / PostgreSQL / SQLite client — multi OS</p>
          <button className="big" onClick={() => setDialogOpen(true)}>
            New Connection
          </button>
          {savedList.length > 0 && (
            <div className="saved-list">
              <h3>Saved connections</h3>
              {savedList.map((sc) => (
                <div key={sc.id} className="saved-item" onClick={() => doConnectSaved(sc.id)}>
                  {sc.db_type === "mysql" ? "🐬" : sc.db_type === "postgres" ? "🐘" : "🪶"} {sc.name}
                  {sc.ssh && <span className="tag">SSH</span>}
                  <span className="muted">
                    {sc.host}:{sc.port}
                  </span>
                  <span className="saved-actions">
                    <button
                      className="mini"
                      title="Edit koneksi"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditConn(sc);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="mini danger"
                      title="Hapus koneksi tersimpan"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (await tauriConfirm(`Hapus koneksi tersimpan "${sc.name}"?`)) {
                          useStore.getState().deleteSaved(sc.id);
                        }
                      }}
                    >
                      Hapus
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          <Toolbar />
          <div className="main">
            <ObjectBrowser />
            <div className="center" ref={centerRef} style={editorH ? ({ ["--editor-h" as any]: `${editorH}px` } as React.CSSProperties) : undefined}>
              <SqlEditor />
              <div className="splitter-h" onMouseDown={startDrag} title="Tarik untuk ubah tinggi editor" />
              <div className="bottom-tabs">
                <span
                  className={"btab" + (bottomTab === "query" ? " active" : "")}
                  onClick={() => useStore.getState().setBottomTab("query")}
                >
                  Result
                </span>
                <span
                  className={"btab" + (bottomTab === "messages" ? " active" : "")}
                  onClick={() => useStore.getState().setBottomTab("messages")}
                >
                  Messages
                </span>
                {tableData && (
                  <span
                    className={"btab" + (bottomTab === "table" ? " active" : "")}
                    onClick={() => useStore.getState().setBottomTab("table")}
                  >
                    Table Data: {tableData.table}
                    <button
                      className="chip-x"
                      onClick={(e) => {
                        e.stopPropagation();
                        useStore.getState().clearTableData();
                      }}
                    >
                      ×
                    </button>
                  </span>
                )}
                <span
                  className={"btab" + (bottomTab === "history" ? " active" : "")}
                  onClick={() => useStore.getState().setBottomTab("history")}
                >
                  History ({history.length})
                </span>
                {tableData && (
                  <span
                    className={"btab" + (bottomTab === "info" ? " active" : "")}
                    onClick={() => useStore.getState().setBottomTab("info")}
                  >
                    ℹ Info
                  </span>
                )}
              </div>
              {bottomTab === "messages" ? (
                <pre className="messages-panel">
                  {activeQTab?.running ? "⏳ Menjalankan…" : (queryMsg ?? "Belum ada pesan.")}
                </pre>
              ) : bottomTab === "info" && tableData ? (
                <TableInfo tableData={tableData} />
              ) : bottomTab === "history" ? (
                <div className="history-panel">
                  <div className="history-toolbar">
                    <input
                      className="history-search"
                      placeholder="Cari di riwayat…"
                      value={histFilter}
                      onChange={(e) => setHistFilter(e.target.value)}
                    />
                    {history.length > 0 && (
                      <button
                        className="mini"
                        title="Bersihkan riwayat"
                        onClick={() => useStore.getState().clearHistory()}
                      >
                        Bersihkan
                      </button>
                    )}
                  </div>
                  {history.length === 0 && (
                    <div className="muted">Belum ada query yang dijalankan.</div>
                  )}
                  {history
                    .filter((h) => h.toLowerCase().includes(histFilter.toLowerCase()))
                    .map((h, i) => (
                      <div key={i} className="history-item">
                        <code>{h.length > 200 ? h.slice(0, 200) + "…" : h}</code>
                        <button
                          className="mini"
                          title="Salin ke clipboard"
                          onClick={() => navigator.clipboard.writeText(h)}
                        >
                          Copy
                        </button>
                      </div>
                    ))}
                </div>
              ) : bottomTab === "table" && tableData ? (
                <DataGrid
                  tableName={tableData.table}
                  database={tableData.database}
                  connId={tableData.connId}
                  result={tableData.result}
                  limit={tableData.limit === 0 ? 1000 : tableData.limit}
                  offset={tableData.offset}
                  showAll={tableData.limit === 0}
                  onShowAllChange={(v) =>
                    useStore.getState().setTableLimit(v ? 0 : 1000)
                  }
                  onLimitChange={(l) => useStore.getState().setTableLimit(l)}
                  paging
                  onOffsetChange={(off) => useStore.getState().setTableOffset(off)}
                  onRefresh={() =>
                    useStore
                      .getState()
                      .loadTableData(
                        tableData.connId,
                        tableData.database,
                        tableData.table,
                        tableData.offset,
                        tableData.limit
                      )
                  }
                />
              ) : (
                <div className="result-area">
                  {activeQTab?.running && <div className="result-loading">⏳ Menjalankan query…</div>}
                  {activeQTab?.results && activeQTab.results.length > 1 && (
                    <div className="result-subtabs">
                      {activeQTab.results.map((r, i) => (
                        <span
                          key={i}
                          className={"rtab" + (i === (activeQTab.activeResult ?? 0) ? " active" : "")}
                          onClick={() => useStore.getState().setActiveResult(activeQTab.id, i)}
                        >
                          Result {i + 1}{" "}
                          <span className="muted">
                            ({r.is_select ? `${r.rows.length} baris` : `${r.rows_affected} aff`})
                          </span>
                        </span>
                      ))}
                    </div>
                  )}
                  <DataGrid
                    key={(activeQTab?.id ?? "") + ":" + (activeQTab?.activeResult ?? 0)}
                    onRefresh={
                      activeQTab
                        ? () => {
                            const t = useStore.getState().queryTabs.find((x) => x.id === activeQTab.id);
                            if (!t) return;
                            if ((t.results?.length ?? 0) > 1) useStore.getState().runAllQueries(t.id);
                            else useStore.getState().runQuery(t.id, t.lastSql);
                          }
                        : undefined
                    }
                  />
                </div>
              )}
            </div>
          </div>
          <div className="statusbar">
            <span>{activeConn?.name}</span>
            <span>{activeConn?.activeDatabase ?? "-"}</span>
            <span className="spacer" />
            <span>{statusMessage}</span>
            <span>{activeConn?.version}</span>
          </div>
        </>
      )}

      {dialogOpen && <ConnectionDialog onClose={() => setDialogOpen(false)} />}
      {connectModal && (
        <div className="modal-backdrop" onClick={() => setConnectModal(false)}>
          <div className="modal connect-picker" onClick={(e) => e.stopPropagation()}>
            <h2>Connect to Database</h2>
            {savedList.length === 0 ? (
              <p className="muted">Belum ada koneksi tersimpan.</p>
            ) : (
              <div className="saved-list">
                {savedList.map((sc) => (
                  <div
                    key={sc.id}
                    className="saved-item"
                    onClick={async () => {
                      setConnectModal(false);
                      await doConnectSaved(sc.id);
                    }}
                  >
                    <span className="conn-main">
                      {sc.db_type === "mysql" ? "🐬" : sc.db_type === "postgres" ? "🐘" : "🪶"}
                      <span className="conn-name" title={sc.name}>{sc.name}</span>
                      {sc.ssh && <span className="tag">SSH</span>}
                    </span>
                    <span className="saved-actions">
                      <button
                        className="mini"
                        title="Edit koneksi"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectModal(false);
                          setEditConn(sc);
                        }}
                      >
                        Edit
                      </button>
                    </span>
                    <span className="muted" title={`${sc.host}:${sc.port}`}>
                      {sc.host}:{sc.port}
                    </span>
                    <span />
                  </div>
                ))}
              </div>
            )}
            <div className="modal-actions">
              <button onClick={() => setConnectModal(false)}>Cancel</button>
              <button
                className="primary"
                onClick={() => {
                  setConnectModal(false);
                  setDialogOpen(true);
                }}
              >
                + New Connection
              </button>
            </div>
          </div>
        </div>
      )}
      {editConn && (
        <ConnectionDialog
          edit={editConn}
          onClose={() => setEditConn(null)}
        />
      )}
      {logOpen && (
        <div className="modal-backdrop" onClick={() => setLogOpen(false)}>
          <div className="modal log-viewer-modal" onClick={(e) => e.stopPropagation()}>
            <h2>Error Log</h2>
            <p className="muted" style={{ fontSize: 12 }}>
              Log juga tersimpan di file lokal: <code>%APPDATA%\OpenSyog\opensyog.log</code>
            </p>
            <div className="log-viewer">
              {errorLog.length === 0 ? (
                <p className="muted">Belum ada error yang tercatat.</p>
              ) : (
                errorLog.map((line, i) => (
                  <div key={i} className="log-line">{line}</div>
                ))
              )}
            </div>
            <div className="modal-actions">
              <button onClick={() => useStore.getState().clearErrorLog()}>Clear Log</button>
              <button className="primary" onClick={() => setLogOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
      {userMgmt && <UserManagement onClose={() => setUserMgmt(false)} />}
      {transferMode && <ConnTransfer mode={transferMode} onClose={() => setTransferMode(null)} />}
      {copyDialog && <CopyDatabase />}
      {objSearch && activeConnId && <ObjectSearch connId={activeConnId} onClose={() => setObjSearch(false)} />}
      {importDbeaver && <ImportDBeaver onClose={() => setImportDbeaver(false)} />}
      {aiOpen && <AiAssistant connId={activeConnId} onClose={() => setAiOpen(false)} />}
      {update && <UpdateDialog info={update} onClose={() => setUpdate(null)} />}
      {promptState && (
        <div className="modal-backdrop" onClick={() => useStore.getState().promptCancel()}>
          <div className="modal prompt-modal" onClick={(e) => e.stopPropagation()}>
            <h2>{promptState.title}</h2>
            <input
              autoFocus
              className="prompt-input"
              value={promptState.value}
              onChange={(e) => useStore.getState().setPromptValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") useStore.getState().promptSubmit();
                if (e.key === "Escape") useStore.getState().promptCancel();
              }}
            />
            <div className="modal-actions">
              <button onClick={() => useStore.getState().promptCancel()}>Batal</button>
              <button className="primary" onClick={() => useStore.getState().promptSubmit()}>OK</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
