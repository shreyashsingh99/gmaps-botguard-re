/** Minimal RFC-4180 CSV reader shared by the tools (handles quotes, embedded newlines and a leading BOM). */
import fs from "node:fs";
export function parseCsv(text) {
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c; }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
export function parseCsvFile(file) {
  const all = parseCsv(fs.readFileSync(file, "utf8").replace(/^﻿/, "")), header = all[0] || [];
  return { header, rows: all.slice(1).filter((r) => !(r.length === 1 && r[0] === "")).map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]))) };
}
