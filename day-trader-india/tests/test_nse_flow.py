import datetime
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO

from _load import load

scan = load("nse-scanner", "scan")
entry = load("nse-entry", "entry")
planner = load("nse-exit", "exit")
tm = load("nse-timemachine", "timemachine")
IST = datetime.timezone(datetime.timedelta(hours=5, minutes=30))
DAY = datetime.date(2026, 11, 20)


def weekdays(count, last=DAY):
    out, day = [], last
    while len(out) < count:
        if day.weekday() < 5 and day.isoformat() not in entry.NSE_HOLIDAYS:
            out.append(day)
        day -= datetime.timedelta(days=1)
    return sorted(out)


def chart(sym="RELIANCE.NS", days=(DAY,), bars=75):
    closes = [101, 101, 101, 101.5, 101.7, 101.6, 103] + [103 + i * .01 for i in range(68)]
    t, o, h, l, c, v = [], [], [], [], [], []
    for day in days:
        start = datetime.datetime.combine(day, datetime.time(9, 15), IST)
        for i in range(bars):
            t.append(int((start + datetime.timedelta(minutes=5 * i)).timestamp()))
            o.append(closes[i])
            h.append(102 if i < 3 else closes[i] + .1)
            l.append(100 if i < 3 else closes[i] - .1)
            c.append(closes[i])
            v.append(1000)
    return {"chart": {"result": [{"meta": {"symbol": sym, "regularMarketTime": t[-1] + 300, "dataGranularity": "5m",
                                           "regularMarketPrice": c[-1], "regularMarketVolume": 500000},
                                  "timestamp": t, "indicators": {"quote": [{"open": o, "high": h, "low": l, "close": c, "volume": v}]}}]}}


def utc(hhmm, day=DAY):
    hour, minute = map(int, hhmm.split(":"))
    return datetime.datetime(day.year, day.month, day.day, hour, minute) - datetime.timedelta(hours=5, minutes=30)


class Calendar(unittest.TestCase):
    def test_all_tools_share_holidays(self):
        self.assertEqual(scan.NSE_HOLIDAYS, entry.NSE_HOLIDAYS)
        self.assertEqual(scan.NSE_HOLIDAYS, planner.NSE_HOLIDAYS)
        self.assertIn("2026-11-24", scan.NSE_HOLIDAYS)

    def test_session_hours(self):
        for module in (scan, entry, planner):
            self.assertEqual(module.session(DAY), (datetime.time(9, 15), datetime.time(15, 30)))
            self.assertIsNone(module.session(datetime.date(2026, 11, 24)))
            self.assertIsNone(module.session(datetime.date(2026, 11, 21)))

    def test_ist_conversion(self):
        for module in (scan, entry, planner):
            self.assertEqual(module.to_ist(datetime.datetime(2026, 11, 20, 3, 45)), datetime.datetime(2026, 11, 20, 9, 15))
            self.assertEqual(module.parse_now("2026-11-20 09:15"), datetime.datetime(2026, 11, 20, 3, 45))


