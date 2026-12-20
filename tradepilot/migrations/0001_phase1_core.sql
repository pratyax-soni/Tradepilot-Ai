-- TradePilot V2.1 Phase 1 tables. Money: INTEGER paise. Time: UTC ISO-8601 TEXT.
CREATE TABLE app_settings (
  mode TEXT PRIMARY KEY CHECK (mode IN ('A', 'B')),
  execution_mode TEXT NOT NULL CHECK (execution_mode = 'PAPER_ONLY'),
  capital_paise INTEGER NOT NULL CHECK (capital_paise > 0),
  config_json TEXT NOT NULL,
  fee_schedule_json TEXT NOT NULL,
  updated_utc TEXT NOT NULL
);

CREATE TABLE instruments (
  token TEXT NOT NULL,
  exchange TEXT NOT NULL,
  symbol TEXT NOT NULL,
  name TEXT NOT NULL,
  instrument_type TEXT NOT NULL,
  option_type TEXT CHECK (option_type IN ('CE', 'PE')),
  expiry TEXT,
  strike_paise INTEGER,
  lot_size INTEGER NOT NULL CHECK (lot_size > 0),
  tick_paise INTEGER NOT NULL CHECK (tick_paise > 0),
  synced_utc TEXT NOT NULL,
  PRIMARY KEY (exchange, token)
);
CREATE INDEX instruments_name_expiry ON instruments (name, expiry);

CREATE TABLE market_candles (
  symbol TEXT NOT NULL,
  timeframe TEXT NOT NULL,
  ts_utc TEXT NOT NULL,
  open_paise INTEGER NOT NULL,
  high_paise INTEGER NOT NULL,
  low_paise INTEGER NOT NULL,
  close_paise INTEGER NOT NULL,
  volume INTEGER,
  source TEXT NOT NULL,
  PRIMARY KEY (symbol, timeframe, ts_utc),
  CHECK (low_paise <= open_paise AND low_paise <= close_paise AND high_paise >= open_paise AND high_paise >= close_paise)
);

CREATE TABLE backtest_runs (
  run_id TEXT PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('A', 'B')),
  symbol TEXT NOT NULL,
  data_from TEXT NOT NULL,
  data_to TEXT NOT NULL,
  months_covered INTEGER NOT NULL,
  net_pnl_paise INTEGER NOT NULL,
  total_charges_paise INTEGER NOT NULL,
  trades INTEGER NOT NULL,
  profit_factor REAL,
  max_drawdown_paise INTEGER NOT NULL,
  gate_met INTEGER NOT NULL CHECK (gate_met IN (0, 1)),
  report_json TEXT NOT NULL,
  created_utc TEXT NOT NULL
);
