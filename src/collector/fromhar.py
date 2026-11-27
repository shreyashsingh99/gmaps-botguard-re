#!/usr/bin/env python3
"""Extract the Google Maps reviews request (batchexecute rpcids=qv9Egd) from a HAR
and write headers.json, body.txt, url.txt into $GOOGLE_SESSION_DIR (default <repo>/data/session, used by collect.py)."""

import json
import re
import sys
import os
from pathlib import Path

HERE = Path(os.environ.get("GOOGLE_SESSION_DIR") or (Path(__file__).resolve().parents[2] / "data" / "session"))   # session data, never committed
HERE.mkdir(parents=True, exist_ok=True)
CUR_PAT = re.compile(r"(\[\d+%2C%5C%22)([A-Za-z0-9_\-]*(?:%3A\d+)?)(%5C%22\])")


def get_headers(request):
    result = {}
    for header in request.get("headers", []):
        name = str(header.get("name", "")).lower()
        if name:
            result[name] = header.get("value", "")
    return result


def get_body(request):
    text = (request.get("postData") or {}).get("text") or ""
    # collect.py's cursor pattern expects literal brackets, HAR has %5B/%5D.
    return text.replace("%5B", "[").replace("%5D", "]")


def is_maps_post(entry):
    request = entry.get("request") or {}
    url = request.get("url") or ""
    return (
        str(request.get("method", "")).upper() == "POST"
        and "google.com/maps" in url.lower()
    )


def print_candidate_urls(candidates):
    for entry in candidates:
        request = entry.get("request") or {}
        print((request.get("url") or "")[:130])


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 fromhar.py har.json", file=sys.stderr)
        return 2

    try:
        with open(sys.argv[1], "r", encoding="utf-8") as har_file:
            har = json.load(har_file)
    except (OSError, json.JSONDecodeError) as exc:
        print("Error reading HAR file: {}".format(exc), file=sys.stderr)
        return 1

    entries = har.get("log", {}).get("entries", [])
    maps_posts = [entry for entry in entries if is_maps_post(entry)]

    candidates = [
        entry for entry in maps_posts
        if "rpcids=qv9egd" in ((entry.get("request") or {}).get("url") or "").lower()
        and "f.req=" in get_body(entry.get("request") or {})
    ]

    if not candidates:
        print("No qv9Egd (reviews) request found. Candidate URLs:")
        print_candidate_urls(maps_posts)
        return 1

    # collect.py needs the paging cursor field in the body.
    with_cursor = [e for e in candidates if CUR_PAT.search(get_body(e["request"]))]
    if not with_cursor:
        print("Reviews requests found, but none has a paging cursor; scroll the reviews list further and re-record.")
        return 1
    # Prefer the first page (empty cursor) so collect.py walks every review from the start.
    first_page = [e for e in with_cursor if not CUR_PAT.search(get_body(e["request"])).group(2)]
    candidates = first_page or with_cursor

    scored = []
    for entry in candidates:
        request = entry.get("request") or {}
        url = request.get("url") or ""
        body = get_body(request)
        headers = get_headers(request)

        score = 0
        if "x-maps-bgkey" in headers:
            score += 10
        if "_reqid=" in url:
            score += 5
        if "/maps/place/" in str(headers.get("referer", "")):
            score += 5
        if "4m1!1s" in body:
            score += 3

        body_length = len(body.encode("utf-8"))
        scored.append((score, body_length, entry))

    scored.sort(key=lambda item: (item[0], item[1]), reverse=True)
    best_score, body_length, selected = scored[0]

    if best_score <= 0:
        print("No candidate scored above 0. Candidate URLs:")
        print_candidate_urls(candidates)
        return 1

    request = selected["request"]
    url = request["url"]
    body = get_body(request)
    headers = {h["name"]: h.get("value", "") for h in request.get("headers", []) if h.get("name")}

    (HERE / "headers.json").write_text(json.dumps(headers, indent=1))
    (HERE / "body.txt").write_text(body)
    (HERE / "url.txt").write_text(url + "\n")

    print("Selected score={} body_bytes={}".format(best_score, body_length))
    print("url:", url[:130])
    print("wrote headers.json, body.txt, url.txt in", HERE)
    return 0


if __name__ == "__main__":
    sys.exit(main())
