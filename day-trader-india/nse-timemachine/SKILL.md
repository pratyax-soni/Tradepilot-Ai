---
name: nse-timemachine
description: >-
  NSE Time Machine. Replays a planned intraday trade on Indian stocks, Nifty or
  Bank Nifty using 10,000 simulated sessions from the instrument's own past
  5-minute bars, plus the same opening-range rule on every past session. Use
  when the user asks to replay, simulate or check the odds of an NSE trade
  plan, or gives a TradingView 5-minute CSV for that. It never places orders.
argument-hint: "[SYMBOL and plan, or a TradingView CSV]"
---

# nse-timemachine

Adapted from `trader-timemachine` in day-trader-skill (MIT, see `LICENSE`).
The session is 09:15 to 15:30 IST, which is 75 five-minute bars.

```powershell
python "${CLAUDE_SKILL_DIR}/timemachine.py" run --symbol RELIANCE --date 2026-11-20 --entry 1500 --stop 1490 --target 1520 --entry-time "10:15 AM" --csv "C:\path\export.csv"
```

```powershell
python "${CLAUDE_SKILL_DIR}/timemachine.py" run --symbol NIFTY --date 2026-11-20 --entry 24000 --stop 23950 --target 24100 --entry-time "10:15 AM"
```

Symbols: `NIFTY`, `BANKNIFTY`, `FINNIFTY`, or an NSE stock such as `RELIANCE`.
The CSV must be a 5-minute export with `time, open, high, low, close`, and at
least 20 full sessions before the plan date. Without `--csv` it makes one
request to Yahoo's free, unofficial chart API, which can lag or fail.

## Steps

1. Get the symbol, date, entry, stop, target and entry bar's closing time from the user. Never invent them.
2. Prefer the user's TradingView CSV. Run the command.
3. Report the odds, price range, average R, history line, verdict and seed exactly as printed.
4. If the result is close to break-even, say so plainly.
5. Say once that this is a simulation and not a prediction.
6. Send the user to `python -m npt check` in NSE-Paper-Trader for the risk rules.

## Limits

- Nifty and Bank Nifty runs replay the index level, not an option premium. Time decay and implied volatility are not included.
- A gap through the stop counts as -1R, and a real fill can be worse.
- Charges are not included in the R values.

## Never

Never place an order, connect to a broker, ask for broker keys, recommend a trade, or call a result a sure thing. This is education and tooling, not investment advice.
