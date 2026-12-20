import http.client
import importlib.util
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location("dashboard_server", ROOT / "dashboard" / "server.py")
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)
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
            # The key opens only that read: actions and the normal page still need this PC.
            self.assertEqual(self.call("GET", "/api/state", headers=dict(tunnel, **{"X-NPT-Edge-Key": "k" * 40}))[0], 403)
            self.assertEqual(self.call("POST", "/api/scan", {"mode": "daily"}, dict(tunnel, **{"X-NPT-Edge-Key": "k" * 40,
                             "Origin": "http://abc.trycloudflare.com"}))[0], 403)
        finally:
            server.EDGE_KEY = saved


if __name__ == "__main__":
    unittest.main()
