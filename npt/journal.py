"""SQLite paper-trade journal. Every entry must pass the risk gate."""
import math
import sqlite3
from datetime import datetime

from .costs import round_trip
from .risk import IST, AccountState, Idea, check

SCHEMA = """
CREATE TABLE IF NOT EXISTS trades (
  id INTEGER PRIMARY KEY, opened_at TEXT NOT NULL, closed_at TEXT, instrument TEXT NOT NULL,
  segment TEXT NOT NULL, entry REAL NOT NULL, stop REAL NOT NULL, target REAL NOT NULL,
  qty INTEGER NOT NULL, lot_size INTEGER NOT NULL, planned_risk REAL NOT NULL, reason TEXT NOT NULL,
  exit REAL, charges REAL, net_pnl REAL, notes TEXT);
CREATE TABLE IF NOT EXISTS blocks (id INTEGER PRIMARY KEY, at TEXT NOT NULL, instrument TEXT, problems TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS withdrawals (id INTEGER PRIMARY KEY, at TEXT NOT NULL, amount REAL NOT NULL CHECK (amount > 0), note TEXT);
"""


class Journal:
    def __init__(self, path, config):
        self.config = config
        self.db = sqlite3.connect(str(path))
        self.db.row_factory = sqlite3.Row
        self.db.executescript(SCHEMA)

    def close(self):
        self.db.close()

    def closed(self):
        return self.db.execute("SELECT * FROM trades WHERE closed_at IS NOT NULL ORDER BY closed_at, id").fetchall()

    def _curve(self):
        """Equity, peak and drawdown. A withdrawal lowers the peak too, so it never counts as a loss."""
        events = [(r["closed_at"], 0, r["net_pnl"]) for r in self.closed()]
        events += [(w["at"], 1, -w["amount"]) for w in self.db.execute("SELECT at, amount FROM withdrawals")]
        equity = peak = float(self.config["starting_capital"])
        max_dd = 0.0
        for _, is_withdrawal, change in sorted(events, key=lambda e: (e[0], e[1])):
            equity += change
            if is_withdrawal:
                peak += change
            else:
                peak = max(peak, equity)
                max_dd = max(max_dd, (peak - equity) / peak * 100)
        return equity, peak, max_dd

    def withdrawal_status(self, now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        rule = self.config["withdrawal"]
        rows = self.closed()
        pnl = sum(r["net_pnl"] for r in rows)
        month = now.date().isoformat()[:7]
        month_pnl = sum(r["net_pnl"] for r in rows if r["closed_at"][:7] == month)
        withdrawn = self.db.execute("SELECT COALESCE(SUM(amount), 0) s FROM withdrawals").fetchone()["s"]
        has_open = self.db.execute("SELECT COUNT(*) c FROM trades WHERE closed_at IS NULL").fetchone()["c"] > 0
        protected = float(rule["protected_capital"])
        equity = self._curve()[0]
        profit = float(self.config["starting_capital"]) + pnl - protected
        allowed = max(0.0, profit * rule["profit_share_pct"] / 100) - withdrawn
        allowed = max(0.0, min(allowed, equity - protected))
        reason = ""
        if has_open:
            reason, allowed = "Close the open position first.", 0.0
        elif month_pnl <= 0:
            reason, allowed = "No withdrawal in a month without net profit.", 0.0
        elif allowed <= 0:
            reason = "No profit above the protected capital is available."
        return {"available": math.floor(allowed * 100 + 1e-6) / 100, "equity": round(equity, 2),
                "protected": protected, "month_pnl": round(month_pnl, 2),
                "withdrawn": round(withdrawn, 2), "reason": reason}

    def withdraw(self, amount, note="", now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        if not math.isfinite(amount) or amount <= 0 or round(amount, 2) != amount:
            raise ValueError("Amount must be positive, with at most 2 decimal places.")
        status = self.withdrawal_status(now)
        if amount > status["available"]:
            why = f" {status['reason']}" if status["reason"] else ""
            raise ValueError(f"Only Rs {status['available']:,.2f} can be withdrawn.{why}")
        with self.db:
            self.db.execute("INSERT INTO withdrawals(at, amount, note) VALUES (?,?,?)", (now.isoformat(), amount, note))
        return self.withdrawal_status(now)

    def state(self, now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        today = now.date().isoformat()
        rows = self.closed()
        equity, peak, _ = self._curve()
        reset = self.db.execute("SELECT value FROM meta WHERE key='streak_reset_id'").fetchone()
        reset_id = int(reset["value"]) if reset else 0
        streak = 0
        for row in reversed(rows):
            if row["id"] <= reset_id or row["net_pnl"] > 0:
                break
            streak += 1
        opened = self.db.execute("SELECT entry, qty FROM trades WHERE closed_at IS NULL").fetchall()
        trades_today = self.db.execute("SELECT COUNT(*) c FROM trades WHERE substr(opened_at,1,10)=?", (today,)).fetchone()["c"]
        realized = sum(r["net_pnl"] for r in rows if r["closed_at"][:10] == today)
        return AccountState(equity, peak, realized, trades_today, streak, len(opened),
                            sum(r["entry"] * r["qty"] for r in opened))

    def open_trade(self, idea: Idea, reason, now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        if not reason.strip():
            raise ValueError("A written reason is required.")
        problems, metrics = check(idea, self.state(now), self.config, now)
        if problems:
            with self.db:
                self.db.execute("INSERT INTO blocks(at, instrument, problems) VALUES (?,?,?)",
                                (now.isoformat(), idea.instrument, " | ".join(problems)))
            return None, problems, metrics
        with self.db:
            cur = self.db.execute(
                """INSERT INTO trades(opened_at, instrument, segment, entry, stop, target, qty, lot_size, planned_risk, reason)
                   VALUES (?,?,?,?,?,?,?,?,?,?)""",
                (now.isoformat(), idea.instrument, idea.segment, idea.entry, idea.stop, idea.target,
                 idea.qty, idea.lot_size, metrics["risk_with_costs"], reason.strip()))
        return cur.lastrowid, [], metrics

    def close_trade(self, trade_id, exit_price, notes="", now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        row = self.db.execute("SELECT * FROM trades WHERE id=? AND closed_at IS NULL", (trade_id,)).fetchone()
        if row is None:
            raise ValueError(f"No open trade with ID {trade_id}.")
        if exit_price < 0:
            raise ValueError("Exit price cannot be negative.")
        charges = round_trip(row["segment"], row["entry"], exit_price, row["qty"], self.config["charges"])["total"]
        net = round((exit_price - row["entry"]) * row["qty"] - charges, 2)
        with self.db:
            self.db.execute("UPDATE trades SET closed_at=?, exit=?, charges=?, net_pnl=?, notes=? WHERE id=? AND closed_at IS NULL",
                            (now.isoformat(), exit_price, charges, net, notes, trade_id))
        return net, charges

    def reset_streak(self, now=None):
        now = (now or datetime.now(IST)).astimezone(IST)
        rows = self.closed()
        if not rows:
            return False
        if rows[-1]["closed_at"][:10] == now.date().isoformat():
            raise ValueError("The loss streak can only be reset on a later day.")
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO meta(key, value) VALUES ('streak_reset_id', ?)", (str(rows[-1]["id"]),))
        return True

    def report(self):
        rows = self.closed()
        nets = [r["net_pnl"] for r in rows]
        wins, losses = [n for n in nets if n > 0], [n for n in nets if n <= 0]
        equity, _, max_dd = self._curve()
        withdrawn = self.db.execute("SELECT COALESCE(SUM(amount), 0) s FROM withdrawals").fetchone()["s"]
        pf = sum(wins) / -sum(losses) if losses and sum(losses) else None
        r_values = [r["net_pnl"] / r["planned_risk"] for r in rows if r["planned_risk"]]
        blocks = 0
        if rows:
            first = rows[-20:][0]["opened_at"]
            blocks = self.db.execute("SELECT COUNT(*) c FROM blocks WHERE at >= ?", (first,)).fetchone()["c"]
        g = self.config["graduation"]
        gates = {
            f"At least {g['min_closed_trades']} closed trades": len(rows) >= g["min_closed_trades"],
            "Net profit after charges": sum(nets) > 0,
            f"Profit factor at least {g['min_profit_factor']}": pf is not None and pf >= g["min_profit_factor"],
            f"Max drawdown within {g['max_drawdown_pct']}%": max_dd <= g["max_drawdown_pct"],
            f"At most {g['max_rule_blocks_last_20']} rule blocks in last 20 trades": blocks <= g["max_rule_blocks_last_20"],
        }
        return {
            "closed": len(rows), "equity": round(equity, 2), "net": round(sum(nets), 2),
            "withdrawn": round(withdrawn, 2),
            "charges": round(sum(r["charges"] for r in rows), 2),
            "win_rate": round(len(wins) / len(rows) * 100, 1) if rows else 0.0,
            "avg_r": round(sum(r_values) / len(r_values), 2) if r_values else 0.0,
            "profit_factor": round(pf, 2) if pf is not None else None,
            "max_drawdown_pct": round(max_dd, 2), "gates": gates, "ready": all(gates.values()),
        }
