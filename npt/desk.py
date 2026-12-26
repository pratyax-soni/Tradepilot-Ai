"""What the dashboard forms do: paper trades, the Angel One candle download and the backtest.

Read-only towards the broker: the only thing asked of Angel One is past candles, through
tradepilot/tools/angel-fetch.ps1. The API key is stored by that script (encrypted for this Windows
account), and so are the PIN and TOTP key if the owner saves them. A typed PIN and code are never stored.
No secret is logged or returned.
"""
import json
import math
import os
import re
import shutil
import subprocess
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

from . import ROOT, load_config
from .journal import Journal
from .risk import Idea, check

TRADEPILOT = ROOT / "tradepilot"
# The options signal bot this PC already has, next to the Project folder. Its login is read only when asked.
BOT_ENV = Path(os.environ.get("NPT_BOT_ENV") or ROOT.parent.parent / "claude bot" / ".env")
SYMBOL_RE = re.compile(r"^[A-Z0-9&-]{1,20}$")
CLIENT_RE = re.compile(r"^[A-Z0-9]{4,20}$")
KEY_RE = re.compile(r"^[A-Za-z0-9_-]{4,64}$")
PIN_RE = re.compile(r"^\d{4,6}$")
SEED_RE = re.compile(r"^[A-Z2-7]{16,128}$")
# The index has no traded volume, so it gets the multi-day swing test instead of the opening-range strategy.
SWING = ("NIFTY", "BANKNIFTY")
SEGMENTS = ("option", "intraday", "delivery")
MAX_SYMBOLS = 10
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

_paper_lock = threading.Lock()
_job_lock = threading.Lock()
_job = {"running": False, "kind": None, "ok": None, "message": "", "lines": []}
_file_cache = {}


def bad(message, code=400):
    return code, {"ok": False, "message": message}


# ---------------------------------------------------------------- paper trades

def number(body, key, label):
    value = body.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or not 0 < value < 1e7:
        raise ValueError("%s must be a number above 0." % label)
    return float(value)


def whole(body, key, label, top):
    value = body.get(key)
    if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= top:
        raise ValueError("%s must be a whole number from 1 to %d." % (label, top))
    return value


def symbol_of(value):
    name = value.strip().upper() if isinstance(value, str) else ""
    if not SYMBOL_RE.match(name):
        raise ValueError("Enter an NSE symbol such as RELIANCE or NIFTY.")
    return name


def idea_from(body, config):
    name = symbol_of(body.get("instrument"))
    segment = body.get("segment")
    if segment not in SEGMENTS:
        raise ValueError("Choose option, intraday or delivery.")
    lot = config["lot_sizes"].get(name, config["lot_sizes"]["STOCK"])
    lots = whole(body, "lots", "Quantity", 100000)
    return Idea(name, segment, number(body, "entry", "Entry"), number(body, "stop", "Stop"),
                number(body, "target", "Target"), lots * lot, lot)


def paper(journal_path, work):
    """Runs work(journal, config) alone, so two quick clicks cannot both pass the one-position rule."""
    config = load_config()
    try:
        with _paper_lock:
            journal_path.parent.mkdir(parents=True, exist_ok=True)
            journal = Journal(journal_path, config)
            try:
                return work(journal, config)
            finally:
                journal.close()
    except ValueError as exc:
        return bad(str(exc))


def paper_check(journal_path, body):
    def work(journal, config):
        idea = idea_from(body, config)
        problems, metrics = check(idea, journal.state(), config)
        return 200, {"ok": True, "allowed": not problems, "problems": problems, "metrics": metrics, "qty": idea.qty,
                     "message": "This trade fits the rules." if not problems else "The rules block this trade."}
    return paper(journal_path, work)


def paper_open(journal_path, body):
    def work(journal, config):
        idea = idea_from(body, config)
        reason = body.get("reason")
        if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
            raise ValueError("Write why you are taking this trade (up to 500 characters).")
        trade_id, problems, metrics = journal.open_trade(idea, reason)
        if problems:
            return 409, {"ok": False, "allowed": False, "problems": problems, "metrics": metrics, "qty": idea.qty,
                         "message": "The rules block this trade. Nothing was opened."}
        return 200, {"ok": True, "message": "Paper trade #%d opened." % trade_id}
    return paper(journal_path, work)


