# Home-PC daily SF/CUBE price fetch (ops)

The official history endpoint returns 403 to the VPS (LULU-153), so this PC fetches once a day and
ships only the increment. See `docs/IMPL_PLAN_SH47.md`.

Flow: `scripts/update.py --skip-cube` (SF fetch only; no CUBE requests, SH-76) -> `scripts/export_increment.py` (last 3 days, gzip JSONL)
-> `ssh` with a dedicated forced-command key -> VPS `scripts/ingest_increment.py` (`INSERT OR IGNORE`
only, 4h re-derived) -> the driver judges the one-line JSON result.

Nothing in this folder has been registered, installed or run against the network by the implementer.
Every step below is for the user.

> **WARNING: never run `scripts/gen_item_list.py` on this PC.** The 3 discovery-derived items
> (1004811 / 1053064 / 1152199) exist only in the VPS `sf_discovery_monitored_groups`, so regenerating here
> shrinks the item list from 38 to 31 and the fetch of those 3 silently stops. Use the committed snapshot of
> `data/sf_history_items.json` (plan section 1 "do not touch" also covers it).

## CUBE history is not fetched daily (SH-76)

The daily run passes `--skip-cube`, so it makes 0 CUBE requests (it used to make 152 per run). The CUBE
tab only uses the pre-revamp history already stored plus `/latest`. Existing CUBE rows are kept; the delivered
increment's CUBE rows fall to 0 once the 3-day window passes the last fetched day.

To restore (e.g. grade-less CUBE history is needed again): in `ops/sf_daily_fetch.py` remove `--skip-cube` from
`build_update_command` (revert the SH-76 commit). Days skipped are NOT filled by the 8-hour differential
window; backfill them with `scripts\cube_backfill.py` (post-revamp values are the rare-grade price).

## 0. One-time: build the local DB (real network, ~884 requests, <= 40 min)

```
cd server\sf-history
python scripts\backfill.py      --db data\sf_price_history.sqlite
python scripts\cube_backfill.py --db data\sf_price_history.sqlite
sqlite3 data\sf_price_history.sqlite "PRAGMA integrity_check;"
```

After the backfill, `test_build_item_list_derives_max_star_from_real_db` turns green (before the backfill it
fails with `assert None == 20`, which is normal). Conversely,
`test_build_item_list_leaves_the_existing_catalog_items_byte_identical` fails once the local DB exists, which is
also normal: its premise only holds while no local DB exists (a test-side issue; DECISION_LOG LULU-156, backlog
section 7). If any OTHER test fails, that is a real anomaly: report it.

This also fills the gap since 2026-11-18. Check the gap is gone (expect 0 rows):

```
sqlite3 data\sf_price_history.sqlite "SELECT price_at, COUNT(*) AS combos FROM sf_price_history_hourly WHERE price_at >= '2026-11-18T15:00:00Z' GROUP BY price_at HAVING combos <> 824;"
```

824 = 38 items x 22 upgrades - 12 combos (6 items with maxStar=20 x upgrade 20,21, which return zero rows with HTTP 200). Do not use 836.

## 1. One-time: dedicated transfer key (user only; never commit a private key)

1. On the PC: `ssh-keygen -t ed25519 -f %USERPROFILE%\.ssh\lulumi_sf_ingest -N ""`
   (the private key stays on the PC; do not paste it into chat, docs or logs).
2. On the VPS, put a forced-command wrapper `ingest_increment.sh` for `botuser` that (a) reads the gzip from stdin and runs the ingest, e.g. (adjust paths):
   ```
   #!/bin/sh
   exec /home/botuser/apps/lulumi-tools-sf-history/.venv/bin/python \
     /home/botuser/apps/lulumi-tools-sf-history/scripts/ingest_increment.py \
     --db /home/botuser/apps/lulumi-tools-sf-history/data/sf_price_history.sqlite
   ```
   The ingest ALWAYS snapshots the DB to `<db>.pre-ingest-<ts>` before inserting (default; only
   `--no-backup` disables it, so the wrapper cannot lose the safety net). It keeps the newest 1
   (`--backup-keep`); ~0.9 GiB of disk.
3. Add the PUBLIC key to `botuser`'s `authorized_keys` as one line with the restrictions:
   `command="/home/botuser/bin/ingest_increment.sh",restrict ssh-ed25519 AAAA... lulumi-sf-ingest`
