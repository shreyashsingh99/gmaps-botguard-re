# Security & Responsible Use Policy

## Scope & Intent

This repository is published for **security research, anti-bot telemetry analysis, and educational purposes**. It demonstrates how modern web applications bind RPC requests to client-side VM attestation (BotGuard), TLS/HTTP2 fingerprints, and rotating session cookies.

- Do **not** use this software to violate applicable laws or third-party Terms of Service.
- Do **not** commit or share personal Google session cookies, HAR captures, or Chrome profiles.

## Credential & Session Isolation

- All runtime secrets (`data/session/cookie.txt`, `data/session/headers.json`, `data/session/body.txt`, `data/session/url.txt`, `chrome-profile/`, `.env`, `*.har`) are excluded via `.gitignore`.
- `cookie.txt` is written with `0600` file permissions by `src/collector/session.mjs`.
- Chrome DevTools (`CDP_PORT`) binds strictly to `127.0.0.1` (`src/lib/proc.mjs`) and should never be exposed on a public interface.
- Hardcoded API keys in `src/collector/mintd.mjs` are public client-side keys embedded in Google Maps web bundles, not personal credentials.

## Reporting Issues

If you discover a security vulnerability in this codebase (e.g., command injection, path traversal, or accidental secret exposure), please open a private security advisory or contact the repository maintainer directly before public disclosure.
