#!/usr/bin/env python3
"""collect.py URL UA [--page PLACE_URL] [--max N] [--dump]"""
import os, argparse, json, random, re, subprocess, sys, time
import urllib.parse
from pathlib import Path
from curl_cffi import requests as cr

HERE = Path(__file__).resolve().parent
# Request templates + cookies are session data (never committed): GOOGLE_SESSION_DIR, default = this folder.
SESSION = Path(os.environ.get("GOOGLE_SESSION_DIR", HERE.parents[1] / "data" / "session"))
HEADERS, BODY, URLT = SESSION / "headers.json", SESSION / "body.txt", SESSION / "url.txt"
EXIT_OK, EXIT_FAIL, EXIT_BLOCKED, EXIT_AUTH = 0, 1, 3, 4   # 3 = Google pushed back (stop, wait, resume later); 4 = cookies are not signed in
COOKIE_FILE = ""
TTL, LOW, BATCH, PAGE_SIZE = 90.0, 10, 60, 10

CUR_PAT = re.compile(r"(\[\d+%2C%5C%22)([A-Za-z0-9_\-]*(?:%3A\d+)?)(%5C%22\])")
CUR_VAL = re.compile(r"^[A-Za-z0-9_\-]{12,}(?::\d+)?$")
REVIEW = re.compile(r"^C[a-z][A-Za-z0-9_\-]{15,}$")
REJECT = "null,null,null,null,null,true"


class Minter:
    """Persistent mintd.mjs: one BotGuard VM, tokens bound to the exact request payload."""
    def __init__(self, page, ua):
        self.page, self.ua, self.n, self.p = page, ua, 0, None
        self.start()

    def start(self):
        self.stop()
        self.p = subprocess.Popen(["node", str(HERE / "mintd.mjs"), self.page, self.ua],
                                  stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                  stderr=subprocess.PIPE, text=True, bufsize=1,
                                  env={**os.environ, **({"COOKIE_FILE": COOKIE_FILE} if COOKIE_FILE else {})})
        log = ""
        for ln in iter(self.p.stderr.readline, ""):
            log += ln
            if ln.strip() == "ready":
                return
        self.stop()
        raise RuntimeError(f"mintd failed: {log.strip()[:300]}")

    def stop(self):
        if self.p and self.p.poll() is None:
            self.p.kill()
        self.p = None

    def token(self, request):
        for attempt in range(3):
            try:
                if not self.p or self.p.poll() is not None:
                    self.start()
                self.n += 1
                self.p.stdin.write(json.dumps({"id": self.n, "request": request}) + "\n")
                self.p.stdin.flush()
                msg = json.loads(self.p.stdout.readline())
                if msg.get("token"):
                    return msg["token"]
                sys.stderr.write(f"mintd: {msg.get('error')}\n")
            except Exception as e:
                sys.stderr.write(f"mintd io: {e}\n")
                self.stop()
            time.sleep(1 + attempt)
        return None


def bound_request(body: bytes):
    """What Maps' JS binds the token to (gkb): the inner args string of f.req[0][0][1]."""
    f = urllib.parse.parse_qs(body.decode(), keep_blank_values=True).get("f.req", [""])[0]
    return json.loads(f)[0][0][1]


def unwrap(text):
    t = text.strip()
    if t.startswith(")]}'"):
        t = t[4:].lstrip()
    for i, ln in enumerate(t.split("\n")):
        if ln[:1] in "[{":
            t = "\n".join(t.split("\n")[i:])
            break
    # batchexecute appends further length-prefixed chunks; decode only the first JSON value.
    doc, _ = json.JSONDecoder().raw_decode(t)
    if isinstance(doc, list) and doc and isinstance(doc[0], list) and doc[0] and doc[0][0] == "wrb.fr":
        inner = doc[0][2]
        if inner is None:
            return None
        return json.loads(inner) if isinstance(inner, str) else inner
    return None


def walk(node, depth=0):
    yield depth, node
    if isinstance(node, list):
        for v in node:
            yield from walk(v, depth + 1)
    elif isinstance(node, dict):
        for v in node.values():
            yield from walk(v, depth + 1)


def g(n, *path):
    for p in path:
        try:
            n = n[p]
        except (IndexError, KeyError, TypeError):
            return None
    return n


def parse_review(r):
    photos = []
    for ph in g(r, 2, 2) or []:
        u = g(ph, 1, 6, 0)
        if isinstance(u, str):
            photos.append(u)
    ts = g(r, 1, 2)
    return {
        "review_id": g(r, 0),
        "author": g(r, 1, 4, 5, 0),
        "author_id": g(r, 1, 4, 5, 3),
        "author_url": (g(r, 1, 4, 5, 2) or [None])[0],
        "author_reviews": g(r, 1, 4, 5, 5),
        "author_photos": g(r, 1, 4, 5, 6),
        "local_guide": g(r, 1, 4, 5, 10, 0),
        "rating": g(r, 2, 0, 0) if g(r, 2, 0, 0) is not None else g(r, 2, 8, 1),
        "text": g(r, 2, 15, 0, 0),
        "language": g(r, 2, 14, 0),
        "when": g(r, 1, 6),
        "created_us": ts,
        "edited_us": g(r, 1, 3),
        "source": g(r, 1, 13, 0),
        "owner_reply": g(r, 3, 14, 0, 0),
        "owner_reply_when": g(r, 3, 3),
        "photos": photos,
    }


