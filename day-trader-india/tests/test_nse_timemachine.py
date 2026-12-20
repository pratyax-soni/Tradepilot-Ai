import csv
import datetime
import json
import os
import random
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO

from _load import load

tm = load("nse-timemachine", "timemachine")
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
NOW = "2026-11-21 10:00"


def weekdays(count, last=datetime.date(2026, 11, 20)):
    out, day = [], last
    while len(out) < count:
        if day.weekday() < 5:
            out.append(day)
        day -= datetime.timedelta(days=1)
    return sorted(out)


def write_csv(path, days=30, bars=75, seed=3, epoch=True):
    rng = random.Random(seed)
    price = 1500.0
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(["time", "open", "high", "low", "close", "Volume"])
        for day in weekdays(days):
            start = datetime.datetime.combine(day, datetime.time(9, 15), IST)
            for i in range(bars):
                t = start + datetime.timedelta(minutes=5 * i)
                o = price
                c = o * (1 + rng.gauss(0, 0.001))
                w.writerow([int(t.timestamp()) if epoch else t.isoformat(), round(o, 2), round(max(o, c) * 1.0005, 2),
                            round(min(o, c) * .9995, 2), round(c, 2), 1000])
                price = c


def plan(sym="RELIANCE", **changes):
    raw = {"symbol": sym, "date": "2026-11-20", "entry_time": "10:15 AM", "entry": 1500, "stop": 1490, "target": 1520}
    raw.update(changes)
    return tm.normalize_plan(raw)


class NseTimeMachine(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.csv = os.path.join(self.tmp.name, "bars.csv")
        write_csv(self.csv)
        self.now = tm.parse_now(NOW)

    def tearDown(self):
        self.tmp.cleanup()

    def doc(self, p=None, path=None, replays=500):
        p = p or plan()
        e = dict(tm.time_machine(tm.read_csv(path or self.csv), p, self.now, replays=replays, source="csv"))
        return e

    def test_session_shape(self):
        self.assertEqual((tm.SESSION_BARS, tm.OPEN_MIN, tm.CLOSE_MIN), (75, 555, 930))

    def test_ist_conversion(self):
        self.assertEqual(tm.to_ist(datetime.datetime(2026, 11, 20, 3, 45)), datetime.datetime(2026, 11, 20, 9, 15))
        self.assertEqual(tm.parse_now("2026-11-20 09:15"), datetime.datetime(2026, 11, 20, 3, 45))

    def test_symbols(self):
        for raw, expected in (("NIFTY", "^NSEI"), ("banknifty", "^NSEBANK"), ("RELIANCE", "RELIANCE.NS"),
                              ("M&M", "M&M.NS"), ("BAJAJ-AUTO", "BAJAJ-AUTO.NS"), ("TCS.BO", "TCS.BO")):
            self.assertEqual(tm.yahoo_symbol(raw), expected)
        self.assertIn("%5ENSEI", tm.chart_url("NIFTY"))
        self.assertIn("M%26M.NS", tm.chart_url("M&M"))

    def test_session_edges(self):
        day = datetime.datetime(2026, 11, 20, 9, 10, tzinfo=IST)
        stamps = [int((day + datetime.timedelta(minutes=m)).timestamp()) for m in (0, 5, 370, 375, 380)]
        n = len(stamps)
        result = {"meta": {}, "timestamp": stamps, "indicators": {"quote": [
            {"open": [1] * n, "high": [1] * n, "low": [1] * n, "close": [1] * n, "volume": [1] * n}]}}
        _, bars, dropped = tm.parse_bars(result, datetime.datetime(2026, 11, 21))
        self.assertEqual([b["start"] for b in bars], ["09:15", "15:20", "15:25"])
        self.assertEqual(dropped["outside_hours"], 2)

    def test_csv_epoch_and_iso_match(self):
        other = os.path.join(self.tmp.name, "iso.csv")
        write_csv(other, epoch=False)
        a, b = self.doc(), self.doc(path=other)
        self.assertEqual(a["mc"]["p_target"], b["mc"]["p_target"])
        self.assertEqual(a["mc"]["pool_sessions"], 29)

    def test_same_seed_repeats(self):
        self.assertEqual(self.doc()["mc"]["avg_R"], self.doc()["mc"]["avg_R"])

    def test_probabilities_add_up(self):
        m = self.doc()["mc"]
        self.assertAlmostEqual(m["p_target"] + m["p_stop"] + m["p_neither"], 1, places=3)

    def test_plan_day_not_in_pool(self):
        changed = os.path.join(self.tmp.name, "changed.csv")
        with open(self.csv, encoding="utf-8") as src, open(changed, "w", encoding="utf-8", newline="") as out:
            rows = list(csv.reader(src))
            cut = datetime.datetime(2026, 11, 20, 10, 15, tzinfo=IST).timestamp()
            for row in rows[1:]:
                if float(row[0]) >= cut:
                    row[1:5] = ["9999", "9999", "9999", "9999"]
            csv.writer(out).writerows(rows)
        self.assertEqual(self.doc()["mc"]["p_target"], self.doc(path=changed)["mc"]["p_target"])

    def test_index_warns_about_options(self):
        doc = self.doc(plan("NIFTY"))
        self.assertTrue(any("not an option premium" in w for w in doc["warnings"]))

    def test_refusals(self):
        short = os.path.join(self.tmp.name, "short.csv")
        write_csv(short, days=10)
        with self.assertRaises(tm.TMError):
            self.doc(path=short)
        partial = os.path.join(self.tmp.name, "partial.csv")
        write_csv(partial, bars=70)
        with self.assertRaises(tm.TMError):
            self.doc(path=partial)
        for bad in ({"entry_time": "9:15 AM"}, {"entry_time": "3:30 PM"}, {"entry_time": "10:17 AM"}, {"stop": 1510}):
            with self.assertRaises(tm.TMError):
                plan(**bad)
        missing = os.path.join(self.tmp.name, "missing.csv")
        with open(missing, "w", encoding="utf-8") as f:
            f.write("time,open\n1,2\n")
        with self.assertRaises(tm.TMError):
            tm.read_csv(missing)

    def test_yahoo_stock_session_ends_at_315(self):
        trimmed = os.path.join(self.tmp.name, "trimmed.csv")
        write_csv(trimmed, bars=72)
        chart = tm.read_csv(trimmed)
        doc = tm.time_machine(chart, plan(), self.now, replays=200, source="offline")
        self.assertEqual(doc["mc"]["until"], "15:15")
        self.assertEqual(doc["mc"]["pool_sessions"], 29)
        self.assertTrue(any("3:15 PM" in w for w in doc["warnings"]))
        with self.assertRaises(tm.TMError):
            tm.time_machine(chart, plan(), self.now, replays=200, until="15:25", source="offline")
        with self.assertRaises(tm.TMError):
            tm.time_machine(chart, plan(), self.now, replays=200, source="tradingview-csv")

    def test_cli_runs_without_network(self):
        out = StringIO()
        with redirect_stdout(out):
            code = tm.main(["run", "--symbol", "RELIANCE", "--date", "2026-11-20", "--entry", "1500", "--stop", "1490",
                            "--target", "1520", "--entry-time", "10:15 AM", "--csv", self.csv, "--replays", "200",
                            "--now", NOW, "--json"])
        self.assertEqual(code, 0)
        self.assertEqual(json.loads(out.getvalue())["source"], "tradingview-csv")


if __name__ == "__main__":
    unittest.main()
