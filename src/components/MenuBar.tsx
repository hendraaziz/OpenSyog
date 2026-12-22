import { message, confirm as tauriConfirm } from "@tauri-apps/plugin-dialog";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { getRunSql, openSearch } from "../editorBridge";

interface MenuDef {
  label: string;
  items: { label: string; onClick?: () => void; shortcut?: string; disabled?: boolean; sep?: boolean }[];
}

const notify = (m: string, kind: "error" | "warning" | "info" = "error") =>
  void message(m, { title: "OpenSyog", kind });

export default function MenuBar() {
  const [open, setOpen] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);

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
    if (!activeConn) return notify("Tidak ada koneksi aktif");
    // Dialog konfirmasi native Tauri (window.confirm tidak andal di WKWebView)
    if (confirmMsg && !(await tauriConfirm(confirmMsg, { title: "Konfirmasi", kind: "warning" }))) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("execute", { id: activeConn.id, sql });
      await s.refreshConn(activeConn.id);
      if (activeConn.activeDatabase) await s.selectDatabase(activeConn.id, activeConn.activeDatabase);
    } catch (e) {
      notify(`SQL gagal: ${e}`);
    }
  };

  const promptDb = async () => {
    const name = await useStore.getState().askInput("Nama database baru:");
    if (!name || !activeConn) return;
    const q = activeConn.dbType === "mysql" ? `\`${name}\`` : `"${name}"`;
    run(`CREATE DATABASE ${q}`);
  };

  const menus: MenuDef[] = [
    {
      label: "File",
      items: [
        {
          label: "New Query Tab",
          shortcut: "Ctrl+T",
          disabled: !activeConn,
          onClick: () => activeConn && s.newQueryTab(activeConn.id),
        },
        { label: "Close Query Tab", shortcut: "Ctrl+W", disabled: !activeTab, onClick: () => activeTab && s.closeQueryTab(activeTab.id) },
        { sep: true, label: "" },
        {
          label: "New Connection…",
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:new-connection")),
        },
        {
          label: "Disconnect",
          disabled: !activeConn,
          onClick: () => activeConn && s.closeConn(activeConn.id),
        },
      ],
    },
    {
      label: "Edit",
      items: [
        { label: "Undo (di editor)", shortcut: "Ctrl+Z", disabled: true },
        { sep: true, label: "" },
        { label: "Find / Replace…", shortcut: "Ctrl+F", onClick: () => openSearch() },
        { sep: true, label: "" },
        { label: "Copy as TSV (hasil)", disabled: !activeTab?.result, onClick: () => document.dispatchEvent(new CustomEvent("opensyog:copy-tsv")) },
      ],
    },
    {
      label: "Database",
      items: [
        { label: "Create Database…", disabled: !activeConn, onClick: promptDb },
        {
          label: "Drop Current Database",
          disabled: !activeConn?.activeDatabase,
          onClick: () => {
            const db = activeConn?.activeDatabase!;
            const q = activeConn?.dbType === "mysql" ? `\`${db}\`` : `"${db}"`;
            run(`DROP DATABASE ${q}`, `Hapus database ${db} + seluruh isinya??`);
          },
        },
        { sep: true, label: "" },
        {
          label: "Refresh Databases (F5)",
          disabled: !activeConn,
          onClick: () => activeConn && s.refreshConn(activeConn.id),
        },
      ],
    },
    {
      label: "Table",
      items: [
        {
          label: "Edit Data tabel terpilih",
          disabled: !s.tableData,
          onClick: () => s.setBottomTab("table"),
        },
        {
          label: "Copy Table / Database ke…",
          disabled: !activeConn?.activeDatabase,
          onClick: () => {
            if (activeConn?.activeDatabase)
              s.openCopyDialog(activeConn.id, activeConn.activeDatabase, s.selectedTable ?? undefined);
          },
        },
        {
          label: "Truncate tabel terpilih",
          disabled: !s.tableData,
          onClick: () => {
            const td = s.tableData!;
            const q =
              activeConn?.dbType === "mysql"
                ? `\`${td.database}\`.\`${td.table}\``
                : `"${td.database}"."${td.table}"`;
            run(`TRUNCATE TABLE ${q}`, `Kosongkan tabel ${td.table}?`);
          },
        },
        {
          label: "Drop tabel terpilih",
          disabled: !s.tableData,
          onClick: () => {
            const td = s.tableData!;
            const q =
              activeConn?.dbType === "mysql"
                ? `\`${td.database}\`.\`${td.table}\``
                : `"${td.database}"."${td.table}"`;
            run(`DROP TABLE ${q}`, `Hapus tabel ${td.table}?`);
          },
        },
      ],
    },
    {
      label: "Tools",
      items: [
        { label: "Execute Query", shortcut: "F9", disabled: !canRun, onClick: () => activeTab && s.runQuery(activeTab.id, getRunSql() ?? undefined) },
        { label: "Explain Query (EXPLAIN)", disabled: !canRun, onClick: () => { const sql = (getRunSql() ?? "").trim().replace(/;+\s*$/, ""); if (activeTab && sql) s.runQuery(activeTab.id, (activeConn?.dbType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + sql); } },
        { label: "Refresh Tree", shortcut: "F5", disabled: !activeConn, onClick: () => activeConn && s.refreshConn(activeConn.id) },
        { label: "Cari objek (DB-wide)…", shortcut: "Ctrl+Shift+F", disabled: !activeConn, onClick: () => window.dispatchEvent(new CustomEvent("opensyog:object-search")) },
        { label: "Asisten AI SQL…", onClick: () => window.dispatchEvent(new CustomEvent("opensyog:ai-assistant")) },
        { sep: true, label: "" },
        { label: "Export Result (CSV)", disabled: !activeTab?.result, onClick: () => document.dispatchEvent(new CustomEvent("opensyog:export-csv")) },
        { sep: true, label: "" },
        {
          label: "User Management…",
          disabled: !activeConn,
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:user-management")),
        },
        { sep: true, label: "" },
        {
          label: "Import Koneksi (SQLyog .sycs)…",
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:import-connections")),
        },
        { label: "Import Koneksi dari DBeaver…", onClick: () => window.dispatchEvent(new CustomEvent("opensyog:import-dbeaver")) },
        {
          label: "Export Koneksi (.sycs)…",
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:export-connections")),
        },
      ],
    },
    {
      label: "Help",
      items: [
        { label: "Cek update…", onClick: () => window.dispatchEvent(new CustomEvent("opensyog:check-update")) },
        { label: `${localStorage.getItem("opensyog.autoUpdate") === "off" ? "" : "\u2713 "}Cek update otomatis saat buka`, onClick: () => window.dispatchEvent(new CustomEvent("opensyog:toggle-autoupdate")) },
        { sep: true, label: "" },
        { label: "About OpenSyog", onClick: () => notify("OpenSyog 0.1.6\nMulti-OS MySQL/MariaDB/PostgreSQL/SQLite client", "info") },
      ],
    },
  ];

  return (
    <div className="menubar-nav" ref={barRef}>
      {menus.map((m) => (
        <div
          key={m.label}
          className={"nav-menu" + (open === m.label ? " open" : "")}
          onMouseEnter={() => open && setOpen(m.label)}
        >
          <div className="nav-label" onClick={() => setOpen(open === m.label ? null : m.label)}>
            {m.label}
          </div>
          {open === m.label && (
            <div className="nav-dropdown">
              {m.items.map((it, i) =>
                it.sep ? (
                  <div key={i} className="cm-sep" />
                ) : (
                  <div
                    key={i}
                    className={"cm-item" + (it.disabled ? " disabled" : "")}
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
