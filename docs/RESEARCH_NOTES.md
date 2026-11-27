> **Original reverse-engineering report.** The mechanism sections (2-8, 11-12) document the protocol findings in detail.
> The file/command names in sections 9-10 (`login.mjs`, `gmaps.py`, `run_many.py`, `out/<fid>.jsonl`) are from an earlier prototype layout and no longer exist.
> For current commands see [../README.md](../README.md); for the current file layout see [ARCHITECTURE.md](ARCHITECTURE.md).

# Google Maps review extraction — end-to-end report

## 1. What it does
Pulls every review for a Google Maps place through Maps' own internal batch API (no browser at run time).
Input: a place feature id `0x…:0x…` (or a full Maps place URL). Output: one JSON record per review.

Measured: ~25–28 reviews/s on one place (≈0.35–0.4 s per page of 10). 15k reviews ≈ 9–10 min.
Delhi Cantt run: 4,650 reviews after 188 s (still running when this was written).

## 2. The API
- Endpoint: `POST https://www.google.com/maps/_/MapsWizUi/data/batchexecute?rpcids=qv9Egd&source-path=…&hl=en&_reqid=N&rt=c`
- Body (form): `f.req=[[["qv9Egd","<inner args JSON string>",null,"generic"]]]&at=<XSRF token>&`
- Inner args: `[[ [fid], …], [10,"<cursor>"], null,null,[<session token>,…,81], …]`
  - `[10,"<cursor>"]` = page size and paging cursor. Empty cursor = first page.
- Response: `)]}'` + length-prefixed chunks; first chunk `[["wrb.fr","qv9Egd","<inner JSON>"…]]`.
  Inner = `[null, "<next cursor>:10", [[review], …10 entries]]`.
- Alternative `maps/rpc/listugcposts` returns 403 for us — not used.

## 3. The problem: signed-out = "limited view"
Signed-out clients (curl, headless Chromium, headed Chromium, all from this IP) get Google's *limited view*:
- 5 reviews, no next cursor, trailing `true` flag: `[null,null,[5 reviews],null,null,true]`.
- The Maps UI itself says "You're seeing a limited view of Google Maps" and shows a sign-in wall on "More reviews".
- Signed-in response: `[null,"<cursor>:10",[10 reviews]]` — pagination works.
We confirmed it is the account, not the request: replaying the signed-in HAR's own requests signed-out still gave 5 reviews;
varying headers, cookies, `at`, session token, page size, sort, TLS impersonation changed nothing.
(Our `x-maps-bgkey` made no difference signed-out either — signed-out hides whether it is validated.)

## 4. How the keys / tokens work and how we generate them
| Item | What it is | Where it comes from | How we get it |
|---|---|---|---|
| Cookies (SID, SAPISID, __Secure-*PSID…) | The signed-in session. ~400-day expiry. | Google sign-in | `login.mjs`: headed Chrome (patchright) persistent profile, you sign in once, it writes `cookie.txt` |
| `at` (XSRF) | Per-page anti-CSRF token, bound to the session | `"SNlM0e":"ANmqu8…:<ts>"` in the place page HTML | `collect.py` GETs `maps?cid=<decimal of 2nd hex>` with cookies and regexes `SNlM0e`. Re-fetched per place. Anonymous pages serve `AKL5yD…` — we abort if we see that. |
| Session token in body (`TBAA…`) | Part of the f.req template | Copied from the recorded HAR request | Left as-is; works across places in testing |
| `source-path` (URL) | Place path | Redirect URL of the cid fetch | Rewritten per place |
| `_reqid` | Request counter | Browser increments by ~90–140k | `collect.py` simulates the same stepping |
| **`x-maps-bgkey`** | **BotGuard token bound to the exact request** | **Minted per request by a BotGuard VM** | See §5 |

## 5. x-maps-bgkey (BotGuard) — generation in detail
Reverse-engineered from the Maps JS bundle in the HAR:
- The page's JS (`dkb`/`gkb`) computes `request = inner args string of f.req[0][0][1]`, then calls
  `snapshot({contentBinding:{request}})` on a BotGuard client and sends the result as header `X-maps-bgkey`.
  So the token is **bound to the payload including the cursor** — it cannot be pooled/reused across pages.
