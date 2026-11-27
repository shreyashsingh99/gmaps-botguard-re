/** Browser helpers: find Chrome, start it with DevTools + the persistent profile, ask whether it is up. Cross-platform. */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CDP_PORT, CHROME_PROFILE, ROOT } from "./paths.mjs";

/** The browser's DevTools endpoint. Returns the browser name/version, or null when it is down. */
export async function cdpUp(port = CDP_PORT) {
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) }); return r.ok ? (await r.json()).Browser : null; } catch { return null; }
}

export function findChrome() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const c = process.platform === "darwin" ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
    : process.platform === "win32" ? [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).map((b) => path.join(b, "Google", "Chrome", "Application", "chrome.exe"))
    : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return c.find((p) => fs.existsSync(p)) || null;
}

/** A leftover Singleton* symlink from a Chrome that was killed makes the next start refuse the profile. Only called when nothing answers on the DevTools port. */
function clearStaleLocks(profile) { for (const f of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) { try { fs.rmSync(path.join(profile, f), { force: true }); } catch {} } }

/** Start a real, headed Chrome with DevTools on `port` and the project's own profile (the Google sign-in persists there). Waits until it answers. */
export async function startChrome({ port = CDP_PORT, profile = CHROME_PROFILE, headless = false } = {}) {
  const have = await cdpUp(port); if (have) return { started: false, browser: have, profile };
  // something else may own the port and answer on 127.0.0.1 without being a usable DevTools endpoint: say so instead of starting a Chrome that binds only IPv6.
  try { const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) }); if (!r.ok) throw new Error(`port ${port} on 127.0.0.1 is taken by another program (HTTP ${r.status}). Use a free port: CDP_PORT=9444 ./gbot chrome start`); } catch (e) { if (/taken by another/.test(e.message)) throw e; }
  const bin = findChrome(); if (!bin) throw new Error("Chrome not found. Install Google Chrome or set CHROME_BIN to its path.");
  fs.mkdirSync(profile, { recursive: true }); clearStaleLocks(profile);
  const args = [`--remote-debugging-port=${port}`, "--remote-debugging-address=127.0.0.1", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", ...(headless ? ["--headless=new"] : []), "https://accounts.google.com/"];
  const p = spawn(bin, args, { detached: true, stdio: "ignore", cwd: ROOT }); p.unref();
  for (let i = 0; i < 40; i++) { await new Promise((r) => setTimeout(r, 500)); const b = await cdpUp(port); if (b) return { started: true, browser: b, pid: p.pid, profile }; }
  throw new Error(`Chrome started but DevTools did not answer on port ${port}. If another Chrome already uses this profile, close it first.`);
}
