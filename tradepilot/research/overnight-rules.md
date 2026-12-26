# Overnight test: rules fixed before the first run

Written on 26 Dec 2026, before any of these results were seen. Paper research only; not a recommendation to trade.

Idea: in many stock markets a large part of the index's gain has come between the close and the next open. Long only.

- Data: Nifty and Bank Nifty index bars, full sessions only. Build period to 31 Dec 2024; sealed period from 1 Jan 2025.
- Buy at the open of the 15:10 bar; sell at the open of the 09:20 bar of the next full session. No stop is possible overnight.
- Two versions, no others. NIGHT_ALL: every session. NIGHT_UP: only if the close of the 15:05 bar is above the average of the
  previous 50 session closes.
- Index cost 0.08% per trade. Option estimate: one at-the-money call with 7 calendar days left, charged time value for the
  calendar days held less a quarter day; volatility 20-day realised x 1.2, unchanged; 0.5% slippage per side plus charges.
  Calculated prices, not market prices.
- Pass marks as in `intraday-v1-rules.md`, except that t must be at least **2.8**, because about a dozen ideas have now been tried
  on the same years. Only then is the sealed period opened, once. If neither passes, both are dropped, not adjusted.
