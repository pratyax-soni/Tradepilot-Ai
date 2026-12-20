/**
 * Bar-by-bar equity-intraday backtester (Mode B). No look-ahead:
 *  - a signal is decided on the close of bar i and entered at the OPEN of bar i+1 (same session);
 *  - stops are checked against each later bar; a gap through the stop fills at the open;
 *    if a bar touches the stop it is assumed hit before anything favourable (pessimistic);
 *  - the trailing stop is updated with bar i's close/ATR after bar i completes, used from bar i+1;
 *  - every fill pays slippage and full statutory charges.
 * Mode A (options) needs option premium history; see runModeA for what it reports instead.
 */
import type { ModeConfig, StrategyConfig, TrailConfig } from './config'
import { roundTripCharges, slippedFill, type RoundTrip, type Side } from './fees'
import type { Paise } from './money'
import { effectiveRisk, entryBlocks, newRiskState, recordEntry, recordExit, resume, sizeShares, startDay, type Block, type RiskState } from './risk'
import { buildContext, evaluate, newLock, type Evaluation, type Reason, type RegimeTag } from './strategy'
import { hhmm, ist } from './time'
import { newTrail, updateTrail, type TrailState } from './trailing'
import { at, type Candle, type Direction } from './types'

export interface Trade {
  symbol: string
  direction: Direction
  entryTime: string
  exitTime: string
  month: string
  entry: Paise
  exit: Paise
  qty: number
  initialStop: Paise
  exitReason: 'STOP' | 'STOP_GAP' | 'EOD_SQUARE_OFF' | 'END_OF_DATA'
  gross: Paise
  charges: RoundTrip
  net: Paise
  /** Net P&L / planned risk (qty x stop distance). */
  rMultiple: number
  regime: RegimeTag | null
  score: number
  throttled: boolean
}

export interface RejectedSignal {
  time: string
  direction: Direction
  reason: Block | string
}

export interface BacktestResult {
  trades: Trade[]
  rejected: RejectedSignal[]
  signals: number
  reasonCounts: Partial<Record<Reason, number>>
  pauses: number
  halted: boolean
  haltedOn: string | null
  finalState: RiskState
}

export interface BacktestOptions {
  symbol: string
  mode: ModeConfig
  tickPaise: Paise
  barMinutes: number
  vixByDate?: ReadonlyMap<string, number> | null
  /** Strategy parameters per IST date (walk-forward). Defaults to mode.strategy. */
  strategyFor?: (date: string) => StrategyConfig
  /** A consecutive-loss pause needs manual approval live; in a backtest, resume next session (counted). */
  resumeNextSession?: boolean
  /** IST date (YYYY-MM-DD) before which bars only warm up indicators and are never traded. */
  tradeFrom?: string
}

interface Open {
  dir: Direction
  entry: Paise
  qty: number
  trail: TrailState
  entryTime: number
  eval: Evaluation
  throttled: boolean
}

