# Output format

## Per-place CSV: `data/out/<date>/<cid>.csv`

UTF-8 with BOM (opens in Excel), one row per review, newest first.

| Column | Meaning |
|---|---|
| `platform` | always `GOOGLE_MAPS` |
| `feature_id` | `0x…:0x…` of the place |
| `place_name` | empty (the batch API does not return it) |
| `review_id` | Google's review id (`Ci9DQUlR…`), unique per review |
| `author_name`, `author_id`, `author_profile_url`, `author_photo_url` | reviewer |
| `author_review_count`, `author_photo_count` | the reviewer's totals on Google |
| `rating` | 1-5 (third-party reviews, e.g. Tripadvisor, use a different node; handled in `collect.py`'s JSONL, CSV `rating` reads `[2][0][0]`) |
| `review_text` | text, original language as shown by Google |
| `published_at`, `updated_at` | ISO-8601 UTC, from exact microsecond timestamps |
| `is_edited` | `updated_at` differs from `published_at` |
| `aspect_ratings_json` | per-aspect scores (Rooms, Service, Location …) as JSON, if present |
| `owner_reply`, `owner_reply_published_at`, `owner_reply_updated_at`, `owner_reply_label` | owner response |
| `has_text` | review has non-empty text |
| `scraped_at` | when this row was fetched |
| `raw_json` | the untouched Google node, so anything not mapped can be re-parsed later |

The column list is `COLS` in `src/collector/format.mjs`; `flatten()` there is the single mapping, with the node index map in a comment above it.

## `data/out/_summary.csv`

`feature_id, mode (full|incremental), fetched_total, fetched_with_text, fetched_with_owner_reply, fetched_edited, fetched_avg_rating, newest_review, oldest_review, complete, token_exhausted, stop_reason (exhausted|empty|early_stop), api_calls, note, scraped_at`.
`place_name`, `google_rating`, `google_review_count`, `histogram` are present but blank. The batch API used here does not return them.

## `data/out/_state.json`

`{"<fid>": {"file": …, "summary": {…}}}` for done places, `{"blocked": "<reason>", "at": …}` for blocked, `{"error": "…"}` for failed. Delete a key (or the file) to force a re-fetch.

## Events on stdout

`run` prints one JSON object per event for wrappers/schedulers: `session`, `target_done`, `target_blocked`, `target_error`, `stopped`.

## The JSONL the collector writes (internal)

`collect.py` writes `<cid>.jsonl` per place (richer fields: `source`, `language`, `local_guide`, `photos[]`, `when`, plus `raw`). `attach.mjs` turns it into the CSV and deletes it. To keep it, run `collect.py` by hand:

```bash
GOOGLE_SESSION_DIR=data/session .venv/bin/python src/collector/collect.py x "<user-agent from headers.json>" \
  --fid 0x…:0x… --cookie-file data/session/cookie.txt --out reviews.jsonl --raw [--max 50] [--since-us N] [--delay 1.5]
```

`--dump` writes the first parsed page to `src/collector/dump.json` for inspecting Google's node layout.
