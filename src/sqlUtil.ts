/** Pisah teks SQL jadi beberapa statement berdasarkan ';' di luar string/komentar. */
export function splitStatements(sql: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  const n = sql.length;
  let i = 0, start = 0;
  let quote = ""; // ' " `
  let line = false, block = false;
  while (i < n) {
    const c = sql[i], c2 = i + 1 < n ? sql[i + 1] : "";
    if (line) { if (c === "\n") line = false; i++; continue; }
    if (block) { if (c === "*" && c2 === "/") { block = false; i += 2; continue; } i++; continue; }
    if (quote) {
      if (c === "\\") { i += 2; continue; }
      if (c === quote) quote = "";
      i++; continue;
    }
    if (c === "-" && c2 === "-") { line = true; i += 2; continue; }
    if (c === "#") { line = true; i++; continue; }
    if (c === "/" && c2 === "*") { block = true; i += 2; continue; }
    if (c === "'" || c === '"' || c === "`") { quote = c; i++; continue; }
    if (c === ";") {
      const text = sql.slice(start, i);
      if (text.trim()) out.push({ text, start, end: i });
      i++; start = i; continue;
    }
    i++;
  }
  const tail = sql.slice(start);
  if (tail.trim()) out.push({ text: tail, start, end: n });
  return out;
}

/** Statement yang mengandung posisi kursor (fallback: statement terakhir / seluruh teks). */
export function statementAtCursor(sql: string, pos: number): string {
  const stmts = splitStatements(sql);
  if (stmts.length === 0) return sql;
  for (const s of stmts) {
    if (pos >= s.start && pos <= s.end) return s.text;
  }
  return stmts[stmts.length - 1].text;
}
