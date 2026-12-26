import http.client
import importlib.util
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("dashboard_server", ROOT / "dashboard" / "server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
IST = timezone(timedelta(hours=5, minutes=30))
TOKEN = "123456789:AAH" + "x" * 32


class Dashboard(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        cls.saved = (server.TELEGRAM_DIR, server.JOURNAL, server.TRADER, server.auth_state, server.bot_count,
                     server.fetch_market, server.verify_token, server.open_window)
        server.TELEGRAM_DIR = Path(cls.tmp.name) / "telegram"
        server.JOURNAL = Path(cls.tmp.name) / "data" / "journal.sqlite"
        server.TRADER = Path(cls.tmp.name) / "trader"
        server.auth_state = lambda: True
        server.bot_count = lambda: 0
        server.fetch_market = lambda: {"open": False, "quotes": []}
        server.verify_token = lambda token: (True, "test_bot")
        cls.opened = []
        server.open_window = lambda args: cls.opened.append(args)
        cls.httpd = server.make_server(0)
        cls.port = cls.httpd.server_port
        threading.Thread(target=cls.httpd.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        (server.TELEGRAM_DIR, server.JOURNAL, server.TRADER, server.auth_state, server.bot_count,
         server.fetch_market, server.verify_token, server.open_window) = cls.saved
        cls.tmp.cleanup()

    def setUp(self):
        server.forget_status()
        env = server.TELEGRAM_DIR / ".env"
        if env.exists():
            env.unlink()

    def call(self, method, path, body=None, headers=None, raw=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        host = "127.0.0.1:%d" % self.port
        base = {"Host": host}
        if method == "POST":
            base.update({"Origin": "http://" + host, "X-CSRF-Token": server.CSRF, "Content-Type": "application/json"})
        base.update(headers or {})
        data = raw if raw is not None else (json.dumps(body or {}) if method == "POST" else None)
        conn.putrequest(method, path, skip_host=True, skip_accept_encoding=True)
        for key, value in base.items():
            if value is not None:
                conn.putheader(key, value)
        if data is not None:
            conn.putheader("Content-Length", str(len(data)))
        conn.endheaders(data.encode() if isinstance(data, str) else data)
        response = conn.getresponse()
        text = response.read().decode("utf-8")
        result = response.status, dict(response.getheaders()), text
        conn.close()
        return result

    def test_binds_loopback_only(self):
        self.assertEqual(self.httpd.server_address[0], "127.0.0.1")

    def test_page_has_security_headers(self):
        code, headers, text = self.call("GET", "/")
        self.assertEqual(code, 200)
        self.assertIn("default-src 'none'", headers["Content-Security-Policy"])
        self.assertEqual(headers["X-Frame-Options"], "DENY")
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertIn(server.CSRF, text)
        self.assertNotIn("__CSRF__", text)

    def test_rejects_wrong_host(self):
        self.assertEqual(self.call("GET", "/api/state", headers={"Host": "evil.example"})[0], 403)
        self.assertEqual(self.call("POST", "/api/token", {"token": TOKEN}, {"Host": "evil.example", "Origin": "http://evil.example"})[0], 403)

    def test_post_protections(self):
        for headers in ({"Origin": "http://evil.example"}, {"Origin": None}, {"X-CSRF-Token": "wrong"}, {"X-CSRF-Token": None},
                        {"Sec-Fetch-Site": "cross-site"}):
            self.assertEqual(self.call("POST", "/api/token", {"token": TOKEN}, headers)[0], 403, headers)
        self.assertEqual(self.call("POST", "/api/token", {"token": TOKEN}, {"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.call("POST", "/api/token", raw="x" * 5000)[0], 413)
        self.assertFalse((server.TELEGRAM_DIR / ".env").exists())

    def test_get_cannot_change_anything(self):
        self.assertEqual(self.call("GET", "/api/token")[0], 404)
        self.call("GET", "/api/state")
        self.assertFalse(server.JOURNAL.exists())
        self.assertFalse(server.TRADER.exists())

    def test_saves_token_and_never_returns_it(self):
        code, _, text = self.call("POST", "/api/token", {"token": TOKEN})
        self.assertEqual(code, 200)
        self.assertIn("@test_bot", text)
        self.assertNotIn(TOKEN, text)
        self.assertEqual((server.TELEGRAM_DIR / ".env").read_text(encoding="utf-8"), "TELEGRAM_BOT_TOKEN=%s\n" % TOKEN)
        self.assertEqual([p.name for p in server.TELEGRAM_DIR.glob(".env.*")], [])
        _, _, state = self.call("GET", "/api/state")
        self.assertNotIn(TOKEN, state)
        self.assertTrue(json.loads(state)["status"]["token_saved"])

    def test_rejected_token_not_saved(self):
        original = server.verify_token
        server.verify_token = lambda token: (False, None)
        try:
            code, _, text = self.call("POST", "/api/token", {"token": TOKEN})
        finally:
            server.verify_token = original
        self.assertEqual(code, 400)
        self.assertNotIn(TOKEN, text)
        self.assertFalse((server.TELEGRAM_DIR / ".env").exists())

    def test_token_import_from_signal_bot(self):
        saved, env = server.desk.BOT_ENV, Path(self.tmp.name) / "oldbot.env"
        server.desk.BOT_ENV = env
        try:
            self.assertEqual(self.call("POST", "/api/token/import")[0], 404)
            env.write_text("TELEGRAM_CHAT_ID=5\n", encoding="utf-8")
            self.assertEqual(self.call("POST", "/api/token/import")[0], 404)
            env.write_text("TELEGRAM_BOT_TOKEN='%s'\nTELEGRAM_CHAT_ID=-100123456\n" % TOKEN, encoding="utf-8")
            code, _, text = self.call("POST", "/api/token/import")
            self.assertEqual(code, 200)
            self.assertNotIn(TOKEN, text)
            self.assertEqual((server.TELEGRAM_DIR / ".env").read_text(encoding="utf-8"), "TELEGRAM_BOT_TOKEN=%s\n" % TOKEN)
        finally:
            server.desk.BOT_ENV = saved

    def test_signal_goes_only_to_the_private_chat(self):
        saved, post = server.desk.BOT_ENV, server.post_message
        env = server.desk.BOT_ENV = Path(self.tmp.name) / "oldbot2.env"
        sent, answer = [], [True]
        server.post_message = lambda *args: (sent.append(args), answer[0])[1]
        chat = server.TELEGRAM_DIR / "signal_chat"
        chat.unlink(missing_ok=True)
        try:
            env.write_text("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=-100123456\n" % TOKEN, encoding="utf-8")
            self.assertEqual(self.call("POST", "/api/token/import")[0], 200)
            self.assertEqual(self.call("POST", "/api/telegram/test")[0], 409)  # a group is never used
            self.assertIsNone(server.desk.notify("x"))
            self.assertEqual(sent, [])
            env.write_text("TELEGRAM_BOT_TOKEN=%s\nTELEGRAM_CHAT_ID=987654321\n" % TOKEN, encoding="utf-8")
            text = self.call("POST", "/api/token/import")[2] + self.call("POST", "/api/telegram/test")[2] + self.call("GET", "/api/state")[2]
            self.assertEqual([a[:2] for a in sent], [(TOKEN, "987654321")])
            self.assertTrue(json.loads(self.call("GET", "/api/state")[2])["status"]["signals_to_telegram"])
            for answer[0], word in ((False, "refused"), (None, "reached")):
                code, _, reply = self.call("POST", "/api/telegram/test")
                self.assertEqual(code, 409)
                self.assertIn(word, reply)
                text += reply
            for secret in (TOKEN, "987654321"):
                self.assertNotIn(secret, text)
        finally:
            server.desk.BOT_ENV, server.post_message = saved, post
            chat.unlink(missing_ok=True)

    def test_signal_message(self):
        hold = {"direction": "SHORT", "entryDate": "2027-01-05", "stop": 24400.123, "heldDays": 2}
        text = server.desk.signal_text({"markets": [{"market": "NIFTY", "date": "2027-01-07", "price": 24000.5, "action": "HOLD", "open": hold, "strike": 24000, "maxHold": 5},
                                                   {"market": "BANKNIFTY", "date": "2027-01-07", "price": 57000, "action": "NONE", "open": None}],
                                       "stats": {"trades": 1, "needed": 30, "optionNet": -1234.5}})
        for part in ("PAPER SIGNAL", "Nifty (2027-01-07): hold", "Put 24000, bought 2027-01-05, day 2 of 5", "above 24400.12", "Bank Nifty (2027-01-07): no trade", "1 of 30"):
            self.assertIn(part, text)
        self.assertIsNone(server.desk.signal_text({"markets": [{}]}))
        self.assertIsNone(server.desk.signal_text(None))

    def test_bad_token_format(self):
        for token in ("", "abc", "12:short", 5, TOKEN + "\nEVIL=1"):
            self.assertEqual(self.call("POST", "/api/token", {"token": token})[0], 400, token)

    def test_bot_needs_token(self):
        self.assertEqual(self.call("POST", "/api/bot/start")[0], 409)
        self.call("POST", "/api/token", {"token": TOKEN})
        count = len(self.opened)
        self.assertEqual(self.call("POST", "/api/bot/start")[0], 200)
        self.assertEqual(len(self.opened), count + 1)

    def test_no_order_or_broker_route(self):
        for path in ("/api/order", "/api/orders", "/api/trade", "/api/broker"):
            self.assertEqual(self.call("POST", path)[0], 404)
        text = (ROOT / "dashboard" / "server.py").read_text(encoding="utf-8").lower()
        for word in ("place_order", "alpaca", "kite", "api_secret"):
            self.assertNotIn(word, text)

    def test_unknown_scan_rejected(self):
        self.assertEqual(self.call("POST", "/api/scan", {"mode": "x; calc"})[0], 400)

    def test_paper_trade_forms(self):
        idea = {"instrument": "abc", "segment": "delivery", "entry": 100, "stop": 95, "target": 112, "lots": 20, "reason": "test"}
        original = server.desk.check, server.desk.Journal.open_trade
        noon = datetime(2026, 12, 21, 12, 0, tzinfo=IST)  # a Monday, inside the entry window
        server.desk.check = lambda i, s, c: original[0](i, s, c, noon)
        server.desk.Journal.open_trade = lambda j, i, r: original[1](j, i, r, noon)
        try:
            for change in ({"entry": "100"}, {"entry": None}, {"lots": 1.5}, {"lots": True}, {"instrument": "A;B"}, {"segment": "future"}):
                self.assertEqual(self.call("POST", "/api/paper/check", dict(idea, **change))[0], 400, change)
            self.assertEqual(self.call("POST", "/api/paper/check", raw='{"instrument":"ABC","segment":"delivery","entry":NaN}')[0], 400)
            doc = json.loads(self.call("POST", "/api/paper/check", idea)[2])
            self.assertTrue(doc["allowed"], doc)
            self.assertEqual(self.call("POST", "/api/paper/open", dict(idea, reason=" "))[0], 400)
            code, _, text = self.call("POST", "/api/paper/open", dict(idea, lots=5000))
            self.assertEqual(code, 409)
            self.assertTrue(json.loads(text)["problems"])
            self.assertEqual(self.call("POST", "/api/paper/open", idea)[0], 200)
            self.assertEqual(self.call("POST", "/api/paper/open", idea)[0], 409)  # one position at a time
            trade = json.loads(self.call("GET", "/api/state")[2])["account"]["open"][0]
            self.assertEqual((trade["instrument"], trade["qty"]), ("ABC", 20))
            self.assertEqual(self.call("POST", "/api/paper/close", {"id": trade["id"], "exit": -1})[0], 400)
            self.assertEqual(self.call("POST", "/api/paper/close", {"id": trade["id"], "exit": 108})[0], 200)
            self.assertEqual(self.call("POST", "/api/paper/close", {"id": trade["id"], "exit": 108})[0], 400)
        finally:
            server.desk.check, server.desk.Journal.open_trade = original
            server.JOURNAL.unlink()
            server.JOURNAL.parent.rmdir()

    def wait_job(self):
        for _ in range(600):
            job = server.desk.job_state()
            if not job["running"]:
                return job
            time.sleep(0.05)
        self.fail("job did not finish")

    def test_angel_forms_keep_secrets(self):
        desk = server.desk
        saved = desk.TRADEPILOT, desk.angel_script, desk.BOT_ENV
        root = Path(self.tmp.name) / "tp"
        (root / "tools").mkdir(parents=True)
        seen = root / "seen.json"
        fake = root / "fake.py"
        fake.write_text("import sys, pathlib\nt = sys.stdin.read()\npathlib.Path(%r).write_text(t)\n"
                        "print('echo ' + t, flush=True)\nprint('args ' + ' '.join(sys.argv[1:]))\n" % str(seen), encoding="utf-8")
        desk.TRADEPILOT = root
        desk.angel_script = lambda step: [sys.executable, str(fake), step]
        good = {"symbols": "reliance, M&M", "months": 26, "pin": "4821", "totp": "730164"}
        try:
            self.assertEqual(self.call("POST", "/api/angel/fetch", good)[0], 409)  # no key yet
            for body in ({"key": "", "client": "A123456"}, {"key": "abcd1234", "client": "x"}, {"key": "a b;c", "client": "A123456"}):
                self.assertEqual(self.call("POST", "/api/angel/save", body)[0], 400)
            long = {"key": "abcd1234", "client": "a123456", "pin": "4821", "seed": "gezd gnbv gy3t qojq"}
            for change in ({"pin": ""}, {"seed": ""}, {"seed": "730164"}, {"seed": "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed"}, {"seed": 5}):
                code, _, reply = self.call("POST", "/api/angel/save", dict(long, **change))
                self.assertEqual(code, 400, change)
                self.assertNotIn("4821", reply)
            self.assertFalse(seen.exists())  # nothing reached the store
            (root / ".angel.local").write_text("{}")
            self.assertEqual(self.call("POST", "/api/angel/save", long)[0], 200)
            self.assertEqual(json.loads(seen.read_text()), {"key": "abcd1234", "client": "A123456", "pin": "4821", "seed": "GEZDGNBVGY3TQOJQ"})
            for change in ({"pin": "12"}, {"totp": "12345a"}, {"totp": 730164}, {"symbols": ""}, {"symbols": "A;B"}, {"months": 0}):
                self.assertEqual(self.call("POST", "/api/angel/fetch", dict(good, **change))[0], 400, change)
            code, _, text = self.call("POST", "/api/angel/fetch", good)
            self.assertEqual(code, 202)
            job = self.wait_job()
            self.assertTrue(job["ok"], job)
            self.assertEqual(json.loads(seen.read_text()), {"pin": "4821", "totp": "730164"})
            self.assertEqual(job["lines"], ["args fetch -Symbols RELIANCE,M&M -Months 26"])  # the echoed secrets were dropped
            state = self.call("GET", "/api/state")[2]
            self.assertTrue(json.loads(state)["desk"]["angel_saved"])
            # Import from the signal bot, then download with nothing typed.
            self.assertEqual(self.call("POST", "/api/angel/fetch", dict(good, pin="", totp=""))[0], 400)
            desk.BOT_ENV = root / "bot.env"
            self.assertEqual(self.call("POST", "/api/angel/import")[0], 404)
            env = "SMARTAPI_API_KEY=botkey99\nSMARTAPI_CLIENT_CODE=b765432\nSMARTAPI_PIN=%s\nSMARTAPI_TOTP_SECRET='GEZD GNBV GY3T QOJQ'\n"
            desk.BOT_ENV.write_text(env % "", encoding="utf-8")
            code, _, reply = self.call("POST", "/api/angel/import")
            self.assertEqual(code, 409)
            self.assertIn("PIN", reply)
            desk.BOT_ENV.write_text(env % "9753", encoding="utf-8")
            code, _, reply = self.call("POST", "/api/angel/import")
            self.assertEqual(code, 200)
            self.assertEqual(json.loads(seen.read_text()), {"key": "botkey99", "client": "B765432", "pin": "9753", "seed": "GEZDGNBVGY3TQOJQ"})
            for secret in ("botkey99", "B765432", "9753", "GEZD"):
                self.assertNotIn(secret, reply)
            (root / ".angel.local").write_text('{"pin": "enc", "seed": "enc"}')
            self.assertEqual(self.call("POST", "/api/angel/fetch", dict(good, pin="", totp=""))[0], 202)
            self.assertTrue(self.wait_job()["ok"])
            for secret in ("730164", "4821"):
                self.assertNotIn(secret, text + json.dumps(json.loads(state)["desk"]))
        finally:
            desk.TRADEPILOT, desk.angel_script, desk.BOT_ENV = saved

    def test_index_data_without_volume_is_refused(self):
        desk, saved = server.desk, server.desk.TRADEPILOT
        desk.TRADEPILOT = Path(self.tmp.name) / "novol"
        (desk.TRADEPILOT / "data").mkdir(parents=True)
        (desk.TRADEPILOT / "data" / "SENSEX_5m.csv").write_text("time,open,high,low,close,volume\n1790048700,1,2,1,2,\n", encoding="utf-8")
        try:
            code, _, text = self.call("POST", "/api/backtest", {"symbol": "SENSEX"})
            self.assertEqual(code, 409)
            self.assertIn("volume", text)
            self.assertFalse(desk.candle_files()[0]["volume"])
        finally:
            desk.TRADEPILOT = saved

    def test_index_gets_the_swing_test(self):
        desk, saved = server.desk, server.desk.TRADEPILOT
        root = desk.TRADEPILOT = Path(self.tmp.name) / "swing"
        (root / "data").mkdir(parents=True)
        cli = root / "node_modules" / "tsx" / "dist" / "cli.mjs"
        cli.parent.mkdir(parents=True)
        market = {"from": "2021-12-27", "to": "2024-12-31", "lot": 30, "trades": 73, "optionNet": -40142.4, "totalPct": 6.0,
                  "optionWinPct": 41.1, "cost": 87760, "worst": -39769, "fall": 186932, "years": [{"year": "2024", "optionNet": -5}]}
        doc = json.dumps({"pass": False, "fails": ["t below 1.5"], "markets": {"BANKNIFTY": market}})
        cli.write_text("import { writeFileSync } from 'node:fs'\nconst a = process.argv.slice(2)\nconsole.log(a.join(' '))\n"
                       "writeFileSync(a[a.indexOf('--json') + 1], %s)\n" % json.dumps(doc), encoding="utf-8")
        (root / "data" / "BANKNIFTY_5m.csv").write_text("time,open,high,low,close,volume\n1790048700,1,2,1,2,\n", encoding="utf-8")
        try:
            self.assertEqual(self.call("POST", "/api/backtest", {"symbol": "BANKNIFTY"})[0], 202)
            job = self.wait_job()
            self.assertTrue(job["ok"], job)
            self.assertEqual(job["lines"], ["packages/core/src/cli/swing.ts --json data/swing_report.json"])  # never --sealed
            report = json.loads(self.call("GET", "/api/state")[2])["desk"]["reports"][0]
            self.assertEqual((report["kind"], report["passed"], report["option_net"], report["reasons"]), ("swing", False, -40142.4, ["t below 1.5"]))
        finally:
            desk.TRADEPILOT = saved

    def test_paper_signal_downloads_then_reports(self):
        desk = server.desk
        saved = desk.TRADEPILOT, desk.angel_script
        root = desk.TRADEPILOT = Path(self.tmp.name) / "signal"
        (root / "data").mkdir(parents=True)
        fake = root / "fake.py"
        fake.write_text("import sys\nsys.stdin.read()\nprint(' '.join(sys.argv[1:]))\n", encoding="utf-8")
        desk.angel_script = lambda step: [sys.executable, str(fake), step]
        cli = root / "node_modules" / "tsx" / "dist" / "cli.mjs"
        cli.parent.mkdir(parents=True)
        cli.write_text("import { writeFileSync } from 'node:fs'\nconst a = process.argv.slice(2)\nconsole.log(a.join(' '))\n"
                       "writeFileSync(a[a.indexOf('--signal') + 1], '{\"markets\": []}')\n", encoding="utf-8")
        try:
            self.assertEqual(self.call("POST", "/api/signal/update")[0], 409)  # no saved login
            (root / ".angel.local").write_text('{"pin": "enc", "seed": "enc"}')
            self.assertEqual(self.call("POST", "/api/signal/update")[0], 409)  # no index history
            for name, age in (("NIFTY", 0), ("BANKNIFTY", 40)):
                stamp = int(desk.time.time()) - age * 86400
                (root / "data" / (name + "_5m.csv")).write_text("time,open,high,low,close,volume\n%d,1,2,1,2,\n" % stamp, encoding="utf-8")
            self.assertEqual(self.call("POST", "/api/signal/update")[0], 202)
            job = self.wait_job()
            self.assertTrue(job["ok"], job)
            self.assertEqual(job["lines"], ["fetch -Symbols NIFTY,BANKNIFTY -Months 2",
                                            "packages/core/src/cli/swing.ts --signal data/swing_signal.json"])
            self.assertEqual(json.loads(self.call("GET", "/api/state")[2])["desk"]["signal"], {"markets": []})
        finally:
            desk.TRADEPILOT, desk.angel_script = saved

    def test_automatic_signal(self):
        desk, dt = server.desk, server.desk.datetime
        saved = desk.TRADEPILOT, desk.signal_update, desk.notify, desk.job_state, desk.signal_text
        root = desk.TRADEPILOT = Path(self.tmp.name) / "auto"
        (root / "data").mkdir(parents=True)
        starts, sent, lines = [], [], []
        desk.signal_update = lambda body, finish: (starts.append(finish), (202, {}))[1]
        desk.notify = lambda text: sent.append(text) or "Sent."
        desk.job_state = lambda: {"running": False, "lines": lines}
        desk.signal_text = lambda state: "SIGNAL"
        signal = lambda day: (root / "data" / "swing_signal.json").write_text(json.dumps({"markets": [{"date": day}]}), encoding="utf-8")
        at = lambda day, h, m: dt(2026, 12, day, h, m, tzinfo=desk.timezone.utc)
        try:
            self.assertFalse(desk.auto_tick(at(28, 15, 20)))  # off until the owner turns it on
            self.assertEqual(self.call("POST", "/api/signal/auto", {"on": True})[0], 409)  # no saved login
            (root / ".angel.local").write_text('{"pin": "enc", "seed": "enc"}')
            self.assertEqual(self.call("POST", "/api/signal/auto", {"on": "yes"})[0], 400)
            self.assertEqual(self.call("POST", "/api/signal/auto", {"on": True})[0], 200)
            for early in (at(28, 15, 19), at(27, 16, 0), at(28, 23, 0)):  # too early, Sunday, too late
                self.assertFalse(desk.auto_tick(early))
            self.assertTrue(desk.auto_tick(at(28, 15, 20)))
            signal("2026-12-24")
            self.assertIn("Trying again", starts[-1](True, "Signal updated."))
            self.assertFalse(desk.auto_tick(at(28, 15, 30)))
            self.assertTrue(desk.auto_tick(at(28, 15, 35)))
            signal("2026-12-28")
            self.assertEqual(starts[-1](True, "Signal updated."), "Signal updated. Sent.")
            self.assertEqual(sent, ["SIGNAL"])
            self.assertFalse(desk.auto_tick(at(28, 16, 30)))  # once a day
            for minute in (20, 35, 50):  # a holiday: three looks, no message
                self.assertTrue(desk.auto_tick(at(29, 15, minute)))
                starts[-1](True, "Signal updated.")
            self.assertFalse(desk.auto_tick(at(29, 17, 0)))
            self.assertEqual(len(sent), 1)
            self.assertTrue(desk.auto_tick(at(30, 15, 20)))
            lines[:] = ["SmartAPI: Invalid client ID or MPIN (AB1007)"]
            starts[-1](False, "Login refused.")
            self.assertFalse(desk.auto_state()["on"])  # a refused login stops it at once
            self.assertFalse(desk.auto_tick(at(30, 15, 40)))
            self.assertIn("OFF", sent[-1])
            desk.auto_save(on=True)
            signal("2026-12-31")
            count = len(starts)
            self.assertFalse(desk.auto_tick(at(31, 15, 20)))  # already updated by hand
            self.assertEqual(len(starts), count)
        finally:
            desk.TRADEPILOT, desk.signal_update, desk.notify, desk.job_state, desk.signal_text = saved

    def test_backtest_needs_known_data(self):
        for name, code in (("../x", 400), ("NOSUCHDATA", 404), (None, 400)):
            self.assertEqual(self.call("POST", "/api/backtest", {"symbol": name})[0], code)

    def test_remote_state_needs_edge_key(self):
        tunnel = {"Host": "abc.trycloudflare.com"}
        saved = server.EDGE_KEY
        try:
            server.EDGE_KEY = ""
            self.assertEqual(self.call("GET", "/api/remote-state", headers=dict(tunnel, **{"X-NPT-Edge-Key": ""}))[0], 403)
            server.EDGE_KEY = "k" * 40
            self.assertEqual(self.call("GET", "/api/remote-state", headers=tunnel)[0], 403)
            self.assertEqual(self.call("GET", "/api/remote-state", headers=dict(tunnel, **{"X-NPT-Edge-Key": "k" * 39}))[0], 403)
            code, _, text = self.call("GET", "/api/remote-state", headers=dict(tunnel, **{"X-NPT-Edge-Key": "k" * 40}))
            self.assertEqual(code, 200)
            self.assertIn("account", json.loads(text))
            self.assertNotIn("desk", json.loads(text))  # forms and key status stay on this PC
            # The key opens only that read: actions and the normal page still need this PC.
            self.assertEqual(self.call("GET", "/api/state", headers=dict(tunnel, **{"X-NPT-Edge-Key": "k" * 40}))[0], 403)
            self.assertEqual(self.call("POST", "/api/scan", {"mode": "daily"}, dict(tunnel, **{"X-NPT-Edge-Key": "k" * 40,
                             "Origin": "http://abc.trycloudflare.com"}))[0], 403)
        finally:
            server.EDGE_KEY = saved


if __name__ == "__main__":
    unittest.main()
