# Order block test: result

Run once on 1 Jan 2027 under `order-block-rules.md` (rules pushed first, commit c5d6e90). **Both versions FAIL. Dropped, not adjusted.**
Trades from 25 Jan 2022 to 21 Dec 2026. `npm run intraday -- --blocks --all-years` repeats it.

| | Trades | Win | Average after 0.08% costs | Before costs | Profit factor | t | Nifty option estimate |
|---|---|---|---|---|---|---|---|
| OB_DAY | 1,190 | 33.1% | -0.101% | -0.021% | 0.47 | -11.03 | -Rs 2,81,466 |
| OB_HOLD | 1,118 | 32.6% | -0.108% | -0.028% | 0.59 | -7.54 | -Rs 3,95,286 |

Both versions lost in both markets and in every year 2022 to 2026. The average was negative even before costs, so cheaper
trading would not rescue it.

Checked after the result, without changing the verdict: if the target is also allowed in the entry bar (the kindest reading),
the averages are -0.097% and -0.104%.

This covers one mechanical definition on 15-minute bars. It does not test order blocks picked by eye, other timeframes, or any
particular TradingView indicator. Option figures are Black-Scholes estimates for one lot, not market prices.
