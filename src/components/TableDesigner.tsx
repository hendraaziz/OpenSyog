import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useStore, QueryResult, TableSchema } from "../store";
import { useI18n } from "../i18n";
import { KeyIcon, TableIcon, TrashIcon } from "./DbIcons";

interface ColDef {
  name: string;
  type: string;
  length: string;
  nullable: boolean;
  ai: boolean;
  pk: boolean;
  def: string;
  defUse: boolean;
  comment: string;
  origType: string;
}

interface IndexDef {
  name: string;
  kind: "INDEX" | "UNIQUE" | "FULLTEXT";
  columns: string[];
  origName?: string;
}

interface FkDef {
  name: string;
  column: string;
  refTable: string;
  refColumn: string;
  onDelete: string;
  onUpdate: string;
  origName?: string;
}

const TYPES = [
  "INT", "BIGINT", "SMALLINT", "TINYINT", "MEDIUMINT", "DECIMAL", "FLOAT", "DOUBLE",
  "VARCHAR", "CHAR", "TINYTEXT", "TEXT", "MEDIUMTEXT", "LONGTEXT",
  "DATE", "DATETIME", "TIMESTAMP", "TIME", "YEAR",
  "BOOLEAN", "JSON", "BLOB", "LONGBLOB", "ENUM", "SET", "BIT",
  "SERIAL", "NUMERIC", "REAL", "BYTEA", "UUID", "INET",
];

const FK_ACTIONS = ["RESTRICT", "CASCADE", "SET NULL", "NO ACTION"];

function parseFullType(full: string): { type: string; length: string } {
  const m = full.trim().match(/^([A-Za-z_]+)(?:\s*\(([^)]+)\))?/);
  let type = (m?.[1] ?? full.trim()).toUpperCase();
  let length = m?.[2] ?? "";
  const extra = full.trim().slice(m?.[0].length ?? 0).trim().toUpperCase();
  if (extra) type = `${type} ${extra}`;
  return { type, length };
}

