# TRADEPILOT AI — V2.1 SURVIVAL-GRADE MASTER DEVELOPMENT PROMPT

Act as a **Senior Quantitative Developer, Microstructure/Order-Flow Architect, and Cloudflare Systems Engineer**.

Build **TradePilot AI (V2.1)** from scratch: a modular, backtest-gated, capital-preservation-first **Indian Market Quantitative Research & Paper-Trading Platform** running on Cloudflare infrastructure.

> **Survival-Grade Engineering Philosophy:** Treat every rupee of capital as irreplaceable. Never build a dashboard around an unproven strategy, never fabricate missing market data, never rely on lagging indicator soup, and never let an LLM override hard mathematical risk limits. **LIVE REAL-MONEY EXECUTION MUST REMAIN PHYSICALLY DISABLED (`EXECUTION_MODE = "PAPER_ONLY"`).**

---

## 1. CAPITAL-ALIGNED TRADING MODES (STRICT MATH ALIGNMENT)

Never force index option lot sizes into an incompatible capital or risk budget. Support two explicit, configurable operating modes from day one:

| Parameter | Mode A: Index Options Buying (Default) | Mode B: Small-Capital Equity Intraday |
| :--- | :--- | :--- |
| **Virtual Capital** | ₹1,00,000 | ₹10,000 |
| **Base Risk per Trade** | 1.5% (₹1,500) | 2.0% (₹200) |
| **Drawdown-Throttled Risk** | 0.75% (₹750) when drawdown `>= 4%` or after 2 losses | 1.0% (₹100) when drawdown `>= 4%` or after 2 losses |
| **Max Daily Loss** | 3.0% (₹3,000) | 5.0% (₹500) |
| **Primary Instruments** | **NIFTY 50** Weekly Options (CE / PE) | Top 20 most liquid **NIFTY 50 Cash Stocks** |
| **Order Flow Reference** | **NIFTY Near-Month Futures** + Selected Option Strike | Target Stock Live Cash Order Book |
| **Secondary Instruments** | BANKNIFTY / FINNIFTY (Monthly, disabled unless 1 lot fits risk cap) | Configurable liquid NSE EQ watchlist |
| **Position Sizing** | Whole lots only (`floor(effective_risk / (lot_size * sl_points))`, reject if `< 1` lot) | Exact share quantity (`floor(effective_risk / sl_per_share)`) |
| **Max Simultaneous Positions** | 1 | 1 |
| **Max New Trades / Day** | 2 | 2 |

### Non-Negotiable Instrument Rules
* Retrieve instrument tokens, lot sizes, tick sizes, freeze limits, and expiry dates daily before 9:00 AM IST from the official **Angel One Instrument Master**. Never hardcode lot sizes or expiry weekdays.
* **No Option Selling** in V2.1.
* **0-DTE (Same-Day Expiry) Protection:** Disable 0-DTE option buying by default. On weekly expiry days, automatically roll to the **next-week expiry** to avoid extreme gamma/theta whipsaws (toggleable only via explicit config after backtest proof).
* **No Fractional Lots:** If 1 complete lot (including estimated round-trip charges and slippage) exceeds `effective_risk_per_trade` or `available_balance`, **reject the trade** and log the exact rejection reason.

---

## 2. STRICT 4-PHASE GATED BUILD ORDER (DO NOT SKIP GATES)

Do **not** attempt to build all subsystems in a single pass. Build and verify strictly in four gated phases:

### Phase 1 — Historical Data Pipeline, Fee Engine & Bias-Free Backtester *(MANDATORY GATE)*
* Build the Angel One historical candle loader, Indian statutory fee/slippage engine, deterministic strategy engine (candle/structure pillars), and walk-forward out-of-sample backtester.
* Run out-of-sample backtests across at least 24 months of historical data (clearly reporting missing options/OI/tick history rather than fabricating synthetic data).
* **Gate Criteria:** Do not proceed to Phase 2 until unit tests pass and the backtester outputs full net-of-cost metrics (Profit Factor, Net Expectancy per trade, Max Drawdown, Win Rate, Avg Win/Loss, Monthly Stability, and Regime Breakdown).

