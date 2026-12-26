# NSE Paper Trader

A practice workspace for Indian stocks, Nifty and Bank Nifty. It has **no broker connection and cannot place orders**. It is an educational tool, not investment advice, and it does not recommend any trade.

## Start here

Run these from this folder. Python 3.11 is enough, with nothing to install.

```powershell
python -m npt reality
```

```powershell
python -m npt check NIFTY --segment option --entry 100 --stop 97 --target 110 --lots 1
```

```powershell
python -m npt open ABC --segment delivery --entry 100 --stop 95 --target 112 --lots 20 --reason "Why I am taking this trade"
```

```powershell
python -m npt close 1 --exit 108 --notes "What I did well or badly"
```

```powershell
python -m npt report
```

For `--lots`, use lots for an index and number of shares for a stock.

## Do it from the dashboard instead

`powershell -ExecutionPolicy Bypass -File online\start-online.ps1` starts the dashboard at http://127.0.0.1:8765.
On this PC it has forms for all of it:

- **New paper trade**: check a trade against the rules, open it, and close it.
- **Angel One data**: save your login (API key, client code, PIN and the long TOTP key), then download candles. "Where do I find these?"
  explains each one. The login is stored encrypted for your Windows account. Leave PIN and TOTP key empty to type
  the PIN and 6-digit code at each download instead; those are never stored.
  "Use signal bot login" copies the login from the signal bot's `.env` (key, client code, PIN and TOTP setup key),
  stored the same encrypted way, so later downloads need no typing.
- **Telegram setup**: "Use signal bot token" copies the bot token from the old signal bot's `.env`; it is never shown.
  After that, each **Update signal** also sends the paper signal to your private chat with that bot.
  The checkbox in the signal card runs it by itself on weekdays at 3:20 pm, while this PC and the dashboard are on. It turns
  itself off if Angel One refuses the login.
- **Daily paper signal**: press **Update signal** after 3:15 pm on a market day. It fetches the newest Nifty and Bank Nifty
  candles with your saved login and shows Call, Put, Hold, Close or No trade for the swing strategy, on paper only. That
  strategy failed its past-data test; the rules of this paper test are in `tradepilot/research/swing-paper-rules.md`.
- **Strategy backtest**: test the strategy on the downloaded data. `NIFTY` and `BANKNIFTY` run the multi-day swing test
  (`tradepilot/research/swing-v1-rules.md`) on 2022-2024 instead, because an index has no volume. The price tick comes from Angel One's
  instrument list, and the train period is 6 months, or 1 month when there is less than 8 months of data.

The online copy does not show these forms and cannot run them.

## Using TradingView

1. Practise in TradingView's Paper Trading account, and record each trade here.
2. Add `tradingview/ema_atr_paper.pine` in the Pine Editor to see the sample rules on a chart.
3. Export chart data as CSV, then test it:

```powershell
python -m npt backtest "C:\path\to\export.csv" --segment delivery
```

The backtest reports the first 70% and the unseen last 30% separately. Trust the unseen result more. The EMA rule is a sample for learning the process, and it is not a proven strategy.

## The rules the gate enforces

- Risk at most 2% of the account per trade, including charges.
- Stop for the day at a 3% loss, 2 trades, or 2 losses in a row.
- Stop and review at a 15% drawdown.
- One open position, long only. Futures and option selling are blocked.
- Net reward must be at least 1.5 times the risk, and charges at most 25% of the risk.

Edit `config.json` to change them. Changing a rule to fit a trade defeats its purpose.

## Withdrawal rule

Starting capital is Rs 40,000, and that amount is protected. You can take out at most 50% of the total profit above it, minus what you already took.

- A month without net profit allows no withdrawal.
- A position must be closed before withdrawing.
- A withdrawal is not counted as a trading loss in drawdown.
- These commands only record paper withdrawals. They never move real money.

```powershell
python -m npt withdrawable
```

```powershell
python -m npt withdraw 500 --note "November profit share"
```

## Before using real money

`python -m npt report` shows a checklist: 60 closed trades, net profit after charges, profit factor of at least 1.3, drawdown within 15%, and few rule blocks. Passing it does not prove an edge, because paper fills are easier than real ones.

## Keep these current

Values in `config.json` were checked on 2026-11-21, mostly from broker and news pages: lots of Nifty 65, Bank Nifty 30, FinNifty 60, option STT 0.15% on sell, and Zerodha-style brokerage. Confirm them on NSE and your broker's charges page.

## Claude skills

Installed for Claude, with their source in `day-trader-india/`. None can place an order.

- `/nse-scanner` finds charts that match a rule in the Nifty 500, Nifty and Bank Nifty.
- `/nse-news` shows Yahoo headlines, BSE filings and the day's move.
- `/nse-entry` reports when a setup triggers.
- `/nse-exit` sets the stop, target and 15:15 exit before an entry.
- `/nse-timemachine` replays the plan on past bars.
- `/nse-alerts` watches the stop, target and exit time on delayed quotes.

Index signals use the index level, not an option premium. The NSE holiday list covers 2026, so add the 2027 list once NSE publishes it.

## Ideas borrowed

Sizing and loss gates from day-trader-skill and claude-trading-skills, next-bar fills and out-of-sample checks from TradingAgents and Vibe-Trading, and the event-driven structure from zipline. No code from those projects is included.

## Online (Cloudflare)

A read-only copy of the dashboard is at https://tradepilot.pk-solutions.workers.dev, behind a passcode.
It shows what this PC's dashboard shows; setup, scans and every other action stay on the PC.

- One time: `powershell -ExecutionPolicy Bypass -File online\setup-secrets.ps1` (makes the passcode and keys;
  the passcode is kept in `online\.env.local`, never committed). Run it again to change the passcode.
- Publish changes to the page: `powershell -ExecutionPolicy Bypass -File online\deploy.ps1`.
- Put this PC online (after every restart): `powershell -ExecutionPolicy Bypass -File online\start-online.ps1`.
  It starts the dashboard and a Cloudflare quick tunnel (`winget install Cloudflare.cloudflared`), and points the
  Worker at it. The PC must stay on; when it is off the page says so.
