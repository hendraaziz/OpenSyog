import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { save, confirm as tauriConfirm, message } from "@tauri-apps/plugin-dialog";
import { writeTextFile, writeFile } from "@tauri-apps/plugin-fs";
import ContextMenu, { MenuItem } from "./ContextMenu";
import { DuplicateIcon, TrashIcon } from "./DbIcons";
import { useStore, QueryResult, TableSchema } from "../store";
import { useI18n, L } from "../i18n";

interface EditState {
  rowIdx: number;
  colIdx: number;
  value: string;
  isNull: boolean;
}

type Props = {
  // mode table data (editable) vs query result (readonly)
  tableName?: string | null;
  database?: string | null;
  connId?: string | null;
  limit?: number;
  offset?: number;
  paging?: boolean;
  result?: QueryResult | null;
  onRefresh?: () => void;
  onOffsetChange?: (offset: number) => void;
  onLimitChange?: (limit: number) => void;
  showAll?: boolean;
  onShowAllChange?: (v: boolean) => void;
};

type CopyFormat = "tsv" | "csv" | "json" | "sql" | "html" | "md" | "xlsx";

const notify = (m: string, kind: "error" | "warning" | "info" = "error") =>
  void message(m, { title: "OpenSyog", kind });

export default function DataGrid(props: Props) {
  const { t } = useI18n();
  const tab = useStore((s) => s.queryTabs.find((t) => t.id === s.activeQueryTabId));
  const conn = useStore((s) => s.connections.find((c) => c.id === s.activeConnId));
  const activeConnId = useStore((s) => s.activeConnId);

  // editable bila dipanggil utk tabel terpilih di koneksi aktif
  const editable =
    props.tableName === undefined ? false : Boolean(props.tableName && props.database && props.connId);

  const result: QueryResult | null = props.result ?? tab?.result ?? null;

  const [edit, setEdit] = useState<EditState | null>(null);
  const [savedRows, setSavedRows] = useState<QueryResult | null>(null);
  const [pkColumns, setPkColumns] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [showExport, setShowExport] = useState(false);
  const [copyModal, setCopyModal] = useState(false);
  const [copyModalMode, setCopyModalMode] = useState<"copy" | "export">("copy");
  const [relModal, setRelModal] = useState<{ refTable: string; refColumn: string; column: string } | null>(null);
  // sorting: kolom → "asc" | "desc" | null (klik ketiga = hapus)
  const [sort, setSort] = useState<{ col: string; dir: "asc" | "desc" } | null>(null);
  // filter: daftar kondisi multi kolom
  interface FilterCond { col: string; op: string; value: string }
  const [filters, setFilters] = useState<FilterCond[]>([]);
  const [showFilter, setShowFilter] = useState(false);
  const [insertModal, setInsertModal] = useState<Record<string, { value: string; isNull: boolean }> | null>(null);
  const [cellSel, setCellSel] = useState<{ r1: number; c1: number; r2: number; c2: number } | null>(null);
  const [ctx, setCtx] = useState<{ x: number; y: number; r: number; c: number } | null>(null);
  const [cellDetail, setCellDetail] = useState<{ col: string; value: any } | null>(null);
  // edit hasil query (mode result, Navicat-style)
  const [editTable, setEditTable] = useState<string>("");
  const [rEdit, setREdit] = useState<{ r: number; c: number; value: string; isNull: boolean } | null>(null);
  const [buf, setBuf] = useState<{ row: number; changes: Record<number, string | null> } | null>(null);
  const [saving, setSaving] = useState(false);
  const draggingRef = useRef(false);
  const lastCheckedViewIdxRef = useRef<number | null>(null);
  const lastSelectionKindRef = useRef<"cell" | "row">("cell");
  // hasil yang dihasilkan oleh simpan-edit grid ini sendiri (jangan reset sort/filter/seleksi)
  const selfResultRef = useRef<any>(null);
  type PCell = { set: boolean; value: string | null };
  const [pending, setPending] = useState<PCell[][]>([]);
  const [saveProg, setSaveProg] = useState<{ done: number; total: number } | null>(null);
  const [activePending, setActivePending] = useState<{ row: number; col: number } | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{ row: number; col: number } | null>(null);

  // ===== virtualisasi render: hanya render baris yang terlihat (fix freeze saat "Semua") =====
  const gridRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(600);
  const ROW_H = 24;
  useEffect(() => {
    const el = gridRef.current;
    if (el) {
      setViewH(el.clientHeight || 600);
      const cur = props.result ?? tab?.result ?? null;
      if (cur !== null && cur === selfResultRef.current) return;
      el.scrollTop = 0;
      setScrollTop(0);
    }
  }, [props.result, tab?.result, props.tableName, props.offset, props.limit]);

  // schema utk ikon relasi
  const schema: TableSchema[] | null = props.connId
    ? useStore.getState().connections.find((c) => c.id === props.connId)?.schema ?? null
    : null;
  const tableSchema = props.tableName
    ? schema?.find((s) => s.table.toLowerCase() === String(props.tableName).toLowerCase())
    : null;

  // reset state saat data berganti
  useEffect(() => {
    const cur = props.result ?? tab?.result ?? null;
    setSavedRows(cur);
    // perubahan berasal dari simpan edit di grid ini: pertahankan sort/filter/seleksi
    if (cur !== null && cur === selfResultRef.current) return;
    setSelected(new Set());
    lastCheckedViewIdxRef.current = null;
    setEdit(null);
    setSort(null);
    setFilters([]);
    setCellSel(null);
    setPending([]);
    setActivePending(null);
    setPendingEdit(null);
  }, [props.result, tab?.result, props.tableName, props.offset, props.limit]);

  // Reset pilihan tabel edit HANYA saat struktur kolom hasil berubah (query baru),
  // bukan saat baris diedit/disimpan (yang hanya mengganti referensi rows).
  useEffect(() => {
    setEditTable("");
    setBuf(null);
    setREdit(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    result?.columns.join("\u0001"),
    (result?.columns_meta ?? []).map((m) => m.table + "." + m.column).join("\u0001"),
    tab?.connId,
  ]);

  // Reset dragging state even if mouseup occurs outside the grid
  useEffect(() => {
    const onUp = () => { draggingRef.current = false; };
    window.addEventListener("mouseup", onUp);
    return () => window.removeEventListener("mouseup", onUp);
  }, []);

  // deteksi kolom PK utk UPDATE/DELETE
  useEffect(() => {
    if (!editable || !props.connId || !props.database || !props.tableName) {
      setPkColumns([]);
      return;
    }
    const schema = useStore.getState().connections.find((c) => c.id === props.connId)?.schema;
    const fromSchema = schema?.find(
      (s) => s.table.toLowerCase() === props.tableName!.toLowerCase()
    );
    if (fromSchema) {
      const pks = fromSchema.columns.filter((c) => c.key === "PRI" || c.key === "PRIMARY KEY").map((c) => c.name);
      setPkColumns(pks.length ? pks : fromSchema.columns.slice(0, 1).map((c) => c.name));
      return;
    }
    invoke<any[]>("table_columns", {
      id: props.connId,
      database: props.database,
      table: props.tableName,
    })
      .then((cols) => {
        const pks = cols.filter((c) => c.key === "PRI" || c.key === "PRIMARY KEY").map((c) => c.name);
        setPkColumns(pks.length ? pks : cols.slice(0, 1).map((c) => c.name));
      })
      .catch(() => setPkColumns([]));
  }, [editable, props.tableName, props.database, props.connId]);

  const quote = (name: string) =>
    conn?.dbType === "mysql" ? `\`${name}\`` : `"${name}"`;

  const sqlValue = (v: any) => {
    if (v === null) return "NULL";
    if (typeof v === "number") return String(v);
    return `'${String(v).replace(/'/g, "''")}'`;
  };

  const whereForRow = (row: any[]) => {
    if (!result) return "";
    const whereCols = pkColumns.length ? pkColumns : result.columns;
    return whereCols
      .map((c) => {
        const ci = result.columns.indexOf(c);
        return `${quote(c)} = ${sqlValue(row[ci])}`;
      })
      .join(" AND ");
  };

  // nilai tersimpan utk deteksi "ada data diubah"
  const saved = (i: number, j: number) => {
    if (savedRows && savedRows.rows[i]) return savedRows.rows[i][j];
    return result?.rows[i]?.[j] ?? null;
  };
  const dirty = edit !== null &&
    result &&
    (edit.isNull !== (saved(edit.rowIdx, edit.colIdx) === null) ||
      (!edit.isNull && edit.value !== String(saved(edit.rowIdx, edit.colIdx) ?? "")));

  // edit.rowIdx = indeks di result.rows (BUKAN indeks tampilan) supaya tetap benar saat di-sort/filter.
  const neighborRow = (rowIdx: number, dir?: "up" | "down"): number => {
    if (!result || !dir) return -1;
    const vi = viewRows.indexOf(result.rows[rowIdx]);
    if (vi < 0) return -1;
    const nv = viewRows[vi + (dir === "down" ? 1 : -1)];
    return nv ? result.rows.indexOf(nv) : -1;
  };
  const editAt = (rows: any[][], ri: number, colIdx: number) =>
    setEdit({ rowIdx: ri, colIdx, value: String(rows[ri][colIdx] ?? ""), isNull: rows[ri][colIdx] === null });

  const commitEdit = async (dir?: "up" | "down") => {
    if (!edit || !result) return;
    const { rowIdx, colIdx, value, isNull } = edit;
    const newVal = isNull ? null : value;

    // Tidak ada perubahan nilai -> jangan jalankan UPDATE (hindari simpan tak sengaja),
    // cukup selesaikan edit / pindah baris sesuai arah navigasi.
    const prevVal = saved(rowIdx, colIdx);
    const changed =
      isNull !== (prevVal === null) || (!isNull && value !== String(prevVal ?? ""));
    if (!changed) {
      setEdit(null);
      const ni = neighborRow(rowIdx, dir);
      if (ni >= 0) editAt(result.rows, ni, colIdx);
      return;
    }

    const ni = neighborRow(rowIdx, dir);
    const where = whereForRow(result.rows[rowIdx]);
    const sql = `UPDATE ${quote(String(props.database))}.${quote(String(props.tableName))} SET ${quote(result.columns[colIdx])} = ${sqlValue(newVal)} WHERE ${where}`;
    try {
      await invoke("execute", { id: props.connId, sql });
      useStore.setState({ statusMessage: "1 row updated" });
      // update cache lokal agar autosave antar baris tidak menimpa nilai lama
      const newRows = result.rows.map((r, i) =>
        i === rowIdx ? r.map((v, j) => (j === colIdx ? newVal : v)) : r
      );
      const newResult = { ...result, rows: newRows };
      selfResultRef.current = newResult;
      useStore.setState({
        tableData: props.result
          ? { ...(useStore.getState().tableData ?? ({} as any)), result: newResult }
          : null,
        queryTabs: props.result
          ? useStore.getState().queryTabs
          : useStore.getState().queryTabs.map((t) =>
              t.id === tab?.id ? { ...t, result: newResult } : t
            ),
      });
      setSavedRows(newResult);
      setEdit(null);
      // autosave: pindah baris setelah commit (sesuai urutan tampilan saat ini)
      if (ni >= 0) editAt(newRows, ni, colIdx);
    } catch (e: any) {
      notify(L(`Update failed: ${e}`, `Update gagal: ${e}`));
      setEdit(null);
    }
  };

  const deleteRows = async (idxs: number[]) => {
    if (!result || !editable || idxs.length === 0) return;
    if (!(await tauriConfirm(t("dgConfirmDeleteRows", { n: String(idxs.length) })))) return;
    for (const i of idxs) {
      const sql = `DELETE FROM ${quote(String(props.database))}.${quote(String(props.tableName))} WHERE ${whereForRow(result.rows[i])}`;
      try {
        await invoke("execute", { id: props.connId, sql });
      } catch (e: any) {
        notify(L(`Failed to delete row ${i + 1}: ${e}`, `Delete baris ${i + 1} gagal: ${e}`));
        break;
      }
    }
    useStore.setState({ statusMessage: `${idxs.length} row(s) deleted` });
    if (props.onRefresh) props.onRefresh();
  };

  const openInsert = () => {
    if (!result || !editable) return;
    const init: Record<string, { value: string; isNull: boolean }> = {};
    result.columns.forEach((c) => {
      init[c] = { value: "", isNull: false };
    });
    setInsertModal(init);
  };

  const submitInsert = async () => {
    if (!result || !insertModal) return;
    const cols: string[] = [];
    const vals: string[] = [];
    for (const c of result.columns) {
      const fld = insertModal[c];
      if (fld.isNull) {
        cols.push(quote(c));
        vals.push("NULL");
      } else if (fld.value !== "") {
        cols.push(quote(c));
        vals.push(sqlValue(fld.value));
      }
      // kosong & bukan NULL -> dilewati agar DB pakai default / auto-increment
    }
    const colSql = cols.length ? `(${cols.join(", ")})` : "()";
    const valSql = cols.length ? `(${vals.join(", ")})` : "()";
    const sql = `INSERT INTO ${quote(String(props.database))}.${quote(String(props.tableName))} ${colSql} VALUES ${valSql}`;
    try {
      await invoke("execute", { id: props.connId, sql });
      useStore.setState({ statusMessage: L("1 row inserted", "1 baris ditambahkan") });
      setInsertModal(null);
      if (props.onRefresh) props.onRefresh();
    } catch (e: any) {
      notify(L(`Insert failed: ${e}`, `Insert gagal: ${e}`));
    }
  };

  const duplicateRow = async (rowIdx: number) => {
    if (!result || !editable) return;
    const row = result.rows[rowIdx];
    const cols = result.columns.map((c) => quote(c)).join(", ");
    const vals = row.map((v, j) => (pkColumns.includes(result.columns[j]) ? "DEFAULT" : sqlValue(v)));
    const sql = `INSERT INTO ${quote(String(props.database))}.${quote(String(props.tableName))} (${cols}) VALUES (${vals.join(", ")})`;
    try {
      await invoke("execute", { id: props.connId, sql });
      useStore.setState({ statusMessage: "1 row duplicated" });
      if (props.onRefresh) props.onRefresh();
    } catch (e: any) {
      notify(L(`Duplicate failed: ${e}`, `Duplicate gagal: ${e}`));
    }
  };

  // ================= build content utk export/copy =================
  const buildContent = (format: CopyFormat, rowsOnly: boolean, includeHeader: boolean) => {
    if (!result) return "";
    const selRows = rowsOnly && selected.size > 0
      ? viewRows.filter((r) => selected.has(origIdxOf.get(r) ?? -1))
      : viewRows;
    if (format === "json") {
      return JSON.stringify(
        selRows.map((r) => Object.fromEntries(result.columns.map((c, i) => [c, r[i]]))),
        null,
        2
      );
    }
    if (format === "sql") {
      const t = quote(String(props.tableName ?? "result"));
      return selRows
        .map(
          (r) =>
            `INSERT INTO ${t} (${result.columns.map(quote).join(", ")}) VALUES (${r.map(sqlValue).join(", ")});`
        )
        .join("\n");
    }
    if (format === "html") {
      const esc = (v: any) => String(v ?? "NULL").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const th = includeHeader ? `<tr>${result.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>` : "";
      const trs = selRows
        .map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`)
        .join("\n");
      return `<table border="1">\n${th}${trs}\n</table>`;
    }
    if (format === "md") {
      const mdesc = (v: any) => String(v ?? "NULL").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
      const lines: string[] = [];
      lines.push(`| ${result.columns.map((c) => (includeHeader ? mdesc(c) : " ")).join(" | ")} |`);
      lines.push(`| ${result.columns.map(() => "---").join(" | ")} |`);
      for (const r of selRows) lines.push(`| ${r.map(mdesc).join(" | ")} |`);
      return lines.join("\n");
    }
    const sep = format === "csv" ? "," : "\t";
    // NULL → string kosong agar Excel tidak membaca "NULL" sebagai teks
    const esc = (v: any) =>
      v === null ? "" : /[",\n\t]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
    const header = includeHeader ? [result.columns.map(esc).join(sep)] : [];
    // Gunakan \r\n agar kompatibel Excel di Windows & Mac
    return [...header, ...selRows.map((r) => r.map(esc).join(sep))].join("\r\n");
  };

  const doCopy = (format: CopyFormat, rowsOnly: boolean, includeHeader: boolean) => {
    if (format === "xlsx") { notify(L("XLSX is only available for Export, not Copy.", "XLSX hanya tersedia untuk Export, bukan Copy.")); return; }
    const content = buildContent(format, rowsOnly, includeHeader);
    navigator.clipboard.writeText(content);
    useStore.setState({ statusMessage: `Copied as ${format.toUpperCase()}` });
    setCopyModal(false);
  };

  const doExport = async (format: CopyFormat, rowsOnly: boolean, includeHeader: boolean) => {
    if (format === "xlsx") {
      if (!result) return;
      const selRows = rowsOnly && selected.size > 0 ? viewRows.filter((r) => selected.has(origIdxOf.get(r) ?? -1)) : viewRows;
      try {
        // @ts-ignore dependency opsional (jalankan: npm i xlsx)
        const XLSX: any = await import("xlsx");
        const data = includeHeader ? [result.columns, ...selRows] : selRows;
        const ws = XLSX.utils.aoa_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "Result");
        const buf: ArrayBuffer = XLSX.write(wb, { type: "array", bookType: "xlsx" });
        const file = await save({ title: L("Export result (XLSX)", "Export hasil (XLSX)"), defaultPath: `${props.tableName ?? "result"}.xlsx` });
        if (file) {
          await writeFile(file, new Uint8Array(buf));
          useStore.setState({ statusMessage: `Exported: ${file}` });
        }
      } catch (e) {
        notify(L(`Export XLSX failed: ${e}`, `Export XLSX gagal: ${e}`));
      }
      setCopyModal(false);
      return;
    }
    const content = buildContent(format, rowsOnly, includeHeader);
    const file = await save({
      title: L(`Export result (${format.toUpperCase()})`, `Export hasil (${format.toUpperCase()})`),
      defaultPath: `${props.tableName ?? "result"}.${format}`,
    });
    if (file) {
      await writeTextFile(file, content);
      useStore.setState({ statusMessage: `Exported: ${file}` });
    }
    setCopyModal(false);
  };

  // ================= render =================
  if (!result)
    return <div className="data-grid empty">{t("dgEmpty")}</div>;

  if (!result.is_select) {
    const qErr = useStore.getState().queryError;
    return (
      <div className="data-grid">
        {qErr && !editable && <div className="grid-error">⚠ {qErr}</div>}
        <div className="grid-messages">
          ✔ {result.rows_affected} row(s) affected — {result.duration_ms} ms
        </div>
      </div>
    );
  }

  const fkFor = (col: string) =>
    tableSchema?.foreign_keys.find((f) => f.column.toLowerCase() === col.toLowerCase());

  // ===== filter & sorting client-side =====
  const applyFilters = (rows: any[][]) => {
    if (filters.length === 0) return rows;
    return rows.filter((r) =>
      filters.every((f) => {
        const raw = r[result.columns.indexOf(f.col)];
        const cell = raw === null ? null : String(raw);
        const val = f.value;
        switch (f.op) {
          case "=": return cell !== null && cell === val;
          case "<>": return cell === null || cell !== val;
          case "<": return cell !== null && Number(cell) < Number(val);
          case ">": return cell !== null && Number(cell) > Number(val);
          case "<=": return cell !== null && Number(cell) <= Number(val);
          case ">=": return cell !== null && Number(cell) >= Number(val);
          case "LIKE": return cell !== null && cell.toLowerCase().includes(val.toLowerCase());
          case "IS NULL": return cell === null;
          case "NOT NULL": return cell !== null;
          default: return true;
        }
      })
    );
  };

  const applySort = (rows: any[][]) => {
    if (!sort) return rows;
    const ci = result.columns.indexOf(sort.col);
    if (ci < 0) return rows;
    return [...rows].sort((a, b) => {
      const x = a[ci], y = b[ci];
      if (x === null && y === null) return 0;
      if (x === null) return 1;
      if (y === null) return -1;
      const xn = Number(x), yn = Number(y);
      const cmp = !isNaN(xn) && !isNaN(yn) ? xn - yn : String(x).localeCompare(String(y));
      return sort.dir === "asc" ? cmp : -cmp;
    });
  };

  const viewRows = applySort(applyFilters(result.rows));

  // Seleksi checkbox disimpan sebagai indeks ASLI di result.rows (stabil saat sort/filter berubah).
  const origIdxOf = new Map<any[], number>();
  result.rows.forEach((r, i) => origIdxOf.set(r, i));
  const allChecked = viewRows.length > 0 && viewRows.every((r) => selected.has(origIdxOf.get(r) ?? -1));
  const toggleAll = () => {
    lastCheckedViewIdxRef.current = null;
    lastSelectionKindRef.current = "row";
    setSelected(allChecked ? new Set() : new Set(viewRows.map((r) => origIdxOf.get(r) as number)));
  };
  const toggleRow = (oi: number, viewIdx: number, shiftKey: boolean) => {
    const anchor = lastCheckedViewIdxRef.current;
    lastSelectionKindRef.current = "row";
    lastCheckedViewIdxRef.current = viewIdx;
    setSelected((s) => {
      const n = new Set(s);
      const willCheck = !n.has(oi);
      if (shiftKey && anchor !== null) {
        const lo = Math.min(anchor, viewIdx);
        const hi = Math.max(anchor, viewIdx);
        for (let k = lo; k <= hi; k++) {
          const rowOi = origIdxOf.get(viewRows[k]);
          if (rowOi !== undefined) {
            if (willCheck) n.add(rowOi);
            else n.delete(rowOi);
          }
        }
      } else {
        if (willCheck) n.add(oi);
        else n.delete(oi);
      }
      return n;
    });
    gridRef.current?.focus();
  };

  // window baris yang dirender (dengan buffer atas/bawah)
  const total = viewRows.length;
  const vStart = Math.max(0, Math.floor(scrollTop / ROW_H) - 15);
  const vEnd = Math.min(total, vStart + Math.ceil(viewH / ROW_H) + 30);
  const renderedRows = viewRows.slice(vStart, vEnd);

  const gridMenu = (): MenuItem[] => {
    if (!ctx || !result) return [];
    const col = result.columns[ctx.c];
    const val = viewRows[ctx.r]?.[ctx.c];
    const items: MenuItem[] = [
      { label: `↑ ${t("dgSortAsc")}`, onClick: () => setSort({ col, dir: "asc" }) },
      { label: `↓ ${t("dgSortDesc")}`, onClick: () => setSort({ col, dir: "desc" }) },
    ];
    if (sort) items.push({ label: `✕ ${t("dgClearSort")}`, onClick: () => setSort(null) });
    items.push({ separator: true, label: "" });
    items.push({ label: t("dgFilterEquals", { col }), onClick: () => setFilters((fs) => [...fs, { col, op: "=", value: val === null ? "" : String(val) }]) });
    items.push({ label: t("dgOpenFilter"), onClick: () => setShowFilter(true) });
    items.push({ separator: true, label: "" });
    if (cellSel && (cellSel.r1 !== cellSel.r2 || cellSel.c1 !== cellSel.c2)) {
      items.push({ label: t("dgCopySelection"), onClick: () => copySelectionToClipboard() });
    }
    items.push({ label: t("dgCopyCell"), onClick: () => navigator.clipboard.writeText(val === null ? "NULL" : String(val)) });
    items.push({ label: t("dgCopyRow"), onClick: () => navigator.clipboard.writeText((viewRows[ctx.r] ?? []).map((x) => (x === null ? "" : String(x))).join("\t")) });
    items.push({ label: t("dgCopyColName"), onClick: () => navigator.clipboard.writeText(col) });
    if (editable) {
      items.push({
        label: t("dgPaste"),
        onClick: async () => {
          try {
            const text = await navigator.clipboard.readText();
            if (text) await applyPasteText(text);
          } catch (err: any) {
            notify(`Paste failed: ${err}`);
          }
        },
      });
    }
    items.push({ separator: true, label: "" });
    items.push({ label: t("dgCellDetail"), onClick: () => setCellDetail({ col, value: val }) });
    if (editable) {
      items.push({ separator: true, label: "" });
      items.push({ label: t("dgEditCell"), onClick: () => setEdit({ rowIdx: result.rows.indexOf(viewRows[ctx.r]), colIdx: ctx.c, value: val === null ? "" : String(val), isNull: val === null }) });
      items.push({ label: t("dgDuplicateRow"), onClick: () => duplicateRow(ctx.r) });
      items.push(
        selected.size > 0
          ? { label: t("dgDeleteSelectedMenu", { n: String(selected.size) }), danger: true, onClick: () => deleteRows([...selected]) }
          : { label: t("dgDeleteThisRow"), danger: true, onClick: () => deleteRows([ctx.r]) }
      );
    }
    items.push({ separator: true, label: "" });
    items.push({ label: t("dgExportBtn"), onClick: () => { setCopyModalMode("export"); setCopyModal(true); } });
    return items;
  };

  // ===== Edit hasil query (MySQL): metadata kolom -> tabel yang bisa diedit =====
  const resultMode = props.tableName === undefined;
  const meta = result?.columns_meta ?? [];
  const metaOk =
    resultMode && conn?.dbType === "mysql" && !!result && meta.length > 0 && meta.length === result.columns.length;
  const editTables = metaOk ? Array.from(new Set(meta.filter((m) => m.table).map((m) => m.table))) : [];
  const selIdx = meta.map((m, i) => ({ ...m, idx: i }));
  const tableRealCols = editTable ? selIdx.filter((m) => m.table === editTable && m.column) : [];
  const pkMetaCols = tableRealCols.filter((m) => m.pk);
  // self-join / kolom PK muncul lebih dari sekali -> ambigu -> read only
  const pkDup = pkMetaCols.some(
    (pk) => selIdx.filter((m) => m.table === editTable && m.column === pk.column).length > 1
  );
  const rEditable = metaOk && !!editTable && pkMetaCols.length > 0 && !pkDup;
  const editableColIdx = new Set(rEditable ? tableRealCols.filter((m) => !m.pk).map((m) => m.idx) : []);
  const editDb = tableRealCols[0]?.schema || conn?.activeDatabase || "";

  const shownVal = (i: number, j: number, v: any) =>
    resultMode && buf && buf.row === i && j in buf.changes ? buf.changes[j] : v;

  const writeTabRows = (newRows: any[][]) => {
    if (!tab) return;
    const newResult = tab.result ? { ...tab.result, rows: newRows } : tab.result;
    selfResultRef.current = newResult ?? null;
    useStore.setState((st) => ({
      queryTabs: st.queryTabs.map((t) =>
        t.id === tab.id
          ? {
              ...t,
              result: t.result ? newResult : t.result,
              results: t.results?.map((rr, ri) =>
                ri === (t.activeResult ?? 0) ? { ...rr, rows: newRows } : rr
              ),
            }
          : t
      ),
    }));
  };

  const flushBuf = async (): Promise<boolean> => {
    if (!buf || !result || !tab) { setBuf(null); return true; }
    const entries = Object.entries(buf.changes);
    if (entries.length === 0) { setBuf(null); return true; }
    const targetRow = viewRows[buf.row];
    if (!targetRow) { setBuf(null); return true; }
    const setSql = entries
      .map(([ci, val]) => `${quote(meta[+ci].column)} = ${val === null ? "NULL" : sqlValue(val)}`)
      .join(", ");
    const where = pkMetaCols
      .map((pk) => `${quote(pk.column)} = ${sqlValue(targetRow[pk.idx])}`)
      .join(" AND ");
    const sql = `UPDATE ${quote(editDb)}.${quote(editTable)} SET ${setSql} WHERE ${where}`;
    setSaving(true);
    try {
      await invoke("execute", { id: tab.connId, sql });
      const newRows = result.rows.map((r) =>
        r === targetRow ? r.map((v, j) => (j in buf.changes ? buf.changes[j] : v)) : r
      );
      writeTabRows(newRows);
      useStore.setState({ statusMessage: "1 row updated" });
      setBuf(null);
      setSaving(false);
      return true;
    } catch (e: any) {
      notify(L(`Update failed: ${e}`, `Update gagal: ${e}`));
      setBuf(null); // rollback: buang buffer, tampilan kembali ke nilai asli
      setSaving(false);
      return false;
    }
  };

  const openREdit = async (i: number, j: number, v: any) => {
    if (buf && buf.row !== i) {
      const ok = await flushBuf();
      if (!ok) return;
    }
    setREdit({ r: i, c: j, value: v === null ? "" : String(v), isNull: v === null });
  };
  const commitREdit = () => {
    if (!rEdit) return;
    const val = rEdit.isNull ? null : rEdit.value;
    const orig = viewRows[rEdit.r]?.[rEdit.c];
    const unchanged =
      (val === null && orig === null) ||
      (val !== null && orig !== null && String(val) === String(orig));
    setBuf((prev) => {
      const base = prev && prev.row === rEdit.r ? { ...prev.changes } : {};
      if (unchanged) delete base[rEdit.c];
      else base[rEdit.c] = val;
      return Object.keys(base).length === 0 ? null : { row: rEdit.r, changes: base };
    });
    setREdit(null);
  };
  const cancelBuf = () => { setBuf(null); setREdit(null); };

  // ===== seleksi sel ala Excel: block, Shift+Click, copy (Ctrl+C TSV), paste (Ctrl+V) =====
  const inSel = (i: number, j: number) => {
    if (!cellSel) return false;
    const rmin = Math.min(cellSel.r1, cellSel.r2), rmax = Math.max(cellSel.r1, cellSel.r2);
    const cmin = Math.min(cellSel.c1, cellSel.c2), cmax = Math.max(cellSel.c1, cellSel.c2);
    return i >= rmin && i <= rmax && j >= cmin && j <= cmax;
  };
  const formatTsvCell = (v: any) =>
    v === null || v === undefined
      ? ""
      : /[\t\r\n"]/.test(String(v))
      ? `"${String(v).replace(/"/g, '""')}"`
      : String(v);
  const buildSelTsv = () => {
    if (!cellSel || !result) return "";
    const rmin = Math.min(cellSel.r1, cellSel.r2), rmax = Math.max(cellSel.r1, cellSel.r2);
    const cmin = Math.min(cellSel.c1, cellSel.c2), cmax = Math.max(cellSel.c1, cellSel.c2);
    const lines: string[] = [];
    for (let i = rmin; i <= rmax; i++) {
      const r = viewRows[i];
      if (!r) continue;
      const cells: string[] = [];
      for (let j = cmin; j <= cmax; j++) cells.push(formatTsvCell(r[j]));
      lines.push(cells.join("\t"));
    }
    return lines.join("\r\n");
  };
  const buildCheckedRowsTsv = () => {
    if (!result || selected.size === 0) return "";
    const rows = viewRows.filter((r) => selected.has(origIdxOf.get(r) ?? -1));
    return rows.map((r) => r.map(formatTsvCell).join("\t")).join("\r\n");
  };
  const copySelectionToClipboard = (): string | null => {
    if (!result) return null;
    const useRows = selected.size > 0 && (!cellSel || lastSelectionKindRef.current === "row");
    if (useRows) {
      const tsv = buildCheckedRowsTsv();
      if (!tsv) return null;
      void navigator.clipboard.writeText(tsv);
      useStore.setState({ statusMessage: `Copied ${selected.size} row(s) (TSV)` });
      return tsv;
    }
    if (cellSel) {
      const tsv = buildSelTsv();
      if (!tsv) return null;
      void navigator.clipboard.writeText(tsv);
      const rCount = Math.abs(cellSel.r2 - cellSel.r1) + 1;
      const cCount = Math.abs(cellSel.c2 - cellSel.c1) + 1;
      useStore.setState({
        statusMessage:
          rCount === 1 && cCount === 1
            ? "Copied 1 cell"
            : `Copied ${rCount}×${cCount} cells (TSV)`,
      });
      return tsv;
    }
    return null;
  };
  const handleGridCopy = (e: any) => {
    if (edit || rEdit || pendingEdit) return; // saat edit sel: copy normal
    const tsv = copySelectionToClipboard();
    if (!tsv) return;
    e.preventDefault();
    e.clipboardData?.setData("text/plain", tsv);
  };
  const applyPasteText = async (text: string) => {
    if (!result || !text) return;
    if (!editable) {
      useStore.setState({ statusMessage: "Read-only grid — open Table Data to paste" });
      return;
    }
    const matrix = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n").map((l) => l.split("\t"));
    if (matrix.length === 0) return;
    const blank = (): PCell[] => result.columns.map(() => ({ set: false, value: null }));
    if (activePending) {
      // BARIS BARU: isi/buat mulai sel pending aktif (multi-baris boleh)
      const r0 = activePending.row, c0 = activePending.col;
      setPending((pv) => {
        const next = pv.map((r) => r.map((c) => ({ ...c })));
        for (let dr = 0; dr < matrix.length; dr++) {
          const ri = r0 + dr;
          while (next.length <= ri) next.push(blank());
          for (let dc = 0; dc < matrix[dr].length; dc++) {
            const cj = c0 + dc;
            if (cj >= result.columns.length) break;
            next[ri][cj] = { set: true, value: matrix[dr][dc] };
          }
        }
        return next;
      });
      useStore.setState({ statusMessage: `Pasted ${matrix.length} new row(s)` });
    } else if (cellSel && Math.min(cellSel.r1, cellSel.r2) < viewRows.length) {
      // DATA LAMA: update mulai sudut kiri-atas seleksi; baris lebihnya ditambahkan ke pending
      if (pkColumns.length === 0) {
        notify("Paste update requires a primary key on this table.");
        return;
      }
      const r0 = Math.min(cellSel.r1, cellSel.r2);
      const c0 = Math.min(cellSel.c1, cellSel.c2);
      let updated = 0;
      const overflow: string[][] = [];
      for (let dr = 0; dr < matrix.length; dr++) {
        const ri = r0 + dr;
        const line = matrix[dr];
        if (ri >= viewRows.length) {
          overflow.push(line);
          continue;
        }
        const row = viewRows[ri];
        const sets: string[] = [];
        for (let dc = 0; dc < line.length; dc++) {
          const j = c0 + dc;
          if (j >= result.columns.length) break;
          if (pkColumns.includes(result.columns[j])) continue;
          sets.push(`${quote(result.columns[j])} = ${sqlValue(line[dc])}`);
        }
        if (sets.length === 0) continue;
        const sql = `UPDATE ${quote(String(props.database))}.${quote(String(props.tableName))} SET ${sets.join(", ")} WHERE ${whereForRow(row)}`;
        try {
          await invoke("execute", { id: props.connId, sql });
          updated++;
        } catch (err: any) {
          notify(`Paste failed at row ${ri + 1}: ${err}`);
          break;
        }
      }
      if (overflow.length > 0) {
        setPending((pv) => [
          ...pv,
          ...overflow.map((line) => {
            const prow = blank();
            for (let dc = 0; dc < line.length; dc++) {
              const j = c0 + dc;
              if (j >= result.columns.length) break;
              prow[j] = { set: true, value: line[dc] };
            }
            return prow;
          }),
        ]);
      }
      if (updated > 0) {
        useStore.setState({
          statusMessage:
            overflow.length > 0
              ? `Updated ${updated} row(s), added ${overflow.length} pending row(s)`
              : `Updated ${updated} row(s) from paste`,
        });
        if (props.onRefresh) props.onRefresh();
      } else if (overflow.length > 0) {
        useStore.setState({ statusMessage: `Added ${overflow.length} pending row(s) from paste` });
      }
    } else {
      // tak ada target: tambah baris baru mulai kolom 0
      setPending((pv) => [
        ...pv,
        ...matrix.map((line) => result.columns.map((_, j) => ({ set: line[j] !== undefined, value: line[j] ?? null }))),
      ]);
      useStore.setState({ statusMessage: `Added ${matrix.length} new row(s) from paste` });
    }
  };
  const handleGridPaste = async (e: any) => {
    if (edit || rEdit || pendingEdit || !result) return;
    const text: string = e.clipboardData?.getData("text/plain") ?? "";
    if (!text) return;
    e.preventDefault();
    await applyPasteText(text);
  };

  const addPending = () => {
    if (!result) return;
    setPending((pv) => {
      setActivePending({ row: pv.length, col: 0 });
      return [...pv, result.columns.map(() => ({ set: false, value: null }))];
    });
  };

  const unsetText = (j: number) => {
    if (!result) return "";
    const col = result.columns[j];
    const m = tableSchema?.columns.find((x) => x.name === col);
    if (m?.default != null) return String(m.default);
    if (m && m.nullable) return "NULL";
    if (pkColumns.includes(col)) return "(auto)";
    return "(default)";
  };

  const savePending = async () => {
    if (!result || pending.length === 0) return;
    const requiredCols = result.columns.filter((c) => {
      const m = tableSchema?.columns.find((x) => x.name === c);
      const isPk = pkColumns.includes(c);
      return m ? !m.nullable && !isPk && m.default == null : false;
    });
    for (let pi = 0; pi < pending.length; pi++) {
      for (const rc of requiredCols) {
        const j = result.columns.indexOf(rc);
        const cell = pending[pi][j];
        if (!cell.set || cell.value === null || cell.value === "") {
          notify(L(`New row #${pi + 1}: column "${rc}" is required.`, `Baris baru #${pi + 1}: kolom "${rc}" wajib diisi.`));
          return;
        }
      }
    }
    const total = pending.length;
    let ins = 0;
    let failed = false;
    setSaveProg({ done: 0, total });
    useStore.setState({ statusMessage: L(`Saving new rows… 0/${total} (0%)`, `Menyimpan baris baru… 0/${total} (0%)`) });
    for (const prow of pending) {
      const cols: string[] = [];
      const vals: string[] = [];
      prow.forEach((cell, j) => {
        if (!cell.set) return; // belum diisi -> DB pakai default / auto-increment / NULL
        cols.push(quote(result.columns[j]));
        vals.push(cell.value === null ? "NULL" : sqlValue(cell.value));
      });
      const colSql = cols.length ? `(${cols.join(", ")})` : "()";
      const valSql = cols.length ? `(${vals.join(", ")})` : "()";
      const sql = `INSERT INTO ${quote(String(props.database))}.${quote(String(props.tableName))} ${colSql} VALUES ${valSql}`;
      try {
        await invoke("execute", { id: props.connId, sql });
        ins++;
        const pct = Math.round((ins / total) * 100);
        setSaveProg({ done: ins, total });
        useStore.setState({ statusMessage: L(`Saving new rows… ${ins}/${total} (${pct}%)`, `Menyimpan baris baru… ${ins}/${total} (${pct}%)`) });
      } catch (e: any) {
        failed = true;
        notify(L(`Failed to save new row #${ins + 1} of ${total}: ${e}`, `Simpan baris baru gagal pada baris #${ins + 1} dari ${total}: ${e}`));
        break;
      }
    }
    setSaveProg(null);
    useStore.setState({
      statusMessage: failed
        ? L(`${ins}/${total} new row(s) saved, remaining ${total - ins} cancelled due to error`, `${ins}/${total} baris baru tersimpan, sisa ${total - ins} dibatalkan karena error`)
        : L(`${ins} new row(s) saved`, `${ins} baris baru disimpan`),
    });
    if (ins > 0 && !failed) {
      setPending([]);
      setActivePending(null);
    } else if (ins > 0) {
      // sukses sebagian: sisakan baris yang belum tersimpan agar bisa diperbaiki & disimpan ulang
      setPending((prev) => prev.slice(ins));
      setActivePending(null);
    }
    if (ins > 0 && props.onRefresh) props.onRefresh();
  };

  const goLast = async () => {
    if (!props.connId || !props.database || !props.tableName) return;
    try {
      const r = await invoke<QueryResult>("execute", {
        id: props.connId,
        sql: `SELECT COUNT(*) FROM ${quote(String(props.database))}.${quote(String(props.tableName))}`,
      });
      const total2 = Number(r.rows?.[0]?.[0] ?? 0);
      const limit = props.limit ?? 1000;
      const last = Math.max(0, Math.floor((Math.max(1, total2) - 1) / limit) * limit);
      props.onOffsetChange?.(last);
    } catch (e: any) { notify(L(`Failed to jump to last page: ${e}`, `Gagal ke halaman akhir: ${e}`)); }
  };

  const onGridKeyDown = (e: any) => {
    if (edit || rEdit || pendingEdit || !result) return;
    // Ctrl+C / Cmd+C: copy selected cells or checked rows reliably in WebView2
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "c") {
      if (cellSel || selected.size > 0) {
        e.preventDefault();
        copySelectionToClipboard();
      }
      return;
    }
    // Ctrl+V / Cmd+V: paste from clipboard into active cell / pending row
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "v") {
      if (editable && (cellSel || activePending)) {
        e.preventDefault();
        navigator.clipboard
          .readText()
          .then((txt) => { if (txt) void applyPasteText(txt); })
          .catch(() => { /* fallback handled if native paste fires */ });
      }
      return;
    }
    // Ctrl+A: select all cells in current view
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") {
      if (viewRows.length > 0 && result.columns.length > 0) {
        e.preventDefault();
        lastSelectionKindRef.current = "cell";
        setCellSel({ r1: 0, c1: 0, r2: viewRows.length - 1, c2: result.columns.length - 1 });
      }
      return;
    }
    if (!cellSel) return;
    const maxR = viewRows.length - 1;
    const maxC = result.columns.length - 1;
    let r2 = cellSel.r2;
    let c2 = cellSel.c2;
    let horizontal = false;
    if (e.key === "ArrowDown") {
      if (r2 >= maxR) {
        if (editable) {
          addPending();
          setCellSel(null);
          requestAnimationFrame(() => {
            const el = gridRef.current;
            if (el) el.scrollTop = el.scrollHeight;
          });
        }
        e.preventDefault();
        return;
      }
      r2 = Math.min(maxR, r2 + 1);
    } else if (e.key === "ArrowUp") r2 = Math.max(0, r2 - 1);
    else if (e.key === "ArrowLeft") { c2 = Math.max(0, c2 - 1); horizontal = true; }
    else if (e.key === "ArrowRight") { c2 = Math.min(maxC, c2 + 1); horizontal = true; }
    else if (e.key === "Enter") {
      if (editable) {
        const v = viewRows[cellSel.r2]?.[cellSel.c2];
        setEdit({ rowIdx: result.rows.indexOf(viewRows[cellSel.r2]), colIdx: cellSel.c2, value: v == null ? "" : String(v), isNull: v == null });
      }
      e.preventDefault();
      return;
    } else return;
    e.preventDefault();
    if (e.shiftKey) setCellSel({ ...cellSel, r2, c2 });
    else setCellSel({ r1: r2, c1: c2, r2, c2 });
    const el = gridRef.current;
    if (el && !horizontal) {
      const y = r2 * ROW_H;
      if (y < el.scrollTop) el.scrollTop = y;
      else if (y > el.scrollTop + el.clientHeight - ROW_H * 2) el.scrollTop = y - el.clientHeight + ROW_H * 2;
    }
    if (horizontal) {
      requestAnimationFrame(() => {
        const cell = gridRef.current?.querySelector(`td[data-r="${r2}"][data-c="${c2}"]`) as HTMLElement | null;
        cell?.scrollIntoView({ block: "nearest", inline: "nearest" });
      });
    }
  };

  const cycleSort = (col: string) => {
    setSort((s) =>
      !s || s.col !== col ? { col, dir: "asc" } : s.dir === "asc" ? { col, dir: "desc" } : null
    );
  };

  return (
    <div className="data-grid">
      <div className="grid-toolbar">
        {resultMode && metaOk && (
          <span className="edit-table-pick">
            <span className="muted small">{t("dgEditTable")}</span>
            <select
              value={editTable}
              onChange={(e) => { const v = e.target.value; void flushBuf(); setEditTable(v); }}
            >
              <option value="">{t("dgReadOnly")}</option>
              {editTables.map((tb) => (
                <option key={tb} value={tb}>{tb}</option>
              ))}
            </select>
            {editTable && !rEditable && (
              <span className="hint-inline" title={t("dgNotEditableHint")}>
                ⚠ {t("dgNotEditableBadge")}
              </span>
            )}
            {buf && Object.keys(buf.changes).length > 0 && (
              <>
                <button className="primary" disabled={saving} onClick={() => flushBuf()}>💾 {t("dgSaveRow")}</button>
                <button disabled={saving} onClick={cancelBuf}>{t("cancel")}</button>
              </>
            )}
          </span>
        )}
        {editable && (
          <>
            <button onClick={addPending} title={t("dgAddRowTip")}>➕ {t("dgAddRow")}</button>
            <button onClick={openInsert} title={t("dgFormTip")}>Form…</button>
            {pending.length > 0 && (
              <button
                className="primary"
                title={t("dgSaveNewRowsTip")}
                onClick={savePending}
                disabled={!!saveProg}
              >
                {saveProg
                  ? `💾 ${t("dgSaving")} ${saveProg.done}/${saveProg.total} (${Math.round((saveProg.done / saveProg.total) * 100)}%)`
                  : `💾 ${t("dgSaveNewRows")} (${pending.length})`}
              </button>
            )}
            {selected.size > 0 && (
              <button
                className="danger-text"
                onClick={() => deleteRows([...selected])}
              >
                {t("dgDeleteSelected")} ({selected.size})
              </button>
            )}
            {edit && dirty && (
              <span className="edit-actions">
                <button className="primary" title={t("dgSaveChangesTip")} onClick={() => commitEdit()}>✔ {t("dgSaveChanges")}</button>
                <button title={t("dgCancelEditTip")} onClick={() => setEdit(null)}>✕ {t("cancel")}</button>
                <span className="muted small">{t("dgAutosaveHint")}</span>
              </span>
            )}
          </>
        )}
        <span className="spacer" />
        {props.onRefresh && (
          <button
            className="refresh-btn"
            title={t("dgRefreshTip")}
            onClick={() => props.onRefresh?.()}
          >
            ⟳
          </button>
        )}
        {editable && (
          <span className="limit-box">
            Limit:
            <select
              value={props.showAll ? "all" : String(props.limit ?? 1000)}
              onChange={(e) => {
                if (e.target.value === "all") {
                  props.onShowAllChange?.(true);
                } else {
                  props.onShowAllChange?.(false);
                  props.onLimitChange?.(Number(e.target.value));
                }
              }}
            >
              {[100, 500, 1000, 5000].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
              <option value="all">{t("dgAll")}</option>
            </select>
          </span>
        )}
        <button
          className={filters.length > 0 ? "filter-on" : ""}
          title={t("dgFilterTip")}
          onClick={() => setShowFilter(true)}
        >
          🔍 {t("dgFilter")}{filters.length > 0 ? ` (${filters.length})` : ""}
        </button>
        <button onClick={() => { setCopyModalMode("copy"); setCopyModal(true); }}>{t("dgCopyBtn")}</button>
        <button onClick={() => { setCopyModalMode("export"); setCopyModal(true); }}>{t("dgExportBtn")}</button>
        {props.paging && (
          <span className="paging">
            <button disabled={(props.offset ?? 0) === 0} onClick={() => props.onOffsetChange?.(0)} title={t("dgFirstPageTip")}>« First</button>
            <button
              disabled={(props.offset ?? 0) === 0}
              onClick={() => props.onOffsetChange?.(Math.max(0, (props.offset ?? 0) - (props.limit ?? 200)))}
            >
              ‹ Prev
            </button>
            <span>
              {props.offset ?? 0}–{(props.offset ?? 0) + result.rows.length}
            </span>
            <button
              disabled={result.rows.length < (props.limit ?? 200) || props.showAll}
              onClick={() => props.onOffsetChange?.((props.offset ?? 0) + (props.limit ?? 200))}
            >
              Next ›
            </button>
            <button disabled={result.rows.length < (props.limit ?? 200) || props.showAll} onClick={goLast} title={t("dgLastPageTip")}>Last »</button>
          </span>
        )}
      </div>
      <div
        className="grid-scroll"
        ref={gridRef}
        tabIndex={0}
        onCopy={handleGridCopy}
        onPaste={handleGridPaste}
        onKeyDown={onGridKeyDown}
        onMouseUp={() => { draggingRef.current = false; }}
        onScroll={(e) => setScrollTop((e.target as HTMLDivElement).scrollTop)}
      >
        <table>
          <thead>
            <tr>
              <th className="check-col">
                <input type="checkbox" checked={allChecked} onChange={toggleAll} title={t("dgSelectAllRows")} />
              </th>
              {editable && <th className="rownum-col">#</th>}
              {result.columns.map((c) => {
                const fk = fkFor(c);
                const sortMark = sort?.col === c ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
                const sortable = props.tableName !== undefined;
                return (
                  <th
                    key={c}
                    className={fk ? "fk-col" : (sort?.col === c ? "sorted" : "")}
                    onClick={sortable ? () => cycleSort(c) : undefined}
                    title={sortable ? t("dgSortTip") : undefined}
                  >
                    {fk ? (
                      <>
                        <span
                          className="fk-link"
                          title={t("dgRelationTip", { ref: `${fk.ref_table}.${fk.ref_column}` })}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRelModal({ refTable: fk.ref_table, refColumn: fk.ref_column, column: c });
                          }}
                        >
                          🔗 {c}
                        </span>
                        {sortMark}
                      </>
                    ) : (
                      <>{c}{sortMark}</>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {vStart > 0 && (
              <tr style={{ height: vStart * ROW_H }} aria-hidden="true"><td colSpan={result.columns.length + 2} style={{ padding: 0, border: "none" }}></td></tr>
            )}
            {renderedRows.map((row, wi) => {
              const i = vStart + wi;
              const oi = origIdxOf.get(row) ?? i;
              return (
              <tr key={i} className={selected.has(oi) ? "selected" : ""}>
                <td
                  className="check-col"
                  onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) toggleRow(oi, i, e.shiftKey);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={selected.has(oi)}
                    onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); }}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleRow(oi, i, e.shiftKey);
                    }}
                    onChange={() => {}}
                  />
                </td>
                {editable && (
                  <td className="rownum-col">
                    <span className="rownum-wrap">
                      <span className="rownum">{(props.offset ?? 0) + i + 1}</span>
                      <button className="row-del" title="Delete row" aria-label="Delete row" onClick={() => deleteRows([oi])}>
                        <TrashIcon size={12} />
                      </button>
                      <button className="row-dup" title="Duplicate row" aria-label="Duplicate row" onClick={() => duplicateRow(oi)}>
                        <DuplicateIcon size={12} />
                      </button>
                    </span>
                  </td>
                )}
                {row.map((v, j) => {
                  const editing = edit && edit.rowIdx === oi && edit.colIdx === j;
                  return (
                    <td
                      key={j}
                      data-r={i}
                      data-c={j}
                      className={
                        (shownVal(i, j, v) === null ? "null " : "") +
                        (inSel(i, j) ? "cell-sel " : "") +
                        (resultMode && buf && buf.row === i && j in buf.changes ? "cell-dirty " : "") +
                        (resultMode && editTable && rEditable && !editableColIdx.has(j) ? "ro-cell" : "")
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setCtx({ x: e.clientX, y: e.clientY, r: i, c: j });
                      }}
                      onMouseDown={(e) => {
                        if (edit || rEdit) return;
                        if (e.button !== 0) return;
                        // Prevent browser native text selection when Shift+Clicking or dragging cells
                        e.preventDefault();
                        gridRef.current?.focus();
                        setActivePending(null);
                        lastSelectionKindRef.current = "cell";
                        if (e.shiftKey && cellSel) setCellSel({ ...cellSel, r2: i, c2: j });
                        else { setCellSel({ r1: i, c1: j, r2: i, c2: j }); draggingRef.current = true; }
                      }}
                      onMouseEnter={() => {
                        if (draggingRef.current) setCellSel((cs) => (cs ? { ...cs, r2: i, c2: j } : cs));
                      }}
                      onDoubleClick={() => {
                        if (editable) {
                          setEdit({ rowIdx: oi, colIdx: j, value: v === null ? "" : String(v), isNull: v === null });
                          return;
                        }
                        if (resultMode && rEditable && editableColIdx.has(j)) openREdit(i, j, v);
                      }}
                    >
                      {editing ? (
                        <span className="cell-edit">
                          <input
                            autoFocus
                            value={edit.isNull ? "" : edit.value}
                            placeholder={edit.isNull ? "NULL" : ""}
                            onChange={(e) =>
                              setEdit({ ...edit, value: e.target.value, isNull: false })
                            }
                            onBlur={() => { if (dirty) commitEdit(); else setEdit(null); }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitEdit("down"); }
                              if (e.key === "Escape") setEdit(null);
                              if (e.key === "ArrowDown") { e.preventDefault(); commitEdit("down"); }
                              if (e.key === "ArrowUp") { e.preventDefault(); commitEdit("up"); }
                              if (e.key === "Tab") { e.preventDefault(); commitEdit(); }
                            }}
                          />
                          <button
                            title="Set NULL"
                            onClick={() => setEdit({ ...edit, isNull: !edit.isNull })}
                          >
                            ∅
                          </button>
                        </span>
                      ) : rEdit && rEdit.r === i && rEdit.c === j ? (
                        <span className="cell-edit">
                          <input
                            autoFocus
                            value={rEdit.isNull ? "" : rEdit.value}
                            placeholder={rEdit.isNull ? "NULL" : ""}
                            onChange={(e) => setREdit({ ...rEdit, value: e.target.value, isNull: false })}
                            onBlur={commitREdit}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitREdit(); }
                              if (e.key === "Escape") setREdit(null);
                              if (e.key === "Tab") { e.preventDefault(); commitREdit(); }
                            }}
                          />
                          <button title="Set NULL" onClick={() => setREdit({ ...rEdit, isNull: !rEdit.isNull })}>∅</button>
                        </span>
                      ) : shownVal(i, j, v) === null ? (
                        "NULL"
                      ) : (
                        String(shownVal(i, j, v))
                      )}
                    </td>
                  );
                })}
              </tr>
              );
            })}
            {vEnd < total && (
              <tr style={{ height: (total - vEnd) * ROW_H }} aria-hidden="true"><td colSpan={result.columns.length + 2} style={{ padding: 0, border: "none" }}></td></tr>
            )}
            {filters.length > 0 && total === 0 && (
              <tr><td colSpan={result.columns.length + 2} className="muted">{t("dgNoFilterMatch")}</td></tr>
            )}
            {editable && pending.map((prow, pi) => (
              <tr key={"pending-" + pi} className="pending-row">
                <td className="check-col">🆕</td>
                <td className="rownum-col">
                  <span className="rownum-wrap">
                    <button className="row-del" title="Discard new row" aria-label="Discard new row" onClick={() => setPending(pending.filter((_, x) => x !== pi))}>
                      <TrashIcon size={12} />
                    </button>
                  </span>
                </td>
                {prow.map((cell, j) => {
                  const isEditing = pendingEdit?.row === pi && pendingEdit?.col === j;
                  const isActive = activePending?.row === pi && activePending?.col === j;
                  return (
                    <td
                      key={j}
                      className={(isActive ? "cell-sel " : "") + (cell.set ? "" : "pending-unset")}
                      onMouseDown={() => { setActivePending({ row: pi, col: j }); setCellSel(null); }}
                      onDoubleClick={() => setPendingEdit({ row: pi, col: j })}
                    >
                      {isEditing ? (
                        <input
                          autoFocus
                          className="pending-input"
                          defaultValue={cell.set && cell.value !== null ? cell.value : ""}
                          onBlur={(e) => {
                            const val = e.target.value;
                            setPending(pending.map((r, x) => (x === pi ? r.map((c, y) => (y === j ? { set: true, value: val } : c)) : r)));
                            setPendingEdit(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                            if (e.key === "Escape") setPendingEdit(null);
                          }}
                        />
                      ) : cell.set ? (
                        cell.value === null ? <span className="null-tag">NULL</span> : String(cell.value)
                      ) : (
                        <span className="muted">{unsetText(j)}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* modal pilihan format copy/export */}
      {copyModal && (
        <div className="modal-backdrop" onClick={() => setCopyModal(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{copyModalMode === "copy" ? t("dgCopyDataTitle") : t("dgExportDataTitle")}</h2>
            <p className="hint">
              {selected.size > 0
                ? t("dgFormatHintSelected", { n: String(selected.size) })
                : t("dgFormatHintAll", { n: String(result.rows.length) })}
            </p>
            <div className="format-grid">
              {(["tsv", "csv", "json", "sql", "html", "md", "xlsx"] as CopyFormat[]).map((f) => (
                <label key={f} className="check">
                  <input type="radio" name="copyfmt" value={f} defaultChecked={f === "tsv"} />
                  {f === "md" ? "Markdown" : f === "tsv" ? "TSV (Excel)" : f.toUpperCase()}
                </label>
              ))}
            </div>
            <label className="check">
              <input type="checkbox" id="copy-header" defaultChecked />
              {t("dgIncludeHeader")}
            </label>
            <label className="check">
              <input type="checkbox" id="copy-rowsonly" defaultChecked={selected.size > 0} />
              {t("dgSelectedRowsOnly", { n: String(selected.size || 0) })}
            </label>
            <div className="modal-actions">
              <button onClick={() => setCopyModal(false)}>{t("cancel")}</button>
              <button
                className="primary"
                onClick={() => {
                  const fmt = (document.querySelector('input[name="copyfmt"]:checked') as HTMLInputElement)?.value as CopyFormat ?? "tsv";
                  const header = (document.getElementById("copy-header") as HTMLInputElement)?.checked ?? true;
                  const rowsOnly = (document.getElementById("copy-rowsonly") as HTMLInputElement)?.checked ?? false;
                  if (copyModalMode === "copy") doCopy(fmt, rowsOnly, header);
                  else doExport(fmt, rowsOnly, header);
                }}
              >
                {copyModalMode === "copy" ? t("dgCopyClipboard") : t("dgSaveFile")}
              </button>
            </div>
          </div>
        </div>
      )}

      {ctx && <ContextMenu x={ctx.x} y={ctx.y} items={gridMenu()} onClose={() => setCtx(null)} />}

      {cellDetail && (
        <div className="modal-backdrop" onClick={() => setCellDetail(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{t("dgDetailTitle", { col: cellDetail.col })}</h2>
            <textarea
              className="cell-detail-text"
              readOnly
              value={cellDetail.value === null ? "NULL" : String(cellDetail.value)}
            />
            <div className="modal-actions">
              <button
                onClick={() =>
                  navigator.clipboard.writeText(cellDetail.value === null ? "" : String(cellDetail.value))
                }
              >
                {t("copy")}
              </button>
              <button onClick={() => setCellDetail(null)}>{t("close")}</button>
            </div>
          </div>
        </div>
      )}

      {/* modal filter multi kolom */}
      {showFilter && (
        <div className="modal-backdrop" onClick={() => setShowFilter(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🔍 {t("dgFilterModalTitle")}</h2>
            <p className="hint">{t("dgFilterModalHint")}</p>
            {filters.map((f, i) => (
              <div key={i} className="row nowrap filter-row">
                <select
                  value={f.col}
                  onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, col: e.target.value } : x)))}
                >
                  {result.columns.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select
                  className="w70"
                  value={f.op}
                  onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, op: e.target.value } : x)))}
                >
                  {["=", "<>", "<", ">", "<=", ">=", "LIKE", "IS NULL", "NOT NULL"].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
                <input
                  className="grow"
                  placeholder={t("dgFilterValuePlaceholder")}
                  disabled={f.op === "IS NULL" || f.op === "NOT NULL"}
                  value={f.value}
                  onChange={(e) => setFilters(filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                />
                <button onClick={() => setFilters(filters.filter((_, j) => j !== i))}>✕</button>
              </div>
            ))}
            <button
              onClick={() => {
                const lastEditCol = edit ? result.columns[edit.colIdx] : result.columns[0];
                setFilters([...filters, { col: lastEditCol ?? result.columns[0], op: "=", value: "" }]);
              }}
            >
              {t("dgAddCondition")}
            </button>
            <div className="modal-actions">
              <button onClick={() => { setFilters([]); setShowFilter(false); }}>{t("dgReset")}</button>
              <button className="primary" onClick={() => setShowFilter(false)}>{t("dgApply")}</button>
            </div>
          </div>
        </div>
      )}

      {/* modal insert baris baru */}
      {insertModal && result && (
        <div className="modal-backdrop" onClick={() => setInsertModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>➕ {t("dgInsertTitle", { table: String(props.tableName ?? "") })}</h2>
            <p className="hint">{t("dgInsertHint")}</p>
            <div className="insert-fields">
              {result.columns.map((c) => {
                const meta = tableSchema?.columns.find((x) => x.name === c);
                const isPk = pkColumns.includes(c);
                const required = meta ? !meta.nullable && !isPk : false;
                const fld = insertModal[c];
                return (
                  <div key={c} className="row nowrap insert-row">
                    <label className="insert-label" title={meta?.data_type}>
                      {c}
                      {required ? <span className="req"> *</span> : null}
                      <span className="muted"> {meta?.data_type ?? ""}{isPk ? " · PK" : ""}</span>
                    </label>
                    <input
                      className="grow"
                      value={fld.isNull ? "" : fld.value}
                      disabled={fld.isNull}
                      placeholder={isPk || !required ? "(default)" : t("dgRequiredPlaceholder")}
                      onChange={(e) =>
                        setInsertModal({ ...insertModal, [c]: { value: e.target.value, isNull: false } })
                      }
                    />
                    <label className="nullchk" title="Set NULL">
                      <input
                        type="checkbox"
                        checked={fld.isNull}
                        onChange={(e) =>
                          setInsertModal({ ...insertModal, [c]: { value: "", isNull: e.target.checked } })
                        }
                      />
                      NULL
                    </label>
                  </div>
                );
              })}
            </div>
            <div className="modal-actions">
              <button onClick={() => setInsertModal(null)}>{t("cancel")}</button>
              <button className="primary" onClick={submitInsert}>{t("dgInsertBtn")}</button>
            </div>
          </div>
        </div>
      )}

      {/* modal relasi: tampilkan data tabel sumber */}
      {relModal && (
        <RelationModal
          connId={props.connId ?? activeConnId}
          database={props.database ?? ""}
          refTable={relModal.refTable}
          refColumn={relModal.refColumn}
          value={result.rows.find((r) => r !== null)?.[result.columns.indexOf(relModal.column)]}
          onClose={() => setRelModal(null)}
        />
      )}
    </div>
  );
}

/** Modal yang menampilkan isi tabel sumber relasi (FK). */
function RelationModal({
  connId,
  database,
  refTable,
  refColumn,
  value,
  onClose,
}: {
  connId: string | null;
  database: string;
  refTable: string;
  refColumn: string;
  value: any;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<QueryResult | null>(null);
  const [filter, setFilter] = useState<string>(value === null || value === undefined ? "" : String(value));
  const [err, setErr] = useState<string | null>(null);
  const conn = useStore((s) => s.connections.find((c) => c.id === connId));
  const q = (n: string) => (conn?.dbType === "mysql" ? `\`${n}\`` : `"${n}"`);

  const load = async (f: string) => {
    if (!connId) return;
    try {
      setErr(null);
      const where = f ? ` WHERE ${q(refColumn)} = ${typeof f === "string" && f !== "" && !isNaN(Number(f)) ? f : `'${f.replace(/'/g, "''")}'`}` : "";
      const sql = `SELECT * FROM ${q(database)}.${q(refTable)}${where} LIMIT 200`;
      const r = await invoke<QueryResult>("execute", { id: connId, sql });
      setResult(r);
    } catch (e: any) {
      setErr(String(e));
    }
  };

  useEffect(() => {
    if (value !== null && value !== undefined) load(String(value));
    else load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h2>🔗 {t("dgRelationTitle", { table: refTable, col: refColumn })}</h2>
        <div className="row">
          <label className="grow">
            Filter {refColumn}
            <input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && load(filter)}
              placeholder={t("dgRelationPlaceholder")}
            />
          </label>
          <button onClick={() => load(filter)}>{t("dgSearchBtn")}</button>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="rel-table">
          {result ? (
            <table>
              <thead>
                <tr>
                  {result.columns.map((c) => (
                    <th key={c} className={c === refColumn ? "fk-col" : ""}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => (
                      <td key={j} className={v === null ? "null" : ""}>{v === null ? "NULL" : String(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="muted">{t("dgLoading")}</div>
          )}
        </div>
        <div className="modal-actions">
          <button onClick={onClose}>{t("close")}</button>
        </div>
      </div>
    </div>
  );
}
