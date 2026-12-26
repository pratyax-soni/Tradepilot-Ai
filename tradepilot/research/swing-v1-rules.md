# Swing test v1: rules fixed before the first run

Written on 26 Dec 2026, before any swing result was seen. Paper research only; not a recommendation to trade.

Why: the opening-range strategy had no dependable edge on Nifty or Bank Nifty. Its average gain was smaller than, or
close to, option charges. This test uses fewer trades with a larger target.

## Data

- Nifty: `NIFTY_5m.csv`. Bank Nifty: `BANKNIFTY_5m.csv`. Both are the index itself, and both files must start by
  31 Jan 2022 and reach December 2026; the test refuses to run otherwise.
- **Changed on 26 Dec 2026, before any swing run on market data:** the first version of this file used the NIFTYBEES ETF
  x 88.7 for Nifty. The owner asked for the index.
- **Second change, same day, also before any swing run:** the decision moved from 15:15 to 15:10. The downloaded files have no
  15:15 bar on most days from 3 Aug to 4 Dec 2026, which would have dropped about four months. With 15:10 only six short
  special sessions are skipped.
- **Build period:** start of data to 31 Dec 2024. **Sealed period:** 1 Jan 2025 onward.
- The sealed period is opened **once**, and only if the build period passes. If the build period fails, it stays sealed.
- Known limit: the *intraday* strategy's 2025-26 results were already seen. No swing result from those years was.

## Rules

One decision per day at 15:10 IST, on the close of the 15:05 bar. Fill at the open of the 15:10 bar. Days without both bars
are skipped. One position per market.

- Long entry: today's price is above every one of the previous **N** daily prices and above the 50-day average.
- Short entry: the mirror image.
- Exit at the first daily check where any of these holds: price is 2.5 x the 14-day average absolute daily move (measured
  at entry) against the entry; price crosses the previous 5 daily prices against the trade; the trade is **H** trading days old.
- No new entry on the day of an exit. Losses may exceed the stop, because it is checked once a day.

Four versions, no others: N = 10 or 20, H = 5 or 10. The version with the highest pooled t-statistic on the build period
is chosen.

## Costs

- Index result: 0.08% of price per round trip (futures-like charges and slippage; an assumption).
- Option estimate: one lot (Nifty 65, Bank Nifty 30) of an at-the-money option bought with 30 calendar days left. Priced
  with Black-Scholes at volatility = 20-day realised x 1.2, unchanged during the trade, rate 6.5%. Pays 0.5% of premium
  slippage per side and the project's option charges. **These are calculated prices, not market prices.**

## Pass marks

| | Build period | Sealed period |
|---|---|---|
| Trades, both markets together | at least 30 | at least 15 |
| Profit factor after index costs | at least 1.3 | at least 1.2 |
| t-statistic | at least 1.5 | reported only |
| Total after index costs | positive in each market | positive in 2025 and in 2026 |
| Option estimate total | positive in each market | positive, both together |

Passing means "worth paper trading", never "ready for real money". Failing means the idea is dropped, not adjusted.
