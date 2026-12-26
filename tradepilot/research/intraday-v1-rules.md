# Intraday test v1: rules fixed before the first run

Written on 26 Dec 2026, before any of these results were seen. Paper research only; not a recommendation to trade.
The owner asked for an intraday strategy for a Rs 20,000 account.

## Data

`NIFTY_5m.csv` and `BANKNIFTY_5m.csv`, the index itself. **Build period:** to 31 Dec 2024. **Sealed period:** 1 Jan 2025
onward, opened once and only for an idea that passes the build period. Known limit: the opening-range strategy's 2025-26
intraday results were already seen; none of these ideas was.

## Five ideas, no others

At most one trade per market per day. A decision uses completed bars only; the fill is the open of the bar at the stated
time. Every trade is closed at the open of the 15:10 bar. "Previous close" is the last bar of the previous full session.
Short special sessions are skipped.

| Idea | Entry | Condition | Direction | Stop | Target |
|---|---|---|---|---|---|
| LATE | 14:40 | first 30 minutes moved at least 0.2% from the previous close | with that move | none | none |
| GAP_FADE | 09:20 | opened at least 0.4% from the previous close | against the gap | 0.5% | previous close |
| GAP_FOLLOW | 09:20 | same | with the gap | 0.5% | none |
| TREND | 11:15 | at least 0.5% from the day's open | with the move | 0.5% | none |
| REVERT | 11:15 | same | against the move | 0.5% | none |

If a bar touches both stop and target, the stop counts. A bar that opens beyond the stop fills at its open. GAP_FADE is
skipped if the price has already reached the previous close.

## Costs

- Index result: 0.08% of price per round trip (assumption).
- Option estimate: one lot (Nifty 65, Bank Nifty 30), at the money, 4 calendar days left. Black-Scholes at 20-day realised
  volatility x 1.2, unchanged during the trade; a full session costs one day of time value. 0.5% of premium slippage per
  side plus the project's option charges. **Calculated prices, not market prices.**

## Pass marks

| | Build period | Sealed period |
|---|---|---|
| Trades, both markets together | at least 100 | at least 50 |
| t-statistic after index costs | at least 2.4 (higher because five ideas are tried) | reported only |
| Profit factor after index costs | at least 1.2 | at least 1.1 |
| Total after index costs | positive in each market and in each of 2022, 2023, 2024 | positive in 2025 and in 2026 |
| Option estimate, Nifty | positive | positive |

If several pass, the highest t is used. Passing means "worth paper trading", never "ready for real money". If none passes,
all five are dropped, not adjusted.
