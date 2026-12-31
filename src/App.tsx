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
import ConfigDialog from "./components/ConfigDialog";
import LanguageSetupModal from "./components/LanguageSetupModal";
import SchemaSyncDialog from "./components/SchemaSyncDialog";
import SqlBackupRestoreDialog, { SqlTransferMode } from "./components/SqlBackupRestoreDialog";
import { getT, useI18n, useI18nStore } from "./i18n";

export default function App() {
  const { t, needsLanguageSetup } = useI18n();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogInitialGroup, setDialogInitialGroup] = useState<string | null>(null);
  const [configOpen, setConfigOpen] = useState(false);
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
  const [aiDocked, setAiDocked] = useState(true);
  const [sidebarW, setSidebarW] = useState<number>(() => {
    const v = Number(localStorage.getItem("opensyog.sidebarW"));
    return v >= 160 && v <= 560 ? v : 260;
  });
  const [aiW, setAiW] = useState<number>(() => {
    const v = Number(localStorage.getItem("opensyog.aiW"));
    return v >= 260 && v <= 640 ? v : 360;
  });
  const mainRef = useRef<HTMLDivElement>(null);
  const [schemaSyncOpen, setSchemaSyncOpen] = useState(false);
  const [sqlTransfer, setSqlTransfer] = useState<{ mode: SqlTransferMode; connId: string; db?: string | null } | null>(null);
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
    // Apply saved theme immediately on startup (even before Toolbar mounts)
    const savedTheme = localStorage.getItem("opensyog.theme") === "dark" ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", savedTheme);

    loadSaved().then(() => {
      void useStore.getState().restoreSessionConnections();
    });
    const open = (e: Event) => {
      const grp = (e as CustomEvent<{ group?: string }>).detail?.group ?? null;
      setDialogInitialGroup(grp);
      setDialogOpen(true);
    };
    window.addEventListener("opensyog:new-connection", open);
    const editEv = (e: Event) => {
      const sc = (e as CustomEvent<SavedConnection>).detail;
      if (sc) setEditConn(sc);
    };
    window.addEventListener("opensyog:edit-connection", editEv);
    const openConfig = () => setConfigOpen(true);
    window.addEventListener("opensyog:open-config", openConfig);
    const um = () => setUserMgmt(true);
    window.addEventListener("opensyog:user-management", um);
    const imp = () => setTransferMode("import");
    const exp = () => setTransferMode("export");
    window.addEventListener("opensyog:import-connections", imp);
    window.addEventListener("opensyog:export-connections", exp);
    const noCtx = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("contextmenu", noCtx);
    const os = () => { if (useStore.getState().activeConnId) setObjSearch(true); };
    window.addEventListener("opensyog:object-search", os);
    const idb = () => setImportDbeaver(true);
    window.addEventListener("opensyog:import-dbeaver", idb);
    const ai = () => setAiOpen((v) => !v);
    window.addEventListener("opensyog:ai-assistant", ai);
    const ss = () => { if (useStore.getState().connections.length > 0) setSchemaSyncOpen(true); };
    window.addEventListener("opensyog:schema-sync", ss);
    const bkp = (e: Event) => {
      const d = (e as CustomEvent<{ connId?: string; db?: string }>).detail;
      const cid = d?.connId ?? useStore.getState().activeConnId;
      if (cid) setSqlTransfer({ mode: "backup", connId: cid, db: d?.db });
    };
    window.addEventListener("opensyog:backup-db", bkp);
    const isql = (e: Event) => {
      const d = (e as CustomEvent<{ connId?: string; db?: string }>).detail;
      const cid = d?.connId ?? useStore.getState().activeConnId;
      if (cid) setSqlTransfer({ mode: "restore", connId: cid, db: d?.db });
    };
    window.addEventListener("opensyog:import-sql", isql);
    if (localStorage.getItem("opensyog.autoUpdate") !== "off") {
      import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke<UpdateInfo | null>("check_update").then((u) => { if (u) setUpdate(u); }).catch(() => {})
      );
    }
    const cu = () => {
      const tr = getT(useI18nStore.getState().lang);
      import("@tauri-apps/api/core").then(async ({ invoke }) => {
        try {
          const u = await invoke<UpdateInfo | null>("check_update");
          if (u) setUpdate(u);
          else {
            const { message } = await import("@tauri-apps/plugin-dialog");
            await message(tr("upToDateMsg"), { title: "OpenSyog", kind: "info" });
          }
        } catch (e) {
          const { message } = await import("@tauri-apps/plugin-dialog");
          await message(`${tr("checkUpdateFailed")}: ${String(e)}`, { title: "OpenSyog", kind: "error" });
        }
      });
    };
    window.addEventListener("opensyog:check-update", cu);
    const tau = async () => {
      const tr = getT(useI18nStore.getState().lang);
      const off = localStorage.getItem("opensyog.autoUpdate") === "off";
      localStorage.setItem("opensyog.autoUpdate", off ? "on" : "off");
      const { message } = await import("@tauri-apps/plugin-dialog");
      await message(`${tr("autoUpdateStatus")}: ${off ? tr("enabled") : tr("disabled")}.`, { title: "OpenSyog", kind: "info" });
    };
    window.addEventListener("opensyog:toggle-autoupdate", tau);
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        if (useStore.getState().activeConnId) setObjSearch(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setConfigOpen(true);
      } else if (e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "q") {
        // Pakai Ctrl saja (bukan Cmd/metaKey) agar tidak bentrok dengan Cmd+Q (Quit) di macOS
        if (useStore.getState().connections.length > 0) {
          e.preventDefault();
          setSchemaSyncOpen(true);
        }
      } else if (e.ctrlKey && !e.metaKey && e.shiftKey && !e.altKey && e.key.toLowerCase() === "q") {
        // Pakai Ctrl+Shift saja (bukan Cmd+Shift+Q) agar tidak bentrok dengan Log Out di macOS
        const cid = useStore.getState().activeConnId;
        if (cid) {
          e.preventDefault();
          setSqlTransfer({ mode: "restore", connId: cid });
        }
      }
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("contextmenu", noCtx);
      window.removeEventListener("opensyog:object-search", os);
      window.removeEventListener("opensyog:import-dbeaver", idb);
      window.removeEventListener("opensyog:ai-assistant", ai);
      window.removeEventListener("opensyog:schema-sync", ss);
      window.removeEventListener("opensyog:backup-db", bkp);
      window.removeEventListener("opensyog:import-sql", isql);
      window.removeEventListener("opensyog:check-update", cu);
      window.removeEventListener("opensyog:toggle-autoupdate", tau);
      window.removeEventListener("keydown", key);
      window.removeEventListener("opensyog:new-connection", open);
      window.removeEventListener("opensyog:edit-connection", editEv);
      window.removeEventListener("opensyog:open-config", openConfig);
      window.removeEventListener("opensyog:user-management", um);
      window.removeEventListener("opensyog:import-connections", imp);
      window.removeEventListener("opensyog:export-connections", exp);
    };
  }, []);

  const activeConn = connections.find((c) => c.id === activeConnId) ?? null;

  /** Drag vertical splitter between ObjectBrowser and main content. */
  const startLeftResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const main = mainRef.current;
    if (!main) return;
    const move = (ev: MouseEvent) => {
      const left = main.getBoundingClientRect().left;
      const w = Math.min(Math.max(ev.clientX - left, 160), 560);
      setSidebarW(w);
      try { localStorage.setItem("opensyog.sidebarW", String(Math.round(w))); } catch { /* ignore */ }
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  /** Drag vertical splitter between main content and right AI sidebar. */
  const startRightResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const main = mainRef.current;
    if (!main) return;
    const move = (ev: MouseEvent) => {
      const right = main.getBoundingClientRect().right;
      const w = Math.min(Math.max(right - ev.clientX, 260), 640);
      setAiW(w);
      try { localStorage.setItem("opensyog.aiW", String(Math.round(w))); } catch { /* ignore */ }
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  };

  /** Drag splitter between SQL editor and bottom area (datagrid) to resize editor height. */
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
        <span className="brand">{import.meta.env.DEV ? "OpenSyog-Dev" : "OpenSyog"}</span>
        <MenuBar />
      </div>

      {(error || appError) && (
        <div className="error-banner">
          <span className="eb-msg">{appError ?? error}</span>
          <span className="spacer" />
          <button className="mini" onClick={() => setLogOpen(true)} title={t("viewLogTip")}>
            Log
          </button>
          <button
            className="mini"
            title={t("dismissBannerTip")}
            onClick={() => {
              setAppError(null);
              setError(null);
            }}
          >
            ×
          </button>
        </div>
      )}

      <Toolbar />
      <div
        className="main"
        ref={mainRef}
        style={{ ["--sidebar-w" as any]: `${sidebarW}px` } as React.CSSProperties}
      >
        <ObjectBrowser />
        <div
          className="splitter-v"
          onMouseDown={startLeftResize}
          onDoubleClick={() => {
            setSidebarW(260);
            try { localStorage.setItem("opensyog.sidebarW", "260"); } catch { /* ignore */ }
          }}
          title="Drag to resize sidebar (double-click to reset)"
        />
        {connections.length === 0 ? (
          <div className="welcome">
            <h1>{import.meta.env.DEV ? "OpenSyog-Dev" : "OpenSyog"}</h1>
            <p>{t("welcomeSubtitle")}</p>
            <p className="hint">Double-click a saved connection in the left sidebar to connect, or create a new one.</p>
            <button
              className="big primary"
              onClick={() => {
                setDialogInitialGroup(null);
                setDialogOpen(true);
              }}
            >
              {t("connNewTitle")}
            </button>
          </div>
        ) : (
            <div
              className={"center" + (activeQTab?.kind ? " designer-full" : "")}
              ref={centerRef}
              style={editorH ? ({ ["--editor-h" as any]: `${editorH}px` } as React.CSSProperties) : undefined}
            >
              <SqlEditor />
              {!activeQTab?.kind && (
                <>
              <div className="splitter-h" onMouseDown={startDrag} title={t("dragSplitterTip")} />
              <div className="bottom-tabs">
                <span
                  className={"btab" + (bottomTab === "query" ? " active" : "")}
                  onClick={() => useStore.getState().setBottomTab("query")}
                >
                  {t("tabResult")}
                </span>
                <span
                  className={"btab" + (bottomTab === "messages" ? " active" : "")}
                  onClick={() => useStore.getState().setBottomTab("messages")}
                >
                  {t("tabMessages")}
                </span>
                {tableData && (
                  <span
                    className={"btab" + (bottomTab === "table" ? " active" : "")}
                    onClick={() => useStore.getState().setBottomTab("table")}
                  >
                    {t("tabTableData")}: {tableData.table}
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
                  {t("tabHistory")} ({history.length})
                </span>
                {tableData && (
                  <span
                    className={"btab" + (bottomTab === "info" ? " active" : "")}
                    onClick={() => useStore.getState().setBottomTab("info")}
                  >
                    ℹ {t("tabInfo")}
                  </span>
                )}
              </div>
              {bottomTab === "messages" ? (
                <pre className="messages-panel">
                  {activeQTab?.running ? `⏳ ${t("runningQuery")}` : (queryMsg ?? t("noMessages"))}
                </pre>
              ) : bottomTab === "info" && tableData ? (
                <TableInfo tableData={tableData} />
              ) : bottomTab === "history" ? (
                <div className="history-panel">
                  <div className="history-toolbar">
                    <input
                      className="history-search"
                      placeholder={t("searchHistoryPlaceholder")}
                      value={histFilter}
                      onChange={(e) => setHistFilter(e.target.value)}
                    />
                    {history.length > 0 && (
                      <button
                        className="mini"
                        title={t("clearHistoryTip")}
                        onClick={() => useStore.getState().clearHistory()}
                      >
                        {t("clear")}
                      </button>
                    )}
                  </div>
                  {history.length === 0 && (
                    <div className="muted">{t("noHistory")}</div>
                  )}
                  {history
                    .filter((h) => h.toLowerCase().includes(histFilter.toLowerCase()))
                    .map((h, i) => (
                      <div key={i} className="history-item">
                        <code>{h.length > 200 ? h.slice(0, 200) + "…" : h}</code>
                        <button
                          className="mini"
                          title={t("copyClipboardTip")}
                          onClick={() => navigator.clipboard.writeText(h)}
                        >
                          {t("copy")}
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
                  {activeQTab?.running && <div className="result-loading">⏳ {t("runningQueryBanner")}</div>}
                  {activeQTab?.results && activeQTab.results.length > 1 && (
                    <div className="result-subtabs">
                      {activeQTab.results.map((r, i) => (
                        <span
                          key={i}
                          className={"rtab" + (i === (activeQTab.activeResult ?? 0) ? " active" : "")}
                          onClick={() => useStore.getState().setActiveResult(activeQTab.id, i)}
                        >
                          {t("tabResult")} {i + 1}{" "}
                          <span className="muted">
                            ({r.is_select ? `${r.rows.length} ${t("rowsLabel")}` : `${r.rows_affected} ${t("affectedLabel")}`})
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
                            const tab = useStore.getState().queryTabs.find((x) => x.id === activeQTab.id);
                            if (!tab) return;
                            if ((tab.results?.length ?? 0) > 1) useStore.getState().runAllQueries(tab.id);
                            else useStore.getState().runQuery(tab.id, tab.lastSql);
                          }
                        : undefined
                    }
                  />
                </div>
              )}
                </>
              )}
            </div>
        )}
        {aiOpen && aiDocked && (
          <>
            <div
              className="splitter-v"
              onMouseDown={startRightResize}
              onDoubleClick={() => {
                setAiW(360);
                try { localStorage.setItem("opensyog.aiW", "360"); } catch { /* ignore */ }
              }}
              title="Drag to resize AI sidebar (double-click to reset)"
            />
            <AiAssistant
              connId={activeConnId}
              docked
              width={aiW}
              onToggleDock={() => setAiDocked(false)}
              onClose={() => setAiOpen(false)}
            />
          </>
        )}
      </div>
      <div className="statusbar">
        <span>{activeConn?.name ?? t("tbNoActiveConn")}</span>
        <span>{activeConn?.activeDatabase ?? "-"}</span>
        <span className="spacer" />
        <span>{statusMessage}</span>
        <span>{activeConn?.version ?? ""}</span>
      </div>

      {dialogOpen && (
        <ConnectionDialog
          initialGroup={dialogInitialGroup}
          onClose={() => {
            setDialogOpen(false);
            setDialogInitialGroup(null);
          }}
        />
      )}
      {configOpen && <ConfigDialog onClose={() => setConfigOpen(false)} />}
      {needsLanguageSetup && <LanguageSetupModal />}
      {connectModal && (
        <div className="modal-backdrop" onClick={() => setConnectModal(false)}>
          <div className="modal connect-picker" onClick={(e) => e.stopPropagation()}>
            <h2>{t("connectToDb")}</h2>
            {savedList.length === 0 ? (
              <p className="muted">{t("noSavedConnections")}</p>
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
                      {sc.color ? <span className="conn-dot" style={{ background: sc.color }} /> : null}
                      {sc.db_type === "mysql" ? "🐬" : sc.db_type === "postgres" ? "🐘" : "🪶"}
                      <span className="conn-name" title={sc.name}>{sc.name}</span>
                      {sc.ssh && <span className="tag">SSH</span>}
                    </span>
                    <span className="saved-actions">
                      <button
                        className="mini"
                        title={t("editConnectionTip")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConnectModal(false);
                          setEditConn(sc);
                        }}
                      >
                        {t("edit")}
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
              <button onClick={() => setConnectModal(false)}>{t("cancel")}</button>
              <button
                className="primary"
                onClick={() => {
                  setConnectModal(false);
                  setDialogOpen(true);
                }}
              >
                + {t("connNewTitle")}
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
            <h2>{t("errorLogTitle")}</h2>
            <p className="muted" style={{ fontSize: 12 }}>
              {t("errorLogPathHint")} <code>%APPDATA%\OpenSyog\opensyog.log</code>
            </p>
            <div className="log-viewer">
              {errorLog.length === 0 ? (
                <p className="muted">{t("noErrorsLogged")}</p>
              ) : (
                errorLog.map((line, i) => (
                  <div key={i} className="log-line">{line}</div>
                ))
              )}
            </div>
            <div className="modal-actions">
              <button onClick={() => useStore.getState().clearErrorLog()}>{t("clearLog")}</button>
              <button className="primary" onClick={() => setLogOpen(false)}>{t("close")}</button>
            </div>
          </div>
        </div>
      )}
      {userMgmt && <UserManagement onClose={() => setUserMgmt(false)} />}
      {transferMode && <ConnTransfer mode={transferMode} onClose={() => setTransferMode(null)} />}
      {copyDialog && <CopyDatabase />}
      {objSearch && activeConnId && <ObjectSearch connId={activeConnId} onClose={() => setObjSearch(false)} />}
      {importDbeaver && <ImportDBeaver onClose={() => setImportDbeaver(false)} />}
      {aiOpen && !aiDocked && (
        <AiAssistant
          connId={activeConnId}
          docked={false}
          onToggleDock={() => setAiDocked(true)}
          onClose={() => setAiOpen(false)}
        />
      )}
      {schemaSyncOpen && <SchemaSyncDialog onClose={() => setSchemaSyncOpen(false)} />}
      {sqlTransfer && (
        <SqlBackupRestoreDialog
          mode={sqlTransfer.mode}
          connId={sqlTransfer.connId}
          initialDb={sqlTransfer.db}
          onClose={() => setSqlTransfer(null)}
        />
      )}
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
              <button onClick={() => useStore.getState().promptCancel()}>{t("cancel")}</button>
              <button className="primary" onClick={() => useStore.getState().promptSubmit()}>{t("ok")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