class Scanner(unittest.TestCase):
    def test_symbols(self):
        self.assertEqual(scan.to_yahoo("NIFTY"), "^NSEI")
        self.assertEqual(scan.from_yahoo("^NSEBANK"), "BANKNIFTY")
        self.assertEqual(scan.from_yahoo("BAJAJ-AUTO.NS"), "BAJAJ-AUTO")
        self.assertIn("M%26M.NS", scan.spark_path(["M&M"], "5d", "1d"))
        self.assertIn("%5ENSEI", scan.chart_path("NIFTY", "1d", "5m"))

    def test_universe_keeps_eq(self):
        text = "Company Name,Industry,Symbol,Series,ISIN Code\nA Ltd.,X,M&M,EQ,I1\nB Ltd.,X,BAJAJ-AUTO,EQ,I2\nC Ltd.,X,BADCO,BE,I3\n"
        kept, counts = scan.build_universe(text)
        self.assertEqual([k for k, _ in kept], ["BAJAJ-AUTO", "M&M"])
        self.assertEqual(counts["not EQ series"], 1)
        with self.assertRaises(scan.ScanError):
            scan.build_universe("<html>nope</html>")

    def test_orb_hit_at_0950(self):
        series = scan.parse_chart(chart(), "RELIANCE")
        cutoff = datetime.datetime(2026, 11, 20, 10, 15)
        hits, counts, _ = scan.scan_orb({"RELIANCE": series}, ["RELIANCE"], DAY, cutoff, 15)
        self.assertEqual(counts["scanned"], 1)
        self.assertEqual((hits[0]["at"], hits[0]["price"], hits[0]["or_high"]), ("9:50 AM", 103, 102))

    def test_orb_does_not_see_future_bar(self):
        series = scan.parse_chart(chart(), "RELIANCE")
        hits, _, _ = scan.scan_orb({"RELIANCE": series}, ["RELIANCE"], DAY, datetime.datetime(2026, 11, 20, 9, 49), 15)
        self.assertEqual(hits, [])

    def test_late_empty_yahoo_bars_stay_usable(self):
        series = scan.parse_chart(chart(bars=72), "RELIANCE")
        cutoff = datetime.datetime(2026, 11, 20, 15, 25)
        self.assertTrue(scan.usable(scan.session_bars(series, DAY, cutoff), DAY, cutoff, 3))

    def test_midday_gap_is_unusable(self):
        doc = chart()
        quote = doc["chart"]["result"][0]["indicators"]["quote"][0]
        quote["close"][20] = None
        series = scan.parse_chart(doc, "RELIANCE")
        cutoff = datetime.datetime(2026, 11, 20, 12, 0)
        self.assertFalse(scan.usable(scan.session_bars(series, DAY, cutoff), DAY, cutoff, 3))

    def test_holiday_refused(self):
        with self.assertRaises(scan.ScanError):
            scan.orb_window(utc("10:15", datetime.date(2026, 11, 24)), None, 15, datetime.time(15, 0))

    def test_daily_index_skips_volume_floor(self):
        days = weekdays(40)
        ts = [int(datetime.datetime.combine(d, datetime.time(9, 15), IST).timestamp()) for d in days]
        closes = [100 + i * .1 for i in range(39)] + [120]
        series = {"t": ts, "c": closes, "meta": {"regularMarketPrice": 25000, "regularMarketVolume": 0}}
        hits, counts, _ = scan.scan_daily({"NIFTY": series}, ["NIFTY"], utc("18:00"), 50, 100000)
        self.assertEqual(counts["scanned"], 1)
        self.assertIn("breakout_20d", hits[0]["setups"])


class Entry(unittest.TestCase):
    def setUp(self):
        self.chart = entry.parse_chart(json.dumps(chart()), "RELIANCE")
        self.chart["symbol"] = "RELIANCE"

    def test_waiting_then_triggered(self):
        self.assertEqual(entry.evaluate(self.chart, utc("09:49"))["status"], "waiting")
        result = entry.evaluate(self.chart, utc("09:50"))
        self.assertEqual(result["status"], "triggered")
        self.assertEqual((result["trigger"]["time"], result["trigger"]["price"], result["level"]), ("9:50 AM", 103, 102))

    def test_range_forming_and_preopen(self):
        self.assertEqual(entry.evaluate(self.chart, utc("09:25"))["phase"], "forming")
        self.assertEqual(entry.evaluate(self.chart, utc("09:10"))["phase"], "pre-open")

    def test_cutoff_and_holiday(self):
        late = entry.evaluate(self.chart, utc("15:10"), setup="level", level=500)
        self.assertEqual(late["status"], "expired")
        closed = entry.evaluate(self.chart, utc("10:00", datetime.date(2026, 11, 24)))
        self.assertEqual(closed["status"], "no-data")
        self.assertEqual(closed["next_open"], "2026-11-25 09:15")

    def test_output_uses_rupees_and_ist(self):
        text = "\n".join(entry.describe(entry.evaluate(self.chart, utc("09:50"))))
        self.assertIn("Rs 103.00", text)
        self.assertIn("IST", text)
        self.assertNotIn("$", text)
        text.encode("cp1252")

    def test_symbols(self):
        self.assertEqual(entry.yahoo_symbol("BANKNIFTY"), "^NSEBANK")
        self.assertIn("M%26M.NS", entry.chart_path("M&M", "1d", "5m"))


