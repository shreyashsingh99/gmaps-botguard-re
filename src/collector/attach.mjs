#!/usr/bin/env node
/**
 * Google Maps reviews through Maps' own batch API (collect.py + the BotGuard minter), signed in as the account in the persistent browser. No page scrolling:
 * ~25 reviews/s per place, exact timestamps, newest first.
 *   cwd = a working folder with urls.txt (one 0x..:0x.. feature id per line); out/_state.json = progress (re-runs skip finished places, retry blocked ones);
 *   out/<date>/<cid>.csv = reviews; out/_summary.csv, out/_errors.csv; JSON events on stdout ({"evt":...}).
 * Incremental: since.json {"<fid>": <newest known review, microseconds>} makes a place stop after the page that reaches older reviews (mode "incremental").
 * Env: WORKERS (default 3, max 4), PACE_MS (1500), MAX_FAILS (3 blocked places in a row stop the run), RETRY_FAILED=1, CDP_PORT, GOOGLE_SESSION_DIR, PYTHON.
 * Exit: 0 ok | 1 some places failed | 2 setup problem (no session / no templates) | 3 Google pushed back, run stopped (resume later) | 4 not signed in (a human must sign in).
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cdpUp } from "../lib/proc.mjs";
import { exportCookies, sessionDir, cookieFile, sessionStatus } from "./session.mjs";
import { COLS, flatten, writeCsv } from "./format.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const evt = (o) => console.log(JSON.stringify(o));
const cidOf = (fid) => BigInt("0x" + fid.split(":")[1].slice(2)).toString();

/** Run collect.py for one place. Resolves { code, result, stderr } where result is the RESULT line the collector prints. */
function collect(fid, { outFile, sinceUs, ua, cookie }) {
  return new Promise((resolve) => {
    const args = [path.join(HERE, "collect.py"), "x", ua, "--fid", fid, "--cookie-file", cookie, "--out", outFile, "--raw", ...(sinceUs ? ["--since-us", String(sinceUs)] : [])];
    const p = spawn(process.env.PYTHON || "python3", args, { env: { ...process.env, GOOGLE_SESSION_DIR: sessionDir() }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = ""; p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    const killer = setTimeout(() => p.kill("SIGKILL"), +(process.env.PLACE_TIMEOUT_MIN || 45) * 60e3);
    p.on("close", (code) => { clearTimeout(killer); const line = out.split("\n").reverse().find((l) => l.startsWith("RESULT ")); let result = null; try { result = line ? JSON.parse(line.slice(7)) : null; } catch {} resolve({ code: code ?? 1, result, stderr: err.slice(-400) }); });
  });
}

/** JSONL (with raw nodes) -> CSV rows -> summary. Pure given the file. */
export function jsonlToRows(jsonl, fid, scrapedAt) {
  const rows = []; for (const l of jsonl.split("\n")) { if (!l.trim()) continue; const r = JSON.parse(l); if (r.raw) rows.push(flatten(r.raw, fid, "", scrapedAt)); }
  return rows;
}
export function summarize(fid, rows, res, mode, scrapedAt) {
  const ratings = rows.map((x) => x.rating).filter((v) => typeof v === "number"), pub = rows.map((x) => x.published_at).filter(Boolean).sort();
  return { feature_id: fid, place_name: "", google_rating: "", google_review_count: "", histogram: "", mode, fetched_total: rows.length, fetched_with_text: rows.filter((x) => x.has_text).length, fetched_with_owner_reply: rows.filter((x) => x.owner_reply).length,
    fetched_edited: rows.filter((x) => x.is_edited).length, fetched_avg_rating: ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(3) : "", newest_review: pub.at(-1) ?? "", oldest_review: pub[0] ?? "",
    complete: res.reason === "exhausted" || res.reason === "empty", token_exhausted: res.reason === "exhausted", stop_reason: res.reason, api_calls: res.pages ?? "", note: res.reason === "empty" ? "no reviews returned (no reviews yet, or not a place page)" : "", scraped_at: scrapedAt };
}

export async function run(fids, { outRoot = "out", since = {} } = {}) {
  const items = [...new Set(fids.map((l) => l.trim().toLowerCase()).filter((l) => /^0x[0-9a-f]+:0x[0-9a-f]+$/.test(l)))];
  const st = sessionStatus(); if (!st.templates) { console.error(`missing request templates in ${st.dir} (headers.json, body.txt, url.txt). Capture them once: ./gbot capture-templates <file.har> (see README, \"Capturing request templates\").`); return 2; }
  if (await cdpUp()) { const r = await exportCookies(); if (r.ok) evt({ evt: "session", cookies: r.count, source: "browser" }); else if (r.signedIn === false && !fs.existsSync(cookieFile())) { console.error(r.error + ". Sign in once at the browser view (`./gbot chrome start`), then re-run."); return 4; } else console.warn(`WARNING: ${r.error}; using the saved cookie file (the collector itself refuses anonymous cookies)`); }
  if (!fs.existsSync(cookieFile())) { console.error(`no ${cookieFile()} and no browser to read cookies from: sign in to Google in the browser (./gbot chrome start), then re-run`); return 2; }
  const ua = JSON.parse(fs.readFileSync(path.join(sessionDir(), "headers.json"), "utf8"))["user-agent"];
  const dir = path.join(outRoot, new Date().toISOString().slice(0, 10)); fs.mkdirSync(dir, { recursive: true });
  const sp = path.join(outRoot, "_state.json"), state = fs.existsSync(sp) ? JSON.parse(fs.readFileSync(sp, "utf8")) : {};
  const save = () => { const tmp = sp + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(state, null, 1)); fs.renameSync(tmp, sp);          // atomic: a kill mid-write never corrupts progress
    const ok = Object.values(state).filter((x) => x.summary), bad = Object.entries(state).filter(([, x]) => x.error);
    if (ok.length) writeCsv(path.join(outRoot, "_summary.csv"), [...new Set(ok.flatMap((x) => Object.keys(x.summary)))], ok.map((x) => x.summary));
    if (bad.length) writeCsv(path.join(outRoot, "_errors.csv"), ["feature_id", "error"], bad.map(([k, x]) => ({ feature_id: k, error: x.error }))); };
  const todo = items.filter((f) => !state[f] || state[f].blocked || (state[f].error && process.env.RETRY_FAILED));
  console.log(`${items.length} places, ${items.length - todo.length} already done, ${todo.length} to fetch -> ${path.resolve(outRoot)}`);
  const W = Math.min(4, Math.max(1, +(process.env.WORKERS || 3))), pace = +(process.env.PACE_MS || 1500), maxFails = +(process.env.MAX_FAILS || 3);
  let next = 0, consecutive = 0, stopped = null;
  const worker = async () => {
    while (!stopped && next < todo.length) {
      const i = next++, fid = todo[i], sinceUs = since[fid] || 0, mode = sinceUs ? "incremental" : "full", tmp = path.join(dir, `${cidOf(fid)}.jsonl`), t0 = Date.now();
      console.log(`[${i + 1}/${todo.length}] ${fid} (${mode})`);
      const r = await collect(fid, { outFile: tmp, sinceUs, ua, cookie: cookieFile() });
      if (r.code === 4) { stopped = { code: 4, why: "not signed in" }; evt({ evt: "stopped", reason: "auth" }); break; }
      if (r.code === 0 && r.result?.ok) {
        const now = new Date().toISOString(), rows = jsonlToRows(fs.existsSync(tmp) ? fs.readFileSync(tmp, "utf8") : "", fid, now), file = path.join(dir, `${cidOf(fid)}.csv`);
        writeCsv(file, COLS, rows); try { fs.unlinkSync(tmp); } catch {}
        state[fid] = { file: path.relative(path.dirname(outRoot) === "." ? "." : path.dirname(outRoot), file), summary: summarize(fid, rows, r.result, mode, now) }; save(); consecutive = 0;
        evt({ evt: "target_done", key: fid, reviews: rows.length, mode, complete: state[fid].summary.complete, seconds: Math.round((Date.now() - t0) / 1000) });
      } else if (r.code === 3 || r.result?.reason === "failed") {
        state[fid] = { blocked: r.result?.reason || `exit ${r.code}`, at: new Date().toISOString() }; save(); evt({ evt: "target_blocked", key: fid, reason: state[fid].blocked, stderr: r.stderr.split("\n").pop() });
        if (++consecutive >= maxFails) { stopped = { code: 3, why: `${consecutive} places in a row were rejected` }; evt({ evt: "stopped", reason: "blocked", after: consecutive }); }
      } else { state[fid] = { error: r.result?.reason || `collector exit ${r.code}: ${r.stderr.split("\n").pop()}` }; save(); consecutive = 0; evt({ evt: "target_error", key: fid, error: state[fid].error }); }
      await sleep(pace + Math.random() * pace * 0.3);
    }
  };
  await Promise.all(Array.from({ length: W }, (_, i) => sleep(i * 800).then(worker)));
  save();
  const okN = Object.values(state).filter((x) => x.summary).length, errs = Object.values(state).filter((x) => x.error).length, blk = Object.values(state).filter((x) => x.blocked).length;
  console.log(`\n${stopped ? "Stopped early: " + stopped.why : "Done"}: ${okN} places saved, ${errs} failed, ${blk} blocked (retried next run)`);
  return stopped ? stopped.code : errs ? 1 : blk ? 3 : 0;
}

async function main() {
  const file = process.argv.slice(2).find((a) => a.endsWith(".txt")) || "urls.txt";
  if (!fs.existsSync(file)) { console.error(`No input: ${file} (one 0x..:0x.. feature id per line)`); process.exit(2); }
  let since = {}; if (fs.existsSync("since.json")) since = JSON.parse(fs.readFileSync("since.json", "utf8"));
  process.exitCode = await run(fs.readFileSync(file, "utf8").split(/\r?\n/), { since });
}
if (process.argv[1] && process.argv[1].endsWith("attach.mjs")) main().catch((e) => { console.error(e.message); process.exit(1); });