### Phase 2 — Live Tick/Depth Recorder, Proxy Order Flow, Risk Engine & Paper Broker
* Build the Cloudflare Durable Object trading state machine, Angel One SmartAPI WebSocket 2.0 adapter (Best 5-Level Depth + REST fallback), **Live Tick & 5-Depth Recorder (Cloudflare R2 + D1)**, **Proxy Order Flow Engine**, Hard Risk Engine, and realistic Bid/Ask Paper Execution Engine.
* Verify with deterministic **Tick-Replay Integration Tests** (trending day, absorption/fakeout day, sideways chop day, flash-crash day, WebSocket drop day).

### Phase 3 — Slippage-Guarded Telegram Ops & Watchdog
* Build Telegram Bot notifications, authenticated `[APPROVE]` / `[REJECT]` workflow with **Max Entry Drift / Slippage Guard**, 60-second expiry, emergency `/kill` switch, and latency/stale-data alerts.

### Phase 4 — Operational React Dashboard, Event Blackout Filter & 60-Day Shadow Audit
* Build the minimal, data-dense React + Tailwind monitoring UI, the News/Economic Calendar **Event Blackout Filter**, and the **60-Trading-Day Live Paper Shadow Readiness Tracker**.

---

## 3. TECHNOLOGY STACK (CLOUDFLARE-NATIVE & RESILIENT)

* **Language:** Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
* **Backend API & Cron:** Cloudflare Workers
* **Stateful Trading Engine:** Cloudflare Durable Objects (WebSocket Hibernation API + 15-Second Alarm Watchdog)
* **Database:** Cloudflare D1 (SQLite with versioned migrations; store all monetary values as **integer paise** to prevent floating-point drift; store all timestamps in **UTC ISO-8601**, render in **IST**)
* **Tick & Order-Flow Storage:** Cloudflare R2 (append/batch compressed JSONL/Parquet tick + 5-depth recordings per session for real Order Flow replay backtesting)
* **Cache:** Cloudflare KV (instrument master cache, non-critical config cache)
* **Async Jobs:** Cloudflare Queues (Telegram dispatch, news ingestion, R2 tick flush, post-trade journal generation)
* **Frontend:** React + Vite + Tailwind CSS hosted on Cloudflare Pages
* **Broker Data Adapter:** Angel One SmartAPI (TOTP auth, encrypted secrets via Wrangler)
* **Validation:** Zod for all API payloads, webhook callbacks, and external broker responses

