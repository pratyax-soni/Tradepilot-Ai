"""Monte Carlo test of taking a fixed income from a small account every month."""
import random

SCENARIOS = [
    ("Break-even before charges", 0.40, 1.5),
    ("Solid trader", 0.45, 2.0),
    ("Excellent trader", 0.55, 2.0),
]


def simulate(win_rate, avg_win_r, capital=10000.0, risk_pct=2.0, cost=60.0, trades_per_month=20,
             months=12, monthly_target=5000.0, runs=5000, seed=42):
    """Withdraw monthly_target after each month. Success means every payment was made and capital survived."""
    rng = random.Random(seed)
    all_paid, kept, halved, finals = 0, 0, 0, []
    for _ in range(runs):
        equity, paid, was_halved = capital, 0, False
        for _ in range(months):
            for _ in range(trades_per_month):
                risk = equity * risk_pct / 100
                if risk <= cost:
                    break
                equity += (risk * avg_win_r if rng.random() < win_rate else -risk) - cost
                was_halved = was_halved or equity <= capital / 2
            if equity < monthly_target:
                break
            equity -= monthly_target
            paid += 1
            was_halved = was_halved or equity <= capital / 2
        all_paid += paid == months
        kept += paid == months and equity >= capital
        halved += was_halved
        finals.append(equity)
    finals.sort()
    return {
        "all_paid_pct": round(all_paid / runs * 100, 1),
        "reach_goal_pct": round(kept / runs * 100, 1),
        "halved_pct": round(halved / runs * 100, 1),
        "median_final": round(finals[len(finals) // 2], 2),
    }


def required_r_per_trade(capital, risk_pct, monthly_target, trades_per_month):
    return monthly_target / (capital * risk_pct / 100) / trades_per_month
