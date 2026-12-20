/**
 * Position sizing and the account-level risk state machine (SPEC §1, §5).
 * Never averages down, never widens a stop, never sizes up after a loss.
 */
import type { LegFeeSchedule, ModeConfig, RiskConfig } from './config'
import { roundTripCharges } from './fees'
import type { Paise } from './money'

export type SizeRejection = 'STOP_DISTANCE_NOT_POSITIVE' | 'ONE_LOT_EXCEEDS_RISK' | 'ONE_LOT_EXCEEDS_BALANCE' | 'ONE_SHARE_EXCEEDS_RISK' | 'ONE_SHARE_EXCEEDS_BALANCE'

export interface SizeResult {
  ok: boolean
  /** Units (shares, or lots x lot size). */
  qty: number
  lots: number | null
  riskPaise: Paise
  chargesPaise: Paise
  reason: SizeRejection | null
  detail: string
}

/** Worst-case loss = qty x stop distance + round-trip charges at the stop. */
function worstCase(entry: Paise, stop: Paise, qty: number, fees: LegFeeSchedule, side: 'BUY' | 'SELL') {
  const charges = roundTripCharges(side, entry, stop, qty, fees).total
  return { loss: Math.abs(entry - stop) * qty + charges, charges }
}

/**
 * Mode A: whole lots only. lots = floor(effectiveRisk / (lotSize x slPoints)), then reduced until
 * stop loss + round-trip charges fit; reject when fewer than 1 lot fits (no fractional lots).
 */
export function sizeLots(p: { entry: Paise; stop: Paise; lotSize: number; effectiveRisk: Paise; availableBalance: Paise; fees: LegFeeSchedule }): SizeResult {
  const sl = p.entry - p.stop
  if (!(sl > 0)) return reject('STOP_DISTANCE_NOT_POSITIVE', 'Option buy stop must be below entry.')
  if (!Number.isSafeInteger(p.lotSize) || p.lotSize < 1) throw new Error('lot size must come from the instrument master')
  let lots = Math.floor(p.effectiveRisk / (p.lotSize * sl))
  while (lots >= 1) {
    const qty = lots * p.lotSize
    const w = worstCase(p.entry, p.stop, qty, p.fees, 'BUY')
    const cost = p.entry * qty + roundTripCharges('BUY', p.entry, p.entry, qty, p.fees).entry.total
    if (w.loss <= p.effectiveRisk && cost <= p.availableBalance) return { ok: true, qty, lots, riskPaise: w.loss, chargesPaise: w.charges, reason: null, detail: '' }
    if (w.loss <= p.effectiveRisk && lots === 1) {
      return reject('ONE_LOT_EXCEEDS_BALANCE', `1 lot costs ${cost} paise; available ${p.availableBalance} paise.`)
    }
    lots--
  }
  const one = worstCase(p.entry, p.stop, p.lotSize, p.fees, 'BUY')
  return reject('ONE_LOT_EXCEEDS_RISK', `1 lot risks ${one.loss} paise incl. ${one.charges} paise charges; cap ${p.effectiveRisk} paise.`)
}

/** Mode B: exact shares. qty = floor(effectiveRisk / slPerShare), reduced for charges and buying power. */
export function sizeShares(p: { entry: Paise; stop: Paise; effectiveRisk: Paise; buyingPower: Paise; fees: LegFeeSchedule; side: 'BUY' | 'SELL' }): SizeResult {
  const sl = Math.abs(p.entry - p.stop)
  if (!(sl > 0) || (p.side === 'BUY' && p.stop >= p.entry) || (p.side === 'SELL' && p.stop <= p.entry)) {
    return reject('STOP_DISTANCE_NOT_POSITIVE', 'Stop must be on the losing side of entry.')
  }
  let qty = Math.min(Math.floor(p.effectiveRisk / sl), Math.floor(p.buyingPower / p.entry))
  while (qty >= 1) {
    const w = worstCase(p.entry, p.stop, qty, p.fees, p.side)
    if (w.loss <= p.effectiveRisk) return { ok: true, qty, lots: null, riskPaise: w.loss, chargesPaise: w.charges, reason: null, detail: '' }
    qty--
  }
  if (Math.floor(p.buyingPower / p.entry) < 1) return reject('ONE_SHARE_EXCEEDS_BALANCE', `1 share costs ${p.entry} paise; buying power ${p.buyingPower} paise.`)
  return reject('ONE_SHARE_EXCEEDS_RISK', `1 share risks more than ${p.effectiveRisk} paise incl. charges.`)
}

