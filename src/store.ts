import { splitStatements } from "./sqlUtil";
import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { getT, L, useI18nStore } from "./i18n";

export interface QueryResult {
  columns: string[];
  columns_meta?: ColumnMeta[];
  rows: any[][];
  rows_affected: number;
  duration_ms: number;
  is_select: boolean;
}

export interface ColumnMeta {
  label: string;
  table: string;
  column: string;
  schema: string;
  pk: boolean;
}

export interface DbObjects {
  tables: string[];
  views: string[];
  procedures: string[];
  functions: string[];
  triggers: string[];
  events: string[];
}

export interface SavedConnection {
  id: string;
  name: string;
  db_type: string;
  host: string;
  port: number;
  user: string;
  database: string | null;
  ssl: boolean;
  save_password: boolean;
  ssh: SshConfig | null;
  color?: string | null;
  group?: string | null;
}

export interface SshConfig {
  host: string;
  port: number;
  user: string;
  password: string | null;
  private_key_path: string | null;
}

export interface ForeignKeyInfo {
  column: string;
  ref_table: string;
  ref_column: string;
}

export interface TableSchema {
  table: string;
  table_comment?: string | null;
  columns: { name: string; data_type: string; nullable: boolean; key: string; default: string | null; comment?: string | null }[];
  foreign_keys: ForeignKeyInfo[];
}

export interface LiveConnInfo {
  id: string;
  savedId: string | null;
  name: string;
  dbType: string;
  version: string;
  databases: string[];
  activeDatabase: string | null;
  objects: DbObjects | null;
  schema: TableSchema[] | null;
  color?: string | null;
}

export interface QueryTab {
  id: string;
  connId: string;
  title: string;
  text: string;
  result: QueryResult | null;
  results?: QueryResult[];
  activeResult?: number;
  running?: boolean;
  lastSql?: string;
  /** nama koneksi (sesi tersimpan) — dipakai pairing ulang saat reconnect */
  connName?: string | null;
  /** "designer" = tab Manage Table / Schema Designer (tidak disimpan ke sesi) */
  kind?: "query" | "table-designer" | "schema-designer";
  designerDb?: string;
  designerTable?: string | null;
}

/** Tab query tersimpan di sesi (localStorage), dipasangkan ke koneksi lewat savedId / nama. */
export interface SessionTab {
  title: string;
  text: string;
  connName: string | null;
  savedId?: string | null;
  active?: boolean;
}

export interface SessionOpenConn {
  savedId: string;
  activeDatabase: string | null;
}

export interface SavedSession {
  tabs: SessionTab[];
  bottomTab: string;
  history: string[];
  openConnections: SessionOpenConn[];
  activeSavedId: string | null;
}

const SESSION_KEY = "opensyog-session-v1";

export function persistSession() {
  try {
    const s = useStore.getState();
    const connById = new Map(s.connections.map((c) => [c.id, c]));
    const activeConn = s.connections.find((c) => c.id === s.activeConnId) ?? null;
    const data: SavedSession = {
      tabs: s.queryTabs
        .filter((t) => (t.kind ?? "query") === "query")
        .map((t) => {
          const c = connById.get(t.connId);
          return {
            title: t.title,
            text: t.text,
            connName: c?.name ?? t.connName ?? null,
            savedId: c?.savedId ?? (t as any).savedId ?? null,
            active: t.id === s.activeQueryTabId,
          };
        }),
      bottomTab: s.bottomTab,
      history: s.history.slice(0, 200),
      openConnections: s.connections
        .filter((c) => Boolean(c.savedId))
        .map((c) => ({
          savedId: c.savedId!,
          activeDatabase: c.activeDatabase ?? null,
        })),
      activeSavedId: activeConn?.savedId ?? null,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(data));
  } catch {
    // localStorage penuh / tidak tersedia — abaikan
  }
}

export function readSession(): SavedSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!Array.isArray(data.tabs)) return null;
    return {
      tabs: data.tabs,
      bottomTab: data.bottomTab ?? "query",
      history: Array.isArray(data.history) ? data.history : [],
      openConnections: Array.isArray(data.openConnections) ? data.openConnections : [],
      activeSavedId: typeof data.activeSavedId === "string" ? data.activeSavedId : null,
    };
  } catch {
    return null;
  }
}

