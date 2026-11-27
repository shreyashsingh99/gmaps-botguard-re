#!/usr/bin/env node
/**
 * gbot: one command line for the Google Maps review extractor.
 *   gbot doctor                         check node/python/deps/templates/cookies/browser and say what to fix
 *   gbot chrome start [--headless]      start the project's Chrome (DevTools on $CDP_PORT, profile ./chrome-profile). Sign in to Google in it ONCE.
 *   gbot chrome status                  is it up, is it signed in to Google
 *   gbot session status|refresh         cookie file age / re-read the cookies from the running browser now
 *   gbot capture-templates FILE.har     build data/session/{headers.json,body.txt,url.txt} from a HAR of a signed-in Maps reviews session (needed once)
 *   gbot urls FILE [--column NAME]      FILE (.txt or .csv of Google Maps links / feature ids / short links) -> data/input/urls.txt
 *   gbot run [FILE.txt] [--workers N] [--pace MS] [--retry-failed] [--since FILE.json]
 *                                       extract reviews for every place in FILE (default data/input/urls.txt). Resumable.
 *   gbot status                         what is done / blocked / failed in data/out/_state.json
 * Output: data/out/<date>/<cid>.csv, data/out/_summary.csv, data/out/_errors.csv, data/out/_state.json, data/logs/run_*.log
 * Exit codes of `run`: 0 ok | 1 some places failed | 2 setup problem | 3 Google pushed back (re-run later to resume) | 4 not signed in.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { ROOT, DATA_DIR, CDP_PORT, CHROME_PROFILE, COLLECTOR_DIR } from "../src/lib/paths.mjs";

// minimal .env loader (does not override variables already set)
try { for (const l of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l); if (m && !l.trim().startsWith("#") && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, ""); } } catch {}

const { cdpUp, startChrome } = await import("../src/lib/proc.mjs");
const { exportCookies, sessionStatus, sessionDir, cookieFile } = await import("../src/collector/session.mjs");

const [cmd, ...rest] = process.argv.slice(2);
const flag = (name, args = rest) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : true; };
const positional = (args = rest) => args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--") && !["retry-failed", "headless"].includes(args[i - 1].slice(2))));
const usage = (code = 0) => { console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n\/\*\*?/, "").replace(/^ \* ?/gm, "")); process.exit(code); };
const python = () => process.env.PYTHON || [path.join(ROOT, ".venv", "bin", "python"), path.join(ROOT, ".venv", "Scripts", "python.exe")].find((p) => fs.existsSync(p)) || "python3";
const ok = (b) => (b ? "ok  " : "FAIL");

function runNode(file, args, { cwd, env = {}, logFile } = {}) {
  return new Promise((resolve) => {
    const log = logFile ? fs.createWriteStream(logFile, { flags: "a" }) : null;
    const p = spawn(process.execPath, [file, ...args], { cwd, env: { ...process.env, PYTHON: python(), ...env }, stdio: ["inherit", "pipe", "pipe"] });
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { process.stdout.write(d); log?.write(d); });
    p.on("close", (code) => { log?.end(); resolve(code ?? 1); });
  });
}

async function doctor() {
  let bad = 0; const line = (good, what, fix) => { console.log(`${ok(good)} ${what}${good || !fix ? "" : `  -> ${fix}`}`); if (!good) bad++; };
  line(+process.versions.node.split(".")[0] >= 22, `node ${process.version} (need >= 22)`, "install Node 22+");
  line(fs.existsSync(path.join(ROOT, "node_modules", "jsdom")) && fs.existsSync(path.join(ROOT, "node_modules", "bgutils-js")), "node dependencies (jsdom, bgutils-js, playwright-core)", "run ./setup.sh");
  const py = spawnSync(python(), ["-c", "import curl_cffi,sys;print(sys.version.split()[0], curl_cffi.__version__)"], { encoding: "utf8" });
  line(py.status === 0, `python + curl_cffi (${python()}) ${py.status === 0 ? py.stdout.trim() : ""}`, "run ./setup.sh");
  const st = sessionStatus();
  line(st.templates, `request templates in ${st.dir} (headers.json, body.txt, url.txt)`, "gbot capture-templates <file.har>   (README: Capturing request templates)");
  line(st.cookie, `cookie file${st.cookie ? ` (${st.cookie_age_hours} h old)` : ""}`, "gbot chrome start, sign in to Google, then gbot session refresh");
  const b = await cdpUp(); console.log(`info browser on :${CDP_PORT}: ${b || "not running"} | profile ${CHROME_PROFILE}`);
  if (b) { const r = await exportCookies(); line(r.ok, r.ok ? `browser is signed in to Google (${r.count} cookies read)` : `browser: ${r.error}`, "sign in to Google in the open Chrome window"); }
  console.log(bad ? `\n${bad} problem(s).` : "\nAll good."); return bad ? 2 : 0;
}

async function chromeCmd() {
  if (rest[0] === "start") { try { const b = await startChrome({ headless: !!flag("headless") }); console.log(b.started ? `started ${b.browser}\nprofile: ${b.profile}\nSign in to Google in that window (once), then: gbot session refresh` : `already running: ${b.browser}`); return 0; } catch (e) { console.error(e.message); return 2; } }
  const b = await cdpUp(); if (!b) { console.error(`no browser on 127.0.0.1:${CDP_PORT}. Start one: gbot chrome start`); return 2; }
  const r = await exportCookies(); console.log(`browser: ${b}\nsigned in to Google: ${r.signedIn ? "yes" : "NO"}${r.ok ? ` (${r.count} cookies; cookie file refreshed)` : r.error ? ` (${r.error})` : ""}`); return r.ok ? 0 : 4;
}

async function sessionCmd() {
  if (rest[0] === "refresh") { if (!(await cdpUp())) { console.error(`no browser on :${CDP_PORT}. gbot chrome start`); return 2; } const r = await exportCookies(); console.log(r.ok ? `cookie file refreshed (${r.count} cookies) -> ${cookieFile()}` : r.error); return r.ok ? 0 : 4; }
  console.log(JSON.stringify({ ...sessionStatus(), browser: (await cdpUp()) || null }, null, 1)); return 0;
}

function capture() {
  const har = positional()[0]; if (!har || !fs.existsSync(har)) { console.error("usage: gbot capture-templates FILE.har"); return 2; }
  return spawnSync(python(), [path.join(COLLECTOR_DIR, "fromhar.py"), path.resolve(har)], { stdio: "inherit", env: { ...process.env, GOOGLE_SESSION_DIR: sessionDir() } }).status ?? 1;
}

function status() {
  const sp = path.join(DATA_DIR, "out", "_state.json"); if (!fs.existsSync(sp)) { console.log("no runs yet (data/out/_state.json missing)"); return 0; }
  const st = JSON.parse(fs.readFileSync(sp, "utf8")), v = Object.values(st), done = v.filter((x) => x.summary), reviews = done.reduce((a, x) => a + (x.summary.fetched_total || 0), 0);
  console.log(`places: ${Object.keys(st).length} | done: ${done.length} (${reviews} reviews) | blocked (retried next run): ${v.filter((x) => x.blocked).length} | failed: ${v.filter((x) => x.error).length}`);
  for (const [k, x] of Object.entries(st)) if (x.blocked || x.error) console.log(`  ${k}  ${x.blocked ? "blocked: " + x.blocked : "error: " + x.error}`);
  const s = sessionStatus(); console.log(`cookie file: ${s.cookie ? s.cookie_age_hours + " h old" : "missing"}`); return 0;
}

switch (cmd) {
  case "doctor": process.exit(await doctor());
  case "chrome": process.exit(await chromeCmd());
  case "session": process.exit(await sessionCmd());
  case "capture-templates": process.exit(capture());
  case "status": process.exit(status());
  case "urls": { const f = positional()[0]; if (!f || !fs.existsSync(f)) { console.error("usage: gbot urls FILE.(txt|csv) [--column NAME]"); process.exit(2); }
    const { buildUrls } = await import("../src/collector/build-urls.mjs"); const r = await buildUrls(path.resolve(f), { column: typeof flag("column") === "string" ? flag("column") : undefined });
    console.log(`${r.places} places -> ${r.file} | ${r.skipped} skipped${r.skipped ? " (see data/input/urls_skipped.txt)" : ""}`); process.exit(0); }
  case "run": {
    const file = path.resolve(positional()[0] || path.join(DATA_DIR, "input", "urls.txt")); if (!fs.existsSync(file)) { console.error(`no ${file}. Build it: gbot urls <links file>`); process.exit(2); }
    fs.mkdirSync(path.join(DATA_DIR, "logs"), { recursive: true }); fs.mkdirSync(path.join(DATA_DIR, "out"), { recursive: true });
    const env = {}; if (flag("workers")) env.WORKERS = String(flag("workers")); if (flag("pace")) env.PACE_MS = String(flag("pace")); if (flag("retry-failed")) env.RETRY_FAILED = "1";
    if (typeof flag("since") === "string") fs.copyFileSync(path.resolve(flag("since")), path.join(DATA_DIR, "since.json"));
    process.exit(await runNode(path.join(COLLECTOR_DIR, "attach.mjs"), [file], { cwd: DATA_DIR, env, logFile: path.join(DATA_DIR, "logs", `run_${new Date().toISOString().replace(/[:.]/g, "-")}.log`) })); }
  case "help": case undefined: usage(0); break;
  default: console.error(`unknown command "${cmd}"\n`); usage(2);
}
