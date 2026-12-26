#!/usr/bin/env python3
"""Copies the market data the options signal bot collected into tradepilot/data. Standard library only.

    py -3 tradepilot/tools/import_signalbot.py "E:/path/to/claude bot" [RECORDING.db]

It opens the bot's databases read-only and reads market data tables only (no settings, keys or chat IDs):
  data/history.db    1-minute index candles  -> data/<INDEX>_5m.csv (5-minute bars, volume left blank)
  data/signalbot.db  option chain snapshots  -> data/options/<INDEX>_chain.csv
RECORDING.db is a newer copy of signalbot.db, such as the one kept in the bot's Docker volume.
"""
import csv
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data"
IST = timezone(timedelta(hours=5, minutes=30))
INDICES = ("NIFTY", "BANKNIFTY", "SENSEX")
CHAIN = ("SnapshotTimestamp", "ExpiryDate", "StrikePrice", "UnderlyingLtp", "CELtp", "CEOpenInterest", "CEVolume", "CEIv",
         "PELtp", "PEOpenInterest", "PEVolume", "PEIv")


def open_ro(path):
    if not path.is_file():
        raise SystemExit("Not found: %s" % path)
    wal = Path(str(path) + "-wal")
    if wal.exists() and wal.stat().st_size:
        raise SystemExit("%s is in use. Stop the bot first." % path.name)
    # immutable: SQLite would otherwise leave -wal and -shm files beside the bot's database.
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)


def five_minute(rows):
    """1-minute rows (IST start time, o, h, l, c), in order, to 5-minute bars. Missing minutes are not filled."""
    bars = []
    for at, o, h, l, c in rows:
        t = int(datetime.fromisoformat(at).replace(tzinfo=IST).timestamp())
        t -= t % 300
        if bars and bars[-1][0] == t:
            b = bars[-1]
            b[2], b[3], b[4] = max(b[2], h), min(b[3], l), c
        else:
            bars.append([t, o, h, l, c])
    return bars


def main(bot, recording=None):
    history = open_ro(bot / "data" / "history.db")
    (OUT / "options").mkdir(parents=True, exist_ok=True)
    for name in INDICES:
        bars = five_minute(history.execute("SELECT AtIst, Open, High, Low, Close FROM Candle WHERE Symbol=? ORDER BY AtIst", (name,)))
        with open(OUT / ("%s_5m.csv" % name), "w", newline="", encoding="utf-8") as fh:
            fh.write("time,open,high,low,close,volume\n")
            # An index has no traded volume: blank means unknown, never zero.
            fh.writelines("%d,%.2f,%.2f,%.2f,%.2f,\n" % tuple(b) for b in bars)
        print("%s: %d five-minute bars" % (name, len(bars)))
    history.close()
    live = open_ro(recording or bot / "data" / "signalbot.db")
    for name in INDICES:
        rows = live.execute("SELECT %s FROM OptionChainSnapshot WHERE UnderlyingSymbol=? ORDER BY SnapshotTimestamp, StrikePrice"
                            % ", ".join(CHAIN), (name,)).fetchall()
        with open(OUT / "options" / ("%s_chain.csv" % name), "w", newline="", encoding="utf-8") as fh:
            out = csv.writer(fh)
            out.writerow(("time_utc",) + CHAIN[1:])
            out.writerows(rows)
        print("%s options: %d rows, %d day(s)" % (name, len(rows), len({r[0][:10] for r in rows})))
    live.close()


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        raise SystemExit(__doc__)
    main(*map(Path, sys.argv[1:]))
