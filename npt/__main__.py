import argparse
import sys

from . import ROOT, load_config
from .backtest import load_bars, split_run
from .costs import round_trip
from .journal import Journal
from .reality import SCENARIOS, required_r_per_trade, simulate
from .risk import Idea, check, max_stop_points


def lot_for(config, instrument):
    return config["lot_sizes"].get(instrument.upper(), config["lot_sizes"]["STOCK"])


def cmd_reality(args, config):
    capital = float(config["starting_capital"])
    risk_pct = config["rules"]["risk_per_trade_pct"]
    print(f"Target Rs {args.target:,.0f}/month on Rs {capital:,.0f} = {args.target / capital * 100:.1f}% a month")
    print(f"Needs +{required_r_per_trade(capital, risk_pct, args.target, args.trades):.2f}R per trade after charges, over {args.trades} trades a month\n")
    print(f"One-lot fit at {risk_pct:g}% risk (Rs {capital * risk_pct / 100:,.0f}), example premium Rs 100:")
    for name in ("NIFTY", "BANKNIFTY"):
        lot = config["lot_sizes"][name]
        print(f"  {name}: lot {lot}, capital Rs {100 * lot:,}, largest stop {max_stop_points('option', 100, lot, capital, config):.2f} points")
    print(f"\n12-month simulation, withdrawing Rs {args.target:,.0f} every month (5,000 runs, Rs 60 charges a trade):")
    for name, win, reward in SCENARIOS:
        s = simulate(win, reward, capital, risk_pct, 60.0, args.trades, 12, args.target)
        print(f"  {name} ({win:.0%} wins, {reward}R): all 12 paid {s['all_paid_pct']}%, paid and capital intact {s['reach_goal_pct']}%, halved {s['halved_pct']}%, median end Rs {s['median_final']:,.0f}")


def cmd_costs(args, config):
    for key, value in round_trip(args.segment, args.buy, args.sell, args.qty, config["charges"]).items():
        print(f"{key:10} Rs {value:,.2f}")


def idea_from(args, config):
    lot = lot_for(config, args.instrument)
    return Idea(args.instrument.upper(), args.segment, args.entry, args.stop, args.target, args.lots * lot, lot)


def cmd_check(args, config):
    j = Journal(args.db, config)
    problems, metrics = check(idea_from(args, config), j.state(), config)
    j.close()
    print(metrics)
    print("ALLOWED" if not problems else "BLOCKED\n- " + "\n- ".join(problems))
    return 1 if problems else 0


def cmd_open(args, config):
    j = Journal(args.db, config)
    trade_id, problems, metrics = j.open_trade(idea_from(args, config), args.reason)
    j.close()
    if problems:
        print("BLOCKED\n- " + "\n- ".join(problems))
        return 1
    print(f"Paper trade #{trade_id} opened. {metrics}")
    return 0


def cmd_close(args, config):
    j = Journal(args.db, config)
    net, charges = j.close_trade(args.id, args.exit, args.notes)
    j.close()
    print(f"Closed #{args.id}: net Rs {net:,.2f} after Rs {charges:,.2f} charges")


def cmd_report(args, config):
    j = Journal(args.db, config)
    r = j.report()
    j.close()
    print(f"Closed {r['closed']} | Equity Rs {r['equity']:,.2f} | Net Rs {r['net']:,.2f} | Charges Rs {r['charges']:,.2f} | Withdrawn Rs {r['withdrawn']:,.2f}")
    print(f"Win rate {r['win_rate']}% | Avg {r['avg_r']}R | Profit factor {r['profit_factor']} | Max DD {r['max_drawdown_pct']}%\n")
    for name, passed in r["gates"].items():
        print(f"[{'x' if passed else ' '}] {name}")
    print("\nPaper checklist passed. This still does not prove a real edge." if r["ready"] else "\nKeep paper trading.")