class ExitPlan(unittest.TestCase):
    def test_midpoint_and_2r(self):
        c = planner.compute(103, "or_mid", None, "r", planner.D("2"), 102, 100)
        self.assertEqual((float(c["stop"]), float(c["target"]), float(c["risk"])), (101, 107, 2))

    def test_flat_by_default(self):
        flat, _ = planner.resolve_flat_by(DAY, None, dict(planner.DEFAULTS), datetime.time(10, 15))
        self.assertEqual(flat, "15:15")
        with self.assertRaises(planner.PlanError):
            planner.resolve_flat_by(DAY, None, dict(planner.DEFAULTS), datetime.time(15, 20))
        with self.assertRaises(planner.PlanError):
            planner.resolve_flat_by(DAY, "15:30", dict(planner.DEFAULTS), datetime.time(10, 15))

    def test_refusals(self):
        with self.assertRaises(planner.PlanError):
            planner.compute(100, "price", planner.D("101"), "r", planner.D("2"))
        with self.assertRaises(planner.PlanError):
            planner.compute(1000, "price", planner.D("999.99"), "r", planner.D("2"))

    def test_rupee_format(self):
        self.assertEqual(planner.money(1234.5), "Rs 1,234.50")


class FullFlow(unittest.TestCase):
    def test_scanner_entry_exit_replay(self):
        old = os.getcwd()
        with tempfile.TemporaryDirectory() as tmp:
            os.chdir(tmp)
            try:
                path = os.path.join(tmp, "RELIANCE.json")
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(chart(days=weekdays(25)), f)
                out = StringIO()
                with redirect_stdout(out):
                    self.assertEqual(scan.main(["orb", "--offline", path, "--now", "2026-11-20 10:15", "--min-price", "0"]), 0)
                    self.assertEqual(entry.main(["check", "RELIANCE", "--offline", path, "--now", "2026-11-20 10:15", "--write"]), 0)
                    self.assertEqual(planner.main(["plan", "--now", "2026-11-20 10:15", "--write"]), 0)
                    self.assertEqual(tm.main(["run", "--offline", path, "--now", "2026-11-20 16:00", "--replays", "200"]), 0)
                with open(os.path.join("trader", "watchlist.json"), encoding="utf-8") as f:
                    self.assertEqual(json.load(f)["hits"][0]["symbol"], "RELIANCE")
                with open(os.path.join("trader", "plan.json"), encoding="utf-8") as f:
                    plan = json.load(f)
                self.assertEqual((plan["symbol"], plan["entry"], plan["stop"], plan["target"], plan["flat_by"]),
                                 ("RELIANCE", 103, 101, 107, "15:15"))
                self.assertIn("replays", out.getvalue())
            finally:
                os.chdir(old)


class NoOrderPath(unittest.TestCase):
    def test_no_broker_or_order_code(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        for folder, name in (("nse-scanner", "scan"), ("nse-entry", "entry"), ("nse-exit", "exit"), ("nse-timemachine", "timemachine")):
            with open(os.path.join(root, folder, name + ".py"), encoding="utf-8") as f:
                text = f.read().lower()
            for word in ("place_stock_order", "alpaca", "api_key", "subprocess", "method=\"post\""):
                self.assertNotIn(word, text, f"{name}: {word}")


if __name__ == "__main__":
    unittest.main()
