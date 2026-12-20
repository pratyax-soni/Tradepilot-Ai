---
name: nse-scanner
description: >-
  NSE Chart Scanner. Scans the Nifty 500, Nifty or Bank Nifty for chart rules:
  20-day closing breakout, bull flag, 20-day average reclaim, oversold, oversold
  bounce, and 15-minute opening-range breakouts on 5-minute bars. Use when the
  user asks to scan Indian stocks, find NSE setups, or build an NSE watchlist.
  It lists charts that match a rule and never places orders.
argument-hint: "[universe | daily | orb] [--symbols A,B] [--at HH:MM]"
---

# nse-scanner

Adapted from `trader-scanner` in day-trader-skill (MIT, see `LICENSE`). Run from
the user's `NSE-Paper-Trader` folder so `trader/` files stay together.

```powershell
python "${CLAUDE_SKILL_DIR}/scan.py" universe
```

```powershell
python "${CLAUDE_SKILL_DIR}/scan.py" daily
```

```powershell
python "${CLAUDE_SKILL_DIR}/scan.py" orb --at 10:15
```

Use `--symbols NIFTY,BANKNIFTY,RELIANCE` for a short list. Defaults: price at least Rs 50, daily volume at least 100,000 shares.

## Steps

1. Run `universe` about once a week.
2. Run `daily` before 09:15 IST or after the close. Run `orb` after 09:35 IST.
3. Report symbols requested, charts fetched, charts usable, hits and data time.
4. Let the user pick a chart, then use `/nse-entry`. Never pick for them.

## Rules

Say "matched a rule", never "a buy" or "a good trade". A hit goes stale once price moves. Yahoo data is free, unofficial and can lag, and partial scans must be called partial. The holiday list covers 2026. Never place an order, connect to a broker, or ask for broker keys. This is education and tooling, not investment advice.
