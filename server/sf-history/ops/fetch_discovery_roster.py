"""PC-side manual roster fetch for the discovery scan (IMPL_PLAN_SH49).

msu.io's group / item listings answer 403 to the VPS, so the VPS scan
(`scripts/scan_discovery.py --roster ...`) reads them from a roster file this
script builds on the home PC. Run it by hand when a piece of equipment has been
added (double-click `fetch_discovery_roster.bat`).

    fetch_all_groups + fetch_group_items (imported from scan_discovery, NOT
    reimplemented; ~85 requests, no API key) -> data/discovery_roster.json
    (atomic replace; the diff against the previous roster is printed first)
    -> ssh (forced command on the VPS) -> done.

All-or-nothing: if ANY group's item listing fails, no roster is written or
sent and the exit code is non-zero. (An incomplete roster would make every
VPS scan deactivate the missing groups -- `deactivate_discovery_groups_not_in`.)

Usage:  python ops/fetch_discovery_roster.py [--dry-run] [--no-deliver]
  --dry-run     : show route and config only. Nothing is fetched or sent.
  --no-deliver  : fetch + save only.

Delivery config (environment variables; never put key material in this repo):
  SF_ROSTER_SSH_KEY   path to the roster-only private key file (NOT the price key)
  SF_ROSTER_TARGET    user@host (default: same as ops/sf_daily_fetch.py)
This script does not read any API key and writes no failure marker (that marker
is the price relay's signal).
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

OPS_DIR = Path(__file__).resolve().parent
SF_DIR = OPS_DIR.parent
sys.path.insert(0, str(SF_DIR))
sys.path.insert(0, str(SF_DIR / "scripts"))
sys.path.insert(0, str(OPS_DIR))

import fetcher as fetcher_mod  # noqa: E402
import scan_discovery  # noqa: E402
from sf_daily_fetch import DEFAULT_TARGET, build_ssh_command  # noqa: E402  (reuse, unchanged)

DEFAULT_ROSTER_PATH = SF_DIR / "data" / "discovery_roster.json"
MAX_REQUESTS = 200
DELIVER_TIMEOUT_SEC = 120

EXIT_FETCH_FAILED = 2
EXIT_NOT_DELIVERED = 3
EXIT_DELIVER_FAILED = 4


class RosterFetchError(Exception):
    pass


def say(msg: str = "") -> None:
    print(msg, flush=True)


def collect_roster(ftr: fetcher_mod.Fetcher, *, fetched_at: str) -> dict[str, Any]:
    """Steps 1-2 of the scan, exactly as scan_discovery does them. Raises
    RosterFetchError unless EVERY group's item listing came back."""
    try:
        groups = scan_discovery.fetch_all_groups(ftr)
    except Exception as exc:  # network / HTTP / JSON -- all mean "no roster"
        raise RosterFetchError(f"グループ一覧の取得に失敗: {type(exc).__name__}: {exc}") from exc
    if not groups:
        raise RosterFetchError("グループ一覧が空でした")
    members_by_index: list[list[dict[str, Any]]] = []
    failed: list[Any] = []
    for group in groups:
        members = scan_discovery.fetch_group_items(ftr, group)
        if members is None:
            failed.append(group.get("group"))
            continue
        members_by_index.append(members)
    if failed:
        raise RosterFetchError(f"{len(failed)} グループの装備一覧が取得できませんでした: {failed[:5]}")
    return scan_discovery.build_roster(groups, members_by_index, fetched_at=fetched_at)


def _group_key(g: dict[str, Any]) -> tuple[Any, Any, Any]:
    m = g.get("group") or {}
    return (m.get("equipLevelType"), m.get("equipType"), m.get("equipPartType"))


def _items(roster: dict[str, Any]) -> dict[int, tuple[str | None, tuple]]:
    out: dict[int, tuple[str | None, tuple]] = {}
    for g in roster["groups"]:
        for m in g["members"]:
            out[int(m["itemId"])] = (m.get("itemName"), _group_key(g))
    return out


