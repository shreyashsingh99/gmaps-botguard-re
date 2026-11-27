import test from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "../src/lib/csv.mjs";
import { cookieHeader } from "../src/collector/session.mjs";

test("parseCsv handles quotes, escaped quotes, embedded newlines, and CRLF", () => {
  const input = 'a,b,c\r\n"hello, world","line1\nline2","say ""hi"""\r\n1,2,3\n';
  assert.deepEqual(parseCsv(input), [
    ["a", "b", "c"],
    ["hello, world", "line1\nline2", 'say "hi"'],
    ["1", "2", "3"],
  ]);
});

test("cookieHeader filters to google.com and checks required signed-in cookies", () => {
  const cookies = [
    { name: "SID", value: "s1", domain: ".google.com" },
    { name: "__Secure-1PSID", value: "p1", domain: "www.google.com" },
    { name: "__Secure-3PSID", value: "p3", domain: ".google.com" },
    { name: "OTHER", value: "x", domain: "evilgoogle.com" },
    { name: "EMPTY", value: "", domain: ".google.com" },
  ];
  const res = cookieHeader(cookies);
  assert.equal(res.signedIn, true);
  assert.equal(res.count, 3);
  assert.equal(res.header, "SID=s1; __Secure-1PSID=p1; __Secure-3PSID=p3");
});

test("cookieHeader marks signedIn=false when any required cookie is missing", () => {
  const res = cookieHeader([
    { name: "SID", value: "s1", domain: ".google.com" },
    { name: "__Secure-1PSID", value: "p1", domain: ".google.com" },
  ]);
  assert.equal(res.signedIn, false);
  assert.equal(res.count, 2);
});