4. Trust the host once: `ssh -i <key> botuser@163.44.118.206` (it will only run the forced command; the
   first call just records the host key). The driver uses `StrictHostKeyChecking=yes`.
5. Copy `scripts/ingest_increment.py` (and the modules it imports: `db.py`, `aggregate.py`,
   `cube_aggregate.py`, `schema.sql`; they already exist on the VPS) to the VPS deploy dir. No new listen port.

Set the key path for the scheduled task's user (persisted):

```
setx SF_DELIVER_SSH_KEY "%USERPROFILE%\.ssh\lulumi_sf_ingest"
```
(`SF_DELIVER_TARGET` defaults to `botuser@163.44.118.206`.)

## 2. Rehearse

```
cd server\sf-history
python ops\sf_daily_fetch.py --dry-run       # route/config only: no request, no export, no transfer
python ops\sf_daily_fetch.py --no-deliver    # fetch + export, nothing sent
```

First real delivery: the local DB has the 2026-11-18.. gap filled but the VPS does not, and the default
window is 3 days. Run it once by hand with a wider window so the VPS also gets the gap:

```
python ops\sf_daily_fetch.py --days 10
```
Re-sending is harmless: already-present rows are ignored (idempotent).

## 3. Register (once; needs no admin rights)

```
schtasks /create /tn LulumiSfDailyFetch /xml "C:\Users\pachi\Desktop\msu ranking\server\sf-history\ops\LulumiSfDailyFetch.xml"
Get-ScheduledTask -TaskName LulumiSfDailyFetch | Format-List State
Get-ScheduledTaskInfo -TaskName LulumiSfDailyFetch | Format-List NextRunTime,LastTaskResult
```
Expect `State : Ready` and `NextRunTime` = the next JST 17:00.

Do not add an `<?xml ... encoding="UTF-8"?>` declaration to the XML: Task Scheduler expects UTF-16 and
fails with "The task XML is malformed. (1,40)" (LULU-151).

Trigger: JST 17:00 daily from 2026-11-26 (the PC time zone must be JST). Requires: user logged on, PC awake
(WakeToRun).

## Check / run / remove

```
schtasks /query /tn LulumiSfDailyFetch /v /fo list
schtasks /run /tn LulumiSfDailyFetch
schtasks /delete /tn LulumiSfDailyFetch /f
```

## Logs and failure signal

- Log: `server/sf-history/logs/sf_daily_fetch_<yyyy-MM-dd>.log` (and `increment_<date>.jsonl.gz`)
- On failure: `%USERPROFILE%\Desktop\LULUMI_SF_FETCH_FAILED_<yyyy-MM-dd>.txt` (one-line reason + log path);
  removed by the next successful run of the same day.

## When it fails

