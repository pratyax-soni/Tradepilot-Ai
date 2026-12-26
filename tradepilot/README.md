# TradePilot AI V2.1 — Phase 1

Backtester, fee engine and deterministic strategy pillars, built from `../SPEC.md.md` (Phase 1 only).
**`EXECUTION_MODE = "PAPER_ONLY"` is locked**: the type, the Zod schema, the D1 `CHECK` and the Worker all
refuse anything else. There is no broker, order, Telegram, UI or WebSocket code in this phase.

## Layout

| Path | What |
| --- | --- |
| `packages/core/src/config.ts` | Mode A (₹1L NIFTY weekly options) and Mode B (₹10K equity intraday), Zod-validated |
| `packages/core/src/money.ts`, `fees.ts` | Integer-paise money; brokerage, STT, exchange, SEBI, stamp, GST; slippage |
| `packages/core/src/indicators.ts` | ATR(14), ADX(14) (Wilder), session VWAP, prior-20 volume average, 15-min opening range |
| `packages/core/src/strategy.ts` | Pillar 1 (windows, ORB width, ADX, VIX) and Pillar 2 (ORB + VWAP + volume, anti-chase, one signal per breakout); diagnostic score |
| `packages/core/src/greeks.ts` | Black-Scholes price, Greeks (tagged `BLACK_SCHOLES_CALC`), IV solver, delta band |
| `packages/core/src/risk.ts`, `trailing.ts` | Lot/share sizing incl. charges, drawdown throttle, daily loss lock, 3-loss pause, 8% halt; trailing stop |
| `packages/core/src/backtest.ts`, `walkforward.ts`, `metrics.ts` | Bar-by-bar backtest, rolling walk-forward, net-of-cost metrics |
| `packages/core/src/data/` | CSV and Angel One candle parsers, instrument master parser, 0-DTE expiry roll, data audit |
| `packages/core/src/cli/backtest.ts` | Backtest CLI |
| `apps/worker` | Cloudflare Worker: `/health`, `/config/A`, `/config/B` (read-only) |
| `migrations/0001_phase1_core.sql` | D1 tables for settings, instruments, candles, backtest runs |

## Commands

```powershell
npm install
npm test
npm run typecheck
npm run backtest -- --mode B --symbol RELIANCE --csv data/RELIANCE_5m.csv --tick 10 --bars 72 --train 6 --test 1 --json data/report.json
npm run backtest -- --mode A
npm run swing
npm run intraday
```

CSV columns: `time,open,high,low,close,volume`; `time` is epoch seconds or ISO-8601 with an offset (times without a
timezone are refused). Optional `--vix FILE` (daily `date,close`) applies the India VIX band using the previous
day's close. `--bars` is a full session's bar count (75 for NSE 5-minute data; Yahoo stock data has 72).
`--tick` is the price step in paise and differs by stock: see `tick_size` in Angel One's instrument list.

Worker: `cd apps/worker` then `npx wrangler dev`. D1 (later phases):
`npx wrangler d1 create tradepilot` then `npx wrangler d1 migrations apply tradepilot --local`.

## Swing test on the Nifty and Bank Nifty index

`npm run swing` runs the multi-day test whose rules were fixed in `research/swing-v1-rules.md` before its first run. It
needs 60 months of `NIFTY` and `BANKNIFTY`. Data from 2025 on stays sealed; `npm run swing -- --sealed` opens it once, and
only if the build period passes. Option figures are Black-Scholes estimates, not market prices.

`npm run intraday` does the same for five intraday ideas (`research/intraday-v1-rules.md`), and `npm run intraday -- --noise`
for the published Noise Area strategy (`research/noise-area-rules.md`), and `-- --night` for holding overnight
(`research/overnight-rules.md`). All of these tests failed; see the
`-result.md` files in `research/`.

## Getting 24 months of data from Angel One

```powershell
powershell -ExecutionPolicy Bypass -File tools\angel-fetch.ps1 -Symbols RELIANCE,HDFCBANK,ICICIBANK -Months 26
```

- The first run asks for your SmartAPI **API key** (hidden) and **client code**. It saves them in `.angel.local`,
  encrypted for your Windows account (DPAPI) and never committed. Use `-Reset` to replace them.
- Every run asks for your **PIN** and the current **6-digit TOTP**. These are passed only to that download and
  are never saved or printed.
- The fetcher downloads candles in windows of 90 days or less, retries rate limits, logs out when done, and
  writes `data/<SYMBOL>_5m.csv` with a coverage summary. It is read-only: there is no order call.
- `NIFTY` works too (token from the instrument master), but index candles have no volume, so the volume
  trigger reports `DATA_MISSING_VOLUME`.

## Data from the options signal bot

`py -3 tools\import_signalbot.py "E:\path\to\claude bot"` copies its 2 years of NIFTY, BANKNIFTY and SENSEX candles
(as 5-minute bars) and its recorded option chains (`data/options/`). The bot's files are opened read-only.
Index candles have no volume, so the Mode B strategy cannot be tested on them. Four recorded days of option chains are
far too little for Mode A.

## How the backtest avoids bias

- Indicators at bar *i* use bars up to *i* only (tested by appending future bars).
- A signal is decided on a completed bar and filled at the next bar's open plus slippage, on the tick grid.
- A bar that touches the stop is assumed to hit it first; a gap through the stop fills at the open.
- Walk-forward picks parameters (volume multiple, ADX minimum) on the train months only, then trades the next
  month out of sample; the report covers only out-of-sample months.
- Every trade pays brokerage, STT, exchange, SEBI, stamp duty, GST and slippage.

## What Phase 1 cannot do yet (reported, not faked)

- **Mode A is not backtested.** That needs historical option premiums, NIFTY futures volume, OI and IV. The
  CLI says so and exits; nothing is synthesised.
- **Expired NIFTY option contracts usually cannot be downloaded from SmartAPI**, so Mode A still has no premium
  history.
- **The 24-month gate needs 24 months of 5-minute data.** Free Yahoo 5-minute data covers about 60 days.
- Pillars 3 (order flow), 4 (option chain) and 5 (event blackout) score 0 and are flagged as unavailable.
- Fee rates are config as of 2026-11-21. Check them after each budget or circular.
