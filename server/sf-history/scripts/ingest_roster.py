"""SH49: VPS-side receiver of the discovery roster (see ops/fetch_discovery_roster.py).

Reads the roster JSON from ``--file`` or stdin, validates it with
``scan_discovery.load_roster`` (the ONE validator; no rule is duplicated here) and
only then atomically replaces ``--out`` (default data/discovery_roster.json).
Bad / empty input: exit 2 and the existing roster file is left untouched.
Does not touch the DB; needs no API key.

stdout carries exactly ONE JSON line; logs go to stderr:
    {"groupCount":N,"itemCount":M,"fetchedAt":"..."}

Usage:
    python scripts/ingest_roster.py < discovery_roster.json
    python scripts/ingest_roster.py --file x.json --out data/discovery_roster.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import scan_discovery  # noqa: E402

DEFAULT_OUT = Path(__file__).resolve().parent.parent / "data" / "discovery_roster.json"
MAX_BYTES = 32 * 1024 * 1024


def ingest(raw: bytes, out: Path) -> dict:
    if not raw.strip():
        raise scan_discovery.RosterError("empty input")
    if len(raw) > MAX_BYTES:
        raise scan_discovery.RosterError(f"input too large ({len(raw)} bytes)")
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".incoming")
    try:
        tmp.write_bytes(raw)
        roster = scan_discovery.load_roster(tmp)
        os.replace(tmp, out)
    finally:
        if tmp.exists():
            tmp.unlink()
    return {"groupCount": roster["groupCount"], "itemCount": roster["itemCount"], "fetchedAt": roster["fetchedAt"]}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--file", type=Path, default=None)
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args(argv)
    raw = args.file.read_bytes() if args.file else sys.stdin.buffer.read(MAX_BYTES + 1)
    try:
        summary = ingest(raw, args.out)
    except (scan_discovery.RosterError, OSError) as exc:
        print(f"ingest_roster: rejected: {exc}. Existing roster left untouched.", file=sys.stderr)
        return 2
    print(f"ingest_roster: stored {args.out}", file=sys.stderr)
    print(json.dumps(summary, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