def paper_close(journal_path, body):
    def work(journal, _config):
        notes = body.get("notes") or ""
        if not isinstance(notes, str) or len(notes) > 500:
            raise ValueError("Notes can be up to 500 characters.")
        trade_id = whole(body, "id", "Trade number", 10 ** 9)
        # Zero is allowed: an option can expire worthless.
        price = 0.0 if body.get("exit") == 0 and not isinstance(body.get("exit"), bool) else number(body, "exit", "Exit price")
        net, charges = journal.close_trade(trade_id, price, notes.strip())
        return 200, {"ok": True, "message": "Trade #%d closed: net Rs %s after Rs %s charges." %
                     (trade_id, format(net, ",.2f"), format(charges, ",.2f"))}
    return paper(journal_path, work)


# ---------------------------------------------------------------- background job (one at a time)

def child_env():
    return {k: v for k, v in os.environ.items()
            if k not in ("CLAUDECODE", "NPT_EDGE_KEY") and not k.startswith("CLAUDE_CODE_")}


def job_state():
    with _job_lock:
        return dict(_job, lines=list(_job["lines"]))


def note(line):
    with _job_lock:
        _job["lines"] = (_job["lines"] + [line])[-60:]
        _job["message"] = line


def stop_tree(proc):
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True, creationflags=NO_WINDOW)
    else:
        proc.kill()


def stream(cmd, stdin_text, timeout, secrets=()):
    """Runs a command, showing its output line by line. A line holding a secret is dropped."""
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                            encoding="utf-8", errors="replace", cwd=str(TRADEPILOT), env=child_env(), creationflags=NO_WINDOW)
    timed_out = threading.Event()
    timer = threading.Timer(timeout, lambda: (timed_out.set(), stop_tree(proc)))
    timer.start()
    try:
        try:
            proc.stdin.write(stdin_text)
            proc.stdin.close()
        except OSError:
            pass
        for raw in proc.stdout:
            line = raw.strip()
            if line and not any(s and s in line for s in secrets):
                note(line[:300])
        code = proc.wait()
    finally:
        timer.cancel()
        proc.stdout.close()
    if timed_out.is_set():
        raise RuntimeError("Stopped: it took too long.")
    return code


def start_job(kind, message, work):
    with _job_lock:
        if _job["running"]:
            return bad("Wait for the running %s to finish." % _job["kind"], 409)
        _job.update(running=True, kind=kind, ok=None, message=message, lines=[])

    def run():
        ok, text = False, "It failed on this PC."
        try:
            ok, text = work()
        except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
            text = str(exc)[:220] or text
        finally:
            with _job_lock:
                _job.update(running=False, ok=ok, message=text)

    threading.Thread(target=run, daemon=True).start()
    return 202, {"ok": True, "message": message}


# ---------------------------------------------------------------- Angel One

def angel_script(step):
    return ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File",
            str(TRADEPILOT / "tools" / "angel-fetch.ps1"), "-FromDashboard", step]


def angel_saved():
    return (TRADEPILOT / ".angel.local").exists()


def angel_auto():
    """True when the PIN and TOTP setup key are saved too, so a download needs no typing."""
    try:
        doc = json.loads((TRADEPILOT / ".angel.local").read_text(encoding="utf-8"))
        return bool(doc.get("pin") and doc.get("seed"))
    except (OSError, ValueError, AttributeError):
        return False


def clean_seed(value):
    return re.sub(r"[\s=-]", "", value).upper() if isinstance(value, str) else ""


def save_login(doc):
    done = subprocess.run(angel_script("save"), input=json.dumps(doc), capture_output=True, text=True,
                          encoding="utf-8", errors="replace", timeout=40, cwd=str(TRADEPILOT), env=child_env(), creationflags=NO_WINDOW)
    return done.returncode == 0 and angel_saved()


def bot_settings():
    """The old signal bot's .env as a dict, or None. Callers must never return or print a value."""
    try:
        lines = BOT_ENV.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return None
    found = {}
    for line in lines:
        name, _, value = line.strip().partition("=")
        found[name.strip()] = value.strip().strip("\"'")
    return found