/** Visual CREATE TABLE & ALTER TABLE workbench tab (Columns, Indexes, Foreign Keys, SQL Preview). */
export default function TableDesigner({
  connId,
  database,
  editTable,
  onClose,
}: {
  connId: string;
  database: string;
  editTable?: string | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const conn = useStore((s) => s.connections.find((c) => c.id === connId));
  const isMysql = conn?.dbType === "mysql";
  const q = (n: string) => (isMysql ? `\`${n}\`` : `"${n}"`);

  const [name, setName] = useState(editTable ?? "new_table");
  const [cols, setCols] = useState<ColDef[]>([
    { name: "id", type: "INT", length: "", nullable: false, ai: isMysql ?? true, pk: true, def: "", defUse: false, comment: "", origType: "" },
    { name: "name", type: "VARCHAR", length: "255", nullable: false, ai: false, pk: false, def: "", defUse: false, comment: "", origType: "" },
  ]);
  const [indexes, setIndexes] = useState<IndexDef[]>([]);
  const [origIndexes, setOrigIndexes] = useState<IndexDef[]>([]);
  const [fks, setFks] = useState<FkDef[]>([]);
  const [origFks, setOrigFks] = useState<FkDef[]>([]);
  const [tableComment, setTableComment] = useState("");
  const [engine, setEngine] = useState("InnoDB");
  const [charset, setCharset] = useState("utf8mb4");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<"columns" | "indexes" | "fks" | "sql">("columns");
  const [copiedSql, setCopiedSql] = useState(false);
  const [origTableComment, setOrigTableComment] = useState<string | null>(null);

  const schema: TableSchema[] = conn?.schema ?? [];
  const allTables = schema.length ? schema.map((s) => s.table) : conn?.objects?.tables ?? [];
  const refColumnsFor = (tbl: string) =>
    schema.find((s) => s.table.toLowerCase() === tbl.toLowerCase())?.columns.map((c) => c.name) ?? [];

  // Alter mode: load existing table schema, indexes, and foreign keys
  useEffect(() => {
    if (!editTable) return;
    const ts = schema.find((s) => s.table.toLowerCase() === editTable.toLowerCase());
    if (ts) {
      setName(ts.table);
      setOrigTableComment(ts.table_comment ?? "");
      setTableComment(ts.table_comment ?? "");
      setCols(
        ts.columns.map((c) => {
          const { type, length } = parseFullType(c.data_type);
          return {
            name: c.name,
            type,
            length,
            nullable: c.nullable,
            ai: c.key === "AI" || /auto_increment/i.test(c.data_type) || c.default === "autoincrement" || /\bnextval\b/i.test(c.default ?? ""),
            pk: c.key === "PRI" || c.key === "PRIMARY KEY",
            def: c.default ?? "",
            defUse: c.default !== null && c.default !== undefined,
            comment: c.comment ?? "",
            origType: c.data_type,
          };
        })
      );
    }

    if (isMysql) {
      // Load existing indexes (excluding PRIMARY)
      invoke<QueryResult>("execute", {
        id: connId,
        sql: `SHOW INDEX FROM ${q(database)}.${q(editTable)}`,
      })
        .then((res) => {
          const keyIdx = res.columns.findIndex((c) => c.toLowerCase() === "key_name");
          const colIdx = res.columns.findIndex((c) => c.toLowerCase() === "column_name");
          const nonUniqIdx = res.columns.findIndex((c) => c.toLowerCase() === "non_unique");
          const typeIdx = res.columns.findIndex((c) => c.toLowerCase() === "index_type");
          const map = new Map<string, IndexDef>();
          for (const row of res.rows) {
            const kname = String(row[keyIdx] ?? "");
            if (!kname || kname === "PRIMARY") continue;
            const colName = String(row[colIdx] ?? "");
            const nonUniq = Number(row[nonUniqIdx] ?? 1);
            const idxType = String(row[typeIdx] ?? "").toUpperCase();
            const existing = map.get(kname);
            if (existing) {
              existing.columns.push(colName);
            } else {
              map.set(kname, {
                name: kname,
                origName: kname,
                kind: idxType === "FULLTEXT" ? "FULLTEXT" : nonUniq === 0 ? "UNIQUE" : "INDEX",
                columns: [colName],
              });
            }
          }
          const loaded = [...map.values()];
          setIndexes(loaded.map((x) => ({ ...x, columns: [...x.columns] })));
          setOrigIndexes(loaded.map((x) => ({ ...x, columns: [...x.columns] })));
        })
        .catch(() => {});

      // Load existing foreign keys with ON DELETE / ON UPDATE rules
      const esc = (s: string) => s.replace(/'/g, "''");
      invoke<QueryResult>("execute", {
        id: connId,
        sql: `SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE
              FROM information_schema.KEY_COLUMN_USAGE k
              JOIN information_schema.REFERENTIAL_CONSTRAINTS r
                ON k.CONSTRAINT_SCHEMA = r.CONSTRAINT_SCHEMA AND k.CONSTRAINT_NAME = r.CONSTRAINT_NAME
              WHERE k.TABLE_SCHEMA = '${esc(database)}' AND k.TABLE_NAME = '${esc(editTable)}' AND k.REFERENCED_TABLE_NAME IS NOT NULL`,
      })
        .then((res) => {
          const loaded: FkDef[] = res.rows.map((r) => ({
            name: String(r[0] ?? ""),
            origName: String(r[0] ?? ""),
            column: String(r[1] ?? ""),
            refTable: String(r[2] ?? ""),
            refColumn: String(r[3] ?? ""),
            onDelete: String(r[4] ?? "RESTRICT"),
            onUpdate: String(r[5] ?? "RESTRICT"),
          }));
          setFks(loaded.map((x) => ({ ...x })));
          setOrigFks(loaded.map((x) => ({ ...x })));
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setCol = (i: number, patch: Partial<ColDef>) => {
    setErr(null);
    setCols((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  };

  const addCol = () =>
    setCols((cs) => [
      ...cs,
      { name: `col_${cs.length + 1}`, type: "VARCHAR", length: "255", nullable: true, ai: false, pk: false, def: "", defUse: false, comment: "", origType: "" },
    ]);

  const addTimestamps = () =>
    setCols((cs) => {
      const existing = new Set(cs.map((c) => c.name.toLowerCase()));
      const additions: ColDef[] = [];
      if (!existing.has("created_at")) {
        additions.push({
          name: "created_at",
          type: "TIMESTAMP",
          length: "",
          nullable: false,
          ai: false,
          pk: false,
          def: "CURRENT_TIMESTAMP",
          defUse: true,
          comment: "",
          origType: "",
        });
      }
      if (!existing.has("updated_at")) {
        additions.push({
          name: "updated_at",
          type: "TIMESTAMP",
          length: "",
          nullable: true,
          ai: false,
          pk: false,
          def: "",
          defUse: false,
          comment: "",
          origType: "",
        });
      }
      return additions.length ? [...cs, ...additions] : cs;
    });

  const delCol = (i: number) => setCols((cs) => cs.filter((_, j) => j !== i));
  const moveCol = (i: number, dir: -1 | 1) =>
    setCols((cs) => {
      const j = i + dir;
      if (j < 0 || j >= cs.length) return cs;
      const n = [...cs];
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  // Index helpers
  const addIndex = () => {
    const defaultCol = cols[0]?.name ? [cols[0].name] : [];
    setIndexes((xs) => [
      ...xs,
      { name: `idx_${name}_${xs.length + 1}`, kind: "INDEX", columns: defaultCol },
    ]);
  };
  const setIndex = (i: number, patch: Partial<IndexDef>) =>
    setIndexes((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const toggleIndexCol = (i: number, colName: string) =>
    setIndexes((xs) =>
      xs.map((x, j) => {
        if (j !== i) return x;
        const has = x.columns.includes(colName);
        return { ...x, columns: has ? x.columns.filter((c) => c !== colName) : [...x.columns, colName] };
      })
    );
  const delIndex = (i: number) => setIndexes((xs) => xs.filter((_, j) => j !== i));

  // Foreign key helpers
  const addFk = () => {
    const firstCol = cols[0]?.name ?? "";
    const firstRefTbl = allTables[0] ?? "";
    const firstRefCol = firstRefTbl ? refColumnsFor(firstRefTbl)[0] ?? "id" : "id";
    setFks((xs) => [
      ...xs,
      {
        name: `fk_${name}_${firstCol || xs.length + 1}`,
        column: firstCol,
        refTable: firstRefTbl,
        refColumn: firstRefCol,
        onDelete: "RESTRICT",
        onUpdate: "CASCADE",
      },
    ]);
  };
  const setFk = (i: number, patch: Partial<FkDef>) =>
    setFks((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const delFk = (i: number) => setFks((xs) => xs.filter((_, j) => j !== i));

  const buildType = (c: ColDef) => (c.length ? `${c.type}(${c.length})` : c.type);

  const litDef = (c: ColDef) =>
    c.def === "CURRENT_TIMESTAMP" || c.def === "NOW()" || /^\d+(\.\d+)?$/.test(c.def)
      ? c.def
      : `'${c.def.replace(/'/g, "''")}'`;

  const buildCreateSql = () => {
    const lines = cols.map((c) => {
      let l = `  ${q(c.name)} ${buildType(c)}`;
      if (c.ai && isMysql) l += " AUTO_INCREMENT";
      if (!c.nullable) l += " NOT NULL";
      if (c.defUse) l += ` DEFAULT ${litDef(c)}`;
      if (c.comment && isMysql) l += ` COMMENT '${c.comment.replace(/'/g, "''")}'`;
      return l;
    });
    const pk = cols.filter((c) => c.pk).map((c) => q(c.name));
    if (pk.length) lines.push(`  PRIMARY KEY (${pk.join(", ")})`);

    // Inline indexes (MySQL)
    const extraStmts: string[] = [];
    for (const idx of indexes) {
      if (!idx.name.trim() || idx.columns.length === 0) continue;
      const colList = idx.columns.map(q).join(", ");
      if (isMysql) {
        const kw = idx.kind === "UNIQUE" ? "UNIQUE KEY" : idx.kind === "FULLTEXT" ? "FULLTEXT KEY" : "KEY";
        lines.push(`  ${kw} ${q(idx.name)} (${colList})`);
      } else {
        const kw = idx.kind === "UNIQUE" ? "UNIQUE INDEX" : "INDEX";
        extraStmts.push(`CREATE ${kw} ${q(idx.name)} ON ${q(database)}.${q(name)} (${colList});`);
      }
    }

    // Inline foreign keys
    for (const fk of fks) {
      if (!fk.column || !fk.refTable || !fk.refColumn) continue;
      const cname = fk.name.trim() ? `CONSTRAINT ${q(fk.name)} ` : "";
      lines.push(
        `  ${cname}FOREIGN KEY (${q(fk.column)}) REFERENCES ${q(fk.refTable)} (${q(fk.refColumn)}) ON DELETE ${fk.onDelete} ON UPDATE ${fk.onUpdate}`
      );
    }

    let opts = isMysql ? ` ENGINE=${engine} DEFAULT CHARSET=${charset}` : "";
    if (isMysql && tableComment) opts += ` COMMENT='${tableComment.replace(/'/g, "''")}'`;
    const main = `CREATE TABLE ${q(database)}.${q(name)} (\n${lines.join(",\n")}\n)${opts};`;
    return [main, ...extraStmts].join("\n\n");
  };

  const buildAlterSqls = (): string[] => {
    const orig = editTable!;
    const ts = schema.find((s) => s.table.toLowerCase() === orig.toLowerCase());
    const parts: string[] = [];
    const extraStmts: string[] = [];

    const oldNames = new Set(ts?.columns.map((c) => c.name.toLowerCase()) ?? []);
    const newNames = new Set(cols.map((c) => c.name.toLowerCase()));

    for (const c of cols) {
      const typeSql = buildType(c);
      const nullSql = c.nullable ? "NULL" : "NOT NULL";
      const defSql = c.defUse ? ` DEFAULT ${litDef(c)}` : "";
      const old = ts?.columns.find((o) => o.name.toLowerCase() === c.name.toLowerCase());
      if (!old && oldNames.size > 0) {
        parts.push(
          isMysql
            ? `ADD COLUMN ${q(c.name)} ${typeSql} ${nullSql}${defSql}${c.ai ? " AUTO_INCREMENT" : ""}${c.comment ? ` COMMENT '${c.comment.replace(/'/g, "''")}'` : ""}`
            : `ADD COLUMN ${q(c.name)} ${typeSql} ${nullSql}${defSql}`
        );
        if (!isMysql && c.comment)
          extraStmts.push(`COMMENT ON COLUMN ${q(database)}.${q(orig)}.${q(c.name)} IS '${c.comment.replace(/'/g, "''")}';`);
      } else if (old) {
        const oldNorm = parseFullType(old.data_type);
        const oldDef = old.default ?? null;
        const changed =
          oldNorm.type !== c.type || oldNorm.length !== c.length ||
          old.nullable !== c.nullable ||
          oldDef !== (c.defUse ? c.def : null) ||
          (old.comment ?? "") !== c.comment;
        if (changed) {
          parts.push(
            isMysql
              ? `MODIFY COLUMN ${q(c.name)} ${typeSql} ${nullSql}${defSql}${c.comment ? ` COMMENT '${c.comment.replace(/'/g, "''")}'` : ""}`
              : `ALTER COLUMN ${q(c.name)} TYPE ${typeSql}${c.nullable ? "" : ", ALTER COLUMN " + q(c.name) + " SET NOT NULL"}`
          );
          if (!isMysql) {
            extraStmts.push(`COMMENT ON COLUMN ${q(database)}.${q(orig)}.${q(c.name)} IS '${c.comment.replace(/'/g, "''")}';`);
            if (oldDef !== (c.defUse ? c.def : null) && c.defUse)
              parts.push(`ALTER COLUMN ${q(c.name)} SET DEFAULT ${litDef(c)}`);
          }
        }
      }
    }
    for (const o of ts?.columns ?? []) {
      if (!newNames.has(o.name.toLowerCase())) {
        parts.push(`DROP COLUMN ${q(o.name)}`);
      }
    }

    const newPk = cols.filter((c) => c.pk).map((c) => c.name);
    const oldPk = ts?.columns.filter((c) => c.key === "PRI").map((c) => c.name) ?? [];
    if (isMysql && newPk.join(",") !== oldPk.join(",")) {
      if (oldPk.length) parts.push(`DROP PRIMARY KEY`);
      if (newPk.length) parts.push(`ADD PRIMARY KEY (${newPk.map(q).join(", ")})`);
    }

    // Index diffs
    const origIdxMap = new Map(origIndexes.map((x) => [x.origName ?? x.name, x]));
    const curIdxOrigNames = new Set(indexes.map((x) => x.origName).filter(Boolean));
    for (const oi of origIndexes) {
      const k = oi.origName ?? oi.name;
      if (!curIdxOrigNames.has(k)) {
        if (isMysql) parts.push(`DROP INDEX ${q(k)}`);
        else extraStmts.push(`DROP INDEX IF EXISTS ${q(k)};`);
      }
    }
    for (const idx of indexes) {
      if (!idx.name.trim() || idx.columns.length === 0) continue;
      const origMatch = idx.origName ? origIdxMap.get(idx.origName) : undefined;
      const unchanged =
        origMatch &&
        origMatch.name === idx.name &&
        origMatch.kind === idx.kind &&
        origMatch.columns.join(",") === idx.columns.join(",");
      if (unchanged) continue;
      if (origMatch) {
        if (isMysql) parts.push(`DROP INDEX ${q(origMatch.name)}`);
        else extraStmts.push(`DROP INDEX IF EXISTS ${q(origMatch.name)};`);
      }
      const colList = idx.columns.map(q).join(", ");
      if (isMysql) {
        const kw = idx.kind === "UNIQUE" ? "UNIQUE INDEX" : idx.kind === "FULLTEXT" ? "FULLTEXT INDEX" : "INDEX";
        parts.push(`ADD ${kw} ${q(idx.name)} (${colList})`);
      } else {
        const kw = idx.kind === "UNIQUE" ? "UNIQUE INDEX" : "INDEX";
        extraStmts.push(`CREATE ${kw} ${q(idx.name)} ON ${q(database)}.${q(orig)} (${colList});`);
      }
    }

    // Foreign Key diffs
    const origFkMap = new Map(origFks.map((x) => [x.origName ?? x.name, x]));
    const curFkOrigNames = new Set(fks.map((x) => x.origName).filter(Boolean));
    for (const ofk of origFks) {
      const k = ofk.origName ?? ofk.name;
      if (!curFkOrigNames.has(k)) {
        parts.push(isMysql ? `DROP FOREIGN KEY ${q(k)}` : `DROP CONSTRAINT ${q(k)}`);
      }
    }
    for (const fk of fks) {
      if (!fk.column || !fk.refTable || !fk.refColumn) continue;
      const origMatch = fk.origName ? origFkMap.get(fk.origName) : undefined;
      const unchanged =
        origMatch &&
        origMatch.name === fk.name &&
        origMatch.column === fk.column &&
        origMatch.refTable === fk.refTable &&
        origMatch.refColumn === fk.refColumn &&
        origMatch.onDelete === fk.onDelete &&
        origMatch.onUpdate === fk.onUpdate;
      if (unchanged) continue;
      if (origMatch) {
        parts.push(isMysql ? `DROP FOREIGN KEY ${q(origMatch.name)}` : `DROP CONSTRAINT ${q(origMatch.name)}`);
      }
      const cname = fk.name.trim() ? `CONSTRAINT ${q(fk.name)} ` : "";
      parts.push(
        `ADD ${cname}FOREIGN KEY (${q(fk.column)}) REFERENCES ${q(fk.refTable)} (${q(fk.refColumn)}) ON DELETE ${fk.onDelete} ON UPDATE ${fk.onUpdate}`
      );
    }

    if (isMysql && tableComment !== (origTableComment ?? "")) {
      parts.push(`COMMENT='${tableComment.replace(/'/g, "''")}'`);
    }
    if (!isMysql && tableComment !== (origTableComment ?? "")) {
      extraStmts.push(`COMMENT ON TABLE ${q(database)}.${q(orig)} IS '${tableComment.replace(/'/g, "''")}';`);
    }

    const stmts: string[] = [];
    if (parts.length > 0)
      stmts.push(`ALTER TABLE ${q(database)}.${q(orig)}\n  ${parts.join(",\n  ")};`);
    stmts.push(...extraStmts);
    return stmts;
  };

  const previewSql = () => {
    const stmts = editTable ? buildAlterSqls() : [buildCreateSql()];
    return stmts.length > 0 ? stmts.join("\n\n") : `-- ${t("tdNoChanges")}`;
  };

  const apply = async () => {
    setBusy(true);
    setErr(null);
    setOk(null);
    const stmts = editTable ? buildAlterSqls() : [buildCreateSql()];
    if (stmts.length === 0) {
      setErr(t("tdNoChanges"));
      setBusy(false);
      return;
    }
    try {
      for (const sql of stmts) await invoke("execute", { id: connId, sql });
      setOk(editTable ? t("tdSuccessAlter") : t("tdSuccessCreate"));
      await useStore.getState().refreshConn(connId);
      await useStore.getState().selectDatabase(connId, database);
      setTimeout(onClose, 700);
    } catch (e: any) {
      setErr(String(e));
      setSubTab("sql");
    } finally {
      setBusy(false);
    }
  };

  const copySql = () => {
    void navigator.clipboard.writeText(previewSql());
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 1500);
  };

  return (
    <div className="table-designer">
      {/* Top metadata bar */}
      <div className="td-meta-card">
        <label className="td-field td-field-name">
          <span className="td-field-label">{t("tdTableName")}</span>
          <input
            type="text"
            autoFocus={!editTable}
            className="td-input td-mono"
            value={name}
            disabled={Boolean(editTable)}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="td-field td-field-db">
          <span className="td-field-label">Database</span>
          <input
            type="text"
            className="td-input td-mono"
            value={database}
            title={`${conn?.name ?? ""} / ${database}`}
            disabled
          />
        </label>
        <label className="td-field td-field-comment">
          <span className="td-field-label">{t("tdTableComment")}</span>
          <input
            type="text"
            className="td-input"
            value={tableComment}
            placeholder={t("tdTableCommentPlaceholder")}
            onChange={(e) => setTableComment(e.target.value)}
          />
        </label>
        {isMysql && (
          <>
            <label className="td-field td-field-select">
              <span className="td-field-label">{t("tdEngine")}</span>
              <select
                className="td-select"
                value={engine}
                onChange={(e) => setEngine(e.target.value)}
                disabled={Boolean(editTable)}
              >
                {["InnoDB", "MyISAM", "MEMORY", "Aria"].map((e2) => <option key={e2}>{e2}</option>)}
              </select>
            </label>
            <label className="td-field td-field-select">
              <span className="td-field-label">{t("tdCharset")}</span>
              <select
                className="td-select"
                value={charset}
                onChange={(e) => setCharset(e.target.value)}
                disabled={Boolean(editTable)}
              >
                {["utf8mb4", "utf8", "latin1"].map((c2) => <option key={c2}>{c2}</option>)}
              </select>
            </label>
          </>
        )}
      </div>

      {/* Main tabbed workbench (SQLyog-style full-height frame) */}
      <div className="td-cols-card">
        <div className="td-subtabs">
          <button
            type="button"
            className={"td-subtab" + (subTab === "columns" ? " active" : "")}
            onClick={() => setSubTab("columns")}
          >
            <TableIcon size={13} />
            <span>1 Columns</span>
            <span className="td-subtab-badge">{cols.length}</span>
          </button>
          <button
            type="button"
            className={"td-subtab" + (subTab === "indexes" ? " active" : "")}
            onClick={() => setSubTab("indexes")}
          >
            <span>2 Indexes</span>
            <span className="td-subtab-badge">{indexes.length}</span>
          </button>
          <button
            type="button"
            className={"td-subtab" + (subTab === "fks" ? " active" : "")}
            onClick={() => setSubTab("fks")}
          >
            <KeyIcon size={12} />
            <span>3 Foreign Keys</span>
            <span className="td-subtab-badge">{fks.length}</span>
          </button>
          <button
            type="button"
            className={"td-subtab" + (subTab === "sql" ? " active" : "")}
            onClick={() => setSubTab("sql")}
          >
            <span>4 {t("tdPreviewSql")}</span>
          </button>
          <span className="spacer" />
          {subTab === "columns" && (
            <div className="td-subtab-tools">
              <button type="button" className="td-btn-add" onClick={addCol}>
                + {t("tdAddColumn")}
              </button>
              <button type="button" className="td-btn-chip" onClick={addTimestamps}>
                {t("tdAddTimestamps")}
              </button>
            </div>
          )}
          {subTab === "indexes" && (
            <div className="td-subtab-tools">
              <button type="button" className="td-btn-add" onClick={addIndex}>
                + Add Index
              </button>
            </div>
          )}
          {subTab === "fks" && (
            <div className="td-subtab-tools">
              <button type="button" className="td-btn-add" onClick={addFk}>
                + Add Foreign Key
              </button>
            </div>
          )}
          {subTab === "sql" && (
            <div className="td-subtab-tools">
              <button type="button" className="td-btn-chip" onClick={copySql}>
                {copiedSql ? `✓ ${t("tdSqlCopied")}` : t("tdCopySql")}
              </button>
            </div>
          )}
        </div>

        {subTab === "columns" ? (
          <div className="td-cols-scroll">
            <table className="td-table">
              <thead>
                <tr>
                  <th className="td-col-order">#</th>
                  <th className="td-col-name">{t("tdColName")}</th>
                  <th className="td-col-type">{t("tdColType")}</th>
                  <th className="td-col-len">{t("tdColLength")}</th>
                  <th className="td-col-chk">{t("tdColNull")}</th>
                  <th className="td-col-chk">{t("tdColPk")}</th>
                  {isMysql && <th className="td-col-chk">{t("tdColAi")}</th>}
                  <th className="td-col-def">{t("tdColDefault")}</th>
                  <th className="td-col-cmt">{t("tdColComment")}</th>
                  <th className="td-col-act"></th>
                </tr>
              </thead>
              <tbody>
                {cols.map((c, i) => (
                  <tr key={i} className={c.pk ? "td-row-pk" : ""}>
                    <td className="td-cell-order">
                      <div className="td-cell-order-inner">
                        <span className="td-order-num">
                          {c.pk ? <KeyIcon size={12} /> : i + 1}
                        </span>
                        <span className="td-move-btns">
                          <button
                            type="button"
                            disabled={i === 0}
                            title={t("tdMoveUp")}
                            onClick={() => moveCol(i, -1)}
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={i === cols.length - 1}
                            title={t("tdMoveDown")}
                            onClick={() => moveCol(i, 1)}
                          >
                            ↓
                          </button>
                        </span>
                      </div>
                    </td>
                    <td>
                      <input
                        type="text"
                        className="td-input td-mono"
                        value={c.name}
                        onChange={(e) => setCol(i, { name: e.target.value })}
                      />
                    </td>
                    <td>
                      <select
                        className="td-select td-mono"
                        value={c.type}
                        onChange={(e) => setCol(i, { type: e.target.value, origType: "" })}
                      >
                        {!TYPES.includes(c.type) && <option value={c.type}>{c.type}</option>}
                        {TYPES.map((tp) => <option key={tp}>{tp}</option>)}
                      </select>
                    </td>
                    <td>
                      <input
                        type="text"
                        className="td-input td-mono"
                        value={c.length}
                        placeholder="—"
                        onChange={(e) => setCol(i, { length: e.target.value })}
                      />
                    </td>
                    <td className="td-check">
                      <input
                        type="checkbox"
                        checked={c.nullable}
                        onChange={(e) => setCol(i, { nullable: e.target.checked })}
                      />
                    </td>
                    <td className="td-check">
                      <input
                        type="checkbox"
                        checked={c.pk}
                        onChange={(e) => setCol(i, { pk: e.target.checked })}
                      />
                    </td>
                    {isMysql && (
                      <td className="td-check">
                        <input
                          type="checkbox"
                          checked={c.ai}
                          disabled={!isMysql}
                          onChange={(e) => setCol(i, { ai: e.target.checked })}
                        />
                      </td>
                    )}
                    <td>
                      <div className="td-def-wrap">
                        <input
                          type="checkbox"
                          title={t("tdColDefaultTip")}
                          checked={c.defUse}
                          onChange={(e) => setCol(i, { defUse: e.target.checked })}
                        />
                        <input
                          type="text"
                          className="td-input td-mono"
                          value={c.def}
                          disabled={!c.defUse}
                          placeholder={c.defUse ? t("tdColDefaultPlaceholder") : ""}
                          onChange={(e) => setCol(i, { def: e.target.value })}
                        />
                      </div>
                    </td>
                    <td>
                      <input
                        type="text"
                        className="td-input"
                        value={c.comment}
                        placeholder={t("tdColCommentPlaceholder")}
                        onChange={(e) => setCol(i, { comment: e.target.value })}
                      />
                    </td>
                    <td className="td-cell-act">
                      <button
                        type="button"
                        className="row-del"
                        title={t("tdDeleteCol")}
                        aria-label={t("tdDeleteCol")}
                        disabled={cols.length <= 1}
                        onClick={() => delCol(i)}
                      >
                        <TrashIcon size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : subTab === "indexes" ? (
          <div className="td-cols-scroll">
            {indexes.length === 0 ? (
              <div className="td-empty-tab">
                No secondary indexes defined. Click <strong>+ Add Index</strong> to create one.
              </div>
            ) : (
              <table className="td-table">
                <thead>
                  <tr>
                    <th style={{ width: 220 }}>Index Name</th>
                    <th style={{ width: 140 }}>Index Type</th>
                    <th>Columns</th>
                    <th className="td-col-act"></th>
                  </tr>
                </thead>
                <tbody>
                  {indexes.map((idx, i) => (
                    <tr key={i}>
                      <td>
                        <input
                          type="text"
                          className="td-input td-mono"
                          value={idx.name}
                          onChange={(e) => setIndex(i, { name: e.target.value })}
                        />
                      </td>
                      <td>
                        <select
                          className="td-select td-mono"
                          value={idx.kind}
                          onChange={(e) => setIndex(i, { kind: e.target.value as IndexDef["kind"] })}
                        >
                          <option value="INDEX">INDEX</option>
                          <option value="UNIQUE">UNIQUE</option>
                          {isMysql && <option value="FULLTEXT">FULLTEXT</option>}
                        </select>
                      </td>
                      <td>
                        <div className="td-col-chips">
                          {cols.map((c) => {
                            const active = idx.columns.includes(c.name);
                            return (
                              <button
                                key={c.name}
                                type="button"
                                className={"td-col-chip" + (active ? " active" : "")}
                                onClick={() => toggleIndexCol(i, c.name)}
                              >
                                {c.name}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                      <td className="td-cell-act">
                        <button type="button" className="row-del" title="Remove index" onClick={() => delIndex(i)}>
                          <TrashIcon size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : subTab === "fks" ? (
          <div className="td-cols-scroll">
            {fks.length === 0 ? (
              <div className="td-empty-tab">
                No foreign keys defined. Click <strong>+ Add Foreign Key</strong> to link a column to another table.
              </div>
            ) : (
              <table className="td-table">
                <thead>
                  <tr>
                    <th style={{ minWidth: 160 }}>Constraint Name</th>
                    <th style={{ width: 150 }}>Column</th>
                    <th style={{ width: 170 }}>Reference Table</th>
                    <th style={{ width: 150 }}>Reference Column</th>
                    <th style={{ width: 120 }}>On Delete</th>
                    <th style={{ width: 120 }}>On Update</th>
                    <th className="td-col-act"></th>
                  </tr>
                </thead>
                <tbody>
                  {fks.map((fk, i) => {
                    const refCols = refColumnsFor(fk.refTable);
                    return (
                      <tr key={i}>
                        <td>
                          <input
                            type="text"
                            className="td-input td-mono"
                            value={fk.name}
                            onChange={(e) => setFk(i, { name: e.target.value })}
                          />
                        </td>
                        <td>
                          <select
                            className="td-select td-mono"
                            value={fk.column}
                            onChange={(e) => setFk(i, { column: e.target.value })}
                          >
                            {cols.map((c) => (
                              <option key={c.name} value={c.name}>{c.name}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          <select
                            className="td-select td-mono"
                            value={fk.refTable}
                            onChange={(e) => {
                              const tbl = e.target.value;
                              const firstC = refColumnsFor(tbl)[0] ?? "id";
                              setFk(i, { refTable: tbl, refColumn: firstC });
                            }}
                          >
                            {allTables.map((tb) => (
                              <option key={tb} value={tb}>{tb}</option>
                            ))}
                          </select>
                        </td>
                        <td>
                          {refCols.length > 0 ? (
                            <select
                              className="td-select td-mono"
                              value={fk.refColumn}
                              onChange={(e) => setFk(i, { refColumn: e.target.value })}
                            >
                              {!refCols.includes(fk.refColumn) && fk.refColumn && (
                                <option value={fk.refColumn}>{fk.refColumn}</option>
                              )}
                              {refCols.map((rc) => (
                                <option key={rc} value={rc}>{rc}</option>
                              ))}
                            </select>
                          ) : (
                            <input
                              type="text"
                              className="td-input td-mono"
                              value={fk.refColumn}
                              onChange={(e) => setFk(i, { refColumn: e.target.value })}
                            />
                          )}
                        </td>
                        <td>
                          <select
                            className="td-select td-mono"
                            value={fk.onDelete}
                            onChange={(e) => setFk(i, { onDelete: e.target.value })}
                          >
                            {FK_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                          </select>
                        </td>
                        <td>
                          <select
                            className="td-select td-mono"
                            value={fk.onUpdate}
                            onChange={(e) => setFk(i, { onUpdate: e.target.value })}
                          >
                            {FK_ACTIONS.map((a) => <option key={a} value={a}>{a}</option>)}
                          </select>
                        </td>
                        <td className="td-cell-act">
                          <button type="button" className="row-del" title="Remove foreign key" onClick={() => delFk(i)}>
                            <TrashIcon size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <pre className="td-sql-code td-sql-full">{previewSql()}</pre>
        )}
      </div>

      {/* Bottom footer bar */}
      <div className="td-bottom-bar">
        <div className="td-bottom-status">
          {err && (
            <div className="cd-status cd-status-err" role="alert">
              <span className="cd-status-badge">!</span>
              <span>{err}</span>
            </div>
          )}
          {ok && (
            <div className="cd-status cd-status-ok" role="status">
              <span className="cd-status-badge">✓</span>
              <span>{ok}</span>
            </div>
          )}
        </div>
        <div className="td-header-actions">
          <button type="button" className="td-btn-secondary" onClick={onClose} disabled={busy}>
            {t("close")}
          </button>
          <button type="button" className="td-btn-primary" disabled={busy} onClick={apply}>
            {busy ? t("tdApplying") : editTable ? t("tdApplyAlter") : t("tdCreateTitle")}
          </button>
        </div>
      </div>
    </div>
  );
}
