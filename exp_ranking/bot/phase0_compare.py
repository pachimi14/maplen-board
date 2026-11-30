"""Phase 0 measurements for IMPL_PLAN_ranking-openapi (read-only; never writes the DB).

Usage:
  python phase0_compare.py p1-4 --db <ranking.db> --out <dir>
  python phase0_compare.py tail --db <ranking.db> --out <logs dir>
  python phase0_compare.py p5   --db <ranking.db> --out <dir> [--rps 10]

The API key is read from MSU_OPEN_API_KEY (env) or the file named by
MSU_OPEN_API_ENV_FILE; its value is never printed or written.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import random
import sqlite3
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

import main as bot_main  # existing fetch helpers; main.py is not modified
from job_names import JOB_DISPLAY_BY_BASE, format_job_name, normalize_job_key

OPENAPI_BASE = "https://openapi.msu.io/v1rc1/characters/"
DEFAULT_ENV_FILE = Path.home() / ".lulumi-tools" / "raffle-api.env"


def load_api_key() -> str:
    key = os.environ.get("MSU_OPEN_API_KEY", "").strip()
    if key:
        return key
    path = Path(os.environ.get("MSU_OPEN_API_ENV_FILE", str(DEFAULT_ENV_FILE)))
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.startswith("MSU_OPEN_API_KEY="):
            return line.split("=", 1)[1].strip().strip("\"'")
    raise SystemExit("MSU_OPEN_API_KEY not found")


def open_ro(db: str) -> sqlite3.Connection:
    uri = "file:" + Path(db).resolve().as_posix() + "?mode=ro"
    return sqlite3.connect(uri, uri=True)


def openapi_get(session: requests.Session, key: str, asset_key: str):
    r = session.get(OPENAPI_BASE + asset_key, headers={"x-nxopen-api-key": key}, timeout=30)
    return r


MIN_LEVEL = 225
MAX_PAGE = 2000  # the ranking API cuts off at rank 20000 (page 2000), below Lv225


def find_boundary_page(session) -> tuple[int, int, list[dict]]:
    """Binary-search the first page whose rows include a Level < 225.

    Returns (boundary_page, request_count, probe_log). Pages before it are all
    Lv225+. Ranking is sorted by level desc, so "page has a row < 225" is monotone.
    """
    calls: list[dict] = []

    def has_below(pg: int) -> bool:
        code, entries, _ = bot_main._fetch_ranking_page(session, pg)
        time.sleep(0.5)
        if code != 200 or not entries:
            raise SystemExit(f"boundary probe page {pg} failed: http={code} entries={len(entries)}")
        mn = min(int(e["level"]) for e in entries)
        calls.append({"page": pg, "min_level": mn})
        return mn < MIN_LEVEL

    if not has_below(MAX_PAGE):
        raise SystemExit("page 2000 is still Lv225+; boundary not reachable")
    lo, hi = 1, MAX_PAGE  # invariant: hi has a row < 225
    while lo < hi:
        mid = (lo + hi) // 2
        if has_below(mid):
            hi = mid
        else:
            lo = mid + 1
    return lo, len(calls), calls


def tail_snapshot(args) -> dict:
    """Boundary search + day-1 snapshot of the 10 pages before it (read-only)."""
    rs = bot_main._make_session()
    conn = open_ro(args.db)
    known = {r[0] for r in conn.execute(
        "SELECT DISTINCT character_asset_key FROM ranking_snapshot WHERE character_asset_key<>''")}
    boundary, nreq, calls = find_boundary_page(rs)
    pages, rows, reqs = [], [], 0
    for pg in range(boundary - 10, boundary + 1):  # 10 pages before + boundary page
        code, entries, _ = bot_main._fetch_ranking_page(rs, pg)
        reqs += 1
        time.sleep(0.5)
        if code != 200 or not entries:
            raise SystemExit(f"tail page {pg} failed: http={code}")
        pages.append({"page": pg, "min_level": min(int(e["level"]) for e in entries), "entries": len(entries)})
        for e in entries:
            rows.append({"page": pg, "rank": e["rank"], "level": e["level"],
                         "characterName": e.get("characterName"),
                         "characterAssetKey": e.get("characterAssetKey")})
    before = [r for r in rows if r["page"] < boundary]
    unknown = [r for r in before if r["characterAssetKey"] not in known]
    below_in_boundary = [r for r in rows if r["page"] == boundary and int(r["level"]) < MIN_LEVEL]
    day = time.strftime("%Y-%m-%d")
    outp = Path(args.out) / f"phase0_tail_{day}.json"
    outp.parent.mkdir(parents=True, exist_ok=True)
    outp.write_text(json.dumps({"date": day, "boundary_page": boundary, "rows": rows},
                               ensure_ascii=False), encoding="utf-8")
    return {"boundary_page": boundary, "search_requests": nreq, "search_probes": calls,
            "pages": pages, "saved_to": str(outp),
            "pages_before_boundary_all_ge225": all(p["min_level"] >= MIN_LEVEL for p in pages if p["page"] < boundary),
            "boundary_page_has_below225": len(below_in_boundary),
            "tail10_rows": len(before), "tail10_unknown_assetkeys": len(unknown),
            "tail10_unknown_by_page": {str(p["page"]): sum(1 for r in unknown if r["page"] == p["page"]) for p in pages if p["page"] < boundary},
            "known_keys_in_db": len(known)}


def p1_to_p4(args) -> dict:
    key = load_api_key()
    rs = bot_main._make_session()
    os_ = requests.Session()
    conn = open_ro(args.db)
    known = {r[0] for r in conn.execute(
        "SELECT DISTINCT character_asset_key FROM ranking_snapshot WHERE character_asset_key<>''")}
    world_by_key = dict(conn.execute("SELECT character_asset_key, world_id FROM character_meta"))
    out: dict = {"known_keys_in_db": len(known)}

    boundary, _, _ = find_boundary_page(rs)
    last = boundary - 1  # last page that is entirely Lv225+
    out["last_page"] = last

    # --- sample 10 characters with distinct jobs from random pages ---
    rng = random.Random(20261130)
    cands = []
    for pg in rng.sample(range(1, last), 25):
        code, entries, _ = bot_main._fetch_ranking_page(rs, pg)
        time.sleep(0.5)
        if code == 200 and entries:
            cands.append(rng.choice(entries))
    chosen, seen_jobs = [], set()
    for e in cands:
        if e["jobCode"] not in seen_jobs and len(chosen) < 10:
            seen_jobs.add(e["jobCode"]); chosen.append(e)
    for e in cands:
        if len(chosen) < 10 and e not in chosen:
            chosen.append(e)

    p1, p2, p3 = [], [], []
    for e in chosen:
        ak = e["characterAssetKey"]
        r = openapi_get(os_, key, ak)
        time.sleep(0.2)
        row = {"assetKey": ak, "http": r.status_code}
        if r.status_code != 200:
            p1.append(row); continue
        ch = r.json()["data"]["character"]
        com = ch["common"]
        api_exp, oa_exp = int(e["exp"]), int(com["exp"])
        row.update(
            level_rank=e["level"], level_oa=com["level"],
            exp_delta=oa_exp - api_exp,
            job_rank=e["jobCode"], class_rank=e["classCode"],
            job_oa=[com["job"]["classCode"], com["job"]["className"], com["job"]["jobCode"], com["job"]["jobName"]],
            world_db=world_by_key.get(ak), world_oa=[com["world"]["code"], com["world"]["name"]],
        )
        p1.append(row)
        # P0-2
        url = ch["image"]["imageUrl"]
        ir = requests.get(url, timeout=30, stream=True)
        p2.append({"assetKey": ak, "status": ir.status_code, "content_type": ir.headers.get("Content-Type"),
                   "host": url.split("/")[2]})
        ir.close()
        # P0-3
        display_rank = format_job_name(e["jobCode"])
        base_oa = normalize_job_key(com["job"]["jobName"])
        p3.append({
            "assetKey": ak, "ranking_jobCode": e["jobCode"], "ranking_classCode": e["classCode"],
            "ranking_display": display_rank,
            "openapi": {"classCode": com["job"]["classCode"], "className": com["job"]["className"],
                        "jobCode": com["job"]["jobCode"], "jobName": com["job"]["jobName"]},
            "openapi_jobName_mapped_in_JOB_DISPLAY_BY_BASE": base_oa in JOB_DISPLAY_BY_BASE,
            "openapi_display_via_job_names": JOB_DISPLAY_BY_BASE.get(base_oa),
            "display_equal": JOB_DISPLAY_BY_BASE.get(base_oa) == display_rank,
        })
    out["p0_1"] = p1; out["p0_2"] = p2; out["p0_3"] = p3

    # --- P0-4: tail 10 pages ---
    p4 = []
    unknown_all = []
    for pg in range(last - 9, last + 1):
        code, entries, _ = bot_main._fetch_ranking_page(rs, pg)
        time.sleep(0.5)
        unk = [x["characterAssetKey"] for x in entries if x.get("characterAssetKey") not in known]
        p4.append({"page": pg, "pages_from_end": last - pg + 1, "http": code, "entries": len(entries),
                   "unknown": len(unk),
                   "ranks": [x["rank"] for x in entries]})
        unknown_all += unk
    out["p0_4"] = {"pages": p4, "unknown_total": len(unknown_all), "unknown_keys": unknown_all}
    return out


def p5(args) -> dict:
    key = load_api_key()
    if args.keys_file:
        keys = [l.strip() for l in Path(args.keys_file).read_text(encoding="utf-8").splitlines() if l.strip()]
    else:
        conn = open_ro(args.db)
        latest = conn.execute("SELECT MAX(snapshot_date) FROM ranking_snapshot").fetchone()[0]
        keys = [r[0] for r in conn.execute(
            "SELECT character_asset_key FROM ranking_snapshot WHERE snapshot_date=? AND character_asset_key<>''", (latest,))]
    if args.limit:
        keys = keys[: args.limit]
    outdir = Path(args.out); outdir.mkdir(parents=True, exist_ok=True)
    jsonl = open(outdir / "p5.jsonl", "w", encoding="utf-8")  # only the needed columns
    stop = threading.Event()
    lock = threading.Lock()
    stats = {"status": {}, "errors": 0, "first_429_index": None, "bytes": 0}
    lat: list[float] = []
    interval = 1.0 / args.rps
    t0 = time.monotonic()
    local = threading.local()

    def work(i_k):
        i, ak = i_k
        wait = t0 + i * interval - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        if stop.is_set():
            return
        s = getattr(local, "s", None) or requests.Session()
        local.s = s
        ts = time.monotonic()
        try:
            r = openapi_get(s, key, ak)
        except requests.RequestException:
            with lock: stats["errors"] += 1
            return
        dt = time.monotonic() - ts
        row = {"assetKey": ak, "http": r.status_code}
        if r.status_code == 200:
            try:
                com = r.json()["data"]["character"]["common"]
                row.update(level=com["level"], exp=com["exp"], world=com["world"]["name"],
                           className=com["job"]["className"], jobName=com["job"]["jobName"])
            except (ValueError, KeyError, TypeError):
                row["parse_error"] = True
        with lock:
            lat.append(dt)
            stats["bytes"] += len(r.content)
            stats["status"][r.status_code] = stats["status"].get(r.status_code, 0) + 1
            jsonl.write(json.dumps(row, ensure_ascii=False) + "\n")
            if r.status_code == 429:
                stats["first_429_index"] = stats["first_429_index"] if stats["first_429_index"] is not None else i
                stop.set()

    with ThreadPoolExecutor(max_workers=6) as ex:
        list(ex.map(work, enumerate(keys)))
    dur = time.monotonic() - t0
    jsonl.close()
    attempted = sum(stats["status"].values()) + stats["errors"]
    lat.sort()
    pct = lambda q: round(lat[min(len(lat) - 1, int(len(lat) * q))], 3) if lat else None
    return {"requested": len(keys), "attempted": attempted, "rps": args.rps,
            "duration_sec": round(dur, 1), "status": stats["status"],
            "n429": stats["status"].get(429, 0), "errors": stats["errors"],
            "first_429_index": stats["first_429_index"],
            "latency_p50": pct(0.50), "latency_p95": pct(0.95),
            "bytes": stats["bytes"], "quota_pct_of_50000": round(attempted / 50000 * 100, 2),
            "stopped_on_429": stop.is_set()}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["p1-4", "tail", "p5"])
    ap.add_argument("--db", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--rps", type=float, default=10.0)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--keys-file", default="")
    args = ap.parse_args()
    if args.rps > 10:
        raise SystemExit("rps must be <= 10")
    res = {"p1-4": p1_to_p4, "tail": tail_snapshot, "p5": p5}[args.cmd](args)
    outdir = Path(args.out); outdir.mkdir(parents=True, exist_ok=True)
    (outdir / f"{args.cmd}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(res, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