def angel_import(_body):
    """Copies the login from the signal bot's .env into this project's encrypted store. Values are never returned."""
    found = bot_settings()
    if found is None:
        return bad("The signal bot's login was not found on this PC.", 404)
    doc = {"key": found.get("SMARTAPI_API_KEY", ""), "client": found.get("SMARTAPI_CLIENT_CODE", "").upper(),
           "pin": found.get("SMARTAPI_PIN", ""), "seed": clean_seed(found.get("SMARTAPI_TOTP_SECRET", ""))}
    rules = (("key", KEY_RE, "API key"), ("client", CLIENT_RE, "client code"), ("pin", PIN_RE, "PIN"),
             ("seed", SEED_RE, "TOTP setup key"))
    wrong = [label for name, rule, label in rules if not rule.match(doc[name])]
    if wrong:
        return bad("The signal bot has no usable %s. Nothing was saved." % ", ".join(wrong), 409)
    if not save_login(doc):
        return bad("The login could not be saved on this PC.", 500)
    return 200, {"ok": True, "message": "Login copied from the signal bot, encrypted for your Windows account. Now press Download data."}


def angel_save(body):
    key, client = body.get("key"), body.get("client")
    key = key.strip() if isinstance(key, str) else ""
    client = client.strip().upper() if isinstance(client, str) else ""
    if not KEY_RE.match(key):
        return bad("That does not look like a SmartAPI key. Nothing was saved.")
    if not CLIENT_RE.match(client):
        return bad("That does not look like an Angel One client code. Nothing was saved.")
    doc = {"key": key, "client": client}
    pin, seed = body.get("pin"), clean_seed(body.get("seed"))
    pin = pin.strip() if isinstance(pin, str) else ""
    if pin or seed:
        if not PIN_RE.match(pin):
            return bad("Enter your 4 to 6 digit Angel One PIN together with the TOTP key. Nothing was saved.")
        if re.fullmatch(r"\d{6}", seed):
            return bad("That is the 6-digit code. This box needs the long TOTP key. Nothing was saved.")
        if not SEED_RE.match(seed):
            return bad("That is not a TOTP key: it has only letters and the digits 2 to 7. "
                       "Check that you did not copy the app's Secret Key. Nothing was saved.")
        doc.update(pin=pin, seed=seed)
    if not save_login(doc):
        return bad("The key could not be saved on this PC.", 500)
    return 200, {"ok": True, "message": "Saved, encrypted for your Windows account."}


def angel_fetch(body):
    if not angel_saved():
        return bad("Save the API key and client code first.", 409)
    pin, totp, names = body.get("pin"), body.get("totp"), body.get("symbols")
    auto = pin in (None, "") and totp in (None, "") and angel_auto()
    if auto:
        pin = totp = ""
    elif not isinstance(pin, str) or not re.fullmatch(r"\d{4,6}", pin):
        return bad("The PIN is the 4 to 6 digit number you use to log in to Angel One.")
    if not auto and (not isinstance(totp, str) or not re.fullmatch(r"\d{6}", totp)):
        return bad("This box needs the 6-digit code. To use the long TOTP key, press Change login and enter it there.")
    try:
        months = whole(body, "months", "Months", 60)
        symbols = list(dict.fromkeys(symbol_of(s) for s in names.split(",") if s.strip())) if isinstance(names, str) else []
    except ValueError as exc:
        return bad(str(exc))
    if not 1 <= len(symbols) <= MAX_SYMBOLS:
        return bad("Enter 1 to %d stocks, separated by commas." % MAX_SYMBOLS)

    return start_job("download", "Connecting to Angel One...", lambda: download(symbols, months, pin, totp))


def download(symbols, months, pin="", totp=""):
    cmd = angel_script("fetch") + ["-Symbols", ",".join(symbols), "-Months", str(months)]
    code = stream(cmd, json.dumps({"pin": pin, "totp": totp}), 1800, (totp,))
    if code == 0:
        return True, "Download finished. Now run the backtest."
    lines = job_state()["lines"]
    if lines and "AB1007" in lines[-1]:
        return False, ("Angel One says the client code or PIN is wrong. Press Change login and enter the current ones. "
                       "Do not keep retrying: repeated wrong PINs can lock the account.")
    return False, "Download failed: %s" % (lines[-1] if lines else "no reply from Angel One.")


# ---------------------------------------------------------------- backtest

def tick_paise(symbol):
    """The exchange tick from Angel One's instrument list, or None when the list is not here yet."""
    path = TRADEPILOT / "data" / "angel-instruments.json"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return None
    hit = re.search(r'\{[^{}]*"symbol":"%s-EQ"[^{}]*"exch_seg":"NSE"[^{}]*"tick_size":"([\d.]+)"' % re.escape(symbol), text)
    tick = float(hit.group(1)) if hit else 0
    return int(tick) if tick >= 1 and tick == int(tick) else None