1. Read the marker, then the log.
2. `update.py exit 2` (3 only if run without `--skip-cube`): the safety net fired (403 / 429 / budget). Nothing was sent. If the log shows a 403
   or a maintenance page, STOP and report (the plan's premise, that this PC is not blocked, would be broken).
   Otherwise tomorrow's window grows by itself; no gap results.
3. `ssh/ingest exit N` or `integrity=...`: if the VPS says integrity is not `ok`, restore
   `<db>.pre-ingest-<ts>` and `systemctl restart sf-history.service`.
4. A day the PC is off is simply a 1-day-later catch-up (windows grow). A PC off for more than ~150 days
   would exceed upstream retention.

## VPS-side recommendation (user's call; not done)

`sf-history-update.timer` fails every 4 hours under the 403 and keeps `systemctl --failed` dirty. The plan
recommends stopping it (`systemctl disable --now sf-history-update.timer`; `enable --now` restores it).

---

# Discovery roster (new equipment) -- manual, from the PC (IMPL_PLAN_SH49)

msu.io's group / item listings return 403 to the VPS, so the VPS discovery scan reads them from a
roster file. When new equipment has been added, run ONE command on this PC; the VPS then starts
tracking the new item's price formation. The PC does not need to stay on.

```
PC: ops\fetch_discovery_roster.py  -> data\discovery_roster.json -> ssh (roster-only key, forced command)
VPS: scripts/ingest_roster.py (validates with scan_discovery.load_roster, atomic replace)
VPS timer: scan_discovery.py --roster data/discovery_roster.json  (Open API only)
```

The roster is all-or-nothing: if any group's item listing fails, nothing is saved or sent (exit 2) and the
previous roster stays. No API key is needed on the PC. About 85 requests.

## R1. One-time: roster-only key (user only; never commit a private key)

This key is separate from the price key (`SF_DELIVER_SSH_KEY`); do not reuse it.

1. PC: `ssh-keygen -t ed25519 -f %USERPROFILE%\.ssh\lulumi_sf_roster -N ""`
2. VPS wrapper `/home/botuser/bin/ingest_roster.sh` (chmod 755, owner botuser):
   ```
   #!/bin/sh
   exec /home/botuser/apps/lulumi-tools-sf-history/.venv/bin/python \
     /home/botuser/apps/lulumi-tools-sf-history/scripts/ingest_roster.py \
     --out /home/botuser/apps/lulumi-tools-sf-history/data/discovery_roster.json
   ```
3. Add the PUBLIC key to `botuser`'s `authorized_keys` as one line:
   `command="/home/botuser/bin/ingest_roster.sh",restrict ssh-ed25519 AAAA... lulumi-sf-roster`
4. Trust the host once: `ssh -i %USERPROFILE%\.ssh\lulumi_sf_roster botuser@163.44.118.206`
5. Copy `scripts/ingest_roster.py` and the new `scripts/scan_discovery.py` to the VPS deploy dir.
6. PC: `setx SF_ROSTER_SSH_KEY "%USERPROFILE%\.ssh\lulumi_sf_roster"` (`SF_ROSTER_TARGET` defaults to
   `botuser@163.44.118.206`). Open a new terminal afterwards.

## R2. Run by hand when equipment is added

```
cd server\sf-history
python ops\fetch_discovery_roster.py --dry-run      # route/config only
python ops\fetch_discovery_roster.py --no-deliver   # fetch + save only
ops\fetch_discovery_roster.bat                      # fetch + save + send (double-click works; the window stays open)
```

The screen shows group / item counts and the diff against the previous roster (`+ item added`,
`- item gone`, or "first run") BEFORE the file is replaced. Exit codes: 0 ok / 2 fetch failed (nothing
saved) / 3 saved but NOT sent (key not set) / 4 send failed. If msu.io answers 403/429 to the PC, stop
and report; do not work around it.

## R3. Make the VPS scan use the roster, then scan right away

1. Replace the scan service / timer with the `--roster` versions (`deploy/sf-history-discovery-scan.*.example`),
   `systemctl daemon-reload`. The scan frequency is your decision (example: every 4 hours).
2. Run one scan now without printing the API key (systemd reads the EnvironmentFile; the value never
   appears on screen or in shell history):
   ```
   sudo systemd-run --wait --pipe --collect --uid=botuser --gid=botuser \
     -p EnvironmentFile=/etc/lulumi-tools/sf-history.env \
     -p WorkingDirectory=/home/botuser/apps/lulumi-tools-sf-history \
     -p NoNewPrivileges=true -p PrivateTmp=true \
     /home/botuser/apps/lulumi-tools-sf-history/.venv/bin/python scripts/scan_discovery.py --roster data/discovery_roster.json
   ```
   Or, once the service is updated: `sudo systemctl start sf-history-discovery-scan.service`.

## R4. Check

Expect exit status 0 and on stderr `roster fetchedAt=...` plus `groups=N items=M failed=0 ... x429=0`. Then:

```
sqlite3 /home/botuser/apps/lulumi-tools-sf-history/data/sf_price_history.sqlite \
 "SELECT id,run_at,groups_total,items_total,items_failed,monitored_groups FROM sf_discovery_scan_runs ORDER BY id DESC LIMIT 2;
  SELECT representative_item_id,item_name,equip_part_type,steps_consistent,is_active,first_seen_at,last_scan_at
    FROM sf_discovery_monitored_groups WHERE is_active=1 ORDER BY first_seen_at DESC;"
```

The new equipment's group should be `is_active=1` with a fresh `first_seen_at`. A rejected roster leaves
the old file and the DB untouched (the receiver exits 2 with `ingest_roster: rejected`).

Rollback: remove `--roster` from the service (back to the old behaviour, 403). Deleting the roster file and
the roster key affects neither prices nor the 5-minute poll.