def extract(doc):
    entries = doc[2] if isinstance(doc, list) and len(doc) > 2 and isinstance(doc[2], list) else []
    revs = [e[0] for e in entries if isinstance(e, list) and e and isinstance(e[0], list)
            and isinstance(g(e[0], 0), str) and REVIEW.match(g(e[0], 0))]
    cur = doc[1] if isinstance(doc, list) and len(doc) > 1 and isinstance(doc[1], str) else None
    return revs, (cur.replace(":", "%3A") if cur else None)


def bump(tok):
    t = urllib.parse.unquote(tok)
    if ":" in t:
        base, _, off = t.rpartition(":")
        if off.isdigit():
            return f"{base}:{int(off) + PAGE_SIZE}".replace(":", "%3A")
    return (t + f":{PAGE_SIZE}").replace(":", "%3A")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("url"); ap.add_argument("ua")
    ap.add_argument("--page", default="")
    ap.add_argument("--max", type=int, default=0)
    ap.add_argument("--dump", action="store_true")
    ap.add_argument("--cookie-file", default="", help="file holding a signed-in Cookie header value")
    ap.add_argument("--fid", default="", help="0x..:0x.. feature id; retargets the HAR template to this place")
    ap.add_argument("--out", default="", help="output JSONL file (default reviews.jsonl)")
    ap.add_argument("--delay", type=float, default=0.0, help="max random sleep between pages (s)")
    ap.add_argument("--raw", action="store_true", help="include the raw review node in each record")
    ap.add_argument("--since-us", type=int, default=0, help="incremental: stop once a page reaches reviews older than this (microseconds). Feeds are newest-first.")
    a = ap.parse_args()

    hdr = {k.lower(): v for k, v in json.loads(HEADERS.read_text()).items()}
    for k in ("content-length", "x-maps-bgkey", "accept-encoding",
              ":authority", ":path", ":method", ":scheme"):
        hdr.pop(k, None)
    if a.cookie_file:
        hdr["cookie"] = Path(a.cookie_file).read_text().strip()
        hdr.setdefault("x-goog-authuser", "0")
    hdr.setdefault("content-type", "application/x-www-form-urlencoded;charset=utf-8")
    hdr.setdefault("x-same-domain", "1")

    body_tpl = BODY.read_text()
    url_tpl = URLT.read_text().strip()

    global COOKIE_FILE
    COOKIE_FILE = str(Path(a.cookie_file).resolve()) if a.cookie_file else ""
    ck = {"cookie": hdr["cookie"]} if a.cookie_file else {}
    hdr.pop("cookie", None)
    place_url = ""
    if a.fid or a.cookie_file:
        old = re.search(r"0x[0-9a-f]+:0x[0-9a-f]+", urllib.parse.unquote(body_tpl)).group(0)
        fid = a.fid or old
        cid = int(fid.split(":")[1], 16)
        r0 = cr.get(f"https://www.google.com/maps?cid={cid}&hl=en&gl=in", headers={**ck, "user-agent": hdr["user-agent"]},
                    impersonate="chrome", timeout=30, allow_redirects=True)
        at = re.search(r'"SNlM0e":"([^"]+)"', r0.text)
        if not at:
            print("RESULT " + json.dumps({"fid": fid, "ok": False, "reason": f"no_at_token_{r0.status_code}", "total": 0}), flush=True)
            sys.stderr.write(f"no SNlM0e at-token in place page (status {r0.status_code})\n"); sys.exit(EXIT_BLOCKED if r0.status_code in (403, 429) else EXIT_FAIL)
        at = at.group(1)
        if at.startswith("AKL5yD"):
            print("RESULT " + json.dumps({"fid": fid, "ok": False, "reason": "auth", "total": 0}), flush=True)
            sys.stderr.write("cookies are not signed in (page served the anonymous at-token)\n"); sys.exit(EXIT_AUTH)
        body_tpl = body_tpl.replace(old, fid).replace(old.replace(":", "%3A"), fid.replace(":", "%3A"))
        body_tpl = re.sub(r"(at=)[^&]*", lambda x: x.group(1) + urllib.parse.quote(at, safe=""), body_tpl)
        place_url = r0.url
        sp = urllib.parse.quote(urllib.parse.urlparse(r0.url).path, safe="")
        url_tpl = re.sub(r"(source-path=)[^&]+", lambda x: x.group(1) + sp, url_tpl)
        sys.stderr.write(f"place {fid} signed-in at={at[:8]}…\n")

    m = CUR_PAT.search(body_tpl)
    if not m:
        sys.exit("body.txt: no [pageSize,\"cursor\"] field found")
    TOK_S, TOK_E = m.start(2), m.end(2)
    base_tok = m.group(2)

    page = a.page or place_url
    if not page:
        sp = re.search(r"source-path=([^&]+)", url_tpl)
        if not sp:
            sys.exit("no --page given and no source-path in url.txt")
        page = "https://www.google.com" + urllib.parse.unquote(sp.group(1))

    def body_for(tok):
        return (body_tpl[:TOK_S] + tok + body_tpl[TOK_E:]).encode()

    sess = cr.Session(impersonate="chrome")
    if a.cookie_file:
        for part in ck["cookie"].split(";"):
            k, _, v = part.strip().partition("=")
            if k:
                sess.cookies.set(k, v, domain=".google.com")
    sess.cookies.set("SOCS", "CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiA_LyaBg", domain=".google.com")
    sess.cookies.set("CONSENT", "YES+cb", domain=".google.com")
    try:
        sess.get("https://www.google.com/maps?hl=en&gl=in", timeout=30)
    except Exception as e:
        sys.stderr.write(f"warm {e}\n")

    minter = Minter(page, a.ua)
    t0 = time.time(); tm = tp = 0.0
    dest = Path(a.out) if a.out else HERE / "reviews.jsonl"
    dest.write_text("")
    reqid, cur, seen, out, fails, pages, empties = 100000, None, set(), [], 0, 0, 0
    reason = "failed"          # exhausted | max | early_stop | failed

    while pages < 20000:
        if a.max and len(out) >= a.max:
            reason = "max"; break
        payload = body_for(cur or base_tok)
        _t = time.time()
        bk = minter.token(bound_request(payload))
        tm += time.time() - _t
        if not bk:
            sys.stderr.write("mint failed\n"); fails += 1
            if fails >= 5:
                break
            continue

        url = re.sub(r"([?&]_reqid=)\d+", lambda x: x.group(1) + str(reqid), url_tpl)
        reqid += random.randrange(90000, 140000)

        _t = time.time()
        try:
            r = sess.post(url, data=payload,
                          headers={**hdr, "x-maps-bgkey": bk}, timeout=30)
        except Exception as e:
            sys.stderr.write(f"net {e}\n"); fails += 1; time.sleep(2); continue

        tp += time.time() - _t
        if r.status_code != 200 or REJECT in r.text:
            sys.stderr.write(f"reject {r.status_code}\n")
            fails += 1
            if fails % 5 == 0:
                minter.start()
            time.sleep(random.uniform(1.0, 2.5))
            continue
        try:
            doc = unwrap(r.text)
        except Exception:
            doc = None
        if not doc:
            sys.stderr.write("empty payload\n"); fails += 1; empties += 1
            if os.environ.get("GBOT_DEBUG") or os.environ.get("OTA_DEBUG"): Path("/tmp/raw.txt").write_text(r.text)
            if empties >= 6:
                sys.stderr.write("no more pages\n"); reason = "empty" if pages == 0 else "exhausted"; break
            if fails % 5 == 0:
                minter.start()
            time.sleep(1.5); continue

        fails = 0; empties = 0
        if a.dump:
            (HERE / "dump.json").write_text(json.dumps(doc, indent=1))
            print("wrote dump.json"); return

        revs, nxt = extract(doc)
        fresh = []
        for rv in revs:
            rid = rv[0]
            if rid not in seen:
                seen.add(rid)
                p = parse_review(rv)
                if a.raw:
                    p["raw"] = rv
                fresh.append(p)
        out += fresh
        pages += 1
        with dest.open("a") as fh:
            fh.write("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in fresh))
        el = time.time() - t0
        print(f"p{pages} total {len(out)} | {el:.0f}s {len(out)/el:.1f} rev/s | mint {tm/pages*1000:.0f}ms post {tp/pages*1000:.0f}ms per page", flush=True)

        if a.since_us and fresh and min((x["created_us"] or 0) for x in fresh) < a.since_us:
            reason = "early_stop"; break        # newest-first: everything after this page is older than what we already hold
        if not fresh:
            reason = "exhausted" if pages > 1 else "empty"; break
        if not nxt:
            reason = "exhausted"; break
        cur = nxt
        if a.delay:
            time.sleep(random.uniform(0, a.delay))

    minter.stop()
    ok = reason in ("exhausted", "empty", "max", "early_stop")
    print(f"done: {len(out)} reviews -> {dest}")
    print("RESULT " + json.dumps({"fid": a.fid, "ok": ok, "reason": reason, "total": len(out), "pages": pages, "seconds": round(time.time() - t0, 1)}), flush=True)
    sys.exit(EXIT_OK if ok else EXIT_BLOCKED)


if __name__ == "__main__":
    main()
