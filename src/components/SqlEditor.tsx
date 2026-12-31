import { useEffect, useRef, useState } from "react";
import { EditorView, keymap, highlightActiveLine, lineNumbers, highlightActiveLineGutter } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { sql } from "@codemirror/lang-sql";
import { syntaxHighlighting, HighlightStyle, bracketMatching } from "@codemirror/language";
import { tags as T } from "@lezer/highlight";
import { defaultKeymap, history, historyKeymap, toggleComment, selectAll } from "@codemirror/commands";
import { autocompletion, startCompletion, acceptCompletion } from "@codemirror/autocomplete";
import { search, searchKeymap } from "@codemirror/search";
import { useStore, QueryTab, TableSchema } from "../store";
import { invoke } from "@tauri-apps/api/core";
import { setEditorView, getRunSql, getAllSql, replaceAllSql, openSearch } from "../editorBridge";
import { statementAtCursor } from "../sqlUtil";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import ContextMenu, { MenuItem } from "./ContextMenu";
import TableDesigner from "./TableDesigner";
import SchemaDesigner from "./SchemaDesigner";
import { useI18n } from "../i18n";

const language = new Compartment();
const theme = new Compartment();

const sqlHighlight = HighlightStyle.define([
  { tag: T.keyword, color: "var(--cm-keyword)", fontWeight: "600" },
  { tag: [T.string, T.special(T.string), T.character], color: "var(--cm-string)" },
  { tag: [T.number, T.bool, T.null], color: "var(--cm-number)" },
  { tag: [T.comment, T.lineComment, T.blockComment], color: "var(--cm-comment)", fontStyle: "italic" },
  { tag: [T.function(T.variableName), T.function(T.propertyName)], color: "var(--cm-func)" },
  { tag: T.typeName, color: "var(--cm-type)" },
  { tag: T.operator, color: "var(--cm-op)" },
]);

const SQL_KEYWORDS = [
  "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "JOIN",
  "LEFT", "RIGHT", "INNER", "OUTER", "GROUP", "ORDER", "BY", "LIMIT", "OFFSET",
  "CREATE", "ALTER", "DROP", "TABLE", "VIEW", "INDEX", "VALUES", "INTO", "SET",
  "AND", "OR", "NOT", "NULL", "IS", "AS", "ON", "DISTINCT", "HAVING", "UNION",
  "EXISTS", "COUNT", "SUM", "AVG", "MIN", "MAX", "LIKE", "IN", "BETWEEN",
  "TRUNCATE", "RENAME", "TO", "ADD", "COLUMN", "PRIMARY", "KEY", "FOREIGN",
  "REFERENCES", "CONSTRAINT", "CASCADE", "IF", "DESC", "ASC",
];

const SQL_FUNCTIONS = [
  "NOW", "CURDATE", "CURTIME", "DATE", "DATE_FORMAT", "DATEDIFF", "DATE_ADD", "DATE_SUB",
  "YEAR", "MONTH", "DAY", "ROUND", "FLOOR", "CEIL", "ABS", "MOD",
  "COALESCE", "IFNULL", "NULLIF", "GREATEST", "LEAST",
  "CONCAT", "CONCAT_WS", "SUBSTRING", "LEFT", "RIGHT", "TRIM", "LTRIM", "RTRIM",
  "LENGTH", "CHAR_LENGTH", "UPPER", "LOWER", "REPLACE", "LPAD", "RPAD", "REPEAT",
  "CAST", "CONVERT", "GROUP_CONCAT", "ROW_NUMBER", "RANK", "DENSE_RANK",
  "JSON_EXTRACT", "UNIX_TIMESTAMP", "FROM_UNIXTIME", "MD5",
];

type Ref = { db?: string; table: string };

/** Ambil map alias → {db, tabel} dari teks SQL (FROM/JOIN/UPDATE/INTO db.tabel [AS] a).
 *  Mendukung segmen ber-backtick maupun polos, serta kualifikasi database. */
