# Troubleshooting

Start with `./gbot doctor`.

| Symptom | Cause | Fix |
|---|---|---|
| exit 4, "cookies are not signed in (page served the anonymous at-token)" | cookie.txt is stale/anonymous | `./gbot chrome start`, sign in, `./gbot chrome status`, re-run |
| each place returns only 5 reviews, no more pages | "limited view": signed-out session | same as above |
| exit 2 "missing request templates" | `data/session/{headers.json,body.txt,url.txt}` absent | `./gbot capture-templates x.har` (README section B) |
| `no_at_token_403/429` / "reject 429" repeatedly, exit 3 | Google is rate-limiting this IP/account | stop; wait (hours); lower `WORKERS`, raise `PACE_MS`; `./gbot run` resumes (blocked places are retried) |
| `mintd failed: waa-pa: HTTP 4xx …` | the BotGuard `Create` call was rejected (key/endpoint changed, or IP flagged) | read the message; check network; if Google changed the key/request key, update `MAPS_KEY` / `REQUEST_KEY` in `mintd.mjs` from a fresh HAR (`waa-pa…/Waa/Create` request) |
| works for 1 page then every page "reject 200" | bgkey not accepted / body shape changed | re-capture templates; compare `body.txt` field layout; see RESEARCH_NOTES §5 |
| "body.txt: no [pageSize,"cursor"] field found" | HAR had no paging request | scroll the reviews list further while recording, re-capture |
| `Chrome not found` | non-standard install | `CHROME_BIN=/path/to/chrome` |
| `port 9333 … taken by another program` | something else on the port | `CDP_PORT=9444 ./gbot chrome start` (and use the same value for `run`) |
| `Chrome started but DevTools did not answer` | the profile is open in another Chrome | close that Chrome (or use another `CHROME_PROFILE`) |
| `ModuleNotFoundError: curl_cffi` | no venv | `./setup.sh` |
| a place is `blocked` forever | it keeps failing after 5 tries per run | check `data/logs/run_*.log` for the `reject <status>`; test with `--workers 1` |
| place ends `empty` | no reviews yet, or the id is not a place page (`…:0x0`) | expected; nothing to fix |
| Output has fewer reviews than the Maps page count | Maps count includes ratings without text and hidden/filtered reviews; also check `complete` in `_summary.csv` | if `complete=false`, re-run |

Kill everything stuck: `pkill -f collect.py; pkill -f mintd.mjs; pkill -f attach.mjs`.

## Debugging a single place

```bash
./gbot run one.txt --workers 1                 # watch the output
GBOT_DEBUG=1 ...                                # collect.py writes the last unparseable response to /tmp/raw.txt
```

Per-page timing is printed by `collect.py` (`p12 total 120 | 4s 29.1 rev/s | mint 3ms post 340ms per page`) and ends up in `data/logs/`.

## When Google changes something

The things that can change without notice, in order of likelihood: the BotGuard program / interpreter (handled automatically, it is fetched fresh), the request key `/JR8jsAkqotcKsEKhXic` or Maps API key in `mintd.mjs`, the rpc id `qv9Egd`, the field positions in the response nodes (`parse_review` in `collect.py`, `flatten` in `format.mjs`), the `SNlM0e` regex for the `at` token. Re-record a HAR first; every one of these is visible there.
