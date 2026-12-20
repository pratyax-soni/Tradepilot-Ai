/**
 * Phase 1 deterministic pillars on completed candles:
 *   Pillar 1 — time-of-day windows, opening-range sanity, ADX(14), India VIX band;
 *   Pillar 2 — ORB + VWAP + volume trigger, anti-chase, one signal per direction per session.
 * Pillars 3 (order flow), 4 (option chain/OI/IV) and 5 (event blackout) need live or recorded data
 * that does not exist in Phase 1; they are reported as NOT_AVAILABLE, never simulated.
 */
import type { StrategyConfig } from './config'
import { adx, atr, openingRange, priorAverageVolume, sessionVwap, type AdxPoint, type OpeningRange, type Series } from './indicators'
import { hhmm, ist } from './time'
import { at, type Candle, type Direction } from './types'

export type Reason =
  | 'OUTSIDE_TRADING_WINDOW'
  | 'NO_OPENING_RANGE'
  | 'ORB_TOO_NARROW'
  | 'ORB_TOO_WIDE'
  | 'ADX_NOT_READY'
  | 'ADX_BELOW_MIN'
  | 'DATA_MISSING_VIX'
  | 'VIX_OUTSIDE_BAND'
  | 'DATA_MISSING_VOLUME'
  | 'NO_BREAKOUT'
  | 'BELOW_VWAP'
  | 'ABOVE_VWAP'
  | 'VOLUME_TOO_LOW'
  | 'ANTI_CHASE_BODY_TOO_LARGE'
  | 'SHORT_DISABLED'
  | 'ALREADY_SIGNALLED_THIS_BREAKOUT'

export interface Context {
  candles: readonly Candle[]
  barMinutes: number
  atr: Series
  adx: AdxPoint[]
  vwap: Series
  avgVolume: Series
  orb: (OpeningRange | null)[]
  /** India VIX close of the PREVIOUS session by IST date (no same-day look-ahead). */
  vixByDate: ReadonlyMap<string, number> | null
}

export function buildContext(candles: readonly Candle[], cfg: StrategyConfig, barMinutes: number, vixByDate: ReadonlyMap<string, number> | null = null): Context {
  return {
    candles,
    barMinutes,
    atr: atr(candles, cfg.atrPeriod),
    adx: adx(candles, cfg.adxPeriod),
    vwap: sessionVwap(candles),
    avgVolume: priorAverageVolume(candles, cfg.volumePeriod),
    orb: openingRange(candles, cfg.orbFrom, cfg.orbTo, barMinutes),
    vixByDate,
  }
}

export type RegimeTag = 'TREND_MODERATE' | 'TREND_STRONG' | 'TREND_EXTREME'

export function regimeTag(adxValue: number): RegimeTag {
  if (adxValue >= 35) return 'TREND_EXTREME'
  if (adxValue >= 25) return 'TREND_STRONG'
  return 'TREND_MODERATE'
}

export interface ScoreComponent {
  name: string
  points: number
  max: number
  available: boolean
}

export interface Evaluation {
  index: number
  /** Minute (IST) at which the bar completed and an entry could be placed. */
  decisionMinute: number
  signal: Direction | null
  reasons: Reason[]
  regime: RegimeTag | null
  adx: number | null
  score: number
  scoreComponents: ScoreComponent[]
}

export interface SignalLock {
  date: string
  long: boolean
  short: boolean
}

export function newLock(): SignalLock {
  return { date: '', long: false, short: false }
}

export function inWindow(minute: number, cfg: StrategyConfig): boolean {
  return cfg.windows.some((w) => minute >= hhmm(w.from) && minute < hhmm(w.to))
}

/** Previous available VIX close strictly before `date`. */
export function vixFor(date: string, vix: ReadonlyMap<string, number> | null): number | null {
  if (!vix) return null
  let best: string | null = null
  for (const d of vix.keys()) if (d < date && (best === null || d > best)) best = d
  return best === null ? null : (vix.get(best) ?? null)
}

/**
 * Evaluates the bar at `index` AFTER it completed. `lock` is updated when a signal fires.
 * Pure apart from the lock; uses nothing after `index`.
 */