def describe(path):
    """Dates and bars per day of one candle file, remembered until the file changes."""
    stat = path.stat()
    stamp = (stat.st_mtime_ns, stat.st_size)
    if _file_cache.get(path, (None,))[0] == stamp:
        return _file_cache[path][1]
    days, volume = {}, False
    with open(path, encoding="utf-8") as fh:
        next(fh, None)
        for line in fh:
            first = line.split(",", 1)[0].strip()
            try:
                second = int(first) if first.isdigit() else datetime.fromisoformat(first.replace("Z", "+00:00")).timestamp()
            except ValueError:
                continue
            day = int((second + 19800) // 86400)  # days since 1970 on the IST calendar
            days[day] = days.get(day, 0) + 1
            volume = volume or line.rstrip().rsplit(",", 1)[-1] not in ("", "0")
    days = {(datetime(1970, 1, 1) + timedelta(days=d)).date().isoformat(): n for d, n in days.items()}
    counts = sorted(days.values())
    out = {"symbol": path.name[:-len("_5m.csv")], "from": min(days, default=None), "to": max(days, default=None), "days": len(days),
           "months": len({d[:7] for d in days}), "bars": counts[len(counts) // 2] if counts else 0,
           "saved": datetime.fromtimestamp(stat.st_mtime).strftime("%d %b, %H:%M"), "volume": volume}
    _file_cache[path] = (stamp, out)
    return out


def candle_files():
    out = []
    for path in sorted((TRADEPILOT / "data").glob("*_5m.csv")):
        try:
            out.append(describe(path))
        except OSError:
            continue
    return out


def report_of(symbol):
    path = TRADEPILOT / "data" / ("%s_report.json" % symbol)
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        m, gate = doc["metrics"], doc["gate"]
        return {"symbol": symbol, "at": datetime.fromtimestamp(path.stat().st_mtime).strftime("%d %b, %H:%M"),
                "from": doc["audit"]["firstDate"], "to": doc["audit"]["lastDate"], "trades": m["trades"],
                "net": m["netPnl"] / 100, "charges": m["totalCharges"] / 100, "win_rate": m["winRatePct"],
                "profit_factor": m["profitFactor"], "drawdown": m["maxDrawdownPct"], "gate": bool(gate["met"]), "reasons": gate["reasons"]}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def swing_report_of(symbol):
    path = TRADEPILOT / "data" / "swing_report.json"
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
        m = doc["markets"][symbol]
        return {"symbol": symbol, "kind": "swing", "at": datetime.fromtimestamp(path.stat().st_mtime).strftime("%d %b, %H:%M"),
                "from": m["from"], "to": m["to"], "trades": m["trades"], "lot": m["lot"], "option_net": m["optionNet"], "index_pct": m["totalPct"],
                "win_rate": m["optionWinPct"], "cost": m["cost"], "worst": m["worst"], "fall": m["fall"], "years": m["years"],
                "passed": bool(doc["pass"]), "reasons": doc["fails"]}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def swing(symbol, node, tsx):
    """Runs research/swing-v1-rules.md on its build period only. The sealed period is never opened from here."""
    def work():
        report = TRADEPILOT / "data" / "swing_report.json"
        started = time.time()
        code = stream([node, str(tsx), "packages/core/src/cli/swing.ts", "--json", "data/swing_report.json"], "", 300)
        if code or not report.is_file() or report.stat().st_mtime < started - 2:
            lines = job_state()["lines"]
            return False, "Test failed: %s" % (lines[-1] if lines else "no output.")
        return True, "Swing test finished for %s." % symbol

    return start_job("backtest", "Testing %s..." % symbol, work)


def notify(text):
    """Set by the dashboard server: sends text to the owner's Telegram and returns one line about it, or None."""
    return None


def signal_text(signal):
    """The paper signal as a short message."""
    actions = {"WAITING": "waiting for the first new day", "NONE": "no trade", "HOLD": "hold", "CLOSE": "close the trade",
               "BUY_CALL": "paper buy Call", "BUY_PUT": "paper buy Put"}
    try:
        lines = ["PAPER SIGNAL, not advice"]
        for m in signal["markets"]:
            name = "Nifty" if m["market"] == "NIFTY" else "Bank Nifty"
            lines += ["", "%s (%s): %s" % (name, m["date"], actions.get(m["action"], m["action"])), "Index at 3:05 pm: %.2f" % m["price"]]
            o = m.get("open")
            if o:
                call = o["direction"] == "LONG"
                lines += ["%s %d, bought %s, day %d of %d" % ("Call" if call else "Put", m["strike"], o["entryDate"], o["heldDays"], m["maxHold"]),
                          "Close if index is %s %.2f" % ("below" if call else "above", o["stop"])]
        s = signal["stats"]
        lines += ["", "Closed paper trades: %d of %d" % (s["trades"], s["needed"])]
        if s["trades"]:
            lines.append("Option estimate so far, 1 lot: Rs %d" % round(s["optionNet"]))
        return "\n".join(lines + ["This strategy failed its past-data test. Do not use real money."])
    except (KeyError, TypeError, ValueError):
        return None


def signal_state():
    try:
        return json.loads((TRADEPILOT / "data" / "swing_signal.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def ist_now():
    return datetime.now(timezone.utc) + timedelta(minutes=330)


def signal_update(_body, finish=None):
    """Fetches the newest index candles, then works out the paper signal (research/swing-paper-rules.md).

    `finish(ok, text)` replaces the usual Telegram message and returns the line to show."""
    if not angel_auto():
        return bad("Save your full login in the Angel One card first, with the PIN and the long TOTP key.", 409)
    node = shutil.which("node")
    tsx = TRADEPILOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
    if not node or not tsx.is_file():
        return bad("Run npm install in the tradepilot folder first.", 409)
    last = {f["symbol"]: f["to"] for f in candle_files()}
    if not all(last.get(s) for s in SWING):
        return bad("Download NIFTY,BANKNIFTY for 60 months in the Angel One card first.", 409)
    behind = ist_now().date() - datetime.fromisoformat(min(last[s] for s in SWING)).date()
    months = min(60, max(0, behind.days) // 28 + 1)

    def work():
        ok, text = download(SWING, months)
        if not ok:
            return ok, text
        report = TRADEPILOT / "data" / "swing_signal.json"
        started = time.time()
        code = stream([node, str(tsx), "packages/core/src/cli/swing.ts", "--signal", "data/swing_signal.json"], "", 300)
        if code or not report.is_file() or report.stat().st_mtime < started - 2:
            lines = job_state()["lines"]
            return False, "The signal could not be worked out: %s" % (lines[-1] if lines else "no output.")
        return True, "Signal updated."

    def run():
        ok, text = work()
        if finish:
            return ok, finish(ok, text)
        return ok, with_message(text) if ok else text

    return start_job("signal", "Getting the newest Nifty and Bank Nifty data...", run)


def with_message(line):
    text = signal_text(signal_state())
    sent = notify(text) if text else None
    return line + (" " + sent if sent else "")


# The automatic update: once each weekday from 3:20 pm IST, while the dashboard is running.
AUTO_FROM, AUTO_TO = 15 * 60 + 20, 23 * 60
AUTO_TRIES, AUTO_GAP = 3, 15 * 60


def auto_state():
    try:
        doc = json.loads((TRADEPILOT / "data" / "signal_auto.json").read_text(encoding="utf-8"))
        return doc if isinstance(doc, dict) else {}
    except (OSError, ValueError):
        return {}


def auto_save(**change):
    doc = dict(auto_state(), **change)
    path = TRADEPILOT / "data" / "signal_auto.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(doc), encoding="utf-8")
    os.replace(tmp, path)


def auto_set(body):
    on = body.get("on")
    if not isinstance(on, bool):
        return bad("Choose on or off.")
    if on and not angel_auto():
        return bad("Save your full login in the Angel One card first, with the PIN and the long TOTP key.", 409)
    auto_save(on=on, last=None)
    return 200, {"ok": True, "message": "Automatic update is on: weekdays at 3:20 pm." if on else "Automatic update is off."}


def signal_is_from(day):
    try:
        return min(m["date"] for m in signal_state()["markets"]) == day
    except (KeyError, TypeError, ValueError):
        return False


def auto_tick(now):
    """Starts today's update when it is due. True when one was started."""
    doc, today, minute = auto_state(), now.date().isoformat(), now.hour * 60 + now.minute
    if not doc.get("on") or now.weekday() > 4 or not AUTO_FROM <= minute < AUTO_TO or doc.get("done") == today:
        return False
    if signal_is_from(today):  # the owner already pressed the button
        auto_save(done=today)
        return False
    tries = doc.get("tries", 0) if doc.get("day") == today else 0
    if job_state()["running"] or (tries and now.timestamp() < doc.get("next", 0)):
        return False
    tries += 1
    stamp = now.strftime("%d %b, %H:%M")

    def finish(ok, text):
        if ok and signal_is_from(today):
            line = with_message(text)
            auto_save(done=today, last="%s: %s" % (stamp, line))
            return line
        lines = job_state()["lines"]
        # A refused login is never tried again by itself: repeated tries can lock the account.
        safe = ok or any("Signed in to SmartAPI" in x for x in lines) or bool(lines and re.search(r"fetch failed|rate limit", lines[-1]))
        if not safe:
            auto_save(on=False, last="%s: stopped. %s" % (stamp, text))
            notify("The automatic paper signal is now OFF. Angel One did not accept the login. Check it on the dashboard.")
            return "Automatic update stopped. " + text
        if tries >= AUTO_TRIES:
            line = "No new market data today, perhaps a holiday." if ok else text
            auto_save(done=today, last="%s: %s" % (stamp, line))
            if not ok:
                notify("No paper signal today: the data could not be downloaded.")
            return line
        return "No data for today yet. Trying again in 15 minutes." if ok else text + " Trying again in 15 minutes."

    auto_save(day=today, tries=tries, next=now.timestamp() + AUTO_GAP)
    code, reply = signal_update({}, finish)
    if code != 202:
        auto_save(done=today, last="%s: %s" % (stamp, reply["message"]))
    return code == 202


def auto_loop():
    while True:
        try:
            auto_tick(ist_now())
        except Exception as exc:  # keep the clock alive; the next minute tries again
            print("automatic signal: %s" % type(exc).__name__, flush=True)
        time.sleep(30)


def backtest(body):
    try:
        symbol = symbol_of(body.get("symbol"))
    except ValueError as exc:
        return bad(str(exc))
    path = TRADEPILOT / "data" / ("%s_5m.csv" % symbol)
    if not path.is_file():
        return bad("There is no downloaded data for %s." % symbol, 404)
    if symbol not in SWING and not describe(path)["volume"]:
        return bad("%s is an index with no traded volume, and this strategy needs it. Choose NIFTY, BANKNIFTY or a stock." % symbol, 409)
    node = shutil.which("node")
    tsx = TRADEPILOT / "node_modules" / "tsx" / "dist" / "cli.mjs"
    if not node or not tsx.is_file():
        return bad("Run npm install in the tradepilot folder first.", 409)
    if symbol in SWING:
        return swing(symbol, node, tsx)

    def work():
        info = describe(path)
        train = 6 if info["months"] >= 8 else 1
        tick = tick_paise(symbol)
        report = TRADEPILOT / "data" / ("%s_report.json" % symbol)
        started = time.time()
        code = stream([node, str(tsx), "packages/core/src/cli/backtest.ts", "--mode", "B", "--symbol", symbol,
                       "--csv", "data/%s" % path.name, "--tick", str(tick or 10), "--bars", str(info["bars"] or 75),
                       "--train", str(train), "--test", "1", "--json", "data/%s" % report.name], "", 900)
        if code or not report.is_file() or report.stat().st_mtime < started - 2:
            lines = job_state()["lines"]
            return False, "Backtest failed: %s" % (lines[-1] if lines else "no output.")
        return True, "Backtest finished for %s.%s" % (symbol, "" if tick else " Price tick not known, so 10 paise was used.")

    return start_job("backtest", "Testing %s..." % symbol, work)


def desk_state():
    files = candle_files()
    return {"angel_saved": angel_saved(), "angel_auto": angel_auto(), "bot_login": BOT_ENV.is_file(), "job": job_state(), "files": files, "signal": signal_state(),
            "signal_auto": {"on": bool(auto_state().get("on")), "last": auto_state().get("last")},
            "reports": [r for r in (swing_report_of(f["symbol"]) if f["symbol"] in SWING else report_of(f["symbol"]) for f in files) if r],
            "lots": load_config()["lot_sizes"]}
