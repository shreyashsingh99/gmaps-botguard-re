# Architecture

```
gbot run
  └─ attach.mjs  (runner: workers, pacing, state, CSV)               cwd = data/
       ├─ session.mjs   cookies <- running Chrome (CDP) -> data/session/cookie.txt
       └─ per place:  python collect.py  (one process per place)
              ├─ GET  google.com/maps?cid=<decimal>  (cookies)  -> `at` XSRF token + source-path
              ├─ spawn node mintd.mjs  (BotGuard VM in jsdom)    <- JSON lines on stdin/stdout
              └─ loop: build f.req(cursor) -> mintd token -> POST batchexecute -> parse -> next cursor
```

## Request flow for one place

1. **Templates** (`data/session/headers.json`, `body.txt`, `url.txt`) are a recorded real request. For each place the feature id, `at` token and `source-path` are rewritten into them.
2. **`at` token**: `GET maps?cid=<decimal of second hex half>` with the cookies; regex `"SNlM0e":"…"`. A token starting `AKL5yD` means the page served an anonymous session -> exit 4 (not signed in).
3. **bgkey**: `x-maps-bgkey` is a BotGuard token **bound to the inner args string of `f.req`**, including the cursor. It cannot be reused across pages, so `mintd.mjs` mints one per request (~3 ms).
4. **POST** `https://www.google.com/maps/_/MapsWizUi/data/batchexecute?rpcids=qv9Egd&source-path=…&hl=en&_reqid=N&rt=c`, form body `f.req=[[["qv9Egd","<inner args>",null,"generic"]]]&at=<token>&`. `_reqid` steps by 90-140k like the browser.
5. **Parse**: response is `)]}'` + length-prefixed chunks. First chunk -> `[["wrb.fr","qv9Egd","<inner JSON>"]]`. Inner = `[null, "<next cursor>:10", [[review], …]]`. Reviews = `doc[2][i][0]`, next cursor = `doc[1]` (`:` -> `%3A`).
6. Dedupe by review id, append JSONL, repeat until no cursor / no new reviews (cap 20,000 pages).

## Failure handling

| Situation | What happens |
|---|---|
| HTTP != 200 or `null,null,null,null,null,true` (limited view) | counted as a reject; sleep 1-2.5 s; every 5th reject restarts `mintd`; after 5 consecutive failures the place ends as `failed` -> exit 3 |
| empty payload | up to 6 in a row, then `exhausted` (or `empty` if it was the first page) |
| `mintd` dies / errors | restarted, 3 attempts per token |
| place `failed` / exit 3 | stored as `blocked`, **retried on the next run**; `MAX_FAILS` blocked places in a row stop the whole run (exit 3) |
| exit 4 (anonymous cookies) | whole run stops, nothing is retried; sign in and re-run |
| other error | stored as `error`; retried only with `--retry-failed` |
| runner killed | `_state.json` is written atomically after each place; re-run resumes |

## mintd.mjs (BotGuard)

1. `POST waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Create` with body `["/JR8jsAkqotcKsEKhXic"]` and the Maps API key -> program, interpreter URL, global name. (`jnn-pa` is tried first as a fallback endpoint.)
2. Interpreter script is run inside jsdom with spoofed window/navigator/screen/canvas/WebGL so BotGuard's probes pass.
3. `BotGuardClient.create(...)` from `bgutils-js`; per request `client.snapshot({contentBinding:{request}})` -> token starting `!`.
4. Signed in: Create and one `Ping` carry cookies, `x-goog-authuser: 0` and `Authorization: SAPISIDHASH <ts>_sha1("<ts> <SAPISID> https://www.google.com")` (plus `SAPISID1PHASH`/`SAPISID3PHASH`), as the browser's WAA client does.

Honest caveat from the original research: signed-out tests could not show whether the jsdom-minted token is validated; the signed-in run works, which is the only evidence it is accepted (or not required).

## Why Python for the HTTP part

`curl_cffi` impersonates Chrome's TLS/HTTP2 fingerprint (`impersonate="chrome"`); Node's `fetch` does not. Node is used where it is natural: the BotGuard VM (needs a JS runtime), Chrome control, the runner.