export function runBacktest(candles: readonly Candle[], opt: BacktestOptions): BacktestResult {
  const { mode } = opt
  if (mode.segment !== 'EQ_INTRADAY') throw new Error('runBacktest simulates equity intraday (Mode B). Mode A needs option premium history.')
  const base = mode.strategy
  const ctx = buildContext(candles, base, opt.barMinutes, opt.vixByDate ?? null)
  const fees = mode.fees.equityIntraday
  const trail: TrailConfig = mode.trail
  const state = newRiskState(mode.risk)
  const lock = newLock()
  const trades: Trade[] = []
  const rejected: RejectedSignal[] = []
  const reasonCounts: Partial<Record<Reason, number>> = {}
  let signals = 0
  let pauses = 0
  let haltedOn: string | null = null
  let open: Open | null = null
  let pending: { dir: Direction; eval: Evaluation; date: string } | null = null
  const squareOff = hhmm(base.squareOff)

  const close = (exitRaw: Paise, reason: Trade['exitReason'], t: number) => {
    if (!open) return
    const side: Side = open.dir === 'LONG' ? 'SELL' : 'BUY'
    const exit = slippedFill(side, exitRaw, mode.slippage, opt.tickPaise)
    const sign = open.dir === 'LONG' ? 1 : -1
    const gross = sign * (exit - open.entry) * open.qty
    const charges = roundTripCharges(open.dir === 'LONG' ? 'BUY' : 'SELL', open.entry, exit, open.qty, fees)
    const net = gross - charges.total
    const planned = Math.abs(open.entry - open.trail.initialStop) * open.qty
    trades.push({
      symbol: opt.symbol,
      direction: open.dir,
      entryTime: new Date(open.entryTime).toISOString(),
      exitTime: new Date(t).toISOString(),
      month: ist(t).month,
      entry: open.entry,
      exit,
      qty: open.qty,
      initialStop: open.trail.initialStop,
      exitReason: reason,
      gross,
      charges,
      net,
      rMultiple: planned > 0 ? net / planned : 0,
      regime: open.eval.regime,
      score: open.eval.score,
      throttled: open.throttled,
    })
    const wasPaused = state.paused
    recordExit(state, net, mode.risk)
    if (!wasPaused && state.paused) pauses++
    if (state.halted && haltedOn === null) haltedOn = ist(t).date
    open = null
  }

  for (let i = 0; i < candles.length; i++) {
    const bar = at(candles, i)
    const t = ist(bar.t)
    if (state.day !== t.date) {
      // A position never survives the session (square-off below); pending signals never carry over.
      pending = null
      startDay(state, t.date)
      if (state.paused && opt.resumeNextSession !== false) resume(state)
    }

    // 1. Enter a pending signal at this bar's open.
    if (pending && !open && pending.date === t.date && t.minute < squareOff) {
      const blocks = entryBlocks(state, mode.risk)
      if (blocks.length) rejected.push({ time: new Date(bar.t).toISOString(), direction: pending.dir, reason: blocks[0]! })
      else {
        const side: Side = pending.dir === 'LONG' ? 'BUY' : 'SELL'
        const entry = slippedFill(side, bar.o, mode.slippage, opt.tickPaise)
        const prevAtr = at(ctx.atr, i - 1)
        if (prevAtr === null) rejected.push({ time: new Date(bar.t).toISOString(), direction: pending.dir, reason: 'ATR_NOT_READY' })
        else {
          const cfg = opt.strategyFor ? opt.strategyFor(t.date) : base
          const dist = Math.max(opt.tickPaise, Math.ceil((cfg.stopAtrMultiple * prevAtr) / opt.tickPaise) * opt.tickPaise)
          const stop = pending.dir === 'LONG' ? entry - dist : entry + dist
          const size = sizeShares({ entry, stop, effectiveRisk: effectiveRisk(state, mode.risk), buyingPower: Math.floor(state.equity * mode.risk.marginMultiple), fees, side })
          if (!size.ok) rejected.push({ time: new Date(bar.t).toISOString(), direction: pending.dir, reason: size.reason ?? 'SIZE' })
          else {
            const perUnit = roundTripCharges(side, entry, entry, size.qty, fees).total / size.qty
            open = { dir: pending.dir, entry, qty: size.qty, trail: newTrail(pending.dir, entry, stop, perUnit, opt.tickPaise), entryTime: bar.t, eval: pending.eval, throttled: state.throttled }
            recordEntry(state)
          }
        }
      }
    }
    pending = null

    // 2. Manage an open position on this bar.
    if (open) {
      const o = open as Open
      const stop = o.trail.stop
      if (t.minute >= squareOff) close(bar.o, 'EOD_SQUARE_OFF', bar.t)
      else if (o.dir === 'LONG' ? bar.o <= stop : bar.o >= stop) close(bar.o, 'STOP_GAP', bar.t)
      else if (o.dir === 'LONG' ? bar.l <= stop : bar.h >= stop) close(stop, 'STOP', bar.t)
      else updateTrail(o.trail, bar.c, at(ctx.atr, i), trail)
    }

    // 3. Decide on this completed bar; enter next bar (same session only).
    const next = candles[i + 1]
    const warmUp = opt.tradeFrom !== undefined && t.date < opt.tradeFrom
    if (!warmUp && !open && !state.halted && next && ist(next.t).date === t.date) {
      const cfg = opt.strategyFor ? opt.strategyFor(t.date) : base
      const ev = evaluate(ctx, i, cfg, lock)
      if (ev.signal) {
        signals++
        pending = { dir: ev.signal, eval: ev, date: t.date }
      } else if (ev.reasons.length && !ev.reasons.includes('NO_BREAKOUT') && !ev.reasons.includes('OUTSIDE_TRADING_WINDOW')) {
        for (const r of ev.reasons) reasonCounts[r] = (reasonCounts[r] ?? 0) + 1
      }
    }
    // A session that ends with a position open (data gap before square-off) is closed at its last close.
    if (open && (!next || ist(next.t).date !== t.date)) close(bar.c, 'END_OF_DATA', bar.t + opt.barMinutes * 60_000)
  }
  return { trades, rejected, signals, reasonCounts, pauses, halted: state.halted, haltedOn, finalState: state }
}
