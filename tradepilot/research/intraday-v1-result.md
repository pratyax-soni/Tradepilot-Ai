# Intraday test v1: result

Run once on 26 Dec 2026 at commit a02afd6, under `intraday-v1-rules.md`. **No idea passes. All five are dropped.**
The sealed period (2025 onward) was not opened.

| Idea | Trades | Average before index costs | After 0.08% costs | t | Nifty option estimate per trade, 1 lot |
|---|---|---|---|---|---|
| LATE | 949 | 0.000% | -0.080% | -9.90 | -Rs 144 |
| GAP_FADE | 530 | +0.028% | -0.052% | -2.32 | -Rs 374 |
| GAP_FOLLOW | 542 | +0.017% | -0.063% | -2.06 | -Rs 211 |
| TREND | 401 | +0.025% | -0.055% | -1.93 | -Rs 219 |
| REVERT | 401 | +0.015% | -0.065% | -2.24 | -Rs 202 |

Every idea lost after costs in both markets and in each of 2022, 2023 and 2024. Before costs, all were close to zero.
One Nifty lot was estimated at about Rs 9,000 on average, the worst single trade at -Rs 5,790, and the deepest falls at
Rs 59,000 to Rs 1,13,000, against a Rs 20,000 account. Option figures are Black-Scholes estimates, not market prices.
