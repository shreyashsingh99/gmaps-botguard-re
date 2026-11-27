# gmaps-botguard-re — Google Maps Internal RPC & BotGuard VM Reverse-Engineering Toolkit

[![CI](https://img.shields.io/badge/tests-Node%20%2B%20Python-brightgreen)](#testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Security Research & Educational Notice:** This project documents and implements a clean-room analysis of Google Maps' internal `batchexecute` RPC protocol, Web App Attestation (BotGuard) VM request binding, TLS/HTTP2 fingerprinting, and authenticated session boundaries. It is intended for security research, anti-bot telemetry analysis, and authorized testing only. See [SECURITY.md](SECURITY.md) for credential isolation and responsible use guidelines.

**Google-bot** extracts complete review histories for Google Maps places directly through Maps' internal `batchexecute` RPC (`qv9Egd`)—**without browser automation or page scrolling at runtime**—achieving **~25 reviews/s per place** with microsecond-precision timestamps and full raw JSON nodes.

---

## Security Research & Reverse-Engineering Highlights

Modern web defenses layer **client-side VM attestation**, **TLS/HTTP2 fingerprinting**, and **rotating session state**. This project dissects and interoperates with each layer:

### 1. Dynamic BotGuard VM Execution & Request-Bound Token Minting ([`mintd.mjs`](src/collector/mintd.mjs))
- **Protocol Discovery:** Intercepted and analyzed Google's Web App Attestation (`waa-pa.clients6.google.com/$rpc/google.internal.waa.v1.Waa/Create` and `Waa/Ping`, with `jnn-pa.googleapis.com` fallback).
- **Cryptographic Request Binding:** Identified that the `x-maps-bgkey` header cannot be pooled or replayed across requests—Maps' client JS (`dkb`/`gkb`) binds every token to the exact inner `f.req[0][0][1]` payload string (including the paging cursor) via `BotGuardClient.snapshot({ contentBinding: { request } })`.
- **Hardened `jsdom` Sandbox:** Bootstraps Google's dynamically fetched BotGuard interpreter inside `jsdom` with spoofed `navigator`, `screen`, Canvas (`toDataURL`), and WebGL (`getParameter` vendor/renderer) probes so VM integrity checks pass.
- **Authenticated WAA Signing:** Implements `SAPISIDHASH`, `SAPISID1PHASH`, and `SAPISID3PHASH` (`SHA-1("<ts> <SAPISID> https://www.google.com")`) authorization headers for signed-in `Create` and `Ping` calls.
- **Low-Latency IPC Daemon:** Runs as a persistent Node.js child process communicating over JSON-lines (`stdin`/`stdout`), minting request-bound tokens in **~3 ms/request**.

### 2. Internal `batchexecute` RPC & Binary Identifier Decoding ([`collect.py`](src/collector/collect.py), [`targets.mjs`](src/lib/targets.mjs))
- **RPC & Framing Analysis:** Replays `POST /maps/_/MapsWizUi/data/batchexecute?rpcids=qv9Egd`, strips Google's `)]}'` anti-XSSI prefix, and decodes length-prefixed `wrb.fr` response frames.
- **XSRF & Auth Boundary Detection:** Extracts per-place `SNlM0e` (`at`) tokens from `maps?cid=<decimal>`. Detects anonymous `"limited view"` sessions (`AKL5yD…` prefix, which cap results at 5 reviews with a trailing `null,null,null,null,null,true` flag) and fails closed (exit `4`) instead of silently returning truncated data.
- **Binary Place ID Decoding:** Decodes base64-encoded `ChIJ…` Place IDs (`0x0a` / `0x09` / `0x11` protobuf framing) into little-endian 64-bit `0x…:0x…` feature IDs (`fidFromPlaceId`), and resolves multi-ID Maps URLs using the last `!1s<fid>` tag rule (`!5s` holds the previously viewed place).

### 3. TLS & HTTP/2 Fingerprint Impersonation ([`collect.py`](src/collector/collect.py))
- Standard HTTP clients (Node `fetch`, Python `requests`) fail TLS/HTTP2 fingerprint checks on sensitive endpoints. The collector splits responsibilities across runtimes: **Node.js** executes the BotGuard VM while **Python `curl_cffi` (`impersonate="chrome"`)** handles all HTTP/2 transport with a genuine Chrome TLS fingerprint.

### 4. CDP Session Extraction & Secret Isolation ([`session.mjs`](src/collector/session.mjs), [`proc.mjs`](src/lib/proc.mjs))
- Rather than automating a brittle password flow (which triggers login challenges), a human signs in once in a dedicated Chrome profile (`./chrome-profile`).
- `session.mjs` connects over Chrome DevTools Protocol (`127.0.0.1:9333` only), verifies `SID`, `__Secure-1PSID`, and `__Secure-3PSID` presence, and writes `data/session/cookie.txt` with **`0600`** permissions. Keeping Chrome open allows Google to rotate short-lived `__Secure-*PSIDTS` cookies automatically.

---

## Architecture

```mermaid
flowchart LR
    CLI["./gbot run"] --> Runner["attach.mjs<br/>(Workers, Pacing, Atomic State, CSV)"]
    Runner -->|CDP 127.0.0.1:9333| Chrome["Chrome Profile<br/>(Rotating Cookies)"]
    Chrome -->|cookie.txt 0600| Runner
    Runner -->|1 process / place| Collector["collect.py<br/>(curl_cffi Chrome TLS/H2)"]
    Collector <-->|JSON-lines IPC| Minter["mintd.mjs<br/>(BotGuard VM in jsdom)"]
    Minter -->|Waa/Create + Ping| WAA["Google WAA API"]
    Collector -->|GET maps?cid=...| MapsHTML["SNlM0e at-token"]
    Collector -->|POST batchexecute + x-maps-bgkey| RPC["Google Maps qv9Egd"]
    Runner --> Out["data/out/&lt;date&gt;/&lt;cid&gt;.csv<br/>_summary.csv &amp; _state.json"]
```

---

## Quick Start

**Requirements:** Node.js `22+`, Python `3.10+`, and Google Chrome/Chromium (for initial sign-in).

```bash
# 1. Install Node dependencies & Python venv (curl_cffi)
./setup.sh

# 2. Verify environment, templates, and session state
./gbot doctor

# 3. Sign in once in the isolated Chrome profile (use a throwaway account)
./gbot chrome start
./gbot chrome status          # verifies sign-in and writes cookie.txt (0600)

# 4. Capture request templates once from a Maps HAR (if data/session/* is empty)
./gbot capture-templates path/to/maps_reviews.har

# 5. Build target list & run extraction (resumable)
echo "0x390d1fe4249efac3:0x196cad91d3a9a29f" > targets.txt
./gbot urls targets.txt
./gbot run --workers 1
./gbot status
```

---

## CLI Reference

| Command | Purpose |
|---|---|
| `./gbot doctor` | Check Node, Python/`curl_cffi`, dependencies, templates, cookies, and CDP status |
| `./gbot chrome start [--headless]` | Launch Chrome with `./chrome-profile` on `127.0.0.1:$CDP_PORT` |
| `./gbot chrome status` | Check if Chrome is signed in to Google and refresh `data/session/cookie.txt` |
| `./gbot session status \| refresh` | Inspect session metadata or re-read cookies from running Chrome |
| `./gbot capture-templates FILE.har` | Extract `headers.json`, `body.txt`, `url.txt` from a recorded Maps HAR |
| `./gbot urls FILE [--column NAME]` | Parse `.txt` or `.csv` of Maps URLs, `ChIJ…` Place IDs, short links, or `0x…:0x…` IDs |
| `./gbot run [FILE] [flags]` | Run multi-worker extraction (`--workers N`, `--pace MS`, `--retry-failed`, `--since FILE.json`) |
| `./gbot status` | Summarize completed, blocked, and failed places from `data/out/_state.json` |

**Exit Codes (`./gbot run`):**
`0` OK | `1` Some places failed | `2` Setup/config error | `3` Rate-limited/blocked (re-run later to resume) | `4` Not signed in (human sign-in required)

---

## Project Structure

| Path | Description |
|---|---|
| `gbot`, [`bin/gbot.mjs`](bin/gbot.mjs) | Unified CLI entrypoint |
| [`src/collector/mintd.mjs`](src/collector/mintd.mjs) | BotGuard VM daemon (`jsdom` + `bgutils-js`, `SAPISIDHASH` signing, `x-maps-bgkey` minter) |
| [`src/collector/collect.py`](src/collector/collect.py) | Single-place `batchexecute` extractor (`curl_cffi` TLS impersonation, cursor paging, JSONL output) |
| [`src/collector/attach.mjs`](src/collector/attach.mjs) | Parallel worker orchestrator, atomic `_state.json` checkpoints, CSV & summary generation |
| [`src/collector/session.mjs`](src/collector/session.mjs) | CDP cookie extractor & signed-in session validator |
| [`src/collector/fromhar.py`](src/collector/fromhar.py) | HAR parser that scores and extracts `qv9Egd` request templates |
| [`src/collector/format.mjs`](src/collector/format.mjs) | Review node parser mapping nested arrays to 23 flat CSV columns + `raw_json` |
| [`src/collector/build-urls.mjs`](src/collector/build-urls.mjs) | Target list builder (`urls.txt`, `urls_index.csv`, `urls_skipped.txt`) |
| [`src/lib/`](src/lib/) | Path config (`paths.mjs`), Chrome launcher (`proc.mjs`), ID/URL resolver (`targets.mjs`), CSV parser (`csv.mjs`) |
| [`docker/chrome/`](docker/chrome/) | Optional Chromium + Xvfb + noVNC container for remote sign-in |
| [`tests/`](tests/) | Node.js and Python unit test suites (no network required) |
| `data/session/`, `chrome-profile/` | **Git-ignored** runtime secrets, cookies, and browser profile |

---

## Configuration

Copy [`.env.example`](.env.example) to `.env` to override defaults (real environment variables take precedence):

| Variable | Default | Meaning |
|---|---|---|
| `WORKERS` | `3` (max `4`) | Parallel places per run (keep low to avoid account challenges) |
| `PACE_MS` | `1500` | Delay between places per worker (+0–30% jitter) |
| `MAX_FAILS` | `3` | Consecutive blocked places before halting the run (exit `3`) |
| `PLACE_TIMEOUT_MIN` | `45` | Hard timeout per place (minutes) |
| `RETRY_FAILED` | `off` | Set to `1` to retry previously errored places |
| `CDP_PORT` | `9333` | Local Chrome DevTools port |
| `CHROME_BIN` | `auto` | Custom path to Chrome/Chromium binary |
| `CHROME_PROFILE` | `./chrome-profile` | Persistent Chrome profile directory |
| `DATA_DIR` | `./data` | Root for inputs, outputs, logs, and session files |

---

## Testing

All unit tests run offline without network access:

```bash
# Node.js unit tests (CSV, target/Place ID decoding, session cookie filtering, review formatting)
npm test

# Python unit tests (batchexecute unwrapping, request binding, cursor bumping, review parsing)
.venv/bin/python -m unittest discover -s tests -p "test_*.py" -v
```

---

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — End-to-end request flow, BotGuard VM lifecycle, and failure handling
- [docs/RESEARCH_NOTES.md](docs/RESEARCH_NOTES.md) — Original reverse-engineering report on `qv9Egd`, BotGuard, and limited-view detection
- [docs/SESSION_AND_CHROME.md](docs/SESSION_AND_CHROME.md) — Persistent Chrome profile, cookie rotation, and Docker noVNC setup
- [docs/OUTPUT_FORMAT.md](docs/OUTPUT_FORMAT.md) — CSV schema (23 columns), `_summary.csv`, and incremental `--since` mode
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — Common failure modes, `GBOT_DEBUG=1`, and handling upstream Google changes

## License

Licensed under the [MIT License](LICENSE).