function getAliasMap(text: string): Map<string, Ref> {
  const map = new Map<string, Ref>();
  const SEG = "(?:`[^`]+`|[\\w$]+)";
  const IDENT = `${SEG}(?:\\s*\\.\\s*${SEG})*`;
  const STOP = "ON|USING|WHERE|INNER|LEFT|RIGHT|FULL|CROSS|STRAIGHT_JOIN|JOIN|AND|OR|GROUP|ORDER|HAVING|LIMIT|UNION|SET|VALUES|AS";
  const re = new RegExp(
    `\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(${IDENT})(?:\\s+(?:AS\\s+)?(?!(?:${STOP})\\b)([A-Za-z_]\\w*))?`,
    "gi"
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!m[2]) continue;
    const segs = m[1].replace(/`/g, "").split(".").map((x) => x.trim()).filter(Boolean);
    const table = segs[segs.length - 1];
    const db = segs.length >= 2 ? segs[segs.length - 2] : undefined;
    map.set(m[2].toLowerCase(), { db, table });
  }
  return map;
}

// Cache skema per (koneksi, database) agar kolom lintas-database bisa di-autocomplete.
const schemaCache = new Map<string, TableSchema[]>();
async function getDbSchema(connId: string, db: string): Promise<TableSchema[]> {
  const key = connId + "::" + db.toLowerCase();
  const cached = schemaCache.get(key);
  if (cached) return cached;
  try {
    const sc = await invoke<TableSchema[]>("get_schema", { id: connId, database: db });
    const arr = sc ?? [];
    if (arr.length) schemaCache.set(key, arr);
    return arr;
  } catch {
    return [];
  }
}

type Comp = { label: string; type: string; detail?: string; apply?: string };
function tableComps(ts: TableSchema): Comp[] {
  return ts.columns.map((c) => ({
    label: c.name,
    type: "property",
    detail: (c.key === "PRI" ? "🔑 " : "") + (c.data_type || ""),
  }));
}
function colsOf(schema: TableSchema[], table: string): Comp[] {
  const ts = schema.find((s) => s.table.toLowerCase() === table.toLowerCase());
  return ts ? tableComps(ts) : [];
}

export default function SqlEditor() {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const activeTabId = useStore((s) => s.activeQueryTabId);
  const tab = useStore((s) => s.queryTabs.find((t) => t.id === s.activeQueryTabId));
  const activeConnId = useStore((s) => s.activeConnId);
  const conn = useStore((s) => s.connections.find((c) => c.id === activeConnId));
  const [ectx, setEctx] = useState<{ x: number; y: number } | null>(null);
  // filter di luar selektor: selektor yang mengembalikan array baru tiap render
  // memicu infinite re-render (useSyncExternalStore)
  const tabs = useStore((s) => s.queryTabs).filter((t) => t.connId === activeConnId);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState("");
  const [closing, setClosing] = useState<QueryTab | null>(null);
  const PLACEHOLDERS = [
    "-- Tulis SQL di sini — F9 atau Ctrl/Cmd+Enter untuk eksekusi",
    "-- Write SQL here — press F9 or Ctrl/Cmd+Enter to execute",
  ];

  // (re)create editor saat ganti tab aktif (skip tab designer — editor tidak dirender)
  useEffect(() => {
    if (!ref.current || !tab || tab.kind) return;
    if (viewRef.current) viewRef.current.destroy();

    const view = new EditorView({
      parent: ref.current,
      state: EditorState.create({
        doc: tab.text,
        extensions: [
          language.of(sql()),
          theme.of([]),
          syntaxHighlighting(sqlHighlight),
          bracketMatching(),
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightActiveLine(),
          history(),
          search({ top: true }),
          autocompletion({
            icons: false,
            activateOnTyping: true,
            override: [
              async (ctx) => {
                const before = ctx.state.doc.sliceString(0, ctx.pos);
                const chainMatch = before.match(/[A-Za-z0-9_$.`"]*$/);
                const chain = chainMatch ? chainMatch[0] : "";
                if (!chain && !ctx.explicit) return null;

                // baca state terbaru (schema bisa datang setelah editor dibuat)
                const st = useStore.getState();
                const conn = st.connections.find((c) => c.id === tab.connId);
                const schema = conn?.schema ?? null;
                const schemaFind = (t: string) =>
                  schema?.find((s) => s.table.toLowerCase() === t.toLowerCase());
                const schemaTables = schema
                  ? schema.map((s) => s.table)
                  : conn?.objects?.tables ?? [];

                const strip = (s: string) => s.replace(/[`"]/g, "");
                const parts = chain.split(".");
                const lastSeg = parts[parts.length - 1] ?? "";
                const from = ctx.pos - lastSeg.length;
                const docText = ctx.state.doc.toString();
                const aliasMap = getAliasMap(docText);

                const mk = (label: string, type: string, apply?: string) => ({
                  label,
                  type,
                  apply: apply ?? label,
                });

                // ===== hierarkis: ada titik (db. / tabel. / alias. / db.tabel.) =====
                if (parts.length > 1 || chain.endsWith(".")) {
                  const refs = parts.slice(0, -1).map(strip).filter(Boolean);
                  const activeDb = conn?.activeDatabase ?? null;
                  const isDb = (r: string) =>
                    (conn?.databases ?? []).some((d) => d.toLowerCase() === r.toLowerCase());
                  let columns: Comp[] = [];
                  let tables: string[] = [];

                  if (refs.length === 1) {
                    const r = refs[0];
                    const rl = r.toLowerCase();
                    const al = aliasMap.get(rl);
                    if (al) {
                      // alias → kolom tabel yg dirujuk (pakai db-nya bila ada, else db aktif)
                      const db = al.db ?? activeDb;
                      if (db) columns = colsOf(await getDbSchema(tab.connId, db), al.table);
                    } else if (isDb(r) && rl !== activeDb?.toLowerCase()) {
                      // nama database lain → daftar tabelnya (fetch skema db itu)
                      tables = (await getDbSchema(tab.connId, r)).map((sc) => sc.table);
                    } else if (isDb(r) || rl === activeDb?.toLowerCase()) {
                      tables = schemaTables;
                    } else {
                      // anggap nama tabel di db aktif → kolomnya
                      const ts = schemaFind(r);
                      if (ts) columns = tableComps(ts);
                      else if (activeDb) columns = colsOf(await getDbSchema(tab.connId, activeDb), r);
                    }
                  } else if (refs.length >= 2) {
                    const d = refs[refs.length - 2];
                    const t = refs[refs.length - 1];
                    const al = aliasMap.get(d.toLowerCase());
                    if (al) {
                      const db = al.db ?? activeDb;
                      if (db) columns = colsOf(await getDbSchema(tab.connId, db), al.table);
                    } else if (isDb(d)) {
                      // db.tabel. → kolom tabel di database d
                      columns = colsOf(await getDbSchema(tab.connId, d), t);
                    } else {
                      const ts = schemaFind(t);
                      if (ts) columns = tableComps(ts);
                    }
                  }

                  const options = [
                    ...columns,
                    ...tables.map((t) => mk(t, "table")),
                  ];
                  if (columns.length > 0) options.push(mk("*", "keyword"));
                  if (options.length === 0) return null;
                  return { from, options, validFor: /^[\w`]*$/ };
                }

                // ===== tanpa titik: keyword + fungsi + database + tabel + alias =====
                const options = [
                  ...SQL_KEYWORDS.map((k) => mk(k, "keyword", k + " ")),
                  ...SQL_FUNCTIONS.map((f) => mk(f, "function", f + "(")),
                  ...(conn?.databases ?? []).map((d) => mk(d, "database")),
                  ...schemaTables.map((t) => mk(t, "table")),
                  ...[...aliasMap.keys()].map((a) => mk(a, "variable")),
                ];
                return { from, options, validFor: /^[\w`]*$/ };
              },
            ],
          }),
          keymap.of([
            { key: "Tab", run: acceptCompletion },
            { key: "Mod-/", run: toggleComment },
            {
              key: "F9",
              run: (view) => {
                const sel = view.state.selection.main;
                const doc = view.state.doc.toString();
                const sqlToRun = sel.from !== sel.to ? doc.slice(sel.from, sel.to) : statementAtCursor(doc, sel.head);
                useStore.getState().runQuery(tab.id, sqlToRun);
                return true;
              },
            },
            {
              key: "Mod-Enter",
              preventDefault: true,
              run: (view) => {
                const sel = view.state.selection.main;
                const doc = view.state.doc.toString();
                const sqlToRun = sel.from !== sel.to ? doc.slice(sel.from, sel.to) : statementAtCursor(doc, sel.head);
                useStore.getState().runQuery(tab.id, sqlToRun);
                return true;
              },
            },
            ...searchKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            useStore.getState().setQueryText(tab.id, u.state.doc.toString());
            // picu autocomplete tepat setelah pengguna mengetik "." (db./tabel./alias.)
            let typedDot = false;
            for (const tr of u.transactions) {
              if (!tr.isUserEvent("input")) continue;
              tr.changes.iterChanges((_fa, _ta, _fb, _tb, ins) => {
                if (ins.length && ins.sliceString(ins.length - 1) === ".") typedDot = true;
              });
            }
            if (typedDot) {
              const v = u.view;
              setTimeout(() => { if (viewRef.current === v) startCompletion(v); }, 0);
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    setEditorView(view);
    return () => {
      view.destroy();
      viewRef.current = null;
      setEditorView(null);
    };
  }, [activeTabId, tab?.connId]);

  const copySel = () => {
    const v = viewRef.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    navigator.clipboard.writeText(v.state.sliceDoc(from, to));
  };
  const cutSel = () => {
    const v = viewRef.current;
    if (!v) return;
    const { from, to } = v.state.selection.main;
    navigator.clipboard.writeText(v.state.sliceDoc(from, to));
    if (from !== to) v.dispatch({ changes: { from, to, insert: "" } });
    v.focus();
  };
  const pasteClip = async () => {
    const v = viewRef.current;
    if (!v) return;
    try {
      const t = await navigator.clipboard.readText();
      const { from, to } = v.state.selection.main;
      v.dispatch({ changes: { from, to, insert: t }, selection: { anchor: from + t.length } });
      v.focus();
    } catch {
      /* clipboard tidak tersedia */
    }
  };
  const doFormatEditor = async () => {
    const all = getAllSql();
    if (!all || !all.trim()) return;
    try {
      // @ts-ignore dependency opsional (npm i sql-formatter)
      const mod: any = await import("sql-formatter");
      const language =
        conn?.dbType === "postgres" ? "postgresql" : conn?.dbType === "sqlite" ? "sqlite" : "mysql";
      replaceAllSql(mod.format(all, { language, keywordCase: "upper" }));
      useStore.setState({ statusMessage: t("tbSqlFormatted") });
    } catch (e) {
      useStore.setState({ statusMessage: `${t("tbFormatFailed")}: ${e}` });
    }
  };
  const editorMenu = (): MenuItem[] => [
    { label: `▶ ${t("edRunCursor")}`, onClick: () => { if (tab) useStore.getState().runQuery(tab.id, getRunSql() ?? undefined); } },
    { label: `⏩ ${t("edRunAll")}`, onClick: () => { if (tab) useStore.getState().runAllQueries(tab.id); } },
    { label: `🔬 ${t("edExplain")}`, onClick: () => { if (!tab) return; const q = (getRunSql() ?? "").trim().replace(/;+\s*$/, ""); if (q) useStore.getState().runQuery(tab.id, (conn?.dbType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + q); } },
    { label: `✨ ${t("edFormatSql")}`, onClick: doFormatEditor },
    { separator: true, label: "" },
    { label: t("edCut"), onClick: cutSel },
    { label: t("edCopy"), onClick: copySel },
    { label: t("edPaste"), onClick: pasteClip },
    { label: t("edSelectAll"), onClick: () => { const v = viewRef.current; if (v) { selectAll(v); v.focus(); } } },
    { separator: true, label: "" },
    { label: t("edToggleComment"), onClick: () => { const v = viewRef.current; if (v) { toggleComment(v); v.focus(); } } },
    { label: t("edFindReplace"), onClick: () => openSearch() },
  ];

  return (
    <div className="sql-editor">
      <div className="editor-tabs">
        {tabs.map((qt) => (
          <span
            key={qt.id}
            className={"tab" + (qt.id === activeTabId ? " active" : "") + (qt.kind ? " designer" : "")}
            onClick={() => useStore.getState().setActiveQueryTab(qt.id)}
            onDoubleClick={() => {
              if (qt.kind) return;
              setRenaming(qt.id);
              setRenameVal(qt.title);
            }}
            title={t("edRenameTabTip")}
          >
            {qt.kind === "schema-designer" ? "⬚ " : qt.kind ? "✎ " : ""}
            {renaming === qt.id ? (
              <input
                className="tab-rename"
                autoFocus
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (renameVal.trim())
                      useStore.getState().renameQueryTab(qt.id, renameVal.trim());
                    setRenaming(null);
                  } else if (e.key === "Escape") {
                    setRenaming(null);
                  }
                }}
                onBlur={() => {
                  if (renameVal.trim())
                    useStore.getState().renameQueryTab(qt.id, renameVal.trim());
                  setRenaming(null);
                }}
              />
            ) : (
              qt.title
            )}
            <button
              className="chip-x"
              onClick={(e) => {
                e.stopPropagation();
                const txt = qt.text.trim();
                const meaningful = !qt.kind && txt !== "" && !PLACEHOLDERS.includes(txt);
                if (meaningful) setClosing(qt);
                else useStore.getState().closeQueryTab(qt.id);
              }}
            >
              ×
            </button>
          </span>
        ))}
        {activeConnId && (
          <button
            className="tab-add"
            onClick={() => useStore.getState().newQueryTab(activeConnId)}
            title="Ctrl+T"
          >
            +
          </button>
        )}

      </div>
      {tab?.kind ? (
        tab.kind === "schema-designer" ? (
          <SchemaDesigner
            connId={tab.connId}
            database={tab.designerDb!}
            onClose={() => useStore.getState().closeQueryTab(tab.id)}
          />
        ) : (
          <TableDesigner
            connId={tab.connId}
            database={tab.designerDb!}
            editTable={tab.designerTable}
            onClose={() => useStore.getState().closeQueryTab(tab.id)}
          />
        )
      ) : (
        <div
          ref={ref}
          className="editor-body"
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setEctx({ x: e.clientX, y: e.clientY });
          }}
        />
      )}
      {closing && (
        <div className="modal-backdrop" onClick={() => setClosing(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{t("edCloseTabTitle", { title: closing.title })}</h2>
            <p className="hint">{t("edCloseTabHint")}</p>
            <div className="modal-actions">
              <button onClick={() => setClosing(null)}>{t("cancel")}</button>
              <button
                onClick={async () => {
                  const path = await save({
                    title: t("edSaveQueryTitle"),
                    defaultPath: `${closing.title}.sql`,
                    filters: [{ name: "SQL", extensions: ["sql"] }],
                  });
                  if (path) {
                    await writeTextFile(path as string, closing.text);
                    useStore.getState().closeQueryTab(closing.id);
                    setClosing(null);
                  }
                }}
              >
                {t("edSaveToFile")}
              </button>
              <button
                className="danger"
                onClick={() => {
                  useStore.getState().closeQueryTab(closing.id);
                  setClosing(null);
                }}
              >
                {t("edCloseWithoutSave")}
              </button>
            </div>
          </div>
        </div>
      )}
      {ectx && <ContextMenu x={ectx.x} y={ectx.y} items={editorMenu()} onClose={() => setEctx(null)} />}
    </div>
  );
}
