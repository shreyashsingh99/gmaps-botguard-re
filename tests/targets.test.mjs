import test from "node:test";
import assert from "node:assert/strict";
import { googleFid, fidFromPlaceId, isShortGoogleLink, resolveLink } from "../src/lib/targets.mjs";

const FID = "0x390d1fe4249efac3:0x196cad91d3a9a29f";

test("feature id passes through, lower-cased", () => assert.equal(googleFid(FID.toUpperCase().replace("0X", "0x")), FID));
test("place URL: the LAST !1s id is the target (!5s is the previous place)", () => {
  const u = `https://www.google.com/maps/place/X/data=!4m6!3m5!1s0x1:0x2!8m2!3d1!4d2!5s0xaa:0xbb!1s${FID}`;
  assert.equal(googleFid(u), FID);
});
test("percent-encoded URL", () => assert.equal(googleFid(`https://www.google.com/maps/place/x/data=!1s${FID.replace(":", "%3A")}`), FID));
test("dead id (…:0x0) is rejected", () => assert.equal(googleFid("0x390d1fe4249efac3:0x0"), null));
test("no id -> null", () => assert.equal(googleFid("https://example.com"), null));
test("Place ID round-trips to a feature id", () => {
  const b = Buffer.alloc(20); b[0] = 0x0a; b[1] = 18; b[2] = 0x09; b[11] = 0x11;
  Buffer.from("c3fa9e24e41f0d39", "hex").copy(b, 3); Buffer.from("9fa2a9d391ad6c19", "hex").copy(b, 12);
  assert.equal(fidFromPlaceId(b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_")), FID);
});
test("short links are recognised", () => { assert.ok(isShortGoogleLink("https://maps.app.goo.gl/abc")); assert.ok(!isShortGoogleLink("https://www.google.com/maps/place/x")); });
test("search links and junk are skipped with a reason", async () => {
  assert.match((await resolveLink("https://www.google.com/search?q=hotel")).reason, /search link/);
  assert.match((await resolveLink("hello")).reason, /no place id/);
});
