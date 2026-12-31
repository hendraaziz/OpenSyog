import { message, confirm as tauriConfirm } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { getRunSql, openSearch } from "../editorBridge";
import { useI18n } from "../i18n";

interface MenuDef {
  id: string;
  label: string;
  items: { label: string; onClick?: () => void; shortcut?: string; disabled?: boolean; sep?: boolean; danger?: boolean }[];
}

const notify = (m: string, kind: "error" | "warning" | "info" = "error") =>
  void message(m, { title: "OpenSyog", kind });

export default function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const { lang, setLang, t, L } = useI18n();

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpen(null);
      }
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  const s = useStore.getState();
  const activeConn = s.connections.find((c) => c.id === s.activeConnId);
  const activeTab = s.queryTabs.find((t) => t.id === s.activeQueryTabId);
  const canRun = Boolean(activeConn && activeTab);

  const run = async (sql: string, confirmMsg?: string) => {
    if (!activeConn) return notify(t("noActiveConn"));
    if (confirmMsg && !(await tauriConfirm(confirmMsg, { title: t("confirmTitle"), kind: "warning" }))) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("execute", { id: activeConn.id, sql });
      await s.refreshConn(activeConn.id);
      if (activeConn.activeDatabase) await s.selectDatabase(activeConn.id, activeConn.activeDatabase);
    } catch (e) {
      notify(`${t("sqlFailed")}: ${e}`);
    }
  };

  const promptDb = async () => {
    const name = await useStore.getState().askInput(t("promptNewDb"));
    if (!name || !activeConn) return;
    const q = activeConn.dbType === "mysql" ? `\`${name}\`` : `"${name}"`;
    run(`CREATE DATABASE ${q}`);
  };

  const menus: MenuDef[] = [
    {
      id: "file",
      label: t("menuFile"),
      items: [
        {
          label: t("menuNewQueryTab"),
          shortcut: "Ctrl+T",
          disabled: !activeConn,
          onClick: () => activeConn && s.newQueryTab(activeConn.id),
        },
        {
          label: t("menuCloseQueryTab"),
          shortcut: "Ctrl+W",
          disabled: !activeTab,
          onClick: () => activeTab && s.closeQueryTab(activeTab.id),
        },
        { sep: true, label: "" },
        {
          label: t("menuNewConnection"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:new-connection")),
        },
        {
          label: t("menuDisconnect"),
          disabled: !activeConn,
          onClick: () => activeConn && s.closeConn(activeConn.id),
        },
      ],
    },
    {
      id: "edit",
      label: t("menuEdit"),
      items: [
        { label: t("menuUndo"), shortcut: "Ctrl+Z", disabled: true },
        { sep: true, label: "" },
        { label: t("menuFindReplace"), shortcut: "Ctrl+F", onClick: () => openSearch() },
        { sep: true, label: "" },
        {
          label: t("menuCopyTsv"),
          disabled: !activeTab?.result,
          onClick: () => document.dispatchEvent(new CustomEvent("opensyog:copy-tsv")),
        },
      ],
    },
    {
      id: "database",
      label: t("menuDatabase"),
      items: [
        { label: t("menuCreateDb"), disabled: !activeConn, onClick: promptDb },
        {
          label: t("menuDropDb"),
          danger: true,
          disabled: !activeConn?.activeDatabase,
          onClick: () => {
            const db = activeConn?.activeDatabase!;
            const q = activeConn?.dbType === "mysql" ? `\`${db}\`` : `"${db}"`;
            run(`DROP DATABASE ${q}`, t("confirmDropDb", { db }));
          },
        },
        { sep: true, label: "" },
        {
          label: L("Backup Database as SQL Dump…", "Backup Database sebagai SQL Dump…"),
          shortcut: "Ctrl+Alt+E",
          disabled: !activeConn?.activeDatabase,
          onClick: () =>
            activeConn &&
            window.dispatchEvent(
              new CustomEvent("opensyog:backup-db", {
                detail: { connId: activeConn.id, db: activeConn.activeDatabase },
              })
            ),
        },
        {
          label: L("Import / Execute SQL File…", "Impor / Jalankan File SQL…"),
          shortcut: "Ctrl+Shift+Q",
          disabled: !activeConn,
          onClick: () =>
            activeConn &&
            window.dispatchEvent(
              new CustomEvent("opensyog:import-sql", {
                detail: { connId: activeConn.id, db: activeConn.activeDatabase },
              })
            ),
        },
        { sep: true, label: "" },
        {
          label: t("menuRefreshDb"),
          shortcut: "F5",
          disabled: !activeConn,
          onClick: () => activeConn && s.refreshConn(activeConn.id),
        },
      ],
    },
    {
      id: "table",
      label: t("menuTable"),
      items: [
        {
          label: t("menuEditTableData"),
          disabled: !s.tableData,
          onClick: () => s.setBottomTab("table"),
        },
        {
          label: t("menuCopyTableDb"),
          disabled: !activeConn?.activeDatabase,
          onClick: () => {
            if (activeConn?.activeDatabase)
              s.openCopyDialog(activeConn.id, activeConn.activeDatabase, s.selectedTable ?? undefined);
          },
        },
        {
          label: t("menuTruncateTable"),
          danger: true,
          disabled: !s.tableData,
          onClick: () => {
            const td = s.tableData!;
            const q =
              activeConn?.dbType === "mysql"
                ? `\`${td.database}\`.\`${td.table}\``
                : `"${td.database}"."${td.table}"`;
            run(`TRUNCATE TABLE ${q}`, t("confirmTruncateTable", { table: td.table }));
          },
        },
        {
          label: t("menuDropTable"),
          danger: true,
          disabled: !s.tableData,
          onClick: () => {
            const td = s.tableData!;
            const q =
              activeConn?.dbType === "mysql"
                ? `\`${td.database}\`.\`${td.table}\``
                : `"${td.database}"."${td.table}"`;
            run(`DROP TABLE ${q}`, t("confirmDropTable", { table: td.table }));
          },
        },
      ],
    },
    {
      id: "tools",
      label: t("menuTools"),
      items: [
        {
          label: t("menuExecuteQuery"),
          shortcut: "F9",
          disabled: !canRun,
          onClick: () => activeTab && s.runQuery(activeTab.id, getRunSql() ?? undefined),
        },
        {
          label: t("menuExplainQuery"),
          disabled: !canRun,
          onClick: () => {
            const sql = (getRunSql() ?? "").trim().replace(/;+\s*$/, "");
            if (activeTab && sql)
              s.runQuery(
                activeTab.id,
                (activeConn?.dbType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + sql
              );
          },
        },
        {
          label: t("menuRefreshTree"),
          shortcut: "F5",
          disabled: !activeConn,
          onClick: () => activeConn && s.refreshConn(activeConn.id),
        },
        {
          label: t("menuSearchObjects"),
          shortcut: "Ctrl+Shift+F",
          disabled: !activeConn,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:object-search")),
        },
        {
          label: t("menuAiAssistant"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:ai-assistant")),
        },
        { sep: true, label: "" },
        {
          label: t("menuExportCsv"),
          disabled: !activeTab?.result,
          onClick: () => document.dispatchEvent(new CustomEvent("opensyog:export-csv")),
        },
        { sep: true, label: "" },
        {
          label: t("menuUserMgmt"),
          disabled: !activeConn,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:user-management")),
        },
        {
          label: L("Schema Synchronization Tool…", "Sinkronisasi Skema Database…"),
          shortcut: "Ctrl+Q",
          disabled: !activeConn,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:schema-sync")),
        },
        {
          label: L("Import External SQL File…", "Impor File SQL Eksternal…"),
          shortcut: "Ctrl+Shift+Q",
          disabled: !activeConn,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:import-sql")),
        },
        { sep: true, label: "" },
        {
          label: t("menuImportSycs"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:import-connections")),
        },
        {
          label: t("menuImportDbeaver"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:import-dbeaver")),
        },
        {
          label: t("menuExportSycs"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:export-connections")),
        },
      ],
    },
    {
      id: "config",
      label: t("configMenu"),
      items: [
        {
          label: t("configPreferences"),
          shortcut: "Ctrl+,",
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:open-config")),
        },
        { sep: true, label: "" },
        {
          label: `${lang === "en" ? "✓ " : "   "}${t("langEnglish")}`,
          onClick: () => setLang("en"),
        },
        {
          label: `${lang === "id" ? "✓ " : "   "}${t("langIndonesian")}`,
          onClick: () => setLang("id"),
        },
        { sep: true, label: "" },
        {
          label: `${localStorage.getItem("opensyog.autoUpdate") === "off" ? "   " : "✓ "}${t("menuAutoUpdate")}`,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:toggle-autoupdate")),
        },
      ],
    },
    {
      id: "help",
      label: t("menuHelp"),
      items: [
        {
          label: t("menuCheckUpdate"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:check-update")),
        },
        { sep: true, label: "" },
        {
          label: t("menuAbout"),
          onClick: () =>
            notify("OpenSyog 0.1.7\nMulti-OS MySQL/MariaDB/PostgreSQL/SQLite client", "info"),
        },
      ],
    },
  ];

  return (
    <div className="menubar-nav" ref={barRef}>
      {menus.map((m) => (
        <div
          key={m.id}
          className={"nav-menu" + (open === m.id ? " open" : "")}
          onMouseEnter={() => open && setOpen(m.id)}
        >
          <div className="nav-label" onClick={() => setOpen(open === m.id ? null : m.id)}>
            {m.label}
          </div>
          {open === m.id && (
            <div className="nav-dropdown">
              {m.items.map((it, i) =>
                it.sep ? (
                  <div key={i} className="cm-sep" />
                ) : (
                  <div
                    key={i}
                    className={"cm-item" + (it.danger ? " danger" : "") + (it.disabled ? " disabled" : "")}
                    onClick={() => {
                      if (it.disabled) return;
                      it.onClick?.();
                      setOpen(null);
                    }}
                  >
                    <span>{it.label}</span>
                    {it.shortcut && <span className="shortcut">{it.shortcut}</span>}
                  </div>
                )
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