/** Debounced persist + flush on window close — dipasang sekali di main.tsx. */
let sessionTimer: ReturnType<typeof setTimeout> | null = null;
let sessionRestoring = false;
export function initSessionPersistence() {
  useStore.subscribe((s, prev) => {
    if (sessionRestoring) return;
    if (
      s.queryTabs !== prev.queryTabs ||
      s.activeQueryTabId !== prev.activeQueryTabId ||
      s.activeConnId !== prev.activeConnId ||
      s.bottomTab !== prev.bottomTab ||
      s.connections !== prev.connections ||
      s.history !== prev.history
    ) {
      if (sessionTimer) clearTimeout(sessionTimer);
      sessionTimer = setTimeout(persistSession, 200);
    }
  });
  window.addEventListener("beforeunload", () => {
    if (!sessionRestoring) persistSession();
  });
}

export interface TableDataView {
  connId: string;
  database: string;
  table: string;
  limit: number;
  offset: number;
  result: QueryResult | null;
}

/** Snapshot state UI milik satu koneksi (tab query aktif, data grid, tab bawah). */
export interface ConnUi {
  activeTabId: string | null;
  tableData: TableDataView | null;
  bottomTab: "query" | "table" | "history" | "info" | "messages";
  selectedTable: string | null;
}

/** State bersih utk tampilan saat koneksi baru dibuka (query tab baru, grid kosong). */
const stashUi = {
  tableData: null,
  bottomTab: "query" as const,
  selectedTable: null,
};

interface Store {
  connections: LiveConnInfo[];
  activeConnId: string | null;
  savedList: SavedConnection[];
  queryTabs: QueryTab[];
  activeQueryTabId: string | null;
  selectedTable: string | null;
  tableFilter: string;
  statusMessage: string;
  queryError: string | null;
  tableData: TableDataView | null;
  bottomTab: "query" | "table" | "history" | "info" | "messages";
  history: string[];
  /** state UI per-koneksi (di-restore saat berpindah koneksi aktif) */
  connUi: Record<string, ConnUi>;
  /** error runtime terakhir (banner merah) — null jika bersih */
  appError: string | null;
  /** ringkasan log error terbaru (terbaru dulu, maks 200) */
  errorLog: string[];

  loadSaved: () => Promise<void>;
  restoreSessionConnections: () => Promise<void>;
  connectAdhoc: (params: any, name: string) => Promise<void>;
  connectSaved: (savedId: string) => Promise<void>;
  closeConn: (connId: string) => Promise<void>;
  setActiveConn: (connId: string) => void;
  selectDatabase: (connId: string, db: string) => Promise<void>;
  refreshConn: (connId: string) => Promise<void>;
  selectTable: (connId: string, table: string) => Promise<void>;
  setTableFilter: (f: string) => void;
  loadTableData: (connId: string, db: string, table: string, offset?: number, limit?: number) => Promise<void>;
  setTableOffset: (offset: number) => Promise<void>;
  setTableLimit: (limit: number) => Promise<void>;
  clearTableData: () => void;
  setBottomTab: (t: "query" | "table" | "history" | "info" | "messages") => void;
  clearHistory: () => void;
  setStatus: (msg: string) => void;

