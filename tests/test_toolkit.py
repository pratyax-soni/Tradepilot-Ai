import csv
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from npt import load_config
from npt.backtest import load_bars, run
from npt.costs import round_trip
from npt.journal import Journal
from npt.reality import required_r_per_trade, simulate
from npt.risk import IST, AccountState, Idea, check, max_stop_points

MON = datetime(2026, 11, 23, 10, 0, tzinfo=IST)
TUE = datetime(2026, 11, 24, 10, 0, tzinfo=IST)


def bar(o, h, l, c, t=0):
    return {"time": str(t), "open": o, "high": h, "low": l, "close": c}


class Costs(unittest.TestCase):
    def setUp(self):
        self.c = load_config()["charges"]

    def test_option_round_trip(self):
        r = round_trip("option", 100, 110, 65, self.c)
        self.assertEqual(r["brokerage"], 40)
        self.assertEqual(r["stt"], 10.72)
        self.assertEqual(r["txn"], 4.85)
        self.assertEqual(r["stamp"], 0.2)
        self.assertEqual(r["gst"], 8.08)
        self.assertEqual(r["total"], 63.86)

    def test_intraday_brokerage_cap(self):
        self.assertEqual(round_trip("intraday", 1000, 1000, 1, self.c)["brokerage"], 0.6)
        self.assertEqual(round_trip("intraday", 100000, 100000, 1, self.c)["brokerage"], 40)

    def test_rejects_futures(self):
        with self.assertRaises(ValueError):
            round_trip("future", 1, 1, 1, self.c)


class Gate(unittest.TestCase):
    def setUp(self):
        self.cfg = load_config()
        self.state = AccountState(10000, 10000)

    def test_allows_small_stock_trade(self):
        problems, _ = check(Idea("ABC", "delivery", 100, 95, 112, 20), self.state, self.cfg, MON)
        self.assertEqual(problems, [])

    def test_blocks_wide_nifty_option_stop(self):
        problems, _ = check(Idea("NIFTY", "option", 100, 80, 140, 65, 65), self.state, self.cfg, MON)
        self.assertTrue(any("Risk" in p for p in problems))

    def test_blocks_partial_lot_short_and_futures(self):
        self.assertTrue(check(Idea("NIFTY", "option", 100, 98, 110, 10, 65), self.state, self.cfg, MON)[0])
        self.assertTrue(check(Idea("ABC", "delivery", 100, 105, 90, 1), self.state, self.cfg, MON)[0])
        self.assertTrue(check(Idea("NIFTY", "future", 100, 98, 110, 65, 65), self.state, self.cfg, MON)[0])

    def test_blocks_limits_and_time(self):
        idea = Idea("ABC", "delivery", 100, 95, 112, 20)
        for state in (AccountState(10000, 10000, trades_today=2), AccountState(10000, 10000, consecutive_losses=2),
                      AccountState(10000, 10000, realized_today=-300), AccountState(8400, 10000),
                      AccountState(10000, 10000, open_positions=1)):
            self.assertTrue(check(idea, state, self.cfg, MON)[0])
        self.assertTrue(check(idea, self.state, self.cfg, datetime(2026, 11, 22, 10, 0, tzinfo=IST))[0])
        self.assertTrue(check(idea, self.state, self.cfg, datetime(2026, 11, 23, 15, 1, tzinfo=IST))[0])

    def test_one_nifty_lot_has_tiny_stop(self):
        points = max_stop_points("option", 100, 65, 10000, self.cfg)
        self.assertGreater(points, 0)
        self.assertLess(points, 3.1)


class Backtest(unittest.TestCase):
    def setUp(self):
        self.cfg = load_config()

    def series(self, final):
        bars = [bar(100, 101, 99, 100, i) for i in range(30)]
        bars += [bar(100 - i * .2, 101 - i * .2, 99 - i * .2, 100 - i * .2, 30 + i) for i in range(30)]
        last = bars[-1]["close"]
        bars += [bar(last + i, last + i + 1, last + i - 1, last + i + .5, 60 + i) for i in range(1, 25)]
        return bars + final

    def test_entry_uses_next_open_not_signal_close(self):
        r = run(self.series([]), self.cfg, fast=3, slow=10, slippage_pct=0)
        self.assertGreater(r["count"], 0)
        first = r["trades"][0]
        opens = {b["time"]: b["open"] for b in self.series([])}
        self.assertEqual(first["entry"], opens[first["entry_time"]])

    def test_same_bar_stop_wins(self):
        bars = [bar(100, 100.5, 99.5, 100, i) for i in range(12)]
        bars += [bar(99, 99.2, 98, 98, 12), bar(98, 98.2, 97, 97, 13), bar(97, 104, 96.5, 103, 14),
                 bar(103, 140, 50, 100, 15), bar(100, 100, 100, 100, 16)]
        r = run(bars, self.cfg, fast=2, slow=5, slippage_pct=0)
        self.assertTrue(any(t["why"] in ("stop", "gap_stop") for t in r["trades"]))

    def test_csv_and_missing_columns(self):
        with tempfile.TemporaryDirectory() as d:
            good, bad = Path(d, "g.csv"), Path(d, "b.csv")
            with open(good, "w", newline="") as f:
                w = csv.writer(f); w.writerow(["time", "open", "high", "low", "close", "Volume"]); w.writerow([1700000000, 1, 2, .5, 1.5, 9]); w.writerow([1700086400, "NaN?", 2, .5, 1.5, 9])
            bad.write_text("time,open\n1,2\n")
            self.assertEqual(len(load_bars(good)), 1)
            with self.assertRaises(ValueError):
                load_bars(bad)


