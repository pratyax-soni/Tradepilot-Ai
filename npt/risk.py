"""Pre-trade gate. A trade with any violation is refused."""
from dataclasses import dataclass
from datetime import datetime, time, timedelta, timezone

from .costs import round_trip

IST = timezone(timedelta(hours=5, minutes=30))


@dataclass
class Idea:
    instrument: str
    segment: str
    entry: float
    stop: float
    target: float
    qty: int
    lot_size: int = 1


@dataclass
class AccountState:
    equity: float
    peak_equity: float
    realized_today: float = 0.0
    trades_today: int = 0
    consecutive_losses: int = 0
    open_positions: int = 0
    capital_in_use: float = 0.0


def _hhmm(value):
    hour, minute = value.split(":")
    return time(int(hour), int(minute))


def check(idea, state, config, now=None):
    rules = config["rules"]
    now = (now or datetime.now(IST)).astimezone(IST)
    problems = []

    if idea.segment not in ("option", "intraday", "delivery"):
        problems.append("Only buying options or stocks is allowed. Futures and option selling are blocked.")
        return problems, {}
    if not 0 < idea.stop < idea.entry < idea.target:
        problems.append("Prices must satisfy 0 < stop < entry < target (long trades only).")
        return problems, {}
    if idea.qty <= 0 or idea.lot_size <= 0 or idea.qty % idea.lot_size:
        problems.append(f"Quantity must be a positive multiple of lot size {idea.lot_size}.")
        return problems, {}

    cost_stop = round_trip(idea.segment, idea.entry, idea.stop, idea.qty, config["charges"])["total"]
    cost_target = round_trip(idea.segment, idea.entry, idea.target, idea.qty, config["charges"])["total"]
    risk = (idea.entry - idea.stop) * idea.qty + cost_stop
    reward = (idea.target - idea.entry) * idea.qty - cost_target
    capital = idea.entry * idea.qty
    allowed = state.equity * rules["risk_per_trade_pct"] / 100
    cost_share = cost_stop / risk * 100
    reward_risk = reward / risk
    metrics = {
        "capital": round(capital, 2), "risk_with_costs": round(risk, 2),
        "allowed_risk": round(allowed, 2), "costs_at_stop": cost_stop,
        "net_reward": round(reward, 2), "reward_risk": round(reward_risk, 2),
    }

    if capital > state.equity - state.capital_in_use:
        problems.append(f"Needs Rs {capital:,.2f}, more than the free capital.")
    if risk > allowed:
        problems.append(f"Risk Rs {risk:,.2f} is above the Rs {allowed:,.2f} limit.")
    if reward_risk < rules["min_reward_risk"]:
        problems.append(f"Net reward/risk {reward_risk:.2f} is below {rules['min_reward_risk']}.")
    if cost_share > rules["max_cost_share_of_risk_pct"]:
        problems.append(f"Charges are {cost_share:.0f}% of the risk, above {rules['max_cost_share_of_risk_pct']:.0f}%.")
    if state.open_positions >= rules["max_open_positions"]:
        problems.append("A position is already open.")
    if state.trades_today >= rules["max_trades_per_day"]:
        problems.append("Daily trade limit reached.")
    if state.consecutive_losses >= rules["max_consecutive_losses"]:
        problems.append("Loss streak limit reached. Review the journal, then run reset-streak on a later day.")
    if state.realized_today <= -state.equity * rules["daily_loss_limit_pct"] / 100:
        problems.append("Daily loss limit reached.")
    if state.peak_equity and (state.peak_equity - state.equity) / state.peak_equity * 100 >= rules["max_drawdown_pct"]:
        problems.append("Maximum drawdown reached. Stop and review the strategy.")
    if now.weekday() >= 5 or not _hhmm(rules["entry_start_ist"]) <= now.time() <= _hhmm(rules["entry_end_ist"]):
        problems.append(f"Outside the entry window {rules['entry_start_ist']}-{rules['entry_end_ist']} IST on weekdays.")
    return problems, metrics


def max_stop_points(segment, entry, lot_size, equity, config):
    """Largest stop distance one lot can use inside the risk limit, after charges."""
    allowed = equity * config["rules"]["risk_per_trade_pct"] / 100
    best = 0.0
    for step in range(1, int(entry * 100)):
        points = step / 100
        cost = round_trip(segment, entry, entry - points, lot_size, config["charges"])["total"]
        if points * lot_size + cost > allowed:
            break
        best = points
    return best
