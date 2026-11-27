import test from "node:test";
import assert from "node:assert/strict";
import { flatten, iso, COLS } from "../src/collector/format.mjs";
import { jsonlToRows, summarize } from "../src/collector/attach.mjs";

// A review node shaped like Google's: e[0] id | e[1][2] published us | e[1][4][5] reviewer | e[2][0][0] rating | e[2][15][0][0] text | e[3] owner reply
const node = ["CabcdefghijklmnopQ", [null, null, 1700000000000000, 1700000100000000, [null, null, null, null, null, ["Asha", "http://p", ["http://u"], "1234", null, 12, 3]]],
  [[5], null, null, null, null, null, null, null, null, null, null, null, null, null, null, [["Great stay"]]], [null, 1700000200000000, null, "Response from the owner", null, null, null, null, null, null, null, null, null, null, [["Thanks!"]]]];

test("iso converts microseconds", () => assert.equal(iso(1700000000000000), "2023-11-14T22:13:20Z"));
test("flatten maps the node onto the CSV columns", () => {
  const r = flatten(node, "0x1:0x2", "", "2026-01-01T00:00:00Z");
  assert.equal(r.review_id, "CabcdefghijklmnopQ"); assert.equal(r.author_name, "Asha"); assert.equal(r.rating, 5); assert.equal(r.review_text, "Great stay");
  assert.equal(r.is_edited, true); assert.equal(r.owner_reply, "Thanks!"); assert.equal(r.has_text, true); assert.deepEqual(Object.keys(r), COLS);
});
test("jsonl -> rows -> summary", () => {
  const rows = jsonlToRows(JSON.stringify({ raw: node }) + "\n\n", "0x1:0x2", "t");
  assert.equal(rows.length, 1);
  const s = summarize("0x1:0x2", rows, { reason: "exhausted", pages: 1 }, "full", "t");
  assert.equal(s.fetched_total, 1); assert.equal(s.complete, true); assert.equal(s.fetched_avg_rating, "5.000");
});
