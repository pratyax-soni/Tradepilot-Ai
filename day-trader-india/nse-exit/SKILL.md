---
name: nse-exit
description: >-
  NSE Exit Planner. Sets the stop, target, reward to risk and 15:15 IST flat-by
  time before an entry on an Indian stock, Nifty or Bank Nifty. Reads nse-entry
  output or a price from the user. Use when the user asks for a stop loss,
  target, R multiple or exit plan for an NSE trade. Long side only. It never
  places orders.
argument-hint: "[--stop or-mid|or-low|price:X|pct:X|atr:K] [--target 2R|price:X]"
---

# nse-exit

Adapted from `trader-exit` in day-trader-skill (MIT, see `LICENSE`). Run from
the user's `NSE-Paper-Trader` folder so `trader/` files stay together.

```powershell
python "${CLAUDE_SKILL_DIR}/exit.py" plan --write
```

```powershell
python "${CLAUDE_SKILL_DIR}/exit.py" plan --symbol RELIANCE --entry 1500 --stop pct:1 --target 2R --setup level --write
```

```powershell
python "${CLAUDE_SKILL_DIR}/exit.py" show
```

## Steps

1. Run it after `/nse-entry` triggers, or with a price the user gives.
2. Read back the entry, stop, target, risk per unit, reward to risk and flat-by time.
3. If it refuses, give the reason. Never loosen a rule on your own.
4. Use `/nse-timemachine` to replay the plan, then `python -m npt check` for the risk gate.

## Rules

A stop is a plan, not a guarantee, and a gap can fill past it. Prices round to paise, so check the instrument's tick size at the broker. Index plans are on the index level, not an option premium. Never move a stop further away. Never place an order, connect to a broker, or ask for broker keys. This is education and tooling, not investment advice.
