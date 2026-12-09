import type { EditorView } from "@codemirror/view";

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