export function evaluate(ctx: Context, index: number, cfg: StrategyConfig, lock: SignalLock): Evaluation {
  const c = at(ctx.candles, index)
  const t = ist(c.t)
  if (lock.date !== t.date) {
    lock.date = t.date
    lock.long = false
    lock.short = false
  }
  const decisionMinute = t.minute + ctx.barMinutes
  const reasons: Reason[] = []
  const adxPoint = at(ctx.adx, index)
  const adxValue = adxPoint.adx
  const orb = at(ctx.orb, index)
  const vwap = at(ctx.vwap, index)
  const avgVol = at(ctx.avgVolume, index)
  const prevAtr = index > 0 ? at(ctx.atr, index - 1) : null

  if (!inWindow(decisionMinute, cfg)) reasons.push('OUTSIDE_TRADING_WINDOW')
  if (!orb) reasons.push('NO_OPENING_RANGE')
  else if (orb.widthPct < cfg.orbMinWidthPct) reasons.push('ORB_TOO_NARROW')
  else if (orb.widthPct > cfg.orbMaxWidthPct) reasons.push('ORB_TOO_WIDE')
  if (adxValue === null) reasons.push('ADX_NOT_READY')
  else if (adxValue < cfg.adxMin) reasons.push('ADX_BELOW_MIN')
  const vix = vixFor(t.date, ctx.vixByDate)
  if (vix === null) {
    if (cfg.vixBand.required) reasons.push('DATA_MISSING_VIX')
  } else if (vix < cfg.vixBand.min || vix > cfg.vixBand.max) reasons.push('VIX_OUTSIDE_BAND')
  if (c.v === null || avgVol === null || vwap === null) reasons.push('DATA_MISSING_VOLUME')

  let signal: Direction | null = null
  if (orb) {
    const longBreak = c.c > orb.high
    const shortBreak = c.c < orb.low
    if (!longBreak && !shortBreak) reasons.push('NO_BREAKOUT')
    else {
      const dir: Direction = longBreak ? 'LONG' : 'SHORT'
      if (vwap !== null) {
        if (dir === 'LONG' && !(c.c > vwap)) reasons.push('BELOW_VWAP')
        if (dir === 'SHORT' && !(c.c < vwap)) reasons.push('ABOVE_VWAP')
      }
      if (c.v !== null && avgVol !== null && c.v < cfg.volumeMultiple * avgVol) reasons.push('VOLUME_TOO_LOW')
      if (prevAtr !== null && Math.abs(c.c - c.o) > cfg.antiChaseAtrMultiple * prevAtr) reasons.push('ANTI_CHASE_BODY_TOO_LARGE')
      if (dir === 'SHORT' && !cfg.allowShort) reasons.push('SHORT_DISABLED')
      if ((dir === 'LONG' && lock.long) || (dir === 'SHORT' && lock.short)) reasons.push('ALREADY_SIGNALLED_THIS_BREAKOUT')
      if (reasons.length === 0) {
        signal = dir
        if (dir === 'LONG') lock.long = true
        else lock.short = true
      }
    }
  }

  const scoreComponents = diagnosticScore(c, orb, adxValue, vwap, avgVol, vix, cfg)
  const score = Math.round(scoreComponents.reduce((s, x) => s + x.points, 0))
  return { index, decisionMinute, signal, reasons, regime: adxValue === null ? null : regimeTag(adxValue), adx: adxValue, score, scoreComponents }
}

/**
 * Transparent 0-100 diagnostic score. Research metric only, not a probability. Components that
 * need Phase 2+ data score 0 and are flagged unavailable.
 */
export function diagnosticScore(
  c: Candle,
  orb: OpeningRange | null,
  adxValue: number | null,
  vwap: number | null,
  avgVol: number | null,
  vix: number | null,
  cfg: StrategyConfig,
): ScoreComponent[] {
  const clamp = (x: number) => Math.max(0, Math.min(1, x))
  const regime = adxValue === null ? 0 : clamp((adxValue - cfg.adxMin) / 20)
  let breakout = 0
  if (orb && vwap !== null && avgVol !== null && c.v !== null && avgVol > 0) {
    const vol = clamp((c.v / avgVol - 1) / 2)
    const dist = clamp(Math.abs(c.c - vwap) / Math.max(1, orb.high - orb.low))
    breakout = 0.6 * vol + 0.4 * dist
  }
  const vol = vix === null ? 0 : clamp(1 - Math.abs(vix - (cfg.vixBand.min + cfg.vixBand.max) / 2) / ((cfg.vixBand.max - cfg.vixBand.min) / 2))
  return [
    { name: 'regime', points: 20 * regime, max: 20, available: adxValue !== null },
    { name: 'breakout_quality', points: 25 * breakout, max: 25, available: avgVol !== null && vwap !== null },
    { name: 'order_flow_cvd_obi', points: 0, max: 25, available: false },
    { name: 'oi_alignment', points: 0, max: 10, available: false },
    { name: 'greeks_spread', points: 0, max: 10, available: false },
    { name: 'volatility', points: 10 * vol, max: 10, available: vix !== null },
  ]
}