def print_withdrawal(s):
    print(f"Equity Rs {s['equity']:,.2f} | Protected Rs {s['protected']:,.2f} | This month Rs {s['month_pnl']:,.2f} | "
          f"Withdrawn Rs {s['withdrawn']:,.2f}")
    print(f"Can withdraw now: Rs {s['available']:,.2f}" + (f" ({s['reason']})" if s["reason"] else ""))


def cmd_withdrawable(args, config):
    j = Journal(args.db, config)
    status = j.withdrawal_status()
    j.close()
    print_withdrawal(status)


def cmd_withdraw(args, config):
    j = Journal(args.db, config)
    try:
        status = j.withdraw(args.amount, args.note)
    finally:
        j.close()
    print(f"Recorded a paper withdrawal of Rs {args.amount:,.2f}. No real money moved.")
    print_withdrawal(status)


def cmd_reset(args, config):
    j = Journal(args.db, config)
    j.reset_streak()
    j.close()
    print("Loss streak reset.")


def cmd_backtest(args, config):
    bars = load_bars(args.csv)
    lot = lot_for(config, args.instrument)
    first, second = split_run(bars, config, segment=args.segment, lot_size=lot, slippage_pct=args.slippage)
    for label, r in (("Build period (70%)", first), ("Unseen period (30%)", second)):
        print(f"{label}: trades {r['count']}, skipped {r['skipped']}, win {r['win_rate']}%, PF {r['profit_factor']}, "
              f"net Rs {r['net']:,.2f}, charges Rs {r['costs']:,.2f}, max DD {r['max_drawdown_pct']}%")


def add_idea(parser):
    parser.add_argument("instrument")
    parser.add_argument("--segment", choices=["option", "intraday", "delivery"], required=True)
    parser.add_argument("--entry", type=float, required=True)
    parser.add_argument("--stop", type=float, required=True)
    parser.add_argument("--target", type=float, required=True)
    parser.add_argument("--lots", type=int, default=1, help="Lots, or shares for a stock")


def main(argv=None):
    parser = argparse.ArgumentParser(prog="npt", description="NSE paper-trading toolkit (no live orders)")
    parser.add_argument("--db", default=str(ROOT / "data" / "journal.sqlite"))
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("reality"); p.add_argument("--target", type=float, default=5000); p.add_argument("--trades", type=int, default=20); p.set_defaults(fn=cmd_reality)
    p = sub.add_parser("costs"); p.add_argument("segment", choices=["option", "intraday", "delivery"]); p.add_argument("--buy", type=float, required=True); p.add_argument("--sell", type=float, required=True); p.add_argument("--qty", type=int, required=True); p.set_defaults(fn=cmd_costs)
    p = sub.add_parser("check"); add_idea(p); p.set_defaults(fn=cmd_check)
    p = sub.add_parser("open"); add_idea(p); p.add_argument("--reason", required=True); p.set_defaults(fn=cmd_open)
    p = sub.add_parser("close"); p.add_argument("id", type=int); p.add_argument("--exit", type=float, required=True); p.add_argument("--notes", default=""); p.set_defaults(fn=cmd_close)
    p = sub.add_parser("report"); p.set_defaults(fn=cmd_report)
    p = sub.add_parser("withdrawable"); p.set_defaults(fn=cmd_withdrawable)
    p = sub.add_parser("withdraw"); p.add_argument("amount", type=float); p.add_argument("--note", default=""); p.set_defaults(fn=cmd_withdraw)
    p = sub.add_parser("reset-streak"); p.set_defaults(fn=cmd_reset)
    p = sub.add_parser("backtest"); p.add_argument("csv"); p.add_argument("--instrument", default="STOCK"); p.add_argument("--segment", choices=["option", "intraday", "delivery"], default="delivery"); p.add_argument("--slippage", type=float, default=0.05); p.set_defaults(fn=cmd_backtest)

    args = parser.parse_args(argv)
    (ROOT / "data").mkdir(exist_ok=True)
    config = load_config()
    try:
        return args.fn(args, config) or 0
    except (ValueError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