  newQueryTab: (connId: string) => void;
  openDesignerTab: (connId: string, db: string, table: string | null, kind: "table-designer" | "schema-designer") => void;
  closeQueryTab: (tabId: string) => void;
  setActiveQueryTab: (tabId: string) => void;
  renameQueryTab: (tabId: string, title: string) => void;
  setQueryText: (tabId: string, text: string) => void;
  runQuery: (tabId: string, sqlOverride?: string) => Promise<void>;
  runAllQueries: (tabId: string) => Promise<void>;
  setActiveResult: (tabId: string, idx: number) => void;
  saveConn: (conn: SavedConnection, password?: string) => Promise<void>;
  deleteSaved: (id: string) => Promise<void>;
  setAppError: (msg: string | null) => void;
  /** catat error ke log file lokal (via backend) + banner UI; return pesan ringkas */
  logError: (context: string, err: unknown) => void;
  clearErrorLog: () => void;
  promptState: { title: string; value: string } | null;
  queryMsg: string | null;
  copyDialog: { connId: string; db: string; preTable?: string } | null;
  openCopyDialog: (connId: string, db: string, preTable?: string) => Promise<void>;
  closeCopyDialog: () => void;
  copyTables: (a: { sourceId: string; sourceDb: string; tables: string[]; targetId: string; targetDb: string; structureOnly: boolean; dropIfExists: boolean }) => Promise<string>;
  askInput: (title: string, def?: string) => Promise<string | null>;
  setPromptValue: (v: string) => void;
  promptSubmit: () => void;
  promptCancel: () => void;
  snippets: Snippet[];
  addSnippet: (name: string, sql: string) => void;
  deleteSnippet: (id: string) => void;
}

export interface Snippet {
  id: string;
  name: string;
  sql: string;
}