function reject(reason: SizeRejection, detail: string): SizeResult {
  return { ok: false, qty: 0, lots: null, riskPaise: 0, chargesPaise: 0, reason, detail }
}

/** Mode A initial stop on the option premium: max(20% of premium, delta x 1.5 x underlying ATR). */
export function optionInitialStop(premium: Paise, delta: number, underlyingAtr: Paise, atrMultiple = 1.5, pct = 20): Paise {
  const byPct = Math.round((premium * pct) / 100)
  const byAtr = Math.round(Math.abs(delta) * atrMultiple * underlyingAtr)
  return Math.max(1, premium - Math.max(byPct, byAtr))
}

// ---------------------------------------------------------------- account state machine

export type Block = 'HALTED_MAX_DRAWDOWN' | 'PAUSED_CONSECUTIVE_LOSSES' | 'DAILY_LOSS_LIMIT' | 'MAX_TRADES_PER_DAY' | 'POSITION_OPEN'

export interface RiskState {
  equity: Paise
  peak: Paise
  day: string
  dayPnl: Paise
  tradesToday: number
  consecutiveLosses: number
  throttled: boolean
  winsSinceThrottle: number
  paused: boolean
  halted: boolean
  openPositions: number
}

export function newRiskState(cfg: RiskConfig): RiskState {
  return { equity: cfg.capitalPaise, peak: cfg.capitalPaise, day: '', dayPnl: 0, tradesToday: 0, consecutiveLosses: 0, throttled: false, winsSinceThrottle: 0, paused: false, halted: false, openPositions: 0 }
}

export function drawdownPct(s: RiskState): number {
  return s.peak <= 0 ? 0 : ((s.peak - s.equity) / s.peak) * 100
}

export function startDay(s: RiskState, date: string): void {
  if (s.day === date) return
  s.day = date
  s.dayPnl = 0
  s.tradesToday = 0
}

/** Risk budget for the next trade in paise (50% when throttled). */
export function effectiveRisk(s: RiskState, cfg: RiskConfig): Paise {
  const pct = s.throttled ? cfg.throttledRiskPct : cfg.baseRiskPct
  return Math.floor((cfg.capitalPaise * pct) / 100)
}

export function entryBlocks(s: RiskState, cfg: RiskConfig): Block[] {
  const out: Block[] = []
  if (s.halted) out.push('HALTED_MAX_DRAWDOWN')
  if (s.paused) out.push('PAUSED_CONSECUTIVE_LOSSES')
  if (s.dayPnl <= -Math.floor((cfg.capitalPaise * cfg.maxDailyLossPct) / 100)) out.push('DAILY_LOSS_LIMIT')
  if (s.tradesToday >= cfg.maxTradesPerDay) out.push('MAX_TRADES_PER_DAY')
  if (s.openPositions >= cfg.maxOpenPositions) out.push('POSITION_OPEN')
  return out
}

export function recordEntry(s: RiskState): void {
  s.tradesToday++
  s.openPositions++
}

/** Applies a closed trade's NET P&L and updates throttle / pause / halt. */
export function recordExit(s: RiskState, netPnl: Paise, cfg: RiskConfig): void {
  s.openPositions = Math.max(0, s.openPositions - 1)
  s.equity += netPnl
  s.dayPnl += netPnl
  if (s.equity > s.peak) s.peak = s.equity
  if (netPnl < 0) s.consecutiveLosses++
  else s.consecutiveLosses = 0
  const dd = drawdownPct(s)
  if (s.throttled) {
    if (netPnl > 0) s.winsSinceThrottle++
    if (dd < cfg.restoreBelowDrawdownPct && s.winsSinceThrottle >= cfg.restoreAfterWins && s.consecutiveLosses < cfg.throttleAfterLosses) {
      s.throttled = false
      s.winsSinceThrottle = 0
    }
  }
  if (!s.throttled && (dd >= cfg.throttleDrawdownPct || s.consecutiveLosses >= cfg.throttleAfterLosses)) {
    s.throttled = true
    s.winsSinceThrottle = 0
  }
  if (s.consecutiveLosses >= cfg.pauseAfterLosses) s.paused = true
  if (dd >= cfg.haltDrawdownPct) s.halted = true
}

/** Manual resume after a consecutive-loss pause (dashboard approval in later phases). */
export function resume(s: RiskState): void {
  s.paused = false
  s.consecutiveLosses = 0
}

export function modeRisk(mode: ModeConfig): RiskConfig {
  return mode.risk
}