def diff_rosters(old: dict[str, Any] | None, new: dict[str, Any]) -> list[str]:
    """Human-readable diff lines. `old=None` -> first run."""
    if old is None:
        return ["初回(前回の名簿なし)"]
    lines: list[str] = []
    old_g = {_group_key(g) for g in old["groups"]}
    new_g = {_group_key(g) for g in new["groups"]}
    old_i, new_i = _items(old), _items(new)
    for k in sorted(new_g - old_g, key=str):
        lines.append(f"+ グループ追加: {k}")
    for k in sorted(old_g - new_g, key=str):
        lines.append(f"- グループ消滅: {k}")
    for i in sorted(set(new_i) - set(old_i)):
        lines.append(f"+ 装備追加: itemId={i} {new_i[i][0]}  {new_i[i][1]}")
    for i in sorted(set(old_i) - set(new_i)):
        lines.append(f"- 装備消滅: itemId={i} {old_i[i][0]}  {old_i[i][1]}")
    if not lines:
        lines.append("差分なし(前回と同じ)")
    return lines


def write_atomic(path: Path, roster: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(roster, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, path)


def deliver(path: Path, key: str, target: str) -> subprocess.CompletedProcess:
    with open(path, "rb") as fh:
        return subprocess.run(
            build_ssh_command(key, target), stdin=fh, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            timeout=DELIVER_TIMEOUT_SEC, text=True, encoding="utf-8", errors="replace",
        )


def run(args: argparse.Namespace, *, session: Any = None) -> int:
    out_path = Path(args.out)
    key = os.environ.get("SF_ROSTER_SSH_KEY", "")
    target = os.environ.get("SF_ROSTER_TARGET", DEFAULT_TARGET)
    do_deliver = not args.no_deliver
    key_ok = bool(key) and Path(key).is_file()

    say(f"出力先: {out_path}")
    say(f"送信: {'する' if do_deliver else 'しない(--no-deliver)'} target={target} 鍵設定={'あり' if key_ok else 'なし'}")
    if args.dry_run:
        say("[dry-run] グループ一覧(POST 1回前後) + 各グループの装備一覧(GET 約84回) を取得する予定")
        if do_deliver:
            say("[dry-run] would: " + " ".join(build_ssh_command(key or "<SF_ROSTER_SSH_KEY>", target)) + f" < {out_path}")
        say("[dry-run] 何も取得・保存・送信していません")
        return 0

    kwargs: dict[str, Any] = {"min_interval_sec": scan_discovery.SCAN_MIN_INTERVAL_SEC, "max_requests": MAX_REQUESTS}
    if session is not None:
        kwargs["session"] = session
    ftr = fetcher_mod.Fetcher(**kwargs)
    fetched_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    try:
        roster = collect_roster(ftr, fetched_at=fetched_at)
    except (
        RosterFetchError,
        fetcher_mod.RequestBudgetExceededError,
        fetcher_mod.ConsecutiveTooManyRequestsError,
        fetcher_mod.TotalTooManyRequestsExceededError,
    ) as exc:
        say(f"失敗: {exc}")
        say("名簿は作成・送信していません(前回の名簿ファイルもそのままです)。")
        return EXIT_FETCH_FAILED
    say(f"取得 OK: グループ={roster['groupCount']} 装備={roster['itemCount']} リクエスト={ftr.total_requests} 429={ftr.total_429}")

    old: dict[str, Any] | None = None
    if out_path.is_file():
        try:
            old = scan_discovery.load_roster(out_path)
        except scan_discovery.RosterError as exc:
            say(f"(前回の名簿が読めないため初回扱い: {exc})")
    say("--- 前回との差分 ---")
    for line in diff_rosters(old, roster):
        say(line)
    say("--------------------")

    write_atomic(out_path, roster)
    say(f"保存しました: {out_path}")

    if not do_deliver:
        return 0
    if not key_ok:
        say("送信していません: 環境変数 SF_ROSTER_SSH_KEY が未設定、またはファイルがありません。")
        return EXIT_NOT_DELIVERED
    try:
        proc = deliver(out_path, key, target)
    except (OSError, subprocess.TimeoutExpired) as exc:
        say(f"送信に失敗: {type(exc).__name__}: {exc}")
        return EXIT_DELIVER_FAILED
    for stream in (proc.stdout, proc.stderr):
        for line in (stream or "").splitlines():
            say(f"  | {line}")
    if proc.returncode != 0:
        say(f"送信に失敗: ssh 終了コード {proc.returncode}")
        return EXIT_DELIVER_FAILED
    say("送信しました。")
    return 0


def main(argv: list[str] | None = None, *, session: Any = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")  # type: ignore[union-attr]
        except (AttributeError, ValueError):
            pass
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--no-deliver", action="store_true")
    parser.add_argument("--out", type=Path, default=DEFAULT_ROSTER_PATH, help=argparse.SUPPRESS)
    return run(parser.parse_args(argv), session=session)


if __name__ == "__main__":
    raise SystemExit(main())
