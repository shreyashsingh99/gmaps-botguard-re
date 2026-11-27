/** Google Maps review node -> flat CSV row. */
import fs from "node:fs";

const at = (o, ...p) => p.reduce((a, k) => (a == null ? undefined : a[k]), o);
export const iso = (us) => (typeof us === "number" && us > 0 ? new Date(us / 1000).toISOString().replace(/\.\d{3}Z$/, "Z") : "");
const csvCell = (v) => { if (v == null) return ""; const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const writeCsv = (file, cols, rows) => fs.writeFileSync(file, "﻿" + [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n");
export const COLS = ["platform", "feature_id", "place_name", "review_id", "author_name", "author_id", "author_profile_url", "author_photo_url", "author_review_count", "author_photo_count", "rating", "review_text",
  "published_at", "updated_at", "is_edited", "aspect_ratings_json", "owner_reply", "owner_reply_published_at", "owner_reply_updated_at", "owner_reply_label", "has_text", "scraped_at", "raw_json"];

/** entry map: e[0] id | e[1][2] published us | e[1][3] updated us | e[1][4][5] reviewer | e[2][0][0] rating | e[2][15][0][0] text | e[2][6] aspect ratings | e[3][1] reply published us | e[3][3] reply label | e[3][14][0][0] reply text */
export function flatten(e, fid, name, scrapedAt) {
  const rv = at(e, 1, 4, 5) || [], pub = at(e, 1, 2), upd = at(e, 1, 3), text = at(e, 2, 15, 0, 0) ?? "";
  const aspects = (at(e, 2, 6) || []).map((x) => ({ key: at(x, 0, 0), name: x?.[1], value: at(x, 11, 0) })).filter((x) => x.name);
  return { platform: "GOOGLE_MAPS", feature_id: fid, place_name: name, review_id: e[0], author_name: rv[0] ?? "", author_id: rv[3] ?? "", author_profile_url: at(rv, 2, 0) ?? "", author_photo_url: rv[1] ?? "", author_review_count: rv[5] ?? "", author_photo_count: rv[6] ?? "",
    rating: at(e, 2, 0, 0) ?? "", review_text: text, published_at: iso(pub), updated_at: iso(upd), is_edited: !!(pub && upd && upd !== pub), aspect_ratings_json: aspects.length ? JSON.stringify(aspects) : "",
    owner_reply: at(e, 3, 14, 0, 0) ?? "", owner_reply_published_at: iso(at(e, 3, 1)), owner_reply_updated_at: iso(at(e, 3, 2)), owner_reply_label: at(e, 3, 3) ?? "", has_text: String(text).trim() !== "", scraped_at: scrapedAt, raw_json: JSON.stringify(e) };
}
