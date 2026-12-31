import { useState } from "react";
import { useStore, LiveConnInfo, SavedConnection } from "../store";
import { insertAtCursor } from "../editorBridge";
import { confirm as tauriConfirm, message } from "@tauri-apps/plugin-dialog";
import ContextMenu, { MenuItem } from "./ContextMenu";
import { ColumnIcon, DatabaseIcon, DbObjectIcon, FolderIcon, KeyIcon, ServerIcon } from "./DbIcons";
import { useI18n } from "../i18n";

const GROUPS: { key: keyof DbObjects; label: string }[] = [
  { key: "tables", label: "Tables" },
  { key: "views", label: "Views" },
  { key: "procedures", label: "Stored Procedures" },
  { key: "functions", label: "Functions" },
  { key: "triggers", label: "Triggers" },
  { key: "events", label: "Events" },
];

type DbObjects = {
  tables: string[];
  views: string[];
  procedures: string[];
  functions: string[];
  triggers: string[];
  events: string[];
};

type MenuTarget =
  | { kind: "db"; connId: string; db: string }
  | { kind: "table"; connId: string; db: string; table: string; objType: string }
  | { kind: "group"; connId: string; db: string; group: string }
  | { kind: "server"; connId: string; saved?: SavedConnection }
  | { kind: "saved"; saved: SavedConnection }
  | { kind: "collection"; name: string }
  | null;

const notify = (m: string, kind: "error" | "warning" | "info" = "error") =>
  void message(m, { title: "OpenSyog", kind });

