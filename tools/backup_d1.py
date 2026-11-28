"""Backup of the portal's D1 database (people, numbers, events, change log ...) to local files.

Meant to run once a day (Windows Task Scheduler, cron, ...). Each run saves every table as one
gzipped JSON file in backups/ and then keeps only:
  - the newest backup of this week and of last week,
  - and one per week for the three weeks before that, so the oldest kept copy is about a month old.
Everything else is deleted. A failed run writes backups/last-error.txt.

Needs three one-line files in the repository root (all git-ignored, never printed):
  .cloudflare-token     a Cloudflare API token with the "D1: Read" permission
  .cloudflare-account   your Cloudflare account id
  .d1-database          the D1 database id (dash.cloudflare.com -> Storage & databases -> D1)

Restore: each file holds {"table": [rows...]}; rows can be inserted back with the D1 query API or wrangler.
Run by hand:  python tools/backup_d1.py
"""
import datetime
import gzip
import json
import pathlib
import sys
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
TABLES = ["people", "events", "counts", "rsvp", "settings", "audit"]
OUT = ROOT / "backups"


def query(sql):
    token = (ROOT / ".cloudflare-token").read_text(encoding="utf-8").strip()
    account = (ROOT / ".cloudflare-account").read_text(encoding="utf-8").strip()
    database = (ROOT / ".d1-database").read_text(encoding="utf-8").strip()
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/d1/database/{database}/query"
    request = urllib.request.Request(url, data=json.dumps({"sql": sql}).encode(), method="POST",
                                     headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=60) as response:
        data = json.load(response)
    if not data.get("success"):
        raise RuntimeError("D1 query failed: " + json.dumps(data.get("errors")))
    return data["result"][0]["results"]


def backup():
    OUT.mkdir(exist_ok=True)
    now = datetime.datetime.now()
    dump = {"made_at": now.isoformat(timespec="seconds")}
    for table in TABLES:
        dump[table] = query(f"SELECT * FROM {table}")
    path = OUT / f"promo-{now:%Y-%m-%d_%H%M}.json.gz"
    with gzip.open(path, "wt", encoding="utf-8") as f:
        json.dump(dump, f, ensure_ascii=False)
    return path, {t: len(dump[t]) for t in TABLES}


def prune(today=None):
    """Keep the newest backup of each of the last five weeks: this week, last week ... and four weeks ago,
    which is the month-old copy (the weeks in between are needed so a copy can age into "a month old")."""
    today = today or datetime.date.today()
    files = sorted(OUT.glob("promo-*.json.gz"))
    def day(p):
        return datetime.datetime.strptime(p.name[6:16], "%Y-%m-%d").date()
    keep = set()
    for back in range(5):
        week = (today - datetime.timedelta(days=7 * back)).isocalendar()[:2]
        in_week = [p for p in files if day(p).isocalendar()[:2] == week]
        if in_week:
            keep.add(in_week[-1])
    for p in files:
        if p not in keep:
            p.unlink()
    return sorted(p.name for p in keep)


if __name__ == "__main__":
    try:
        path, counts = backup()
        kept = prune()
    except Exception as exc:  # a scheduled run leaves the reason in backups/last-error.txt
        OUT.mkdir(exist_ok=True)
        (OUT / "last-error.txt").write_text(f"{datetime.datetime.now():%Y-%m-%d %H:%M} {exc}\n", encoding="utf-8")
        print("Backup failed:", exc)
        sys.exit(1)
    (OUT / "last-error.txt").unlink(missing_ok=True)
    print("Saved", path.name, counts)
    print("Kept:", ", ".join(kept))
