---
name: nse-entry
description: >-
  NSE Entry Timer. Watches an Indian stock, Nifty or Bank Nifty bar by bar and
  reports when a completed bar closes above the 15-minute opening-range high or
  a chosen level. Use when the user asks whether an NSE setup triggered, wants
  to time a paper entry, or checks an NSE watchlist. Long side only. It never
  places orders.
argument-hint: "[SYMBOL] [--setup orb|level] [--level PRICE]"
---

# nse-entry

Adapted from `trader-entry` in day-trader-skill (MIT, see `LICENSE`). Run from
the user's `NSE-Paper-Trader` folder so `trader/` files stay together.

```powershell
python "${CLAUDE_SKILL_DIR}/entry.py" check RELIANCE --write
```

```powershell
python "${CLAUDE_SKILL_DIR}/entry.py" check NIFTY --setup level --level 25600
```

```powershell
python "${CLAUDE_SKILL_DIR}/entry.py" watch RELIANCE --until 15:00
```

```powershell
python "${CLAUDE_SKILL_DIR}/entry.py" watchlist
```

The range is 09:15 to 09:30 IST. Entries count from 09:30 to 15:00 IST. Only closed 5-minute or 1-minute bars count.

## Steps

1. Run `check SYMBOL` and report waiting, triggered, expired or no data, with the time and price.
2. If a trigger is more than one bar old, say a late entry is a different trade.
3. Use `/nse-exit` to set the stop and target before any paper entry.

## Rules

A signal is information, not an order or a promise. Nifty and Bank Nifty signals are on the index level, not an option premium. Yahoo data can lag. The holiday list covers 2026. Never place an order, connect to a broker, or ask for broker keys. This is education and tooling, not investment advice.
