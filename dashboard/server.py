#!/usr/bin/env python3
"""Local NSE Paper Trader dashboard. Standard library only.

It listens on 127.0.0.1 only, never returns a saved token or key, and has no
route that can place an order. The one broker call it can start is the read-only
candle download in npt/desk.py.
"""
import argparse
import hmac
import importlib.util
import json
import math
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from npt import desk, load_config  # noqa: E402
from npt.journal import Journal  # noqa: E402

HERE = Path(__file__).resolve().parent
TELEGRAM_DIR = Path(os.environ["USERPROFILE"] if "USERPROFILE" in os.environ else Path.home()) / ".claude" / "channels" / "telegram"
JOURNAL = ROOT / "data" / "journal.sqlite"
TRADER = ROOT / "trader"
SKILLS = ROOT / "day-trader-india"
TOKEN_RE = re.compile(r"^\d{6,}:[A-Za-z0-9_-]{30,}$")
MAX_BODY = 4096
CSRF = secrets.token_urlsafe(32)
# Shared with the Cloudflare Worker (online/). When set, the Worker may read /api/remote-state through the
# tunnel. That route is read-only: every action stays reachable from this PC alone.
EDGE_KEY = os.environ.get("NPT_EDGE_KEY", "")
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
NEW_CONSOLE = getattr(subprocess, "CREATE_NEW_CONSOLE", 0)
CSP = ("default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; "
       "base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
STATIC = {"/": ("index.html", "text/html; charset=utf-8"),
          "/app.js": ("app.js", "text/javascript; charset=utf-8"),
          "/app.css": ("app.css", "text/css; charset=utf-8")}

_lock = threading.Lock()
_status_cache = (0.0, None)
_quote_cache = (0.0, {}, [])
_scan = {"running": False, "mode": None, "ok": None, "message": "", "finished": None}


def clean_env():
    """A child started from a Claude session must not look like a nested session."""
    return {k: v for k, v in os.environ.items() if k != "CLAUDECODE" and not k.startswith("CLAUDE_CODE_")}


def claude_path():
    found = shutil.which("claude")
    if found:
        return found
    fallback = Path(os.environ.get("APPDATA", "")) / "npm" / "claude.cmd"
    return str(fallback) if fallback.exists() else None


def bun_path():
    found = shutil.which("bun")
    if found:
        return found
    fallback = Path(os.environ.get("APPDATA", "")) / "npm" / "bun.cmd"
    return str(fallback) if fallback.exists() else None


def run_quiet(cmd, timeout=25, cwd=None):
    return subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=timeout,
                          cwd=cwd, env=clean_env(), creationflags=NO_WINDOW, stdin=subprocess.DEVNULL)


