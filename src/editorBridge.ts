import type { EditorView } from "@codemirror/view";
import { statementAtCursor } from "./sqlUtil";
import { openSearchPanel } from "@codemirror/search";

let currentView: EditorView | null = null;

/** Didaftarkan oleh SqlEditor saat editor dibuat/dihancurkan. */
export function setEditorView(v: EditorView | null) {
  currentView = v;
}

/** Sisipkan teks di posisi kursor editor aktif. Return false bila tak ada editor. */
export function insertAtCursor(text: string): boolean {
  const v = currentView;
  if (!v) return false;
  const { from, to } = v.state.selection.main;
  v.dispatch({
    changes: { from, to, insert: text },
    selection: { anchor: from + text.length },
  });
  v.focus();
  return true;
}

/** SQL yang akan dijalankan: teks terseleksi, atau statement di posisi kursor. */
export function getRunSql(): string | null {
  const v = currentView;
  if (!v) return null;
  const sel = v.state.selection.main;
  const doc = v.state.doc.toString();
  return sel.from !== sel.to ? doc.slice(sel.from, sel.to) : statementAtCursor(doc, sel.head);
}

/** Seluruh isi editor aktif (untuk format SQL). */
export function getAllSql(): string | null {
  const v = currentView;
  if (!v) return null;
  return v.state.doc.toString();
}

/** Ganti seluruh isi editor aktif. */
export function replaceAllSql(text: string): boolean {
  const v = currentView;
  if (!v) return false;
  v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  v.focus();
  return true;
}

/** Buka panel Find/Replace CodeMirror pada editor aktif. */
export function openSearch(): boolean {
  const v = currentView;
  if (!v) return false;
  openSearchPanel(v);
  v.focus();
  return true;
}
