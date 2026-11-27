/**
 * Turn a list of Google Maps links into urls.txt (one feature id per line).
 * Input: .txt (one link / feature id / Place ID / short link per line) or .csv (use --column NAME, default: the first header matching /google/i, else the first column).
 * Output: <data>/input/urls.txt, <data>/input/urls_index.csv (line, feature_id, original), <data>/input/urls_skipped.txt (what could not be resolved, and why).
 */
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../lib/paths.mjs";
import { parseCsv } from "../lib/csv.mjs";
import { resolveLink } from "../lib/targets.mjs";

export function readLinks(file, column) {
  const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  if (!/\.csv$/i.test(file)) return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  const [header, ...rows] = parseCsv(text), i = column ? header.indexOf(column) : Math.max(0, header.findIndex((h) => /google/i.test(h)));
  if (i < 0) throw new Error(`no column "${column}" in ${file} (columns: ${header.join(", ")})`);
  return rows.map((r) => (r[i] || "").trim()).filter(Boolean);
}

export async function buildUrls(file, { column, outDir = path.join(DATA_DIR, "input") } = {}) {
  const links = readLinks(file, column), ok = new Set(), idx = ["line,feature_id,original"], skipped = [], q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  for (const [n, raw] of links.entries()) { const r = await resolveLink(raw); if (r.fid) { ok.add(r.fid); idx.push(`${n + 1},${r.fid},${q(raw)}`); } else skipped.push(`line ${n + 1}\t${r.reason}\t${raw.slice(0, 100)}`); }
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "urls.txt"), [...ok].join("\n") + (ok.size ? "\n" : ""));
  fs.writeFileSync(path.join(outDir, "urls_index.csv"), idx.join("\n") + "\n");
  fs.writeFileSync(path.join(outDir, "urls_skipped.txt"), skipped.join("\n") + (skipped.length ? "\n" : ""));
  return { places: ok.size, skipped: skipped.length, file: path.join(outDir, "urls.txt") };
}
