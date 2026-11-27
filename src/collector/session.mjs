/**
 * Google sign-in for the Maps collector. The collector needs a signed-in cookie header; there is no password flow to automate (Google would challenge it).
 * Instead a human signs in ONCE in the persistent browser (`./gbot chrome start`, or the Docker browser view at http://localhost:6080/vnc.html), and before every run we READ the
 * live cookies out of that browser over DevTools. Because the browser stays running, Google keeps rotating the short-lived cookies (__Secure-*PSIDTS) for us,
 * which a frozen cookie file cannot do. If the browser is signed out, we say so clearly instead of silently getting 5 reviews per place.
 */
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { DATA_DIR, CDP_PORT } from "../lib/paths.mjs";

export const sessionDir = () => process.env.GOOGLE_SESSION_DIR || path.join(DATA_DIR, "session");
export const cookieFile = () => path.join(sessionDir(), "cookie.txt");
const SIGNED_IN = ["SID", "__Secure-1PSID", "__Secure-3PSID"];

/** Pure: playwright cookie list -> { header, signedIn, names }. Only google.com cookies; the header is what the collector sends. */
export function cookieHeader(cookies) {
  const g = cookies.filter((c) => /(^|\.)google\.com$/.test(c.domain.replace(/^\./, "")) && c.value);
  const names = new Set(g.map((c) => c.name));
  return { header: g.map((c) => `${c.name}=${c.value}`).join("; "), signedIn: SIGNED_IN.every((n) => names.has(n)), count: g.length };
}

/** Read the cookies from the running browser and write session/cookie.txt (0600). Returns { ok, signedIn, count } or { ok:false, error }. */
export async function exportCookies({ port = CDP_PORT } = {}) {
  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 8000 });
    const ctx = browser.contexts()[0]; if (!ctx) return { ok: false, error: "browser has no context" };
    const r = cookieHeader(await ctx.cookies(["https://www.google.com", "https://accounts.google.com"]));
    if (!r.signedIn) return { ok: false, signedIn: false, count: r.count, error: "the browser is not signed in to Google" };
    fs.mkdirSync(sessionDir(), { recursive: true }); fs.writeFileSync(cookieFile(), r.header + "\n", { mode: 0o600 });
    return { ok: true, signedIn: true, count: r.count };
  } catch (e) { return { ok: false, error: `cannot read cookies from the browser on :${port}: ${e.message.split("\n")[0]}` }; }
  finally { await browser?.close().catch(() => {}); }
}

/** What an operator needs to know before a run: templates present, cookie file age. Does not touch the network. */
export function sessionStatus() {
  const d = sessionDir(), has = (f) => fs.existsSync(path.join(d, f)), out = { dir: d, templates: ["headers.json", "body.txt", "url.txt"].every(has), cookie: has("cookie.txt"), cookie_age_hours: null };
  if (out.cookie) out.cookie_age_hours = Math.round((Date.now() - fs.statSync(cookieFile()).mtimeMs) / 36e5 * 10) / 10;
  return out;
}