### Cloudflare Connectivity & Latency Safeguards
* Never assume a Worker runs continuously or that an outbound Durable Object WebSocket never drops.
* **15-Second Durable Object Alarm Watchdog (Dead-Man's Switch):**
  * Checks last received tick timestamp and feed latency (`server_utc - exchange_timestamp`).
  * If WebSocket disconnects or lags `> 3 seconds` during market hours, immediately switch to **REST Quote Polling Fallback** (respecting rate limits) to protect any open position, trigger exponential-backoff reconnect, and **block all new entries** until stream health is restored.
  * If average tick-to-signal latency exceeds `1,500 ms` or packet sequence gaps occur, block new entries and alert Telegram.
* Persist active position, trailing SL, and order state to Durable Object transactional storage + D1 on every state transition so restarts never orphan a position.

---

## 4. FIVE-PILLAR ORTHOGONAL STRATEGY ENGINE (WITH PROXY ORDER FLOW)

Avoid lagging indicator soup (such as requiring an EMA 20/50 crossover on 5-minute candles during an ORB breakout). Evaluate **5 clean, non-redundant pillars** strictly on **completed candles** plus live microstructure confirmation:

### Pillar 1: Market Regime & Time-of-Day Filter
Block new entries if:
* **Time-of-Day Dead Zones:** Outside `9:35 AM – 12:00 PM IST` and `1:15 PM – 2:15 PM IST` (skips the low-edge midday chop zone `12:00 PM – 1:15 PM IST` and late-day theta decay after `2:15 PM IST`; windows configurable).
* **Opening Range Sanity:** 15-minute Opening Range (`9:15–9:30 AM IST`) width is `< 0.25%` (dead chop) or `> 1.35%` (exhausted gap/spike) of spot price.
* **Trend Strength:** 5-minute `ADX(14) < 18`.
* **Volatility Band:** India VIX outside configured tradable band (e.g., `< 10` or `> 26`).

### Pillar 2: Price Structure & Volume Trigger (Deterministic)
* **CE / Long Trigger:** Completed 5-min candle closes above Opening Range High, closes above session **VWAP**, and candle volume `>= 1.5x` the 20-period average volume.
* **PE / Short Trigger:** Completed 5-min candle closes below Opening Range Low, closes below session **VWAP**, and candle volume `>= 1.5x` the 20-period average volume.
* **Anti-Chase Rule:** Reject breakout candles whose body exceeds `2.0x` the 14-period 5-min ATR (prevents buying exhausted spikes).
* **One Breakout = One Signal:** Lock signal generation per direction per breakout level to prevent duplicate entries.

### Pillar 3: Proxy Order Flow & Microstructure Confirmation (SmartAPI Realistic)
Because Angel One SmartAPI provides **Best 5-Level Market Depth** (20-depth was deprecated) and snapshot ticks rather than exchange colocation TBT feeds, implement a **honest Proxy Order Flow Engine** on **NIFTY Near-Month Futures** (for Mode A, since Index Spot has no volume/order book) or the target cash stock (for Mode B):

* **Approximated Tick Delta & CVD (Lee-Ready / Quote Rule):**
  * On each tick, compute `vol_delta = current_cumulative_volume - prev_cumulative_volume`.
  * If `LTP >= Best Ask` → classify `vol_delta` as **Aggressive Buy (`+Delta`)**.
  * If `LTP <= Best Bid` → classify `vol_delta` as **Aggressive Sell (`-Delta`)**.
  * If `Best Bid < LTP < Best Ask` → classify using tick direction (`LTP > prev_LTP` → buy, `LTP < prev_LTP` → sell, else neutral).
  * Maintain running **Session CVD (Cumulative Volume Delta)** and **5-min Bar Delta**.
* **Breakout vs. Absorption (Fakeout) Filter:**
  * **Bullish Confirmation:** Price breaks ORB High AND Futures Bar Delta is positive AND Futures CVD makes a higher high alongside price.
  * **Absorption / Trap Rejection:** If price pushes above ORB High while Futures CVD is flat or declining (bearish divergence = passive limit sellers absorbing aggressive buyers), **block the CE entry** and log `REJECTED_ORDERFLOW_ABSORPTION`. Mirror symmetrically for PE breakdowns.
* **5-Level Order Book Imbalance (OBI) + Spoofing Guard:**
  * Compute weighted imbalance across the top 5 bid/ask levels (`(Sum_Bid_Qty - Sum_Ask_Qty) / (Sum_Bid_Qty + Sum_Ask_Qty)`).
  * **Anti-Spoofing Rule:** Require depth imbalance persistence across `>= 3` consecutive snapshots (ignore flashing limit walls that disappear within 2–3 seconds without volume trading through them).
* **Session Volume Profile Guard (POC / VAH / VAL):**
  * Build live intraday Volume-at-Price profile on Futures/Stock ticks to track **Point of Control (POC)** and **Value Area (VAH/VAL)**.
  * Block entries if a major opposing high-volume liquidity node / POC sits within `0.5 × ATR` directly in front of the entry price (poor reward-to-risk into a wall).
* **Honest Backtesting Rule:** Never fabricate historical tick/depth data in Phase 1. Record live SmartAPI Futures + ATM Option ticks and 5-level depth to **Cloudflare R2** during Phase 2 so Order Flow thresholds are validated on **real recorded tick-replay sessions** (3–4+ weeks of captured sessions) before tuning weights.

### Pillar 4: Options Chain & Greeks Filter (Mode A Only)
* **Contract Selection:** ATM or 1-step ITM strike with absolute **Delta between 0.50 and 0.65**.
* **Liquidity & Spread Guard:** Reject if Bid-Ask spread `> 0.5%` of LTP (or `> ₹1.00`, whichever is tighter) or if option volume/top-5 depth is below configured minimums.
* **OI Confirmation (Contextual Only):** Net Change in OI across ATM `± 2` strikes must support price direction (e.g., Put writing / Call short-covering on bullish breakout).
* **IV Cap:** Reject if contract IV Percentile exceeds configured cap (default `75th percentile`) to avoid buying into IV crush.
* **Greeks Provenance:** Tag every Greek explicitly as `SOURCE: BROKER` or `SOURCE: BLACK_SCHOLES_CALC`. **Never fabricate missing Greeks.**

### Pillar 5: Event Blackout Filter (News & Macro Circuit Breaker)
* News is strictly a **protective circuit breaker**, never an autonomous buy/sell trigger.
* Block new entries **15 minutes before and 15 minutes after** scheduled high-impact events (RBI MPC Policy, Union Budget, India CPI/GDP, US CPI, Fed FOMC).
* If an unscheduled high-impact shock (verified across `>= 2` reputable sources) breaks while flat, pause entries for 15 minutes. If in an open trade, tighten trailing SL deterministically—never let an LLM override hard risk limits.

### Diagnostic Confidence Score (0–100)
* Compute a transparent, weighted diagnostic score (Regime + Breakout Quality + Order Flow CVD/OBI + OI Alignment + Greeks/Spread + Volatility) logged with every signal and trade journal entry.
* Treat the score purely as a **deterministic filter and post-trade research metric**, never as a probability of profit. **Never use an LLM as the final entry or exit decision-maker.**

---

## 5. SURVIVAL-GRADE RISK MANAGEMENT & BROKER-SIDE SAFETY

### Hard Capital Limits & Anti-Ruin Throttling
* **Base Risk per Trade:** Mode A `₹1,500` (1.5%) | Mode B `₹200` (2.0%).
* **Automatic Drawdown Throttle:** Cut max risk per trade by **50%** whenever rolling drawdown `>= 4%` OR after `2` consecutive losing trades. Restore full risk only after recovering above `-2%` drawdown and logging `2` net-positive trades.
* **Max Daily Loss Lock:** Mode A `₹3,000` (3.0%) | Mode B `₹500` (5.0%) → immediately block new entries, keep managing open position, send Telegram alert.
* **Consecutive Loss Pause:** 3 consecutive losing trades → auto-pause bot and require manual dashboard approval to resume.
* **Max Drawdown Halt:** `>= 8%` rolling drawdown from equity peak → full strategy halt requiring manual audit.
* **Forbidden Behaviors:** Never average down, never widen an already placed stop-loss, never increase size after a loss.

### Pre-Market Reconciliation Gate (9:00–9:10 AM IST)
Before enabling market monitoring each morning:
1. Sync fresh Angel One Instrument Master and verify lot sizes/expiry dates.
2. Refresh SmartAPI JWT/Feed tokens via TOTP.
3. Reconcile D1 virtual ledger (`available_balance + used_capital == total_equity`) and confirm zero orphaned overnight intraday positions.
4. If any check fails, keep bot locked and send a critical Telegram alert.

### Dynamic Trailing Stop-Loss (Deterministic)
* **Initial SL:** `max(20% of option entry premium, delta-adjusted 1.5 × underlying 5m ATR)` — strictly capped by `effective_risk_per_trade`.
* **True Net Breakeven (`+1.0R`):** Move SL to `entry_price + estimated_round_trip_charges_per_unit`.
* **Profit Lock (`+1.5R`):** Move SL to lock minimum `+0.75R` net profit.
* **Momentum Trail (`> +1.5R`):** Trail using completed 5-min ATR or a configurable `35%–40%` giveback cap from peak unrealised profit. Allow strong trends to run instead of capping winners prematurely.
* **Order-Flow Exit Warning:** If strong opposing Futures CVD absorption + VWAP break occurs while in profit (`> +1.0R`), tighten trailing SL immediately by 50% of remaining cushion.
* **Hard EOD Square-Off:** Automatically exit all open intraday positions at **3:10 PM IST**.

### Exchange-Side Stop-Loss Architecture (Future Live Readiness)
* Design `OrderManager` so every filled entry is atomically paired with a **hard Stop-Loss Limit (`SL-L`) child order** (simulated in paper mode; mandatory broker/exchange placement if live mode is ever built). Capital protection must never depend exclusively on Cloudflare Worker uptime.

---

## 6. REALISTIC PAPER EXECUTION & INDIAN STATUTORY COST ENGINE

Simulate fills using live **Best Ask** for virtual BUY orders and **Best Bid** for virtual SELL orders (falling back to LTP + slippage buffer only when depth is unavailable, logging the fill source).

Deduct configurable Indian statutory costs on every paper and backtest trade:
* **Brokerage** (e.g., flat ₹20/order for options; `min(₹20, 0.03%)` for equity intraday — configurable)
* **STT (Securities Transaction Tax)** (configurable by segment and side; never hardcode outdated rates)
* **NSE Exchange Transaction Charges**
* **SEBI Turnover Charges**
* **Stamp Duty** (buy side)
* **GST** (18% on brokerage + exchange + SEBI charges)
* **Slippage Model** (configurable basis points / ticks per leg)

Maintain a **double-entry, transaction-safe virtual ledger** in D1 (`available_balance`, `used_capital`, `realised_pnl`, `unrealised_pnl`, `total_charges`).

---

## 7. SLIPPAGE-GUARDED TELEGRAM APPROVAL WORKFLOW

When a valid signal passes all 5 pillars and the Risk Engine:
1. Send a concise Telegram alert to the **authorized `chat_id` only** containing: Instrument, Strike/Expiry, Signal Price, Bid/Ask Spread, Futures CVD & OBI status, Initial SL, Quantity, Max ₹ Risk (incl. charges), Diagnostic Score, OI/Greeks summary, and Event status.
2. Provide inline buttons: `[ APPROVE ]` `[ REJECT ]`.
3. **Approval Timeout:** 60 seconds. Auto-expire and log `EXPIRED_TIMEOUT`.
4. **Max Entry Drift / Slippage Guard (Mandatory):** On `[ APPROVE ]`, re-fetch live Best Ask and re-run the Risk Engine:
   * If live Ask drifted `> 2.0%` above signal price, OR spread widened `> 0.5%`, OR effective risk now exceeds `effective_risk_per_trade`, **auto-reject execution** and notify Telegram (`REJECTED_SLIPPAGE_GUARD`).
5. **Replay & Duplicate Protection:** Single-use cryptographic callback nonce stored in Durable Object storage prevents double-tap or replayed execution.
6. **Emergency Commands:** `/kill` (closes open paper position and locks bot), `/status` (balance, open position, stream/latency health, CVD state), `/pause`, `/resume`.

---

## 8. DATABASE SCHEMA (CLOUDFLARE D1 + R2)

Create indexed D1 SQLite migrations in `migrations/` covering:
* `app_settings` (mode, capital, risk caps, drawdown throttle rules, fee schedule JSON, trading windows)
* `instruments` (synced daily from Angel One master)
* `market_candles` (UTC timestamp, symbol, timeframe, OHLCV)
* `option_chain_snapshots` (spot, strike, CE/PE LTP, bid, ask, OI, chg_OI, IV, delta, gamma, theta, vega, greeks_source)
* `order_flow_bars` (5-min aggregated Futures/Stock buy_vol, sell_vol, bar_delta, session_cvd, avg_obi, poc_price, r2_tick_archive_key)
* `news_events` (source, published_utc, headline, event_type, blackout_start_utc, blackout_end_utc, verification_count)
* `trading_signals` (signal_id, mode, direction, score, rationale_json, order_flow_json, rejected_reasons_json, status)
* `signal_approvals` (signal_id, nonce, telegram_user_id, action, signal_price, approval_price, drift_pct, decided_utc)
* `virtual_orders` & `virtual_positions` (all money fields in integer paise)
* `trade_journal` (full entry/exit snapshot, Order Flow state, gross P&L, itemized charges, net P&L, R-multiple, regime tag, AI post-trade review)
* `daily_performance`, `shadow_audit_metrics`, `system_health_logs`, `audit_logs`

---

## 9. OPERATIONAL REACT DASHBOARD & 60-DAY SHADOW AUDIT (PHASE 4)

Build a clean, data-dense dashboard (React + Vite + Tailwind) with a prominent **`PAPER TRADING ONLY`** banner and global **Bot ON/OFF** + **Emergency Kill Switch**:
1. **Overview:** Market status (IST), NIFTY Futures CVD & OBI live gauge, market regime, virtual balance, Today's Net P&L (after charges), active position card, WebSocket/Latency freshness badge.
2. **Live Signals & Order Flow:** Active, approved, expired, and rejected signals with exact pass/fail reasons, absorption trap rejections, and slippage guard logs.
3. **Positions & Trade Journal:** Live unrealised P&L, dynamic SL trail visualization, completed trade history, itemized brokerage/tax breakdown, and daily post-market AI review summaries.
4. **Backtest & 60-Day Shadow Readiness:** Equity curve, drawdown chart, rolling win rate, profit factor, R-multiple distribution, and **Backtest-vs-Live-Paper Drift Monitor** (tracks whether 60 live paper trading days match backtest expectancy and slippage assumptions before generating a readiness verdict).
5. **Settings & System Health:** Mode A/B toggle, risk/throttle limits, configurable Indian fee schedule, API/WebSocket uptime, R2 tick recorder status, and error/audit logs.

---

## 10. VERIFICATION, TESTING & ACCEPTANCE CRITERIA

Run automated tests (`vitest`) after every phase. A module is **not complete** until tests pass:

### Required Unit Tests
* VWAP, ATR(14), ADX(14), ORB range calculation (strictly completed candles — zero look-ahead bias).
* Lee-Ready / Quote Rule tick Delta, Session CVD, 5-level OBI, spoofing persistence filter, and Volume Profile POC calculation.
* Black-Scholes Greeks & IV solver accuracy against benchmark values.
* Position sizing & Drawdown Throttle boundary tests (rejection when 1 lot exceeds risk cap; 50% risk reduction at `>= 4%` drawdown; exact share sizing in Mode B).
* Indian brokerage + STT + GST + stamp duty calculator accuracy.
* Trailing SL state machine (SL never loosens; true net breakeven includes round-trip charges).
* Daily loss limit, 3-consecutive-loss pause, 8% drawdown halt, and time-of-day dead-zone blocker.
* Telegram 60s timeout, duplicate nonce rejection, and `> 2%` slippage-guard auto-rejection.

### Required Tick-Replay Integration Tests
* **Trending Breakout Day:** Price breaks ORB + positive Futures CVD → verify single entry, trailing SL progression, and exact net P&L.
* **Absorption / Fakeout Day:** Price breaks ORB while Futures CVD diverges negative → verify `REJECTED_ORDERFLOW_ABSORPTION`.
* **Sideways Chop Day:** Narrow ORB / low ADX → verify Regime Filter blocks entries.
* **WebSocket Disconnect + Reconnect:** Drop stream mid-position → verify 15s Watchdog activates REST fallback, blocks new entries, and executes SL exit cleanly.

### Strict Development Rules
1. Never fabricate market data, API fields, historical tick depth, or profitable backtest results.
2. Clearly separate fixture/test data from live broker paths.
3. Never hardcode credentials, NSE lot sizes, expiry weekdays, or tax rates.
4. Never activate live trading; enforce `EXECUTION_MODE = "PAPER_ONLY"` at compile/config boundaries.
5. Provide a clear `README.md` with exact `wrangler` local dev, D1 migration, R2 bucket setup, secret config, backtest CLI, and Cloudflare deployment instructions.

**Begin strictly with Phase 1 (Project Setup, Instrument/Fee Models, Strategy Engine, and Historical Backtester). Do not start Phase 2 until Phase 1 tests pass and the backtest report is generated.**
