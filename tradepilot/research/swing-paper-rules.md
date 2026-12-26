# Swing paper test: rules fixed before the first signal

Written on 26 Dec 2026. Paper only: nothing here sends an order or recommends one. The owner asked for a daily paper signal.
This is **not** a strategy that passed: swing N10 H5 failed its marks (`swing-v1-result.md`, `all-years.md`). It is followed only
because 2025-26 is no longer unseen, so new days are the only honest test left.

- Rules: exactly `swing-v1-rules.md` with N = 10 and H = 5, on Nifty and Bank Nifty. No setting changes during the test.
- Starts flat. Only entries after 26 Dec 2026 count. Every signal counts, for both markets, including the ones not liked.
- Fills use the 15:10 bar in the downloaded data, so the record can be recomputed from data and cannot be edited.
- Judged once, after at least 30 closed trades (about seven months at the past rate). To be worth a further look: profit factor
  after index costs at least 1.3, a positive total, and a positive option estimate in each market. Otherwise it stops.
- Known problem either way: one lot was estimated to cost up to Rs 67,000 (Nifty) and Rs 95,000 (Bank Nifty), far beyond a
  Rs 20,000 to Rs 40,000 account.
