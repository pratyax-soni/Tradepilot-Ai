# Noise Area test: result

Run once on 26 Dec 2026 at commit 82fb9ad, under `noise-area-rules.md`. **Build period: FAIL. Dropped.** The sealed period
(2025 onward) was not opened.

| | Trades | Win | Average after 0.08% costs | Profit factor | t |
|---|---|---|---|---|---|
| Both markets | 1,162 | 27.8% | -0.049% | 0.72 | -3.74 |
| Nifty | 582 | 28.0% | -0.042% | 0.73 | -2.61 |
| Bank Nifty | 580 | 27.6% | -0.056% | 0.72 | -2.70 |

2022, 2023 and 2024 each lost after index costs. Before costs the average was +0.038% (Nifty) and +0.024% (Bank Nifty).

The Nifty option estimate was positive (+Rs 50,548 over three years, Rs 87 a trade, one lot), so it was looked at after the
result, without changing the verdict:

- By year: +Rs 1,257, -Rs 15,866, +Rs 65,158. Its t-statistic is 0.71, which is not distinguishable from luck.
- Without its best 10 of 582 trades it is -Rs 91,342.
- With option slippage of 1% per side instead of 0.5%, almost all of it disappears (+Rs 3,906).
- Its deepest fall was Rs 33,247, more than a Rs 20,000 account. The Bank Nifty estimate was -Rs 7,534.

Option figures are Black-Scholes estimates, not market prices.
