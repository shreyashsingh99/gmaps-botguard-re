/** Google Maps place identification. A place is addressed by its feature id `0x…:0x…`; everything else (URL, Place ID, short link) is converted to that. Pure except isShort/followShort. */
const clean = (raw) => String(raw ?? "").trim().replace(/^["'\s]+|["'\s]+$/g, "");
const FID = /0x[0-9a-f]+:0x[0-9a-f]+/gi;

/** A Place ID (ChIJ...) is the feature id in another encoding. */
export function fidFromPlaceId(pid) {
  try { const b = Buffer.from(pid.replace(/-/g, "+").replace(/_/g, "/"), "base64"); if (b[0] !== 0x0a || b[2] !== 0x09 || b[11] !== 0x11) return null;
    const hx = (o) => "0x" + [...b.subarray(o, o + 8)].reverse().map((x) => x.toString(16).padStart(2, "0")).join(""); return `${hx(3)}:${hx(12)}`; } catch { return null; }
}
/** The place's feature id from a URL or text. A place URL can hold several ids; the target is the LAST `!1s<fid>` (`!5s` is the previously viewed place). */
export function googleFid(raw) {
  let u = clean(raw); try { u = decodeURIComponent(u); } catch {}
  const pid = /[?&]placeid=(ChIJ[A-Za-z0-9_-]+)/.exec(u)?.[1] || /place_id[:=](ChIJ[A-Za-z0-9_-]+)/.exec(u)?.[1];
  if (pid) return fidFromPlaceId(pid);
  const tagged = [...u.matchAll(/!1s(0x[0-9a-f]+:0x[0-9a-f]+)/gi)].map((m) => m[1].toLowerCase()), any = [...u.matchAll(FID)].map((m) => m[0].toLowerCase());
  const fid = tagged.at(-1) || any.at(-1) || null;
  return fid && BigInt("0x" + fid.split(":")[1].slice(2)) !== 0n ? fid : null;
}
export const isShortGoogleLink = (raw) => /^(https?:\/\/)?(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/kgs|share\.google)\//i.test(clean(raw));
/** Follow a short link's redirects without a browser. Returns the final URL or null. */
export async function followShort(u) {
  try { const r = await fetch(/^https?:/.test(u) ? u : "https://" + u, { redirect: "follow", signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0" } }); return r.url; } catch { return null; }
}
/** One input line (feature id, place URL, Place ID URL, or short link) -> { fid } or { reason }. */
export async function resolveLink(raw) {
  const direct = googleFid(raw); if (direct) return { fid: direct };
  if (isShortGoogleLink(raw)) { const final = await followShort(clean(raw)); const fid = final ? googleFid(final) : null; return fid ? { fid } : { reason: "short link did not resolve to a place" }; }
  return { reason: /google\.com\/search/.test(raw) ? "a Google search link (no place in it)" : "no place id in the link" };
}
