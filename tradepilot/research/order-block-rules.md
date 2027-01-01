# Order block test: rules fixed before the first run

Written on 1 Jan 2027, before any of these results were seen. Paper research only; not a recommendation to trade.
The owner asked whether the order block setup seen on TradingView can be made into a strategy. Traders draw order blocks in
different ways. This is one common mechanical version (break of structure, then a retest); it is not a copy of any one indicator.

## Data

`NIFTY_5m.csv` and `BANKNIFTY_5m.csv`, trades from 2022 to 24 Dec 2026, full sessions only. All of this period has been used
for earlier ideas, so none of it is unseen. A pass could only be confirmed on paper trades made after today.

## The setup (buy side; the sell side is the mirror image)

1. Bars of 15 minutes are built from the 5-minute data, running on across days.
2. **Swing high:** a bar whose high is above the highs of the 5 bars before it and the 5 bars after it. It is known only after those 5 bars.
3. **Break:** a 15-minute close above the latest known swing high. Each swing high can be broken once.
4. **Order block:** the bar with the lowest low from the swing-high bar up to the bar before the break. The zone is that bar's
   low to high. A zone narrower than 0.10% or wider than 1.0% of price is ignored, and so is one whose top is not below the breaking close.
5. **Entry:** the first 5-minute bar after the break that touches the zone's top, filled at the top, or at that bar's open if
   it opens inside the zone. Only 09:20 to 14:30. The first touch uses the zone up, whether or not a trade was possible.
   A zone ends after 5 sessions. If price opens beyond the zone, there is no trade.
6. **Stop:** the zone's low. **Target:** 2 times the distance from entry to stop.
7. One open trade per market. If two zones are touched in the same bar, the newest is used.

If a bar touches both stop and target, the stop counts. In the entry bar itself the stop counts but the target does not. A bar that
opens beyond the stop fills at its open.

## Two versions, no others

| Version | Leaves at the latest |
|---|---|
| OB_DAY | open of the 15:10 bar, same day |
| OB_HOLD | open of the 15:10 bar of the 5th session, the entry day being the 1st |

## Costs

- Index result: 0.08% of price per round trip (assumption).
- Option estimate: one lot (Nifty 65, Bank Nifty 30), at the money, 4 calendar days left for OB_DAY and 30 for OB_HOLD.
  Black-Scholes at 20-day realised volatility x 1.2. 0.5% of premium slippage per side plus the project's option charges.
  **Calculated prices, not market prices.**

## Pass marks (same as `all-years.md`)

At least 100 trades; t at least 2.8; profit factor at least 1.2; a gain after index costs in each market and in every year 2022
to 2026; a positive Nifty option estimate. Passing means "worth paper trading", never "ready for real money". If neither passes,
both are dropped, not adjusted.