class JournalFlow(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.j = Journal(Path(self.tmp.name, "j.sqlite"), load_config())
        self.idea = Idea("ABC", "delivery", 100, 95, 112, 20)

    def tearDown(self):
        self.j.close()
        self.tmp.cleanup()

    def test_open_close_and_no_double_close(self):
        tid, problems, _ = self.j.open_trade(self.idea, "Trend setup", MON)
        self.assertEqual(problems, [])
        net, charges = self.j.close_trade(tid, 110, now=MON)
        self.assertAlmostEqual(net, 200 - charges, places=2)
        with self.assertRaises(ValueError):
            self.j.close_trade(tid, 111, now=MON)

    def test_blocked_trade_logged_and_reason_required(self):
        with self.assertRaises(ValueError):
            self.j.open_trade(self.idea, " ", MON)
        tid, problems, _ = self.j.open_trade(Idea("ABC", "delivery", 100, 50, 300, 20), "Too wide", MON)
        self.assertIsNone(tid)
        self.assertTrue(problems)
        self.assertEqual(self.j.db.execute("SELECT COUNT(*) c FROM blocks").fetchone()["c"], 1)

    def test_streak_reset_only_on_later_day(self):
        for _ in range(2):
            tid, _, _ = self.j.open_trade(self.idea, "Setup", MON)
            self.j.close_trade(tid, 99, now=MON)
        self.assertEqual(self.j.state(TUE).consecutive_losses, 2)
        with self.assertRaises(ValueError):
            self.j.reset_streak(MON)
        self.assertTrue(self.j.reset_streak(TUE))
        self.assertEqual(self.j.state(TUE).consecutive_losses, 0)

    def test_new_user_not_ready(self):
        self.assertFalse(self.j.report()["ready"])


class Withdrawals(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.cfg = load_config()
        self.cfg["starting_capital"] = 40000
        self.cfg["withdrawal"] = {"protected_capital": 40000, "profit_share_pct": 50.0}
        self.j = Journal(Path(self.tmp.name, "w.sqlite"), self.cfg)
        self.idea = Idea("ABC", "delivery", 100, 95, 112, 20)

    def tearDown(self):
        self.j.close()
        self.tmp.cleanup()

    def trade(self, exit_price, when):
        tid, problems, _ = self.j.open_trade(self.idea, "Setup", when)
        self.assertEqual(problems, [])
        return self.j.close_trade(tid, exit_price, now=when)[0]

    def test_no_profit_no_withdrawal(self):
        self.assertEqual(self.j.withdrawal_status(MON)["available"], 0)
        with self.assertRaises(ValueError):
            self.j.withdraw(1, now=MON)

    def test_half_of_profit_and_no_repeat(self):
        net = self.trade(112, MON)
        available = self.j.withdrawal_status(MON)["available"]
        self.assertAlmostEqual(available, net / 2, delta=0.01)
        with self.assertRaises(ValueError):
            self.j.withdraw(round(available + 0.01, 2), now=MON)
        after = self.j.withdraw(available, now=MON)
        self.assertEqual(after["available"], 0)
        self.assertGreaterEqual(after["equity"], 40000)

    def test_loss_month_blocks_old_profit(self):
        self.trade(112, MON)
        december = datetime(2026, 12, 1, 10, 0, tzinfo=IST)
        self.trade(99, december)
        status = self.j.withdrawal_status(december)
        self.assertEqual(status["available"], 0)
        self.assertIn("month", status["reason"])

    def test_open_position_blocks(self):
        self.trade(112, MON)
        self.j.open_trade(self.idea, "Setup", MON)
        self.assertEqual(self.j.withdrawal_status(MON)["available"], 0)

    def test_withdrawal_is_not_drawdown(self):
        self.trade(112, MON)
        self.j.withdraw(self.j.withdrawal_status(MON)["available"], now=MON)
        state = self.j.state(MON)
        self.assertAlmostEqual(state.peak_equity, state.equity, places=2)
        self.assertEqual(self.j.report()["max_drawdown_pct"], 0)

    def test_bad_amounts(self):
        self.trade(112, MON)
        for amount in (0, -5, float("nan"), float("inf"), 1.234):
            with self.assertRaises(ValueError):
                self.j.withdraw(amount, now=MON)


class Reality(unittest.TestCase):
    def test_required_r(self):
        self.assertAlmostEqual(required_r_per_trade(10000, 2, 5000, 20), 1.25)

    def test_simulation_repeatable(self):
        self.assertEqual(simulate(.45, 2, runs=100), simulate(.45, 2, runs=100))


if __name__ == "__main__":
    unittest.main()