const SNIP_KEY = "opensyog.snippets";
function loadSnippets(): Snippet[] {
  try {
    const v = JSON.parse(localStorage.getItem(SNIP_KEY) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function saveSnippets(list: Snippet[]) {
  try {
    localStorage.setItem(SNIP_KEY, JSON.stringify(list));
  } catch {
    /* localStorage tidak tersedia — abaikan */
  }
}

function nextQueryTitle(tabs: QueryTab[], connId: string): string {
  let max = 0;
  for (const t of tabs) {
    if (t.connId !== connId) continue;
    const m = /^Query\s*(\d+)$/i.exec(t.title.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `Query${max + 1}`;
}
let promptResolver: ((v: string | null) => void) | null = null;

/** Tulis baris log error ke file log backend (best-effort, tanpa await di caller). */
function writeBackendLog(line: string) {
  void invoke("log_error", { line }).catch(() => {
    /* backend log opsional — abaikan bila command tidak tersedia */
  });
}

/** Catat error ke store + file log lokal. Pesan dibatasi 400 char. */
function pushErrorLog(context: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  const short = msg.length > 400 ? msg.slice(0, 400) + "…" : msg;
  const stamp = new Date().toISOString();
  const line = `[${stamp}] ${context}: ${short}`;
  writeBackendLog(line);
  useStore.setState((s) => ({
    errorLog: [line, ...s.errorLog].slice(0, 200),
    appError: short,
  }));
}

function fmtQueryLine(q: string): string {
  const t = q.trim().replace(/\s+/g, " ");
  return t.length > 300 ? t.slice(0, 300) + "..." : t;
}
function parseErr(errStr: string): { code: string | null; msg: string } {
  const s = errStr.replace(/^SQL error:\s*/, "").trim();
  const m = s.match(/\((\d+)\):\s*([\s\S]*)$/);
  if (m) return { code: m[1], msg: m[2].replace(/[`']\s*$/, "").trim() };
  return { code: null, msg: s };
}
function blockOk(q: string, r: QueryResult, ms: number): string {
  const info = r.is_select ? `${r.rows.length} row(s) returned` : `${r.rows_affected} row(s) affected`;
  return `Query: ${fmtQueryLine(q)}\n\n${info}\n\nTotal Time : ${(ms / 1000).toFixed(3)} sec`;
}
function blockErr(q: string, errStr: string, ms: number): string {
  const { code, msg } = parseErr(errStr);
  return `Query: ${fmtQueryLine(q)}\n\n${code ? `Error Code: ${code}\n` : ""}${msg}\n\nTotal Time : ${(ms / 1000).toFixed(3)} sec`;
}

export const useStore = create<Store>((set, get) => ({
  connections: [],
  activeConnId: null,
  savedList: [],
  queryTabs: [],
  activeQueryTabId: null,
  selectedTable: null,
  tableFilter: "",
  statusMessage: "",
  queryError: null,
  tableData: null,
  bottomTab: "query",
  history: [],
  connUi: {},
  appError: null,
  errorLog: [],
  promptState: null,
  queryMsg: null,
  copyDialog: null,
  snippets: loadSnippets(),
  addSnippet: (name, sql) =>
    set((s) => {
      const list = [...s.snippets, { id: crypto.randomUUID(), name, sql }];
      saveSnippets(list);
      return { snippets: list };
    }),
  deleteSnippet: (id) =>
    set((s) => {
      const list = s.snippets.filter((x) => x.id !== id);
      saveSnippets(list);
      return { snippets: list };
    }),

  loadSaved: async () => {
    try {
      const list = await invoke<SavedConnection[]>("list_saved_connections");
      set({ savedList: list });
    } catch (e) {
      pushErrorLog("loadSaved", e);
    }
  },

  restoreSessionConnections: async () => {
    const sess = readSession();
    if (!sess || sess.openConnections.length === 0) return;
    const savedIds = new Set(get().savedList.map((s) => s.id));
    const toOpen = sess.openConnections.filter((oc) => savedIds.has(oc.savedId));
    if (toOpen.length === 0) return;
    sessionRestoring = true;
    try {
      let targetActiveId: string | null = null;
      for (const oc of toOpen) {
        if (get().connections.some((c) => c.savedId === oc.savedId)) continue;
        try {
          await get().connectSaved(oc.savedId);
          const live = get().connections.find((c) => c.savedId === oc.savedId);
          if (live) {
            if (oc.activeDatabase && live.databases.includes(oc.activeDatabase)) {
              await get().selectDatabase(live.id, oc.activeDatabase);
            }
            if (oc.savedId === sess.activeSavedId) {
              targetActiveId = live.id;
            }
          }
        } catch {
          // ignore offline/unreachable server during auto-restore; tabs stay preserved
        }
      }
      if (targetActiveId) {
        get().setActiveConn(targetActiveId);
      }
    } finally {
      sessionRestoring = false;
      persistSession();
    }
  },

  connectAdhoc: async (params, name) => {
    const id = crypto.randomUUID();
    const version = await invoke<string>("connect", { id, params });
    const conn: LiveConnInfo = {
      id,
      savedId: null,
      name,
      dbType: params.db_type,
      color: null,
      version,
      databases: [],
      activeDatabase: null,
      objects: null,
      schema: null,
    };
    const tabId = crypto.randomUUID();
    // pairing ulang tab sesi yang belum punya koneksi (restore setelah close paksa)
    const restoredTabs = get().queryTabs.filter((t) => !t.connId && t.connName === conn.name);
    set((s) => {
      // stash UI koneksi aktif lama, tampilkan view bersih utk koneksi baru
      const prevId = s.activeConnId;
      const connUi = { ...s.connUi };
      if (prevId && prevId !== id) {
        connUi[prevId] = {
          activeTabId: s.activeQueryTabId,
          tableData: s.tableData,
          bottomTab: s.bottomTab,
          selectedTable: s.selectedTable,
        };
      }
      return {
        ...stashUi,
        connUi,
        activeConnId: id,
        connections: [...s.connections, conn],
        queryTabs:
          restoredTabs.length > 0
            ? s.queryTabs.map((t) => (restoredTabs.some((r) => r.id === t.id) ? { ...t, connId: id } : t))
            : s.queryTabs,
        activeQueryTabId:
          restoredTabs.length > 0 ? restoredTabs[0].id : s.activeQueryTabId,
      };
    });
    await get().refreshConn(id);
  },

  connectSaved: async (savedId) => {
    const id = crypto.randomUUID();
    const version = await invoke<string>("connect_saved", { id, savedId });
    const saved = get().savedList.find((c) => c.id === savedId);
    const conn: LiveConnInfo = {
      id,
      savedId,
      name: saved?.name ?? savedId,
      dbType: saved?.db_type ?? "mysql",
      color: saved?.color ?? null,
      version,
      databases: [],
      activeDatabase: null,
      objects: null,
      schema: null,
    };
    const tabId = crypto.randomUUID();
    // pairing ulang tab sesi yang belum punya koneksi (restore setelah close/reopen)
    const restoredTabs = get().queryTabs.filter(
      (t) =>
        !t.connId &&
        (((t as any).savedId && (t as any).savedId === savedId) || t.connName === conn.name)
    );
    const preferredTab = restoredTabs.find((t) => (t as any).wasActive) ?? restoredTabs[0];
    set((s) => {
      // stash UI koneksi aktif lama; koneksi baru mulai dgn Query tab baru
      const prevId = s.activeConnId;
      const connUi = { ...s.connUi };
      if (prevId && prevId !== id) {
        connUi[prevId] = {
          activeTabId: s.activeQueryTabId,
          tableData: s.tableData,
          bottomTab: s.bottomTab,
          selectedTable: s.selectedTable,
        };
      }
      const newConnUi = { ...connUi };
      delete newConnUi[id];
      return {
        ...stashUi,
        connUi: newConnUi,
        activeConnId: id,
        connections: [...s.connections, conn],
        queryTabs:
          restoredTabs.length > 0
            ? s.queryTabs.map((t) => (restoredTabs.some((r) => r.id === t.id) ? { ...t, connId: id } : t))
            : [
                ...s.queryTabs,
                {
                  id: tabId,
                  connId: id,
                  title: nextQueryTitle(s.queryTabs, id),
                  text: `${getT(useI18nStore.getState().lang)("sqlPlaceholder")}\n`,
                  result: null,
                },
              ],
        activeQueryTabId: preferredTab ? preferredTab.id : tabId,
      };
    });
    await get().refreshConn(id);
  },

  closeConn: async (connId) => {
    try {
      await invoke("disconnect", { id: connId });
    } catch (e) {
      pushErrorLog(`disconnect(${connId})`, e); // koneksi mungkin sudah mati — tetap bersihkan UI
    }
    set((s) => {
      const connections = s.connections.filter((c) => c.id !== connId);
      const queryTabs = s.queryTabs.filter((t) => t.connId !== connId);
      const { [connId]: _closed, ...connUi } = s.connUi;
      if (s.activeConnId !== connId) {
        return { connections, queryTabs, connUi };
      }
      // fokus pindah ke koneksi tersisa → restore snapshot UI-nya
      const nextId = connections[connections.length - 1]?.id ?? null;
      const snap = nextId ? connUi[nextId] : undefined;
      let activeTabId = snap?.activeTabId ?? null;
      if (!activeTabId && nextId) {
        activeTabId = queryTabs.find((t) => t.connId === nextId)?.id ?? null;
      }
      return {
        connections,
        queryTabs,
        connUi,
        activeConnId: nextId,
        activeQueryTabId: activeTabId,
        tableData: snap?.tableData ?? null,
        bottomTab: snap?.bottomTab ?? "query",
        selectedTable: snap?.selectedTable ?? null,
      };
    });
  },

  setActiveConn: (connId) => {
    const s = get();
    if (s.activeConnId === connId) return;
    // simpan snapshot UI koneksi lama
    const prevId = s.activeConnId;
    const connUi = { ...s.connUi };
    if (prevId) {
      connUi[prevId] = {
        activeTabId: s.activeQueryTabId,
        tableData: s.tableData,
        bottomTab: s.bottomTab,
        selectedTable: s.selectedTable,
      };
    }
    // restore snapshot UI koneksi baru (fallback: tab pertama milik koneksi tsb)
    const snap = connUi[connId];
    let activeTabId = snap?.activeTabId ?? null;
    if (!activeTabId) {
      activeTabId = s.queryTabs.find((t) => t.connId === connId)?.id ?? null;
    }
    set({
      connUi,
      activeConnId: connId,
      activeQueryTabId: activeTabId,
      tableData: snap?.tableData ?? null,
      bottomTab: snap?.bottomTab ?? "query",
      selectedTable: snap?.selectedTable ?? null,
    });
  },

  selectDatabase: async (connId, db) => {
    try {
      const objects = await invoke<DbObjects>("list_objects", { id: connId, database: db });
      let schema: TableSchema[] | null = null;
      try {
        schema = await invoke<TableSchema[]>("get_schema", { id: connId, database: db });
      } catch {
        schema = null; // schema opsional (DB tanpa akses information_schema)
      }
      set((s) => ({
        connections: s.connections.map((c) =>
          c.id === connId ? { ...c, activeDatabase: db, objects, schema } : c
        ),
        selectedTable: null,
      }));
      // set database default di koneksi (USE db) agar query tanpa prefix db jalan
      try {
        await invoke("use_database", { id: connId, database: db });
      } catch {
        /* use_database opsional (mis. Postgres) */
      }
    } catch (e) {
      // error list_objects TIDAK boleh silent — tampilkan di UI + log file
      pushErrorLog(`selectDatabase(${db})`, e);
    }
  },

  refreshConn: async (connId) => {
    try {
      const databases = await invoke<string[]>("list_databases", { id: connId });
      set((s) => ({
        connections: s.connections.map((c) =>
          c.id === connId ? { ...c, databases } : c
        ),
      }));
      const conn = get().connections.find((c) => c.id === connId);
      if (conn?.activeDatabase) {
        await get().selectDatabase(connId, conn.activeDatabase);
      }
    } catch (e) {
      pushErrorLog(`refreshConn(${connId})`, e);
    }
  },

  selectTable: async (connId, table) => {
    const conn = get().connections.find((c) => c.id === connId);
    const db = conn?.activeDatabase;
    if (!db) return;
    set({ selectedTable: table });
    await get().loadTableData(connId, db, table, 0);
    set({ bottomTab: "table" });
  },

  loadTableData: async (connId, db, table, offset = 0, limit = 1000) => {
    const effLimit = limit === 0 ? 1_000_000_000 : limit; // 0 = tampilkan semua
    try {
      const result = await invoke<QueryResult>("select_rows", {
        id: connId,
        database: db,
        table,
        limit: effLimit,
        offset,
      });
      set({
        tableData: { connId, database: db, table, limit, offset, result },
        selectedTable: table,
        statusMessage: result.is_select
          ? `${table}: ${result.rows.length} baris • ${result.duration_ms} ms`
          : "",
      });
    } catch (e) {
      pushErrorLog(`loadTableData(${db}.${table})`, e);
    }
  },

  setTableOffset: async (offset) => {
    const td = get().tableData;
    if (!td) return;
    await get().loadTableData(td.connId, td.database, td.table, offset, td.limit);
  },

  setTableLimit: async (limit) => {
    const td = get().tableData;
    if (!td) return;
    await get().loadTableData(td.connId, td.database, td.table, 0, limit);
  },

  clearTableData: () => set({ tableData: null, bottomTab: "query" }),

  setBottomTab: (t) => set({ bottomTab: t }),
  clearHistory: () => set({ history: [] }),

  setTableFilter: (f) => set({ tableFilter: f }),

  setStatus: (msg) => set({ statusMessage: msg }),

  askInput: (title, def = "") =>
    new Promise<string | null>((resolve) => {
      promptResolver = resolve;
      set({ promptState: { title, value: def } });
    }),
  setPromptValue: (v) => set((s) => (s.promptState ? { promptState: { ...s.promptState, value: v } } : {})),
  promptSubmit: () => {
    const st = get().promptState;
    const r = promptResolver; promptResolver = null;
    set({ promptState: null });
    r?.(st ? st.value : null);
  },
  promptCancel: () => {
    const r = promptResolver; promptResolver = null;
    set({ promptState: null });
    r?.(null);
  },

  newQueryTab: (connId) => {
    set((s) => {
      const tab: QueryTab = {
        id: crypto.randomUUID(),
        connId,
        title: nextQueryTitle(s.queryTabs, connId),
        text: `${getT(useI18nStore.getState().lang)("sqlPlaceholder")}\n`,
        result: null,
      };
      return { queryTabs: [...s.queryTabs, tab], activeQueryTabId: tab.id };
    });
  },

  openDesignerTab: (connId, db, table, kind) => {
    const existing = get().queryTabs.find(
      (t) =>
        t.kind === kind &&
        t.connId === connId &&
        t.designerDb === db &&
        (t.designerTable ?? null) === (table ?? null)
    );
    if (existing) {
      set({ activeQueryTabId: existing.id });
      return;
    }
    const base = kind === "schema-designer" ? "Schema Designer" : table ? `Manage: ${table}` : "Create Table";
    const id = crypto.randomUUID();
    const tab: QueryTab = {
      id,
      connId,
      title: base,
      text: "",
      result: null,
      kind,
      designerDb: db,
      designerTable: table,
    };
    set((s) => ({ queryTabs: [...s.queryTabs, tab], activeQueryTabId: id }));
  },

  closeQueryTab: (tabId) =>
    set((s) => {
      const closed = s.queryTabs.find((t) => t.id === tabId);
      const tabs = s.queryTabs.filter((t) => t.id !== tabId);
      let active = s.activeQueryTabId;
      if (active === tabId) {
        // fallback: tab lain milik koneksi yang sama (bukan koneksi lain)
        const same = closed ? tabs.filter((t) => t.connId === closed.connId) : tabs;
        active = same[same.length - 1]?.id ?? null;
      }
      return { queryTabs: tabs, activeQueryTabId: active };
    }),

  setActiveQueryTab: (tabId) => set({ activeQueryTabId: tabId }),

  setQueryText: (tabId, text) =>
    set((s) => ({
      queryTabs: s.queryTabs.map((t) => (t.id === tabId ? { ...t, text } : t)),
    })),

  renameQueryTab: (tabId, title) =>
    set((s) => ({
      queryTabs: s.queryTabs.map((t) => (t.id === tabId ? { ...t, title } : t)),
    })),

  runQuery: async (tabId, sqlOverride) => {
    const tab = get().queryTabs.find((t) => t.id === tabId);
    if (!tab) return;
    const raw = (sqlOverride ?? tab.text).trim();
    if (!raw) return;
    const sql = raw.replace(/;+\s*$/, "");
    const t0 = Date.now();
    const conn0 = get().connections.find((c) => c.id === tab.connId);
    set((s) => ({
      queryTabs: s.queryTabs.map((t) => (t.id === tabId ? { ...t, running: true } : t)),
      statusMessage: L("⏳ Running query…", "⏳ Menjalankan query…"),
      bottomTab: "query",
      queryError: null,
    }));
    try {
      // pastikan konteks database = database aktif (hindari nyasar ke information_schema)
      if (conn0?.activeDatabase) {
        try { await invoke("use_database", { id: tab.connId, database: conn0.activeDatabase }); } catch { /* best-effort */ }
      }
      const result = await invoke<QueryResult>("execute", { id: tab.connId, sql });
      const ms = Date.now() - t0;
      set((s) => ({
        queryTabs: s.queryTabs.map((t) =>
          t.id === tabId ? { ...t, result, results: [result], activeResult: 0, running: false, lastSql: sql } : t
        ),
        statusMessage: result.is_select
          ? L(`${result.rows.length} row(s) • ${result.duration_ms} ms`, `${result.rows.length} baris • ${result.duration_ms} ms`)
          : L(`${result.rows_affected} row(s) affected • ${result.duration_ms} ms`, `${result.rows_affected} baris terpengaruh • ${result.duration_ms} ms`),
        history: [sql, ...s.history.filter((h) => h !== sql)].slice(0, 200),
        queryMsg: `1 queries executed, 1 success, 0 errors, 0 warnings\n\n` + blockOk(sql, result, ms),
        bottomTab: "query",
        queryError: null,
      }));
    } catch (e: any) {
      const ms = Date.now() - t0;
      const errResult: QueryResult = { columns: [], rows: [], rows_affected: 0, duration_ms: 0, is_select: false };
      set((s) => ({
        queryTabs: s.queryTabs.map((t) =>
          t.id === tabId ? { ...t, result: errResult, results: [errResult], activeResult: 0, running: false } : t
        ),
        statusMessage: `ERROR: ${e}`,
        queryError: String(e),
        queryMsg: `1 queries executed, 0 success, 1 errors, 0 warnings\n\n` + blockErr(sql, String(e), ms),
        bottomTab: "messages",
      }));
      writeBackendLog(`[${new Date().toISOString()}] runQuery [${sql.slice(0, 120)}]: ${e}`);
    }
  },

  runAllQueries: async (tabId) => {
    const tab = get().queryTabs.find((t) => t.id === tabId);
    if (!tab || !tab.text.trim()) return;
    const stmts = splitStatements(tab.text).map((x) => x.text.trim()).filter(Boolean);
    if (stmts.length === 0) return;
    if (stmts.length === 1) return get().runQuery(tabId, stmts[0]);
    set((s) => ({
      queryTabs: s.queryTabs.map((t) => (t.id === tabId ? { ...t, running: true } : t)),
      statusMessage: L(`⏳ Running ${stmts.length} queries…`, `⏳ Menjalankan ${stmts.length} query…`),
      bottomTab: "query",
    }));
    const results: QueryResult[] = [];
    const blocks: string[] = [];
    let ok = 0, err = 0;
    const t0 = Date.now();
    for (const st of stmts) {
      const s0 = Date.now();
      try {
        const r = await invoke<QueryResult>("execute", { id: tab.connId, sql: st.replace(/;+\s*$/, "") });
        results.push(r);
        blocks.push(blockOk(st, r, Date.now() - s0));
        ok++;
      } catch (e: any) {
        results.push({ columns: ["error"], rows: [[String(e)]], rows_affected: 0, duration_ms: 0, is_select: true });
        blocks.push(blockErr(st, String(e), Date.now() - s0));
        err++;
        writeBackendLog(`[${new Date().toISOString()}] runAll [${st.slice(0, 120)}]: ${e}`);
      }
    }
    const totalS = ((Date.now() - t0) / 1000).toFixed(3);
    set((s) => ({
      queryTabs: s.queryTabs.map((t) =>
        t.id === tabId ? { ...t, results, activeResult: 0, result: results[0], running: false } : t
      ),
      statusMessage: err > 0
        ? `${stmts.length} query • ${ok} ok, ${err} error • exec ${totalS} s`
        : L(`${results.length} queries executed • exec ${totalS} s`, `${results.length} query dijalankan • exec ${totalS} s`),
      history: [tab.text.trim(), ...s.history.filter((h) => h !== tab.text.trim())].slice(0, 200),
      queryMsg: `${stmts.length} queries executed, ${ok} success, ${err} errors, 0 warnings\n\n` + blocks.join("\n\n---\n\n"),
      bottomTab: err > 0 ? "messages" : "query",
      queryError: err > 0 ? `${err} error(s)` : null,
    }));
  },

  setActiveResult: (tabId, idx) =>
    set((s) => ({
      queryTabs: s.queryTabs.map((t) =>
        t.id === tabId ? { ...t, activeResult: idx, result: t.results?.[idx] ?? t.result } : t
      ),
    })),

  openCopyDialog: async (connId, db, preTable) => {
    const c = get().connections.find((x) => x.id === connId);
    if (c && c.activeDatabase !== db) {
      await get().selectDatabase(connId, db);
    }
    set({ copyDialog: { connId, db, preTable } });
  },
  closeCopyDialog: () => set({ copyDialog: null }),
  copyTables: async (a) =>
    await invoke<string>("copy_tables", {
      sourceId: a.sourceId,
      sourceDb: a.sourceDb,
      tables: a.tables,
      targetId: a.targetId,
      targetDb: a.targetDb,
      structureOnly: a.structureOnly,
      dropIfExists: a.dropIfExists,
    }),

  saveConn: async (conn, password) => {
    try {
      await invoke("save_connection", { conn });
      if (conn.save_password && password !== undefined) {
        await invoke("store_connection_password", { id: conn.id, password });
      }
      await get().loadSaved();
    } catch (e) {
      pushErrorLog("saveConn", e);
      throw e;
    }
  },

  deleteSaved: async (id) => {
    try {
      await invoke("delete_connection", { id });
      await get().loadSaved();
    } catch (e) {
      pushErrorLog("deleteSaved", e);
      throw e;
    }
  },

  setAppError: (msg) => set({ appError: msg }),

  logError: (context, err) => pushErrorLog(context, err),

  clearErrorLog: () => set({ errorLog: [], appError: null }),
}));