- BotGuard VM bootstrap (`mintd.mjs`):
  1. `POST waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Create` with body `["/JR8jsAkqotcKsEKhXic"]`,
     header `x-goog-api-key: AIzaSyBGb5fG…` (the Maps key). Returns program + interpreter URL/script + globalName.
  2. Run the interpreter script inside jsdom (fake window/navigator/screen/canvas/WebGL so BotGuard's probes pass).
  3. `BotGuardClient.create({program, globalName})` (library `bgutils-js`).
  4. For each request: `client.snapshot({contentBinding:{request}})` → the bgkey string (starts with `!…`). ~3 ms each.
  5. Signed-in mode: Create (and a `Ping`) carry the cookies, `x-goog-authuser: 0` and `Authorization: SAPISIDHASH <ts>_sha1(ts SAPISID origin)`
     (plus SAPISID1PHASH / SAPISID3PHASH), exactly as the browser's WAA client does (`withCredentials:true`).
     After the VM is ready we do one unbound snapshot → `WAA Ping ["/JR8…", token, 113, n]`, mirroring the browser's Create→Ping.
- `collect.py` runs `mintd.mjs` as a long-lived daemon (JSON lines over stdin/stdout). Per page: send the page's inner args → get token → set header.

## 6. What we ruled out / old design (stage 4 fix)
Original pipeline (`collect.py` → `mint.mjs` → `frame.py`) minted *unbound* tokens, kept a pool, and spliced a "frame"
(prefix/suffix common to tokens) to fake a per-request key. Wrong: the token is request-bound. Replaced with the daemon above.
Honest caveat: the signed-out tests could not show whether our jsdom-minted token is validated; the signed-in run works end-to-end,
which is the evidence it is accepted (or not required). We did not isolate which of the two.

## 7. Paging loop (`collect.py`)
1. Build body for the place (fid, fresh `at`), cursor `""`.
2. Mint bgkey for that body. POST. Check 200 and not the reject marker `null,null,null,null,null,true`.
3. Parse inner JSON; reviews = `doc[2][i][0]`; next cursor = `doc[1]` (`:`→`%3A` for the form body).
4. Dedupe by review id, append JSONL, repeat until no cursor / no new reviews.
Bug fixed here: cursor was taken from the wrong node (a review-internal `[10,'CIAB…']`), stalling at page 2.
Reject handling: after 5 consecutive failures the mint daemon restarts; 6 empty pages in a row ends the run.

## 8. Output fields (JSONL, one review per line)
review_id, author, author_id, author_url, author_reviews, author_photos, local_guide, rating, text, language,
when, created_us, edited_us, source (Google / Tripadvisor / Trip.com…), owner_reply, owner_reply_when, photos[].
`--raw` adds the untouched Google node. Third-party reviews keep rating at `[2][8][1]`; Google ones at `[2][0][0]`.

## 9. Files
- `login.mjs` – one-time sign-in, writes `cookie.txt` (gitignored via `data/`).
- `mintd.mjs` – BotGuard token daemon (signed-in aware). `mint.mjs`, `frame.py` – obsolete.
- `collect.py` – single-place extractor. `run_many.py` – N places in parallel from a file of fids/URLs → `out/<fid>.jsonl`.
- `fromhar.py` – builds `headers.json`/`body.txt`/`url.txt` templates from a HAR (still needed once as the template source).

## 10. How to run (entry point: `gmaps.py`)
```
python3 gmaps.py login                              # once, or when cookies go stale
python3 gmaps.py run "<place URL | 0x..:0x.. | file>" --workers 3 [--max N] [--delay S]
python3 gmaps.py status                             # cookie age + review counts per file
```
A file = one URL or fid per line (end the last line with a newline). Results: `out/<fid>.jsonl`.
Lower-level: `run_many.py FILE`, `collect.py x "$UA" --fid … --cookie-file cookie.txt --out f.jsonl`.
Kill everything: `pkill -f gmaps.py; pkill -f run_many.py; pkill -f collect.py; pkill -f mintd.mjs`.

URL parsing: a place URL can contain several `0x…:0x…` ids. The target place is the LAST `!1s<fid>` tag
(`!5s` = previously viewed place). Duplicates in a file are dropped.

## 11. Bugs found and fixed along the way
- Cursor read from a review-internal node → paging stalled at page 2 (now `doc[1]`).
- `at` regexed from the wrong token → HTTP 400 (now the `"SNlM0e"` value).
- `Minter.start` waited for `ready` as first stderr line but `mintd` logs `ping 200` first → hang.
- `login.mjs` used `URL.pathname` (percent-encodes the space in `bb script`) → wrong profile path.
- Paging loop hard-capped at 500 pages (5,000 reviews) → now 20,000 pages.
- Multi-id place URLs resolved to the wrong place → last `!1s` rule above.

## 12. Limits and risks
- Speed is bounded by the serial cursor chain (~350–400 ms/page). More speed = more places in parallel, not one place faster.
- Account risk: one account behind all workers; heavy use can get it flagged/challenged. Use a throwaway account, keep workers low (~3).
- Session lifetime: cookies ~400 days nominal, but Google can revoke any time; `__Secure-*PSIDTS` rotate, so a frozen `cookie.txt` can go stale
  in days–weeks. Re-run `login.mjs` (reuses the profile).
- This uses Google's undocumented internal API and an authenticated session, which is outside Google's Terms of Service for Maps.
  Interface (rpc id, field positions, BotGuard program, interpreter hash, request key) changes without notice and will break it.
- Places with no reviews, or dead ids (`…:0x0`), return an empty `[]` payload and are skipped.
