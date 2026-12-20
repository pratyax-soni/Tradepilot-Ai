---
name: nse-alerts
description: >-
  NSE Price Alerts and market clock. Turns an nse-exit plan into stop, target
  and 15:15 IST flat-by alerts, and handles price levels, percent moves, time
  alerts and the opening bell for Indian stocks, Nifty and Bank Nifty. Use when
  the user asks to be alerted at a price, to watch a paper trade, or whether
  NSE is open. It uses delayed quotes and never places orders.
argument-hint: "[clock | quote | add | check | list | reset]"
---

# nse-alerts

Adapted from `trader-alerts` in day-trader-skill (MIT, see `LICENSE`). Run from
the user's `NSE-Paper-Trader` folder so `trader/` files stay together.

```powershell
python "${CLAUDE_SKILL_DIR}/alerts.py" clock
```

```powershell
python "${CLAUDE_SKILL_DIR}/alerts.py" add --from-plan
```

```powershell
python "${CLAUDE_SKILL_DIR}/alerts.py" add --symbol NIFTY --pct 1
```

```powershell
python "${CLAUDE_SKILL_DIR}/alerts.py" check
```

Other commands: `quote SYMBOL --write`, `add --symbol X --above P`, `--below P`, `--stop P`, `--target P`, `add --at 15:15 --label "flat by close"`, `add --opening-bell`, `list`, `reset ID`.

## Steps

1. After `/nse-exit`, run `add --from-plan` and confirm the stop, target and flat-by time.
2. Run `check` while a paper trade is open. Each alert rings once.
3. Say what rang in one line. For a paper exit, the user records it with `python -m npt close`.

## Rules

An alert is a fact about a price or the clock, not an order. Quotes are free, delayed and unofficial, and a price can pass a level between checks. These alerts do not protect a real position, so a real stop must sit at the broker. The holiday list covers 2026. Never place an order, connect to a broker, ask for broker keys, or predict a price. This is education and tooling, not investment advice.
