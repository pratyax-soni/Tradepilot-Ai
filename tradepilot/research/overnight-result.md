# Overnight test: result

Run once on 26 Dec 2026 at commit e8ee2f1, under `overnight-rules.md`. **Both versions FAIL. Dropped.** The sealed period
(2025 onward) was not opened.

| | Trades | Average before costs | After 0.08% costs | Profit factor | t | Nifty option estimate per trade, 1 lot |
|---|---|---|---|---|---|---|
| NIGHT_ALL | 1,383 | +0.063% | -0.017% | 0.92 | -1.13 | -Rs 623 |
| NIGHT_UP | 855 | +0.042% | -0.038% | 0.81 | -2.19 | -Rs 711 |

The index did rise overnight on average, but by less than the cost of trading it every day. For a bought option, time value
made it far worse: the Nifty estimate was -Rs 4,31,453 over the build period for NIGHT_ALL. Option figures are Black-Scholes
estimates, not market prices.
