# Session and Chrome profile

Three things make a signed-in request possible. They all live under this folder.

| Thing | File | Lifetime | Made by |
|---|---|---|---|
| Cookies (`SID`, `__Secure-1PSID`, `__Secure-3PSID`, `SAPISID`, `__Secure-*PSIDTS` …) | `data/session/cookie.txt` (one `Cookie:` header line, mode 0600) | nominal ~400 days; Google may revoke any time; the `*PSIDTS` ones rotate within days | `gbot chrome status` / `gbot session refresh` / automatically at the start of `gbot run` |
| Request templates | `data/session/{headers.json,body.txt,url.txt}` | until Google changes the request shape | `gbot capture-templates x.har` |
| Chrome profile | `chrome-profile/` | until you delete it | `gbot chrome start` |

## The Chrome profile

`./gbot chrome start` launches:

```
<Chrome> --remote-debugging-port=9333 --remote-debugging-address=127.0.0.1 \
         --user-data-dir=./chrome-profile --no-first-run --no-default-browser-check  https://accounts.google.com/
```

- It is a normal (headed) Chrome. `--headless` exists but you cannot sign in there. Use it only to keep an already signed-in session alive.
- DevTools listens on `127.0.0.1` only. Anyone on the machine who can reach that port can read the cookies, so do not expose it.
- Stale `Singleton*` lock files (left by a killed Chrome) are removed automatically before start. If a *live* Chrome already uses the profile, close it first.
- Chrome binary: auto-detected (macOS, Linux, Windows); override with `CHROME_BIN`.
- If the port is taken by something else you get a clear error; pick another with `CDP_PORT=9444`.

### First sign-in

1. `./gbot chrome start`; the window opens on accounts.google.com.
2. Sign in with a **throwaway** account (heavy automated use can trigger challenges on the account).
3. `./gbot chrome status` -> must say `signed in to Google: yes`; this also writes `cookie.txt`.
4. Keep that Chrome open while you run. Each `./gbot run` re-reads cookies from it first.

### What `session.mjs` checks

It connects over CDP, reads cookies for `google.com` / `accounts.google.com`, and treats the browser as signed in only if `SID`, `__Secure-1PSID` and `__Secure-3PSID` are all present. If not, it refuses to overwrite `cookie.txt` with anonymous cookies.

If the browser is down, `run` falls back to the saved `cookie.txt`, and `collect.py` itself still refuses anonymous cookies (it checks the `at` token prefix).

### Docker browser (optional)

`docker/chrome/` is a Chromium + Xvfb + x11vnc + noVNC image: a headed browser you operate from `http://localhost:6080/vnc.html`. Use it on a server with no display: sign in through noVNC, then run the collector in a container sharing its network namespace (the entrypoint exposes DevTools on `127.0.0.1:9222` inside the container, so set `CDP_PORT=9222`).
