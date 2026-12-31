import { useState, useEffect } from "react";
import { useStore } from "../store";
import { getRunSql, insertAtCursor, getAllSql, replaceAllSql } from "../editorBridge";
import { useI18n } from "../i18n";
import {
  ExplainIcon,
  FormatIcon,
  GearIcon,
  MoonIcon,
  PlayAllIcon,
  PlayIcon,
  PlugIcon,
  QueryPlusIcon,
  RefreshIcon,
  SnippetIcon,
  SparkleIcon,
  SunIcon,
} from "./DbIcons";

export default function Toolbar() {
  const { t } = useI18n();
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

  useEffect(() => {
    const sync = (e: Event) => {
      const next = (e as CustomEvent<"light" | "dark">).detail;
      if (next === "light" || next === "dark") setTheme(next);
    };
    window.addEventListener("opensyog:theme-changed", sync);
    return () => window.removeEventListener("opensyog:theme-changed", sync);
  }, []);

  const toggleTheme = () => setTheme((cur) => (cur === "dark" ? "light" : "dark"));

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
      // @ts-ignore optional dependency
      const mod: any = await import("sql-formatter");
      const language =
        conn?.dbType === "postgres" ? "postgresql" : conn?.dbType === "sqlite" ? "sqlite" : "mysql";
      const out = mod.format(sql, { language, keywordCase: "upper" });
      replaceAllSql(out);
      useStore.setState({ statusMessage: t("tbSqlFormatted") });
    } catch (e) {
      useStore.setState({ statusMessage: `${t("tbFormatFailed")}: ${e}` });
    }
  };

  return (
    <>
    <div className="toolbar2">
      {/* New Connection placed at far left (SQLyog-style primary entry) */}
      <button
        className="tb-btn tb-new-conn"
        title={t("tbNewTip")}
        onClick={() => window.dispatchEvent(new CustomEvent("opensyog:new-connection"))}
      >
        <PlugIcon size={15} className="tb-ic-plug" />
        <span className="tb-lb">{t("tbNew")}</span>
      </button>

      <span className="tb-sep" />

      {conn && (
        <select
          className="tb-db"
          value={conn.activeDatabase ?? ""}
          onChange={(e) => useStore.getState().selectDatabase(conn.id, e.target.value)}
          title={t("tbActiveDbTip")}
        >
          <option value="" disabled>{t("tbSelectDb")}</option>
          {conn.databases.map((db) => (
            <option key={db} value={db}>{db}</option>
          ))}
        </select>
      )}

      <span className="tb-sep" />

      <div className="tb-group">
        <button
          className="tb-btn exec"
          title={t("tbExecuteTip")}
          disabled={!canRun}
          onClick={() => activeTabId && useStore.getState().runQuery(activeTabId, getRunSql() ?? undefined)}
        >
          <PlayIcon size={13} className="tb-ic-exec" />
          <span className="tb-lb">{t("tbExecute")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbAllTip")}
          disabled={!canRun}
          onClick={() => activeTabId && useStore.getState().runAllQueries(activeTabId)}
        >
          <PlayAllIcon size={13} className="tb-ic-exec" />
          <span className="tb-lb">{t("tbAll")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbExplainTip")}
          disabled={!canRun}
          onClick={explain}
        >
          <ExplainIcon size={14} className="tb-ic-accent" />
          <span className="tb-lb">{t("tbExplain")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbFormatTip")}
          disabled={!activeTabId}
          onClick={doFormat}
        >
          <FormatIcon size={14} className="tb-ic-muted" />
          <span className="tb-lb">{t("tbFormat")}</span>
        </button>
      </div>

      <span className="tb-sep" />

      <div className="tb-group">
        <button
          className="tb-btn"
          title={t("tbQueryTip")}
          disabled={!conn}
          onClick={() => conn && useStore.getState().newQueryTab(conn.id)}
        >
          <QueryPlusIcon size={14} className="tb-ic-accent" />
          <span className="tb-lb">{t("tbQuery")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbRefreshTip")}
          disabled={!conn}
          onClick={() => conn && useStore.getState().refreshConn(conn.id)}
        >
          <RefreshIcon size={14} className="tb-ic-muted" />
          <span className="tb-lb">{t("tbRefresh")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbSnippetsTip")}
          onClick={() => setShowSnip(true)}
        >
          <SnippetIcon size={14} className="tb-ic-amber" />
          <span className="tb-lb">{t("tbSnippets")}</span>
        </button>
        <button
          className="tb-btn"
          title={t("tbAiTip")}
          onClick={() => window.dispatchEvent(new CustomEvent("opensyog:ai-assistant"))}
        >
          <SparkleIcon size={14} className="tb-ic-purple" />
          <span className="tb-lb">{t("tbAi")}</span>
        </button>
      </div>

      <span className="spacer" />
      <button
        className="tb-btn"
        title={t("tbConfigTip")}
        onClick={() => window.dispatchEvent(new CustomEvent("opensyog:open-config"))}
      >
        <GearIcon size={14} className="tb-ic-muted" />
      </button>
      <button
        className="tb-btn theme-toggle"
        title={theme === "dark" ? t("tbSwitchLight") : t("tbSwitchDark")}
        onClick={toggleTheme}
      >
        {theme === "dark" ? <SunIcon size={14} className="tb-ic-amber" /> : <MoonIcon size={14} className="tb-ic-muted" />}
      </button>
    </div>
    {showSnip && (
      <div className="modal-backdrop" onClick={() => setShowSnip(false)}>
        <div className="modal" onClick={(e) => e.stopPropagation()}>
          <h2>{t("snippetsTitle")}</h2>
          <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
            <button
              onClick={async () => {
                const sql = (getRunSql() ?? "").trim();
                if (!sql) return;
                const name = await useStore.getState().askInput(t("snippetsPromptName"));
                if (name) useStore.getState().addSnippet(name, sql);
              }}
            >
              {t("snippetsSaveCurrent")}
            </button>
          </div>
          {snippets.length === 0 ? (
            <p className="hint">{t("snippetsEmpty")}</p>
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
                      {t("snippetsInsert")}
                    </button>
                    <button className="danger-text" title={t("snippetsDeleteTip")} onClick={() => useStore.getState().deleteSnippet(sn.id)}>
                      ✕
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="modal-actions">
            <button onClick={() => setShowSnip(false)}>{t("close")}</button>
          </div>
        </div>
      </div>
    )}
    </>
  );
}
