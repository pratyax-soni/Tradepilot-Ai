"""Long-only EMA-cross backtest on a TradingView CSV export.

Signals use a completed bar and fill at the next open. If a bar touches both stop
and target, the stop is assumed first.
"""
import csv
from datetime import datetime, timezone

from .costs import round_trip


def load_bars(path):
    bars = []
    with open(path, newline="", encoding="utf-8-sig") as f:
        reader = csv.DictReader(f)
        fields = {name.strip().lower(): name for name in reader.fieldnames or []}
        missing = {"time", "open", "high", "low", "close"} - set(fields)
        if missing:
            raise ValueError(f"CSV is missing columns: {sorted(missing)}")
        for row in reader:
            try:
                bar = {k: float(row[fields[k]]) for k in ("open", "high", "low", "close")}
            except (TypeError, ValueError):
                continue
            raw = row[fields["time"]].strip()
            try:
                bar["time"] = datetime.fromtimestamp(float(raw), timezone.utc).isoformat()
            except ValueError:
                bar["time"] = raw
            bars.append(bar)
    return bars


def ema(values, period):
    k = 2 / (period + 1)
    out = [values[0]]
    for value in values[1:]:
        out.append(value * k + out[-1] * (1 - k))
    return out


def atr(bars, period):
    out = [bars[0]["high"] - bars[0]["low"]]
    for i in range(1, len(bars)):
        prev = bars[i - 1]["close"]
        tr = max(bars[i]["high"] - bars[i]["low"], abs(bars[i]["high"] - prev), abs(bars[i]["low"] - prev))
        out.append((out[-1] * (period - 1) + tr) / period)
    return out


def _size(segment, entry, stop, lot, cash, budget, charges):
    lots = min(int(budget / ((entry - stop) * lot)), int(cash / (entry * lot)))
    while lots > 0:
        qty = lots * lot
        if (entry - stop) * qty + round_trip(segment, entry, stop, qty, charges)["total"] <= budget:
            return qty
        lots -= 1
    return 0


def run(bars, config, segment="delivery", lot_size=1, capital=None, fast=20, slow=50,
        atr_period=14, atr_stop=1.5, reward_r=2.0, slippage_pct=0.05):
    capital = float(capital or config["starting_capital"])
    risk_pct = config["rules"]["risk_per_trade_pct"]
    slip = slippage_pct / 100
    result = {"trades": [], "skipped": 0, "start": capital}
    equity = capital
    curve = [capital]
    if len(bars) <= slow + 2:
        return _finish(result, equity, curve)

    closes = [b["close"] for b in bars]
    ef, es, vol = ema(closes, fast), ema(closes, slow), atr(bars, atr_period)
    pos = None

    def close_position(price, when, why):
        nonlocal equity, pos
        fill = price * (1 - slip)
        cost = round_trip(segment, pos["entry"], fill, pos["qty"], config["charges"])["total"]
        net = (fill - pos["entry"]) * pos["qty"] - cost
        equity += net
        curve.append(equity)
        result["trades"].append({**pos, "exit": fill, "exit_time": when, "why": why, "costs": cost, "net": net})
        pos = None

    for i in range(slow + 1, len(bars)):
        bar = bars[i]
        signal = ef[i - 2] <= es[i - 2] and ef[i - 1] > es[i - 1]
        if pos is None and signal:
            entry = bar["open"] * (1 + slip)
            stop = entry - atr_stop * vol[i - 1]
            if stop > 0:
                qty = _size(segment, entry, stop, lot_size, equity, equity * risk_pct / 100, config["charges"])
                if qty:
                    pos = {"entry_time": bar["time"], "entry": entry, "stop": stop,
                           "target": entry + reward_r * (entry - stop), "qty": qty}
                else:
                    result["skipped"] += 1
        if pos is None:
            continue
        if bar["open"] <= pos["stop"]:
            close_position(bar["open"], bar["time"], "gap_stop")
        elif bar["low"] <= pos["stop"]:
            close_position(pos["stop"], bar["time"], "stop")
        elif bar["open"] >= pos["target"]:
            close_position(bar["open"], bar["time"], "gap_target")
        elif bar["high"] >= pos["target"]:
            close_position(pos["target"], bar["time"], "target")
    if pos is not None:
        close_position(bars[-1]["close"], bars[-1]["time"], "end_of_data")
    return _finish(result, equity, curve)


def _finish(result, equity, curve):
    nets = [t["net"] for t in result["trades"]]
    wins = [n for n in nets if n > 0]
    losses = [n for n in nets if n <= 0]
    peak, max_dd = curve[0], 0.0
    for value in curve:
        peak = max(peak, value)
        max_dd = max(max_dd, (peak - value) / peak * 100)
    result.update({
        "end": round(equity, 2), "net": round(equity - result["start"], 2), "count": len(nets),
        "win_rate": round(len(wins) / len(nets) * 100, 1) if nets else 0.0,
        "profit_factor": round(sum(wins) / -sum(losses), 2) if losses and sum(losses) else None,
        "max_drawdown_pct": round(max_dd, 2),
        "costs": round(sum(t["costs"] for t in result["trades"]), 2),
    })
    return result


def split_run(bars, config, in_sample=0.7, **kwargs):
    cut = int(len(bars) * in_sample)
    return run(bars[:cut], config, **kwargs), run(bars[cut:], config, **kwargs)