def read_json(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return None


# ---------------------------------------------------------------- token

def token_saved():
    try:
        text = (TELEGRAM_DIR / ".env").read_text(encoding="utf-8").strip()
    except OSError:
        return False
    return text.startswith("TELEGRAM_BOT_TOKEN=") and bool(TOKEN_RE.match(text.split("=", 1)[1]))


def verify_token(token):
    """(valid, username). valid is None when Telegram could not be reached."""
    req = urllib.request.Request("https://api.telegram.org/bot%s/getMe" % token,
                                 headers={"User-Agent": "python-client/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            doc = json.loads(resp.read().decode("utf-8"))
        result = doc.get("result") or {}
        return bool(doc.get("ok")), result.get("username")
    except urllib.error.HTTPError as exc:
        code = exc.code
        exc.close()
        return (False, None) if code in (401, 404) else (None, None)
    except (urllib.error.URLError, OSError, ValueError):
        return None, None


def telegram_chat():
    """The owner's private chat with the bot, saved by the token import. Groups and channels are refused."""
    try:
        chat = (TELEGRAM_DIR / "signal_chat").read_text(encoding="utf-8").strip()
    except OSError:
        return None
    return chat if re.fullmatch(r"\d{5,15}", chat) else None


def post_message(token, chat, text):
    """True when Telegram took the message, False when it refused, None when it could not be reached."""
    req = urllib.request.Request("https://api.telegram.org/bot%s/sendMessage" % token,
                                 data=json.dumps({"chat_id": chat, "text": text}).encode("utf-8"),
                                 headers={"User-Agent": "python-client/1.0", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:
            return bool(json.loads(resp.read().decode("utf-8")).get("ok"))
    except urllib.error.HTTPError as exc:
        exc.close()
        return False
    except (urllib.error.URLError, OSError, ValueError):
        return None


def send_telegram(text):
    """(sent, one line for the page). Never mentions the token or the chat."""
    chat = telegram_chat()
    if not token_saved() or not chat:
        return False, None
    token = (TELEGRAM_DIR / ".env").read_text(encoding="utf-8").strip().split("=", 1)[1]
    done = post_message(token, chat, text)
    if done:
        return True, "Sent to your Telegram."
    return False, ("Telegram could not be reached, so no message was sent." if done is None else
                   "Telegram refused the message. Open your bot in Telegram, press Start, then try again.")


desk.notify = lambda text: send_telegram(text)[1]


def save_token(token):
    TELEGRAM_DIR.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(TELEGRAM_DIR), prefix=".env.")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write("TELEGRAM_BOT_TOKEN=%s\n" % token)
        if os.name == "nt":
            done = subprocess.run(["icacls", tmp, "/inheritance:r", "/grant:r", "%s:F" % os.environ["USERNAME"]],
                                  capture_output=True, creationflags=NO_WINDOW, timeout=15)
            if done.returncode:
                raise OSError("could not restrict the token file")
        else:
            os.chmod(tmp, 0o600)
        os.replace(tmp, TELEGRAM_DIR / ".env")
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


# ---------------------------------------------------------------- status

def auth_state():
    path = claude_path()
    if not path:
        return False
    try:
        return bool(json.loads(run_quiet([path, "auth", "status"]).stdout).get("loggedIn"))
    except (OSError, ValueError, subprocess.SubprocessError):
        return False


def bot_count():
    if os.name != "nt":
        return 0
    script = ("@(Get-CimInstance Win32_Process -Filter \"Name='claude.exe' OR Name='node.exe' OR Name='bun.exe'\" | "
              "Where-Object { $_.CommandLine -like '*--channels*plugin:telegram*' }).Count")
    try:
        return int(run_quiet(["powershell", "-NoProfile", "-Command", script]).stdout.strip() or 0)
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def system_status(force=False):
    global _status_cache
    with _lock:
        stamp, cached = _status_cache
        if cached and not force and time.time() - stamp < 15:
            return dict(cached, token_saved=token_saved(), signals_to_telegram=token_saved() and bool(telegram_chat()))
    access = read_json(TELEGRAM_DIR / "access.json") or {}
    pending = access.get("pending")
    out = {"signals_to_telegram": token_saved() and bool(telegram_chat()), "cli": bool(claude_path()), "bun": bool(bun_path()), "signed_in": auth_state(), "token_saved": token_saved(),
           "bot_running": bot_count() > 0, "policy": access.get("dmPolicy") or "pairing",
           "allowed_users": len(access.get("allowFrom") or []),
           "pending_pairings": len(pending) if isinstance(pending, dict) else 0}
    with _lock:
        _status_cache = (time.time(), out)
    return out


def forget_status():
    global _status_cache
    with _lock:
        _status_cache = (0.0, None)


# ---------------------------------------------------------------- market and data

def alerts_module():
    spec = importlib.util.spec_from_file_location("dashboard_alerts", SKILLS / "nse-alerts" / "alerts.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def fetch_market():
    global _quote_cache
    alerts = alerts_module()
    clock = alerts.market_status(alerts.parse_now(None))
    with _lock:
        stamp, quotes, errors = _quote_cache
        fresh = time.time() - stamp < 60
    if not fresh:
        quotes, errors = alerts.get_quotes(["NIFTY", "BANKNIFTY"], pause=0.2)
        with _lock:
            _quote_cache = (time.time(), quotes, errors)
    rows = []
    for name in ("NIFTY", "BANKNIFTY"):
        q = quotes.get(name)
        if q:
            prev = q.get("prev_close")
            rows.append({"symbol": name, "price": q["price"], "prev_close": prev, "time": q.get("time"),
                         "pct": round((q["price"] / prev - 1) * 100, 2) if prev else None})
    return {"open": clock["open"], "reason": clock["reason"], "now": clock["now_ist"], "next_open": clock.get("next_open"),
            "calendar_known": clock["calendar_known"], "quotes": rows, "quote_error": bool(errors)}


def account():
    config = load_config()
    journal = Journal(JOURNAL if JOURNAL.exists() else ":memory:", config)
    try:
        report = journal.report()
        withdrawal = journal.withdrawal_status()
        state = journal.state()
        closed = [dict(r) for r in journal.closed()]
        opened = [dict(r) for r in journal.db.execute("SELECT * FROM trades WHERE closed_at IS NULL ORDER BY id DESC")]
        withdrawals = [dict(r) for r in journal.db.execute("SELECT at, amount FROM withdrawals")]
    finally:
        journal.close()
    start = float(config["starting_capital"])
    events = [(r["closed_at"], 0, r["net_pnl"], "%s #%d" % (r["instrument"], r["id"])) for r in closed]
    events += [(w["at"], 1, -w["amount"], "Withdrawal") for w in withdrawals]
    equity = start
    curve = [{"at": None, "equity": start, "label": "Start", "change": 0}]
    for at, _, change, label in sorted(events, key=lambda e: (e[0], e[1])):
        equity += change
        curve.append({"at": at[:16].replace("T", " "), "equity": round(equity, 2), "label": label, "change": round(change, 2)})
    keep = ("id", "opened_at", "closed_at", "instrument", "segment", "entry", "stop", "target", "qty", "exit", "charges", "net_pnl", "planned_risk")
    return {"start": start, "report": report, "withdrawal": withdrawal, "curve": curve,
            "trades_today": state.trades_today, "loss_streak": state.consecutive_losses,
            "open": [{k: r.get(k) for k in keep} for r in opened],
            "closed": [{k: r.get(k) for k in keep} for r in reversed(closed[-30:])], "rules": config["rules"]}


def watchlist():
    doc = read_json(TRADER / "watchlist.json")
    if not isinstance(doc, dict):
        return {"exists": False, "hits": []}
    hits = []
    for h in (doc.get("hits") or [])[:60]:
        if isinstance(h, dict):
            hits.append({k: h.get(k) for k in ("symbol", "price", "setups", "rsi", "at", "pct_over")})
    return {"exists": True, "mode": doc.get("mode"), "as_of": doc.get("as_of"), "universe": doc.get("universe"),
            "scanned": doc.get("scanned"), "failed": doc.get("failed"), "total": len(doc.get("hits") or []), "hits": hits}


def plan():
    doc = read_json(TRADER / "plan.json")
    if not isinstance(doc, dict) or not doc.get("symbol"):
        return None
    return {k: doc.get(k) for k in ("symbol", "date", "entry", "entry_time", "stop", "target", "risk_per_share", "reward_risk", "flat_by")}


def alert_rules():
    doc = read_json(TRADER / "alerts.json") or {}
    rung = (read_json(TRADER / "state" / "alerts.json") or {}).get("rung", {})
    out = []
    for r in doc.get("rules", []) if isinstance(doc, dict) else []:
        if isinstance(r, dict):
            out.append({"id": r.get("id"), "symbol": r.get("symbol"), "type": r.get("type"), "price": r.get("price"),
                        "at": r.get("at"), "pct": r.get("pct"), "date": r.get("date"), "rang": bool(rung.get(r.get("id")))})
    return out


def section(fn):
    try:
        return fn()
    except Exception:  # one failed panel must not take down the page or leak details
        return {"error": True}


def full_state(remote=False):
    with _lock:
        scan = dict(_scan)
    out = {"status": section(system_status), "market": section(fetch_market), "account": section(account),
            "watchlist": section(watchlist), "plan": section(plan), "alerts": section(alert_rules), "scan": scan,
            "updated": datetime.now(timezone.utc).isoformat()}
    if not remote:  # the forms, their progress and the key status stay on this PC
        out["desk"] = section(desk.desk_state)
    return out


# ---------------------------------------------------------------- actions

def open_window(args):
    subprocess.Popen(["powershell", "-NoExit", "-ExecutionPolicy", "Bypass"] + args, cwd=str(ROOT), env=clean_env(),
                     creationflags=NEW_CONSOLE, close_fds=True)


def action_token(body):
    token = body.get("token")
    if not isinstance(token, str) or not TOKEN_RE.match(token.strip()):
        return 400, {"ok": False, "message": "That does not look like a BotFather token. Nothing was saved."}
    token = token.strip()
    valid, username = verify_token(token)
    if valid is False:
        return 400, {"ok": False, "message": "Telegram rejected this token. Nothing was saved."}
    save_token(token)
    forget_status()
    if valid is None:
        return 200, {"ok": True, "message": "Token saved, but Telegram could not be reached to verify it."}
    return 200, {"ok": True, "message": "Token saved for @%s." % username if username else "Token saved."}


def action_token_import(_body):
    """Copies the bot token from the owner's old signal bot, with the same checks as a pasted one."""
    old = desk.bot_settings() or {}
    token = old.get("TELEGRAM_BOT_TOKEN", "")
    if not token:
        return 404, {"ok": False, "message": "The signal bot has no Telegram token on this PC."}
    code, doc = action_token({"token": token})
    chat = old.get("TELEGRAM_CHAT_ID", "")
    if code == 200 and re.fullmatch(r"\d{5,15}", chat):
        (TELEGRAM_DIR / "signal_chat").write_text(chat, encoding="utf-8")
        doc["message"] += " Paper signals will come to your chat with it."
    return code, doc


def action_telegram_test(_body):
    sent, message = send_telegram("Test message: the paper signal will come here.")
    if sent:
        return 200, {"ok": True, "message": message}
    return 409, {"ok": False, "message": message or "Press Use signal bot token first."}


def action_login(_body):
    path = claude_path()
    if not path:
        return 409, {"ok": False, "message": "Claude CLI is not installed."}
    open_window(["-Command", "& '%s' auth login" % path.replace("'", "''")])
    forget_status()
    return 200, {"ok": True, "message": "Sign-in window opened. Finish it in your browser."}


def action_bot(_body):
    status = system_status(force=True)
    if status["bot_running"]:
        return 409, {"ok": False, "message": "The bot is already running."}
    missing = [label for key, label in (("cli", "Claude CLI"), ("bun", "Bun"), ("signed_in", "Claude sign-in"), ("token_saved", "bot token")) if not status[key]]
    if missing:
        return 409, {"ok": False, "message": "Still needed: %s." % ", ".join(missing)}
    open_window(["-File", str(ROOT / "telegram" / "start.ps1")])
    forget_status()
    return 200, {"ok": True, "message": "Bot window opened. Keep it open."}


def scan_job(mode):
    script = str(SKILLS / "nse-scanner" / "scan.py")
    ok, message = False, "Scan failed."
    try:
        if not (TRADER / "universe.txt").exists():
            done = run_quiet([sys.executable, "-I", script, "universe"], timeout=90, cwd=str(ROOT))
            if done.returncode:
                raise RuntimeError((done.stderr.strip().splitlines() or ["Could not load the Nifty 500 list."])[-1])
        done = run_quiet([sys.executable, "-I", script, mode, "--quiet", "--show", "0"], timeout=540, cwd=str(ROOT))
        lines = [ln for ln in done.stdout.splitlines() if ln.strip()]
        err = done.stderr.strip().splitlines()
        wrote = next((ln for ln in lines if ln.startswith("Wrote ")), None)
        if wrote:
            ok, message = True, "Scan finished: %s" % re.sub(r"^Wrote \S+ ", "", wrote)
        else:
            message = err[-1].replace("scan.py: ", "") if err else "The scan returned no result."
    except (OSError, RuntimeError, subprocess.SubprocessError) as exc:
        message = str(exc)[:220]
    with _lock:
        _scan.update(running=False, ok=ok, message=message, finished=datetime.now(timezone.utc).isoformat())


def action_scan(body):
    mode = body.get("mode")
    if mode not in ("daily", "orb"):
        return 400, {"ok": False, "message": "Unknown scan."}
    with _lock:
        if _scan["running"]:
            return 409, {"ok": False, "message": "A scan is already running."}
        _scan.update(running=True, mode=mode, ok=None, message="Scanning...", finished=None)
    threading.Thread(target=scan_job, args=(mode,), daemon=True).start()
    return 202, {"ok": True, "message": "Scan started."}


ACTIONS = {"/api/token": action_token, "/api/token/import": action_token_import, "/api/telegram/test": action_telegram_test, "/api/login": action_login, "/api/bot/start": action_bot, "/api/scan": action_scan,
           "/api/paper/check": lambda body: desk.paper_check(JOURNAL, body),
           "/api/paper/open": lambda body: desk.paper_open(JOURNAL, body),
           "/api/paper/close": lambda body: desk.paper_close(JOURNAL, body),
           "/api/angel/save": desk.angel_save, "/api/angel/import": desk.angel_import, "/api/angel/fetch": desk.angel_fetch, "/api/backtest": desk.backtest,
           "/api/signal/update": desk.signal_update, "/api/signal/auto": desk.auto_set}


# ---------------------------------------------------------------- http

class Handler(BaseHTTPRequestHandler):
    server_version = "local"
    sys_version = ""

    def log_message(self, *_args):  # request details are never logged
        pass

    def send_body(self, code, body, ctype):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, code, doc):
        self.send_body(code, json.dumps(doc, allow_nan=False, default=str).encode("utf-8"), "application/json; charset=utf-8")

    def host_ok(self):
        port = self.server.server_port
        return self.headers.get("Host") in ("127.0.0.1:%d" % port, "localhost:%d" % port)

    def edge_ok(self):
        given = self.headers.get("X-NPT-Edge-Key", "")
        return len(EDGE_KEY) >= 32 and hmac.compare_digest(given.encode("utf-8"), EDGE_KEY.encode("utf-8"))

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/api/remote-state":
            if not self.edge_ok():
                return self.send_json(403, {"ok": False, "message": "Forbidden."})
            return self.send_json(200, full_state(remote=True))
        if not self.host_ok():
            return self.send_json(403, {"ok": False, "message": "Forbidden host."})
        if path == "/api/state":
            return self.send_json(200, full_state())
        if path in STATIC:
            name, ctype = STATIC[path]
            body = (HERE / name).read_bytes()
            if name == "index.html":
                body = body.replace(b"__CSRF__", CSRF.encode("ascii"))
            return self.send_body(200, body, ctype)
        return self.send_json(404, {"ok": False, "message": "Not found."})

    def do_POST(self):
        self.close_connection = True
        if not self.host_ok():
            return self.send_json(403, {"ok": False, "message": "Forbidden host."})
        if self.headers.get("Origin") != "http://%s" % self.headers.get("Host"):
            return self.send_json(403, {"ok": False, "message": "Forbidden origin."})
        if self.headers.get("Sec-Fetch-Site") not in (None, "same-origin"):
            return self.send_json(403, {"ok": False, "message": "Forbidden request."})
        if not hmac.compare_digest(self.headers.get("X-CSRF-Token", ""), CSRF):
            return self.send_json(403, {"ok": False, "message": "Reload the page and try again."})
        if (self.headers.get("Content-Type") or "").split(";")[0].strip().lower() != "application/json":
            return self.send_json(415, {"ok": False, "message": "JSON only."})
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.send_json(400, {"ok": False, "message": "Bad request."})
        if length < 0 or length > MAX_BODY:
            return self.send_json(413, {"ok": False, "message": "Request too large."})
        action = ACTIONS.get(self.path)
        if action is None:
            return self.send_json(404, {"ok": False, "message": "Not found."})
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
            if not isinstance(body, dict):
                raise ValueError
        except (ValueError, UnicodeDecodeError):
            return self.send_json(400, {"ok": False, "message": "Bad request."})
        try:
            code, doc = action(body)
        except (OSError, subprocess.SubprocessError):
            code, doc = 500, {"ok": False, "message": "That action failed on this PC."}
        self.send_json(code, doc)


def make_server(port=8765):
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Local NSE Paper Trader dashboard")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--open", action="store_true", help="open the dashboard in your browser")
    args = ap.parse_args(argv)
    if not 1024 <= args.port <= 65535:
        ap.error("--port must be between 1024 and 65535")
    try:
        server = make_server(args.port)
    except OSError:
        print("Port %d is in use. The dashboard may already be running." % args.port, file=sys.stderr)
        return 1
    url = "http://127.0.0.1:%d" % args.port
    print("Dashboard: %s (only this PC can open it). Press Ctrl+C to stop." % url, flush=True)
    if args.open:
        threading.Timer(0.5, webbrowser.open, args=(url,)).start()
    threading.Thread(target=desk.auto_loop, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
