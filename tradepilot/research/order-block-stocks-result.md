# Order block test on stocks: result

Run once on 1 Jan 2027 under `order-block-stocks-rules.md` (rules pushed first, commit a412960). **Both versions FAIL on all three
stocks. Dropped for stocks, not adjusted.** `npm run intraday -- --blocks --stocks` repeats it.

Reliance, HDFC Bank and ICICI Bank together, 28 Oct 2024 to 24 Dec 2026:

| | Trades | Win | Average after 0.08% costs | Before costs | Profit factor | t |
|---|---|---|---|---|---|---|
| OB_DAY | 680 | 35.9% | -0.102% | -0.022% | 0.58 | -6.15 |
| OB_HOLD | 623 | 28.9% | -0.155% | -0.075% | 0.57 | -6.20 |

Option estimate, one lot, whole period:

| | Average cost of a lot, OB_DAY / OB_HOLD | OB_DAY | OB_HOLD |
|---|---|---|---|
| Reliance (500) | Rs 13,868 / 19,530 | -Rs 78,374 | -Rs 1,36,775 |
| HDFC Bank (750) | Rs 11,657 / 16,571 | -Rs 96,326 | -Rs 1,49,634 |
| ICICI Bank (700) | Rs 17,328 / 24,137 | -Rs 60,279 | -Rs 1,51,840 |

Each stock lost, and so did 2025 and 2026. The average was negative even before costs. Three large stocks over 26 months is a small
sample and says nothing certain about other stocks. Option figures are Black-Scholes estimates, not market prices.
