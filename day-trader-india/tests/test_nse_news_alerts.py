import datetime
import json
import os
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO

from _load import load

news = load("nse-news", "news")
alerts = load("nse-alerts", "alerts")
NOW = datetime.datetime(2026, 11, 21, 16, 0, tzinfo=datetime.timezone.utc)
NAMES = {"HDFCBANK": "HDFC Bank Ltd.", "INFY": "Infosys Ltd.", "M&M": "Mahindra & Mahindra Ltd."}
BSE = b"""<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel>
<item><title>HDFC Bank Limited (500180)</title><link>https://www.bseindia.com/a.pdf</link><scripcode>500180</scripcode>
<description>Outcome of Board Meeting - Financial Results for the quarter</description><pubDate>21-Nov-2026 21:22:44</pubDate></item>
<item><title>HDFC Banking and PSU Debt Fund - Direct Growth Option (9006105)</title><link>https://www.bseindia.com/b.pdf</link><scripcode>9006105</scripcode>
<description>NAV update</description><pubDate>21-Nov-2026 20:00:00</pubDate></item>
<item><title>HCL Infosystems Ltd (500179)</title><link>https://www.bseindia.com/c.pdf</link><scripcode>500179</scripcode>
<description>Resignation of director</description><pubDate>21-Nov-2026 19:00:00</pubDate></item>
<item><title>Mahindra and Mahindra Ltd (500520)</title><link>https://www.bseindia.com/d.pdf</link><scripcode>500520</scripcode>
<description>Transcript of the earnings call on financial results</description><pubDate>21-Nov-2026 18:00:00</pubDate></item>
</channel></rss>"""
RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel><item><title>RBI policy lifts banks (HDFCBANK)</title>
<link>https://example.com/story</link><guid>story-1</guid><description>Markets rise</description>
<pubDate>Sat, 21 Nov 2026 10:00:00 +0000</pubDate></item></channel></rss>"""


def quote(sym, price, prev=100.0):
    return json.dumps({"chart": {"result": [{"meta": {"symbol": sym, "regularMarketPrice": price, "chartPreviousClose": prev,
                                                      "regularMarketTime": 1795168800, "currency": "INR"}, "indicators": {"quote": [{}]}}]}})


class News(unittest.TestCase):
    def test_exact_company_match_only(self):
        items = news.parse_bse(BSE, NAMES)
        self.assertEqual(sorted(i["ticker"] for i in items), ["HDFCBANK", "M&M"])

    def test_bse_time_is_ist(self):
        item = next(i for i in news.parse_bse(BSE, NAMES) if i["ticker"] == "HDFCBANK")
        self.assertEqual(item["time"], datetime.datetime(2026, 11, 21, 15, 52, 44, tzinfo=datetime.timezone.utc))
        self.assertEqual(news.to_ist(item["time"]).strftime("%H:%M"), "21:22")

    def test_important_flag(self):
        by = {i["ticker"]: i for i in news.parse_bse(BSE, NAMES)}
        self.assertTrue(by["HDFCBANK"]["important"])
        self.assertFalse(by["M&M"]["important"])

    def test_symbols(self):
        self.assertEqual(news.url_symbol("NIFTY"), "%5ENSEI")
        self.assertEqual(news.url_symbol("M&M"), "M%26M.NS")

    def test_mentions_do_not_match_longer_symbol(self):
        rx = news.mention_patterns({"BANK": None})["BANK"]
        self.assertTrue(rx.search("NSE: BANK rises"))
        self.assertFalse(rx.search("NSE: BANKINDIA rises"))

    def test_cli_shows_new_once(self):
        with tempfile.TemporaryDirectory() as d:
            for name, data in (("yahoo-HDFCBANK.xml", RSS), ("bse-announcements.xml", BSE),
                               ("chart-HDFCBANK.json", quote("HDFCBANK.NS", 104).encode())):
                with open(os.path.join(d, name), "wb") as f:
                    f.write(data)
            universe, state = os.path.join(d, "u.txt"), os.path.join(d, "state.json")
            with open(universe, "w", encoding="utf-8") as f:
                f.write("HDFCBANK|HDFC Bank Ltd.\n")
            args = ["--tickers", "HDFCBANK", "--offline", d, "--universe", universe, "--state", state,
                    "--now", "2026-11-21T16:00:00+00:00", "--watchlist", "none", "--plan", "none", "--portfolio", "none"]
            first = StringIO()
            with redirect_stdout(first):
                self.assertEqual(news.main(args), 0)
            text = first.getvalue()
            self.assertIn("BSE filing", text)
            self.assertIn("IST", text)
            self.assertIn("MOVING", text)
            text.encode("cp1252")
            with redirect_stdout(StringIO()):
                self.assertEqual(news.main(args), 1)


class Alerts(unittest.TestCase):
    def test_clock(self):
        self.assertTrue(alerts.market_status(alerts.parse_now("2026-11-20 09:15"))["open"])
        self.assertFalse(alerts.market_status(alerts.parse_now("2026-11-20 15:30"))["open"])
        holiday = alerts.market_status(alerts.parse_now("2026-11-24 10:00"))
        self.assertFalse(holiday["open"])
        self.assertIn("Guru Nanak", holiday["reason"])
        self.assertEqual(holiday["next_open"], "2026-11-25 09:15")

    def test_yahoo_urls(self):
        self.assertIn("%5ENSEI", alerts.yahoo_url("NIFTY"))
        self.assertIn("M%26M.NS", alerts.yahoo_url("M&M"))

    def test_plan_rules(self):
        rules = alerts.rules_from_plan({"symbol": "RELIANCE", "stop": 1360, "target": 1400, "date": "2026-11-20"})
        by = {r["id"]: r for r in rules}
        self.assertEqual(by["reliance-flat-by"]["at"], "15:15")
        self.assertTrue(all(r["date"] == "2026-11-20" for r in rules))

    def test_stop_rings_once_in_rupees(self):
        rule = [{"id": "s", "symbol": "RELIANCE", "type": "stop", "price": 1360}]
        now = alerts.parse_now("2026-11-20 10:30")
        status = alerts.market_status(now)
        rings, state = alerts.evaluate(rule, {"RELIANCE": {"price": 1359.5}}, status, {}, now)
        self.assertEqual(len(rings), 1)
        self.assertIn("Rs 1359.50", rings[0]["message"])
        self.assertNotIn("$", rings[0]["message"])
        self.assertEqual(alerts.evaluate(rule, {"RELIANCE": {"price": 1350}}, status, state, now)[0], [])

    def test_flat_by_message_never_mentions_broker_order(self):
        rule = [{"id": "f", "symbol": "RELIANCE", "type": "time", "at": "15:15", "label": "flat by close"}]
        now = alerts.parse_now("2026-11-20 15:15")
        rings, _ = alerts.evaluate(rule, {}, alerts.market_status(now), {}, now)
        self.assertIn("npt close", rings[0]["message"])
        self.assertNotIn("broker", rings[0]["message"].lower())

    def test_holiday_time_alert_silent(self):
        rule = [{"id": "f", "type": "time", "at": "15:15"}]
        now = alerts.parse_now("2026-11-24 15:20")
        self.assertEqual(alerts.evaluate(rule, {}, alerts.market_status(now), {}, now)[0], [])

    def test_cli_from_plan_then_check(self):
        old = os.getcwd()
        with tempfile.TemporaryDirectory() as d:
            os.chdir(d)
            try:
                os.makedirs("trader")
                with open("trader/plan.json", "w", encoding="utf-8") as f:
                    json.dump({"symbol": "RELIANCE", "stop": 1360, "target": 1400, "date": "2026-11-20", "flat_by": "15:15"}, f)
                with open("yahoo-RELIANCE.json", "w", encoding="utf-8") as f:
                    f.write(quote("RELIANCE.NS", 1401, 1377))
                out = StringIO()
                with redirect_stdout(out):
                    self.assertEqual(alerts.main(["add", "--from-plan"]), 0)
                    self.assertEqual(alerts.main(["check", "--offline", d, "--now", "2026-11-20 11:00"]), 0)
                self.assertIn("ALERT RELIANCE is Rs 1401.00", out.getvalue())
                self.assertIn("Nothing was placed", out.getvalue())
            finally:
                os.chdir(old)


class NoOrderPath(unittest.TestCase):
    def test_no_order_code(self):
        root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        for folder, name in (("nse-news", "news"), ("nse-alerts", "alerts")):
            with open(os.path.join(root, folder, name + ".py"), encoding="utf-8") as f:
                text = f.read().lower()
            for word in ("place_stock_order", "alpaca", "api_key", "subprocess", "method=\"post\""):
                self.assertNotIn(word, text, f"{name}: {word}")


if __name__ == "__main__":
    unittest.main()