export default function ObjectBrowser() {
  const { t, L } = useI18n();
  const { connections, savedList, activeConnId, tableFilter, setTableFilter, tableData } = useStore();
  const [menu, setMenu] = useState<MenuTarget>(null);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [moveTargets, setMoveTargets] = useState<SavedConnection[] | null>(null);
  const [newColName, setNewColName] = useState("");
  const [selectedSavedIds, setSelectedSavedIds] = useState<Set<string>>(new Set());
  const [lastSelectedSavedId, setLastSelectedSavedId] = useState<string | null>(null);

  const openSaved = async (sc: SavedConnection) => {
    if (connectingId) return;
    setConnectingId(sc.id);
    try {
      await useStore.getState().connectSaved(sc.id);
    } catch (e: any) {
      notify(String(e));
    } finally {
      setConnectingId(null);
    }
  };

  const moveSavedToCollection = (targets: SavedConnection[]) => {
    if (targets.length === 0) return;
    setNewColName(targets.length === 1 ? targets[0].group ?? "" : "");
    setMoveTargets(targets);
  };

  const applyMoveCollection = async (targets: SavedConnection[], groupName: string | null) => {
    const clean = groupName?.trim() || null;
    for (const sc of targets) {
      await useStore.getState().saveConn({ ...sc, group: clean });
    }
    setMoveTargets(null);
    setNewColName("");
    setSelectedSavedIds(new Set());
  };

  const renameCollection = async (oldName: string) => {
    const next = await useStore
      .getState()
      .askInput(`Rename collection "${oldName}" to:`, oldName);
    if (!next || next.trim() === oldName) return;
    const trimmed = next.trim();
    const members = useStore.getState().savedList.filter((s) => (s.group ?? "").trim() === oldName);
    for (const sc of members) {
      await useStore.getState().saveConn({ ...sc, group: trimmed || null });
    }
  };

  const ungroupCollection = async (groupName: string) => {
    if (!(await tauriConfirm(`Remove collection "${groupName}"? Connections will stay ungrouped.`))) return;
    const members = useStore.getState().savedList.filter((s) => (s.group ?? "").trim() === groupName);
    for (const sc of members) {
      await useStore.getState().saveConn({ ...sc, group: null });
    }
  };

  /** buka tab Manage Table / Schema Designer (seperti tab query) */
  const openDesigner = (cid: string, db: string, table: string | null, kind: "table-designer" | "schema-designer" = "table-designer") =>
    useStore.getState().openDesignerTab(cid, db, table, kind);

  const f = tableFilter.trim().toLowerCase();

  /** pencarian berlaku utk database DAN tabel (server dgn banyak database) */
  const dbMatches = (name: string) => !f || name.toLowerCase().includes(f);

  /** sisipkan teks ke editor query aktif (fallback: append ke tab aktif) */
  const insertToQuery = (text: string) => {
    if (!insertAtCursor(text)) {
      const st = useStore.getState();
      const t = st.queryTabs.find((x) => x.id === st.activeQueryTabId);
      if (t && !t.kind) st.setQueryText(t.id, t.text + text);
    }
  };

  /** state buka/tutup node tree (db / group / tabel) */
  const [openState, setOpenState] = useState<Record<string, boolean>>({});
  const isOpen = (key: string, def: boolean) =>
    key in openState ? openState[key] : def;
  const toggle = (key: string, def: boolean) =>
    setOpenState((st) => ({ ...st, [key]: !(key in st ? st[key] : def) }));

  const runSql = async (connId: string, sql: string, refreshDb?: string) => {
    try {
      await import("@tauri-apps/api/core").then(({ invoke }) =>
        invoke("execute", { id: connId, sql })
      );
      if (refreshDb) {
        await useStore.getState().refreshConn(connId);
        await useStore.getState().selectDatabase(connId, refreshDb);
      }
    } catch (e: any) {
      notify(`${t("sqlFailed")}: ${e}`);
    }
  };

  const confirm = (msg: string) => tauriConfirm(msg);

  const groupMenu = (target: Extract<MenuTarget, { kind: "group" }>): MenuItem[] => {
    const { connId, db, group } = target;
    const items: MenuItem[] = [];
    if (group === "tables") {
      items.push({
        label: "Create Table…",
        onClick: () => openDesigner(connId, db, null),
      });
    }
    if (group === "views") {
      items.push({
        label: "Create View…",
        onClick: () => {
          useStore.getState().newQueryTab(connId);
          const tabs = useStore.getState().queryTabs;
          const t = tabs[tabs.length - 1];
          if (t) useStore.getState().setQueryText(t.id, `CREATE OR REPLACE VIEW \`${db}\`.\`new_view\` AS\nSELECT ...;\n`);
        },
      });
    }
    if (group === "procedures") {
      items.push({
        label: "Create Procedure…",
        onClick: () => {
          useStore.getState().newQueryTab(connId);
          const tabs = useStore.getState().queryTabs;
          const t = tabs[tabs.length - 1];
          if (t) useStore.getState().setQueryText(t.id, `DELIMITER //\nCREATE PROCEDURE \`${db}\`.new_proc(IN p_id INT)\nBEGIN\n  SELECT * FROM tabel WHERE id = p_id;\nEND //\nDELIMITER ;\n`);
        },
      });
    }
    if (group === "functions") {
      items.push({
        label: "Create Function…",
        onClick: () => {
          useStore.getState().newQueryTab(connId);
          const tabs = useStore.getState().queryTabs;
          const t = tabs[tabs.length - 1];
          if (t) useStore.getState().setQueryText(t.id, `CREATE FUNCTION \`new_func\`(p INT) RETURNS INT\nBEGIN\n  RETURN p * 2;\nEND;\n`);
        },
      });
    }
    if (group === "triggers") {
      items.push({
        label: "Create Trigger…",
        onClick: () => {
          useStore.getState().newQueryTab(connId);
          const tabs = useStore.getState().queryTabs;
          const t = tabs[tabs.length - 1];
          if (t) useStore.getState().setQueryText(t.id, `CREATE TRIGGER \`new_trg\` AFTER INSERT ON \`${db}\`.\`tabel\`\nFOR EACH ROW\nBEGIN\n  -- aksi\nEND;\n`);
        },
      });
    }
    if (group === "events") {
      items.push({
        label: "Create Event…",
        onClick: () => {
          useStore.getState().newQueryTab(connId);
          const tabs = useStore.getState().queryTabs;
          const t = tabs[tabs.length - 1];
          if (t) useStore.getState().setQueryText(t.id, `CREATE EVENT \`new_event\`\nON SCHEDULE EVERY 1 DAY\nDO\n  CALL some_proc();\n`);
        },
      });
    }
    items.push(
      { separator: true, label: "" },
      {
        label: "Refresh",
        onClick: async () => {
          await useStore.getState().refreshConn(connId);
          await useStore.getState().selectDatabase(connId, db);
        },
      }
    );
    return items;
  };

  const serverMenu = (target: Extract<MenuTarget, { kind: "server" }>): MenuItem[] => {
    const { connId, saved } = target;
    const c = useStore.getState().connections.find((x) => x.id === connId);
    const items: MenuItem[] = [
      {
        label: "New Query Tab",
        onClick: () => useStore.getState().newQueryTab(connId),
      },
      {
        label: "Refresh Tree",
        onClick: async () => {
          await useStore.getState().refreshConn(connId);
          if (c?.activeDatabase) await useStore.getState().selectDatabase(connId, c.activeDatabase);
        },
      },
      {
        label: "Set as Active Connection",
        onClick: () => useStore.getState().setActiveConn(connId),
      },
      { separator: true, label: "" },
    ];
    if (saved) {
      const bulkTargets =
        selectedSavedIds.size > 1 && selectedSavedIds.has(saved.id)
          ? savedList.filter((s) => selectedSavedIds.has(s.id))
          : [saved];
      items.push(
        {
          label: L("Edit Connection…", "Edit Koneksi…"),
          onClick: () => window.dispatchEvent(new CustomEvent("opensyog:edit-connection", { detail: saved })),
        },
        {
          label:
            bulkTargets.length > 1
              ? L(`Move ${bulkTargets.length} connections to Collection…`, `Pindahkan ${bulkTargets.length} koneksi ke Koleksi…`)
              : L("Move to Collection…", "Pindahkan ke Koleksi…"),
          onClick: () => moveSavedToCollection(bulkTargets),
        },
        { separator: true, label: "" }
      );
    }
    items.push(
      {
        label: "Copy Name",
        onClick: () => navigator.clipboard.writeText(c?.name ?? ""),
      },
      {
        label: "Disconnect",
        onClick: () => useStore.getState().closeConn(connId),
      }
    );
    return items;
  };

  const savedMenu = (target: Extract<MenuTarget, { kind: "saved" }>): MenuItem[] => {
    const { saved } = target;
    const bulkTargets =
      selectedSavedIds.size > 1 && selectedSavedIds.has(saved.id)
        ? savedList.filter((s) => selectedSavedIds.has(s.id))
        : [saved];
    return [
      {
        label: L("Open Connection", "Buka Koneksi"),
        onClick: () => void openSaved(saved),
      },
      { separator: true, label: "" },
      {
        label: L("Edit Connection…", "Edit Koneksi…"),
        onClick: () => window.dispatchEvent(new CustomEvent("opensyog:edit-connection", { detail: saved })),
      },
      {
        label:
          bulkTargets.length > 1
            ? L(`Move ${bulkTargets.length} connections to Collection…`, `Pindahkan ${bulkTargets.length} koneksi ke Koleksi…`)
            : L("Move to Collection…", "Pindahkan ke Koleksi…"),
        onClick: () => moveSavedToCollection(bulkTargets),
      },
      { separator: true, label: "" },
      {
        label: L("Delete Connection", "Hapus Koneksi"),
        danger: true,
        onClick: async () => {
          if (await tauriConfirm(t("confirmDeleteConn", { name: saved.name }))) {
            await useStore.getState().deleteSaved(saved.id);
          }
        },
      },
    ];
  };

  const collectionMenu = (target: Extract<MenuTarget, { kind: "collection" }>): MenuItem[] => [
    {
      label: `New Connection in "${target.name}"…`,
      onClick: () =>
        window.dispatchEvent(new CustomEvent("opensyog:new-connection", { detail: { group: target.name } })),
    },
    { separator: true, label: "" },
    {
      label: "Rename Collection…",
      onClick: () => void renameCollection(target.name),
    },
    {
      label: "Ungroup Collection",
      onClick: () => void ungroupCollection(target.name),
    },
  ];

  const dbMenu = (target: Extract<MenuTarget, { kind: "db" }>): MenuItem[] => {
    const { connId, db } = target;
    const c = useStore.getState().connections.find((x) => x.id === connId);
    const isMysql = c?.dbType === "mysql";
    const q = (s: string) => (isMysql ? `\`${db}\`` : `"${db}"`);
    return [
      {
        label: "Refresh",
        onClick: async () => {
          await useStore.getState().refreshConn(connId);
          await useStore.getState().selectDatabase(connId, db);
        },
      },
      { separator: true, label: "" },
      {
        label: "Schema Designer",
        onClick: () => openDesigner(connId, db, null, "schema-designer"),
      },
      {
        label: "Create Database…",
        onClick: async () => {
          const name = await useStore.getState().askInput(t("promptNewDb"));
          if (name)
            runSql(
              connId,
              `CREATE DATABASE ${isMysql ? `\`${name}\`` : `"${name}"`}`
            );
        },
      },
      {
        label: t("obCopyDbTo"),
        onClick: () => useStore.getState().openCopyDialog(connId, db),
      },
      {
        label: "Backup Database as SQL Dump…",
        onClick: () =>
          window.dispatchEvent(
            new CustomEvent("opensyog:backup-db", { detail: { connId, db } })
          ),
      },
      {
        label: "Import / Execute SQL File…",
        onClick: () =>
          window.dispatchEvent(
            new CustomEvent("opensyog:import-sql", { detail: { connId, db } })
          ),
      },
      {
        label: "Schema Synchronization Tool…",
        onClick: () => window.dispatchEvent(new CustomEvent("opensyog:schema-sync")),
      },
      {
        label: "Alter Database…",
        disabled: true,
      },
      {
        label: "Drop Database",
        danger: true,
        onClick: async () => {
          if (await confirm(t("obConfirmDropDb", { db })))
            runSql(connId, `DROP DATABASE ${q(db)}`, db);
        },
      },
      { separator: true, label: "" },
      {
        label: "Copy Name",
        onClick: () => navigator.clipboard.writeText(db),
      },
      {
        label: "Set as Active",
        onClick: () => useStore.getState().selectDatabase(connId, db),
      },
    ];
  };

  const tableMenu = (target: Extract<MenuTarget, { kind: "table" }>): MenuItem[] => {
    const { connId, db, table, objType } = target;
    const c = useStore.getState().connections.find((x) => x.id === connId);
    const isMysql = c?.dbType === "mysql";
    const isTable = objType === "tables";
    const tq = (s: string) => (isMysql ? `\`${s}\`` : `"${s}"`);
    const fq = `${isMysql ? `\`${db}\`` : `"${db}"`}.${tq(table)}`;

    // buka template SQL di tab query baru
    const openSqlTab = (sql: string) => {
      useStore.getState().newQueryTab(connId);
      const tabs = useStore.getState().queryTabs;
      const t = tabs[tabs.length - 1];
      if (t) useStore.getState().setQueryText(t.id, sql);
    };
    // buka tab query baru lalu langsung jalankan
    const runInNewTab = (sql: string) => {
      useStore.getState().newQueryTab(connId);
      const tabs = useStore.getState().queryTabs;
      const t = tabs[tabs.length - 1];
      if (t) {
        useStore.getState().setQueryText(t.id, sql);
        useStore.getState().runQuery(t.id, sql);
      }
    };

    const items: MenuItem[] = [
      {
        label: "Open Table",
        onClick: () => {
          useStore.getState().selectDatabase(connId, db).then(() =>
            useStore.getState().selectTable(connId, table)
          );
        },
      },
      {
        label: t("obCopyTableTo"),
        onClick: () => useStore.getState().openCopyDialog(connId, db, table),
      },
      {
        label: "View Structure (DESC)",
        onClick: () => {
          const sql = isMysql ? `DESC ${fq}` : `\\d ${fq}`;
          if (!isMysql) {
            runSql(connId, `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name='${table}' AND table_schema='public'`);
          } else runSql(connId, sql);
        },
      },
    ];

    const canSelect = objType === "tables" || objType === "views";
    if (canSelect) {
      items.push(
        { separator: true, label: "" },
        { label: `👁 ${t("obTop100")}`, onClick: () => runInNewTab(`SELECT * FROM ${fq} LIMIT 100;`) },
        { label: `🔢 ${t("obCountRows")}`, onClick: () => runInNewTab(`SELECT COUNT(*) AS count FROM ${fq};`) },
        {
          label: `📋 ${t("obCopySelectCols")}`,
          onClick: async () => {
            let cols: string[] =
              c?.schema?.find((s) => s.table.toLowerCase() === table.toLowerCase())?.columns.map((x) => x.name) ?? [];
            if (cols.length === 0) {
              try {
                const sc = await import("@tauri-apps/api/core").then(({ invoke }) =>
                  invoke<any[]>("get_schema", { id: connId, database: db })
                );
                cols =
                  sc?.find((x: any) => x.table.toLowerCase() === table.toLowerCase())?.columns.map((x: any) => x.name) ??
                  [];
              } catch {
                /* skema tak tersedia — fallback * */
              }
            }
            const colList = cols.length ? cols.map((c2) => tq(c2)).join(", ") : "*";
            navigator.clipboard.writeText(`SELECT ${colList}\nFROM ${fq}\nLIMIT 100;`);
            useStore.setState({ statusMessage: `SELECT ${table} disalin ke clipboard` });
          },
        },
      );
    }

    if (isTable) {
      items.push(
        { separator: true, label: "" },
        {
          label: "Create Table…",
          onClick: () => {
            openDesigner(connId, db, null);
          },
        },
        {
          label: "Alter Table…",
          onClick: () => {
            openDesigner(connId, db, table);
          },
        },
        {
          label: "Schema Designer",
          onClick: () => openDesigner(connId, db, null, "schema-designer"),
        },
        {
          label: "Manage Relations…",
          onClick: () => {
            const schema = c?.schema?.find((s) => s.table === table);
            const fks = schema?.foreign_keys ?? [];
            const fkList = fks.length
              ? fks.map((f) => `  -- ${f.column} → ${f.ref_table}.${f.ref_column}`).join("\n")
              : "  -- (belum ada relasi)";
            openSqlTab(
              `-- Relasi tabel ${table}:\n${fkList}\n\n-- Tambah relasi baru:\nALTER TABLE ${fq}\n  ADD CONSTRAINT fk_${table}_relasi\n  FOREIGN KEY (kolom_fk) REFERENCES ${isMysql ? "`tabel_sumber`" : '"tabel_sumber"'} (kolom_pk)\n  ON DELETE CASCADE ON UPDATE CASCADE;\n`
            );
          },
        },
        { separator: true, label: "" },
        {
          label: "Rename Table…",
          onClick: async () => {
            const name = await useStore.getState().askInput(t("obRenamePrompt", { table }));
            if (name)
              runSql(
                connId,
                `ALTER TABLE ${fq} RENAME TO ${isMysql ? `\`${name}\`` : `"${name}"`}`,
                db
              );
          },
        },
        {
          label: "Duplicate Table…",
          onClick: async () => {
            const name = await useStore.getState().askInput(t("obDuplicatePrompt", { table }), `${table}_copy`);
            if (!name) return;
            const nq = isMysql ? `\`${name}\`` : `"${name}"`;
            if (isMysql) {
              runSql(connId, `CREATE TABLE ${nq} LIKE ${fq}`, db);
              runSql(connId, `INSERT INTO ${nq} SELECT * FROM ${fq}`, db);
            } else {
              runSql(connId, `CREATE TABLE ${nq} AS SELECT * FROM ${fq}`, db);
            }
          },
        },
        {
          label: "Truncate Table",
          danger: true,
          onClick: async () => {
            if (await confirm(t("obConfirmTruncate", { table })))
              runSql(connId, `TRUNCATE TABLE ${fq}`, db);
          },
        },
        {
          label: "Drop Table",
          danger: true,
          onClick: async () => {
            if (await confirm(t("obConfirmDropTable", { table })))
              runSql(connId, `DROP TABLE ${fq}`, db);
          },
        }
      );
    } else {
      const typeKw =
        objType === "views"
          ? "VIEW"
          : objType === "procedures"
            ? "PROCEDURE"
            : objType === "functions"
              ? "FUNCTION"
              : objType === "triggers"
                ? "TRIGGER"
                : "EVENT";
      const typeLabel = typeKw.charAt(0) + typeKw.slice(1).toLowerCase();
      items.push(
        { separator: true, label: "" },
        {
          label: `Alter ${typeLabel}…`,
          onClick: () => {
            if (isMysql) {
              openSqlTab(`SHOW CREATE ${typeKw} ${fq};`);
            } else if (objType === "views") {
              openSqlTab(`SELECT pg_get_viewdef('${db}.${table}'::regclass, true);`);
            } else if (objType === "functions") {
              openSqlTab(`SELECT pg_get_functiondef('${db}.${table}'::regproc);`);
            } else {
              openSqlTab(`-- Definisi ${typeLabel} ${table} ada di katalog pg_catalog`);
            }
          },
        },
        {
          label: `Drop ${typeLabel}`,
          danger: true,
          onClick: async () => {
            if (await confirm(t("obConfirmDropObj", { type: typeLabel, table })))
              runSql(connId, `DROP ${typeKw} ${fq}`, db);
          },
        }
      );
    }

    items.push(
      { separator: true, label: "" },
      {
        label: "Copy as SELECT *",
        onClick: () =>
          navigator.clipboard.writeText(`SELECT * FROM ${fq} LIMIT 100;`),
      },
      {
        label: "Copy as INSERT…",
        onClick: async () => {
          const cols = await useStore.getState().askInput(t("obCopyInsertPrompt"));
          const cstr = cols ? ` (${cols})` : "";
          navigator.clipboard.writeText(
            `INSERT INTO ${fq}${cstr} VALUES ();`
          );
        },
      },
      { separator: true, label: "" },
      {
        label: "Backup / Dump SQL…",
        onClick: async () => {
          const { save } = await import("@tauri-apps/plugin-dialog");
          const { invoke } = await import("@tauri-apps/api/core");
          const path = await save({
            title: t("obDumpTitle", { table }),
            defaultPath: `${db}_${table}.sql`,
            filters: [{ name: "SQL", extensions: ["sql"] }],
          });
          if (!path) return;
          try {
            const n = await invoke<number>("dump_table", {
              id: connId,
              database: db,
              table,
              path,
            });
            useStore
              .getState()
              .setStatus(`Dump ${table}: ${n} ${t("rowsLabel")} → ${path}`);
          } catch (e: any) {
            notify(`${t("obDumpFailed")}: ${e}`);
          }
        },
      },
      {
        label: "Import CSV…",
        onClick: async () => {
          const { open } = await import("@tauri-apps/plugin-dialog");
          const { invoke } = await import("@tauri-apps/api/core");
          const path = await open({
            title: t("obImportCsvTitle", { table }),
            filters: [{ name: "CSV", extensions: ["csv", "txt"] }],
            multiple: false,
          });
          if (!path || typeof path !== "string") return;
          if (!(await confirm(t("obImportCsvConfirm", { target: fq }))))
            return;
          try {
            const n = await invoke<number>("import_csv", {
              id: connId,
              database: db,
              table,
              path,
            });
            useStore.getState().setStatus(`Import CSV: ${n} ${t("rowsLabel")} → ${fq}`);
            useStore.getState().refreshConn(connId);
            useStore.getState().selectDatabase(connId, db);
          } catch (e: any) {
            notify(`${t("obImportFailed")}: ${e}`);
          }
        },
      },
      { separator: true, label: "" },
      { label: "Refresh", onClick: () => useStore.getState().refreshConn(connId) },
      { label: "Copy Name", onClick: () => navigator.clipboard.writeText(table) },
    );
    return items;
  };

  const liveBySavedId = new Map<string, LiveConnInfo>();
  for (const c of connections) {
    if (c.savedId) liveBySavedId.set(c.savedId, c);
  }
  const adhocConns = connections.filter((c) => !c.savedId || !savedList.some((s) => s.id === c.savedId));

  // Build collections map + ungrouped list
  const collectionMap = new Map<string, SavedConnection[]>();
  const ungroupedSaved: SavedConnection[] = [];
  for (const sc of savedList) {
    const g = (sc.group ?? "").trim();
    if (g) {
      const arr = collectionMap.get(g) ?? [];
      arr.push(sc);
      collectionMap.set(g, arr);
    } else {
      ungroupedSaved.push(sc);
    }
  }
  const sortedCollections = Array.from(collectionMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));

  const savedMatchesFilter = (sc: SavedConnection, live?: LiveConnInfo) => {
    if (!f) return true;
    if (sc.name.toLowerCase().includes(f)) return true;
    if ((sc.group ?? "").toLowerCase().includes(f)) return true;
    if (live) {
      if (live.databases.some((db) => dbMatches(db))) return true;
      if (live.objects && GROUPS.some((g) => live.objects![g.key].some((n) => n.toLowerCase().includes(f)))) return true;
    }
    return false;
  };

  // Ordered flat list of visible saved connection IDs for Shift+Click range selection
  const flatVisibleSavedIds: string[] = [
    ...sortedCollections.flatMap(([, items]) =>
      items.filter((sc) => savedMatchesFilter(sc, liveBySavedId.get(sc.id))).map((sc) => sc.id)
    ),
    ...ungroupedSaved
      .filter((sc) => savedMatchesFilter(sc, liveBySavedId.get(sc.id)))
      .map((sc) => sc.id),
  ];

  const handleSavedSelectClick = (e: React.MouseEvent, savedId: string): boolean => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedSavedIds((prev) => {
        const next = new Set(prev);
        if (next.has(savedId)) next.delete(savedId);
        else next.add(savedId);
        return next;
      });
      setLastSelectedSavedId(savedId);
      return true;
    }
    if (e.shiftKey && lastSelectedSavedId) {
      e.preventDefault();
      e.stopPropagation();
      const a = flatVisibleSavedIds.indexOf(lastSelectedSavedId);
      const b = flatVisibleSavedIds.indexOf(savedId);
      if (a >= 0 && b >= 0) {
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        setSelectedSavedIds((prev) => {
          const next = new Set(prev);
          for (let k = lo; k <= hi; k++) next.add(flatVisibleSavedIds[k]);
          return next;
        });
      }
      setLastSelectedSavedId(savedId);
      return true;
    }
    setLastSelectedSavedId(savedId);
    if (selectedSavedIds.size > 0) setSelectedSavedIds(new Set());
    return false;
  };

  const renderLiveServer = (c: LiveConnInfo, saved?: SavedConnection) => {
    const srvKey = `srv:${c.id}`;
    const srvOpen = f ? true : isOpen(srvKey, true);
    return (
      <div key={c.id} className="ob-conn">
        <div
          className={
            "ob-node server" +
            (c.id === activeConnId ? " active" : "") +
            (saved && selectedSavedIds.has(saved.id) ? " conn-selected" : "")
          }
          style={c.color ? { boxShadow: `inset 3px 0 0 ${c.color}` } : undefined}
          onClick={(e) => {
            if (saved && handleSavedSelectClick(e, saved.id)) return;
            useStore.getState().setActiveConn(c.id);
          }}
          onDoubleClick={() => toggle(srvKey, true)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuPos({ x: e.clientX, y: e.clientY });
            setMenu({ kind: "server", connId: c.id, saved });
          }}
        >
          <span
            className="ob-tri"
            onClick={(e) => {
              e.stopPropagation();
              toggle(srvKey, true);
            }}
          >
            {srvOpen ? "▾" : "▸"}
          </span>
          <ServerIcon size={14} style={c.color ? { color: c.color } : undefined} />
          <span className="ob-label">{c.name}</span>
          <button
            type="button"
            className="ob-srv-close"
            title={t("menuDisconnect")}
            aria-label={t("menuDisconnect")}
            onClick={(e) => {
              e.stopPropagation();
              useStore.getState().closeConn(c.id);
            }}
          >
            ×
          </button>
        </div>
        {srvOpen && (
          <div className="ob-children">
            {c.databases
              .filter(
                (db) =>
                  dbMatches(db) ||
                  (db === c.activeDatabase &&
                    !!c.objects &&
                    GROUPS.some((g) =>
                      c.objects![g.key].some((n) => n.toLowerCase().includes(f))
                    ))
              )
              .map((db) => {
                const dbKey = `db:${c.id}:${db}`;
                const dbOpen = f ? true : isOpen(dbKey, db === c.activeDatabase);
                return (
                  <div key={db}>
                    <div
                      className={"ob-node db" + (db === c.activeDatabase ? " active" : "")}
                      onClick={() => {
                        if (c.id !== activeConnId) useStore.getState().setActiveConn(c.id);
                        useStore.getState().selectDatabase(c.id, db);
                      }}
                      onDoubleClick={() => insertToQuery(db + " ")}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setMenuPos({ x: e.clientX, y: e.clientY });
                        setMenu({ kind: "db", connId: c.id, db });
                      }}
                    >
                      <span
                        className="ob-tri"
                        onClick={(e) => {
                          e.stopPropagation();
                          const willOpen = !dbOpen;
                          toggle(dbKey, db === c.activeDatabase);
                          if (willOpen && db !== c.activeDatabase) {
                            if (c.id !== activeConnId) useStore.getState().setActiveConn(c.id);
                            useStore.getState().selectDatabase(c.id, db);
                          }
                        }}
                      >
                        {dbOpen ? "▾" : "▸"}
                      </span>
                      <DatabaseIcon size={14} />
                      <span className="ob-label">{db}</span>
                    </div>
                    {dbOpen && db === c.activeDatabase && c.objects && (
                      <div className="ob-children">
                        {GROUPS.map((g) => {
                          const items = c.objects![g.key].filter(
                            (n) => !f || dbMatches(db) || n.toLowerCase().includes(f)
                          );
                          const grpKey = `grp:${c.id}:${db}:${g.key}`;
                          const grpOpen = f ? true : isOpen(grpKey, true);
                          const hasCols = g.key === "tables" || g.key === "views";
                          if (f && items.length === 0) return null;
                          return (
                            <div key={g.key}>
                              <div
                                className="ob-node group"
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setMenuPos({ x: e.clientX, y: e.clientY });
                                  setMenu({ kind: "group", connId: c.id, db, group: g.key });
                                }}
                              >
                                <span
                                  className="ob-tri"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggle(grpKey, true);
                                  }}
                                >
                                  {grpOpen ? "▾" : "▸"}
                                </span>
                                <DbObjectIcon kind={g.key} size={13} />
                                <span className="ob-label">{g.label}</span>
                                <span className="ob-count">{c.objects![g.key].length}</span>
                              </div>
                              {grpOpen && (
                                <div className="ob-children">
                                  {items.map((name) => {
                                    const tblKey = `tbl:${c.id}:${db}:${name}`;
                                    const isActiveTbl =
                                      !!tableData &&
                                      tableData.connId === c.id &&
                                      tableData.database === db &&
                                      tableData.table === name;
                                    const tblOpen = hasCols && (f ? false : isOpen(tblKey, false));
                                    const cols = tblOpen
                                      ? c.schema?.find((s) => s.table === name)?.columns ?? []
                                      : [];
                                    return (
                                      <div key={name}>
                                        <div
                                          className={"ob-node leaf" + (isActiveTbl ? " active-table" : "")}
                                          onClick={() => {
                                            if (!hasCols) return;
                                            if (c.id !== activeConnId) useStore.getState().setActiveConn(c.id);
                                            useStore.getState().selectTable(c.id, name);
                                          }}
                                          onDoubleClick={() => insertToQuery(name + " ")}
                                          onContextMenu={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setMenuPos({ x: e.clientX, y: e.clientY });
                                            setMenu({
                                              kind: "table",
                                              connId: c.id,
                                              db,
                                              table: name,
                                              objType: g.key,
                                            });
                                          }}
                                        >
                                          {hasCols ? (
                                            <span
                                              className="ob-tri"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                toggle(tblKey, false);
                                              }}
                                            >
                                              {tblOpen ? "▾" : "▸"}
                                            </span>
                                          ) : (
                                            <span className="ob-tri ob-tri-empty" />
                                          )}
                                          <DbObjectIcon kind={g.key} size={14} />
                                          <span className="ob-label">{name}</span>
                                        </div>
                                        {tblOpen && (
                                          <div className="ob-children ob-cols">
                                            {cols.length === 0 && (
                                              <div className="ob-node col muted">
                                                <span className="ob-tri ob-tri-empty" />
                                                {t("obNoColumns")}
                                              </div>
                                            )}
                                            {cols.map((col) => (
                                              <div
                                                key={col.name}
                                                className="ob-node col"
                                                title={col.data_type}
                                                onDoubleClick={() => insertToQuery(col.name + " ")}
                                              >
                                                <span className="ob-tri ob-tri-empty" />
                                                {col.key === "PRI" ? <KeyIcon size={12} /> : <ColumnIcon size={12} />}
                                                <span className="ob-label">{col.name}</span>
                                                <span className="col-type">{col.data_type}</span>
                                              </div>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>
    );
  };

  const renderSavedItem = (sc: SavedConnection) => {
    const live = liveBySavedId.get(sc.id);
    if (live) return renderLiveServer(live, sc);
    const isConnecting = connectingId === sc.id;
    return (
      <div key={sc.id} className="ob-conn">
        <div
          className={"ob-node server offline" + (selectedSavedIds.has(sc.id) ? " conn-selected" : "")}
          style={sc.color ? { boxShadow: `inset 3px 0 0 ${sc.color}` } : undefined}
          title={`${sc.host}:${sc.port} — ${L("Double-click to connect · Ctrl/Shift+Click to multi-select", "Klik ganda untuk connect · Ctrl/Shift+Klik untuk pilih banyak")}`}
          onClick={(e) => {
            handleSavedSelectClick(e, sc.id);
          }}
          onDoubleClick={() => void openSaved(sc)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setMenuPos({ x: e.clientX, y: e.clientY });
            setMenu({ kind: "saved", saved: sc });
          }}
        >
          <span
            className="ob-tri"
            title="Connect"
            onClick={(e) => {
              e.stopPropagation();
              void openSaved(sc);
            }}
          >
            ▸
          </span>
          <ServerIcon size={14} className="ob-ic-offline" />
          <span className="ob-label">{sc.name}</span>
          {isConnecting && <span className="ob-count">…</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="object-browser">
      <div className="ob-header">
        <input
          className="table-search"
          placeholder={t("obSearchPlaceholder")}
          value={tableFilter}
          onChange={(e) => setTableFilter(e.target.value)}
          title={t("obSearchTip")}
        />
        {tableFilter && (
          <button
            className="search-clear"
            title={t("obClearSearch")}
            onClick={() => setTableFilter("")}
          >
            ×
          </button>
        )}
      </div>
      {selectedSavedIds.size > 0 && (
        <div className="ob-bulk-bar">
          <span className="ob-bulk-count">
            {L(`${selectedSavedIds.size} selected`, `${selectedSavedIds.size} dipilih`)}
          </span>
          <button
            type="button"
            className="ob-bulk-btn"
            onClick={() =>
              moveSavedToCollection(savedList.filter((s) => selectedSavedIds.has(s.id)))
            }
          >
            {L("Move to Collection…", "Pindah Koleksi…")}
          </button>
          <button
            type="button"
            className="search-clear"
            title={L("Clear selection", "Batal pilih")}
            onClick={() => setSelectedSavedIds(new Set())}
          >
            ×
          </button>
        </div>
      )}
      <div className="ob-tree">
        {/* Collections (folders) */}
        {sortedCollections.map(([groupName, items]) => {
          const visible = items.filter((sc) => savedMatchesFilter(sc, liveBySavedId.get(sc.id)));
          if (f && visible.length === 0) return null;
          const colKey = `col:${groupName}`;
          const colOpen = f ? true : isOpen(colKey, true);
          return (
            <div key={groupName} className="ob-collection">
              <div
                className="ob-node collection"
                onClick={() => toggle(colKey, true)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenuPos({ x: e.clientX, y: e.clientY });
                  setMenu({ kind: "collection", name: groupName });
                }}
              >
                <span className="ob-tri">{colOpen ? "▾" : "▸"}</span>
                <FolderIcon size={14} open={colOpen} />
                <span className="ob-label">{groupName}</span>
                <span className="ob-count">{items.length}</span>
              </div>
              {colOpen && (
                <div className="ob-children">
                  {visible.map(renderSavedItem)}
                </div>
              )}
            </div>
          );
        })}

        {/* Ungrouped saved connections */}
        {ungroupedSaved
          .filter((sc) => savedMatchesFilter(sc, liveBySavedId.get(sc.id)))
          .map(renderSavedItem)}

        {/* Ad-hoc live connections (not in savedList) */}
        {adhocConns.map((c) => renderLiveServer(c))}

        {savedList.length === 0 && connections.length === 0 && (
          <div className="ob-empty">
            No saved connections yet. Click <strong>New</strong> above to add one.
          </div>
        )}
      </div>

      {menu && (
        <ContextMenu
          x={menuPos.x}
          y={menuPos.y}
          items={
            menu.kind === "db"
              ? dbMenu(menu)
              : menu.kind === "server"
                ? serverMenu(menu)
                : menu.kind === "saved"
                  ? savedMenu(menu)
                  : menu.kind === "collection"
                    ? collectionMenu(menu)
                    : menu.kind === "group"
                      ? groupMenu(menu)
                      : tableMenu(menu)
          }
          onClose={() => setMenu(null)}
        />
      )}

      {moveTargets && moveTargets.length > 0 && (
        <div className="modal-backdrop">
          <div className="modal cfg-modal">
            <div className="cd-stripe" />
            <div className="cd-header">
              <div className="cd-header-main">
                <h2>{L("Move to Collection", "Pindahkan ke Koleksi")}</h2>
                <p className="cd-subtitle">
                  {moveTargets.length === 1
                    ? L(
                        `Choose an existing collection or type a new name for "${moveTargets[0].name}".`,
                        `Pilih koleksi yang ada atau ketik nama baru untuk "${moveTargets[0].name}".`
                      )
                    : L(
                        `Move ${moveTargets.length} selected connections into a collection.`,
                        `Pindahkan ${moveTargets.length} koneksi terpilih ke dalam satu koleksi.`
                      )}
                </p>
              </div>
              <button
                type="button"
                className="cd-close"
                onClick={() => setMoveTargets(null)}
                aria-label={t("close")}
              >
                ×
              </button>
            </div>
            <div className="cfg-body">
              {sortedCollections.length > 0 && (
                <div className="cfg-section">
                  <div className="cfg-section-title">{L("Existing Collections", "Koleksi Tersedia")}</div>
                  <div className="cfg-lang-grid">
                    {sortedCollections.map(([gName, items]) => {
                      const active =
                        moveTargets.length === 1 && (moveTargets[0].group ?? "").trim() === gName;
                      return (
                        <button
                          key={gName}
                          type="button"
                          className={"cfg-choice-card" + (active ? " active" : "")}
                          onClick={() => void applyMoveCollection(moveTargets, gName)}
                        >
                          <FolderIcon size={16} open={active} />
                          <span className="cfg-choice-meta">
                            <span className="cfg-choice-title">{gName}</span>
                            <span className="cfg-choice-desc">
                              {L(`${items.length} connection(s)`, `${items.length} koneksi`)}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className={
                        "cfg-choice-card" +
                        (moveTargets.length === 1 && !(moveTargets[0].group ?? "").trim() ? " active" : "")
                      }
                      onClick={() => void applyMoveCollection(moveTargets, null)}
                    >
                      <span className="cfg-choice-code">—</span>
                      <span className="cfg-choice-meta">
                        <span className="cfg-choice-title">{L("Ungrouped", "Tanpa Koleksi")}</span>
                        <span className="cfg-choice-desc">{L("Show at root level", "Tampilkan di level atas")}</span>
                      </span>
                    </button>
                  </div>
                </div>
              )}

              <label className="cd-field">
                <span className="cd-label">{L("Or create / enter collection name", "Atau buat / ketik nama koleksi baru")}</span>
                <input
                  type="text"
                  autoFocus
                  value={newColName}
                  onChange={(e) => setNewColName(e.target.value)}
                  placeholder={L("e.g. Office, Project, Freelance", "mis. Kantor, Project, Freelance")}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void applyMoveCollection(moveTargets, newColName);
                    }
                  }}
                />
              </label>
            </div>
            <div className="cd-footer">
              <button type="button" className="cd-btn-ghost" onClick={() => setMoveTargets(null)}>
                {t("cancel")}
              </button>
              <div className="cd-footer-right">
                <button
                  type="button"
                  className="cd-btn-primary"
                  onClick={() => void applyMoveCollection(moveTargets, newColName)}
                >
                  {t("save")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
