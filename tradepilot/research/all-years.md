# All strategies on 2022 to 2026

On 26 Dec 2026 the owner asked for the data up to 2026 to be used. This opens the sealed period for every idea, including
those that had failed. Written before the run:

- No idea is changed. Marks for the whole period: t at least 2.8, profit factor at least 1.2, a gain after index costs in each
  market and in every year 2022 to 2026, and a positive Nifty option estimate.
- From now on 2025-26 is no longer unseen data. A new idea can only be confirmed on paper trades made after today.

## Result, commit 23a70c3: nothing passes

Both markets together, 2022 to 24 Dec 2026, after 0.08% index costs. Option figures are Black-Scholes estimates for one lot.

| Idea | Trades | Average | Profit factor | t | Years with a gain | Nifty option estimate |
|---|---|---|---|---|---|---|
| Swing N10 H5 | 247 | +0.123% | 1.17 | 0.93 | 4 of 5 | +Rs 29,587 |
| NOISE_AREA | 2,007 | -0.050% | 0.70 | -5.48 | 0 of 5 | +Rs 28,437 |
| TREND | 665 | -0.051% | 0.79 | -2.45 | 1 of 5 | -Rs 73,789 |
| LATE | 1,607 | -0.076% | 0.40 | -13.24 | 0 of 5 | -Rs 1,02,125 |
| REVERT | 665 | -0.075% | 0.71 | -3.45 | 0 of 5 | -Rs 1,13,062 |
| GAP_FADE | 800 | -0.065% | 0.75 | -3.53 | 0 of 5 | -Rs 1,18,997 |
| GAP_FOLLOW | 815 | -0.062% | 0.79 | -2.64 | 0 of 5 | -Rs 1,67,668 |
| NIGHT_UP | 1,387 | -0.034% | 0.82 | -2.60 | 0 of 5 | -Rs 5,72,265 |
| NIGHT_ALL | 2,363 | -0.032% | 0.85 | -2.60 | 1 of 5 | -Rs 8,89,012 |

The swing idea was the only one with a gain. It stayed slightly positive in 2025 (+2.9%, 50 trades) and 2026 (+1.9%, 53 trades),
but its t of 0.93 is not distinguishable from luck, and one Nifty lot had an estimated fall of Rs 2,15,732 on the way.
