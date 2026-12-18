import { useEffect, useRef, useState } from "react";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState, Compartment } from "@codemirror/state";
import { sql } from "@codemirror/lang-sql";
import { defaultKeymap, history, historyKeymap, toggleComment, selectAll } from "@codemirror/commands";
import { autocompletion } from "@codemirror/autocomplete";
import { search, searchKeymap } from "@codemirror/search";
import { useStore, QueryTab } from "../store";
import { setEditorView, getRunSql, getAllSql, replaceAllSql, openSearch } from "../editorBridge";
import { statementAtCursor } from "../sqlUtil";
import { save } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import ContextMenu, { MenuItem } from "./ContextMenu";
import TableDesigner from "./TableDesigner";
import SchemaDesigner from "./SchemaDesigner";

const language = new Compartment();
const theme = new Compartment();

const SQL_KEYWORDS = [
  "SELECT", "FROM", "WHERE", "INSERT", "UPDATE", "DELETE", "JOIN",
  "LEFT", "RIGHT", "INNER", "OUTER", "GROUP", "ORDER", "BY", "LIMIT", "OFFSET",
  "CREATE", "ALTER", "DROP", "TABLE", "VIEW", "INDEX", "VALUES", "INTO", "SET",
  "AND", "OR", "NOT", "NULL", "IS", "AS", "ON", "DISTINCT", "HAVING", "UNION",
  "EXISTS", "COUNT", "SUM", "AVG", "MIN", "MAX", "LIKE", "IN", "BETWEEN",
  "TRUNCATE", "RENAME", "TO", "ADD", "COLUMN", "PRIMARY", "KEY", "FOREIGN",
  "REFERENCES", "CONSTRAINT", "CASCADE", "IF", "DESC", "ASC",
];

