# Noise Area test: rules fixed before the first run

Written on 26 Dec 2026, before any of these results were seen. Paper research only; not a recommendation to trade.

Source idea: Zarattini, Aziz and Barbon, "Beat the Market: An Effective Intraday Momentum Strategy for S&P500 ETF (SPY)",
whose abstract reports 19.6% a year after costs on the US ETF SPY, 2007 to early 2024. The paper itself could not be opened.
The rules come from a summary by CXO Advisory and an independent TradingView build, which agree with each other. Details they
leave open (absolute moves, today excluded from the average, the clock times in India) are our reading.

## Rules

- Data: Nifty and Bank Nifty index bars. The index has no volume, so VWAP weights index prices by the traded volume of
  NIFTYBEES and BANKBEES. Build period to 31 Dec 2024; sealed period from 1 Jan 2025.
- For each check time: average, over the previous 14 full sessions, of the absolute move from that day's open to that time.
- Upper band = higher of today's open and the previous close, x (1 + average). Lower band = the lower of the two, x (1 - average).
- Checks every 30 minutes from 09:45 to 14:45, on the bar just completed; fill at the next bar's open.
- Above both the upper band and VWAP: be long. Below both the lower band and VWAP: be short. Otherwise: be out. A position can
  therefore close, reverse or re-open at any check, and only at a check. Everything closes at the open of the 15:10 bar.
- One version. No settings are tried.

## Costs and pass marks

Same as `intraday-v1-rules.md`: 0.08% per index trade; option estimate for one at-the-money lot with 4 days left; build period
needs 100 trades, t of at least 2.4, profit factor 1.2, a gain in each market and in each of 2022, 2023 and 2024, and a positive
Nifty option estimate. Only then is the sealed period opened, once. If it fails, it is dropped, not adjusted.