/** Ambil map alias → nama tabel dari teks SQL (FROM/JOIN/UPDATE/INTO x [AS] a). */
function getAliasMap(text: string): Map<string, string> {
  const map = new Map<string, string>();
  const re =
    /\b(?:FROM|JOIN|UPDATE|INTO)\s+((?:`[^`]+`\s*\.\s*)*(?:`[^`]+`|[\w$]+))(?:\s+(?:AS\s+)?([A-Za-z_]\w*))?/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const raw = m[1].replace(/`/g, "");
    const table = raw.split(".").pop() ?? raw;
    if (m[2]) map.set(m[2].toLowerCase(), table);
  }
  return map;
}

export default function SqlEditor() {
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
  const PLACEHOLDER = "-- Tulis SQL di sini — F9 atau Ctrl/Cmd+Enter untuk eksekusi";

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
          history(),
          search({ top: true }),
          autocompletion({
            icons: false,
            override: [
              (ctx) => {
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
                  let columns: string[] = [];
                  let tables: string[] = [];

                  if (refs.length === 1) {
                    const r = refs[0].toLowerCase();
                    if (aliasMap.has(r)) {
                      const t = aliasMap.get(r)!;
                      columns = schemaFind(t)?.columns.map((c) => c.name) ?? [];
                    } else if (
                      conn?.databases.some((d) => d.toLowerCase() === r) ||
                      conn?.activeDatabase?.toLowerCase() === r
                    ) {
                      tables = schemaTables;
                    } else {
                      const ts = schemaFind(refs[0]);
                      if (ts) columns = ts.columns.map((c) => c.name);
                      else tables = schemaTables;
                    }
                  } else if (refs.length >= 2) {
                    const [d, t] = refs;
                    if (aliasMap.has(d.toLowerCase())) {
                      const at = aliasMap.get(d.toLowerCase())!;
                      columns = schemaFind(at)?.columns.map((c) => c.name) ?? [];
                    } else {
                      const ts = schemaFind(t);
                      if (ts) columns = ts.columns.map((c) => c.name);
                    }
                  }

                  const options = [
                    ...columns.map((c) => mk(c, "property")),
                    ...tables.map((t) => mk(t, "table", t + ".")),
                  ];
                  if (columns.length > 0) options.push(mk("*", "keyword"));
                  if (options.length === 0) return null;
                  return { from, options, validFor: /^[\w`]*$/ };
                }

                // ===== tanpa titik: keyword + database + tabel + alias =====
                const options = [
                  ...SQL_KEYWORDS.map((k) => mk(k, "keyword", k + " ")),
                  ...(conn?.databases ?? []).map((d) => mk(d, "database", d + ".")),
                  ...schemaTables.map((t) => mk(t, "table")),
                  ...[...aliasMap.keys()].map((a) => mk(a, "variable", a + ".")),
                ];
                return { from, options, validFor: /^[\w`]*$/ };
              },
            ],
          }),
          keymap.of([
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
            if (u.docChanged) {
              useStore.getState().setQueryText(tab.id, u.state.doc.toString());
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
      useStore.setState({ statusMessage: "SQL diformat" });
    } catch (e) {
      useStore.setState({ statusMessage: `Format gagal: ${e}` });
    }
  };
  const editorMenu = (): MenuItem[] => [
    { label: "▶ Run (kursor / seleksi)", onClick: () => { if (tab) useStore.getState().runQuery(tab.id, getRunSql() ?? undefined); } },
    { label: "⏩ Run semua statement", onClick: () => { if (tab) useStore.getState().runAllQueries(tab.id); } },
    { label: "🔬 Explain", onClick: () => { if (!tab) return; const q = (getRunSql() ?? "").trim().replace(/;+\s*$/, ""); if (q) useStore.getState().runQuery(tab.id, (conn?.dbType === "sqlite" ? "EXPLAIN QUERY PLAN " : "EXPLAIN ") + q); } },
    { label: "✨ Format SQL", onClick: doFormatEditor },
    { separator: true, label: "" },
    { label: "Potong", onClick: cutSel },
    { label: "Salin", onClick: copySel },
    { label: "Tempel", onClick: pasteClip },
    { label: "Pilih semua", onClick: () => { const v = viewRef.current; if (v) { selectAll(v); v.focus(); } } },
    { separator: true, label: "" },
    { label: "Comment / uncomment", onClick: () => { const v = viewRef.current; if (v) { toggleComment(v); v.focus(); } } },
    { label: "Find / Replace…", onClick: () => openSearch() },
  ];

  return (
    <div className="sql-editor">
      <div className="editor-tabs">
        {tabs.map((t) => (
          <span
            key={t.id}
            className={"tab" + (t.id === activeTabId ? " active" : "") + (t.kind ? " designer" : "")}
            onClick={() => useStore.getState().setActiveQueryTab(t.id)}
            onDoubleClick={() => {
              if (t.kind) return;
              setRenaming(t.id);
              setRenameVal(t.title);
            }}
            title="Klik ganda untuk ganti nama tab"
          >
            {t.kind === "schema-designer" ? "⬚ " : t.kind ? "✎ " : ""}
            {renaming === t.id ? (
              <input
                className="tab-rename"
                autoFocus
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    if (renameVal.trim())
                      useStore.getState().renameQueryTab(t.id, renameVal.trim());
                    setRenaming(null);
                  } else if (e.key === "Escape") {
                    setRenaming(null);
                  }
                }}
                onBlur={() => {
                  if (renameVal.trim())
                    useStore.getState().renameQueryTab(t.id, renameVal.trim());
                  setRenaming(null);
                }}
              />
            ) : (
              t.title
            )}
            <button
              className="chip-x"
              onClick={(e) => {
                e.stopPropagation();
                const txt = t.text.trim();
                const meaningful = !t.kind && txt !== "" && txt !== PLACEHOLDER;
                if (meaningful) setClosing(t);
                else useStore.getState().closeQueryTab(t.id);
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
            <h2>Tutup tab "{closing.title}"?</h2>
            <p className="hint">Tab ini berisi query yang belum disimpan.</p>
            <div className="modal-actions">
              <button onClick={() => setClosing(null)}>Batal</button>
              <button
                onClick={async () => {
                  const path = await save({
                    title: "Simpan query",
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
                Simpan ke file…
              </button>
              <button
                className="danger"
                onClick={() => {
                  useStore.getState().closeQueryTab(closing.id);
                  setClosing(null);
                }}
              >
                Tutup tanpa simpan
              </button>
            </div>
          </div>
        </div>
      )}
      {ectx && <ContextMenu x={ectx.x} y={ectx.y} items={editorMenu()} onClose={() => setEctx(null)} />}
    </div>
  );
}
