/**
 * Deterministic trailing stop (SPEC §5). Prices in paise. The stop only ever moves in the
 * trade's favour; updates use completed-bar values and apply from the next bar.
 */
import type { TrailConfig } from './config'
import type { Direction } from './types'
import type { Paise } from './money'

export type TrailStage = 'INITIAL' | 'BREAKEVEN' | 'LOCKED' | 'TRAILING'

export interface TrailState {
  direction: Direction
  entry: Paise
  initialStop: Paise
  stop: Paise
  /** Round-trip charges per unit; the true net breakeven is entry +/- this. */
  chargesPerUnit: number
  /** Best completed-bar close in the trade's favour. */
  best: Paise
  stage: TrailStage
  tick: Paise
}

export function newTrail(direction: Direction, entry: Paise, stop: Paise, chargesPerUnit: number, tick: Paise): TrailState {
  if (direction === 'LONG' ? stop >= entry : stop <= entry) throw new Error('initial stop must be on the losing side')
  return { direction, entry, initialStop: stop, stop, chargesPerUnit, best: entry, stage: 'INITIAL', tick }
}

export function riskPerUnit(s: TrailState): number {
  return Math.abs(s.entry - s.initialStop)
}

/** Favourable excursion of `price` in R. */
export function inR(s: TrailState, price: number): number {
  const sign = s.direction === 'LONG' ? 1 : -1
  return (sign * (price - s.entry)) / riskPerUnit(s)
}

/** Call once per completed bar with its close and ATR. Returns the (never looser) stop. */
export function updateTrail(s: TrailState, close: Paise, atrValue: number | null, cfg: TrailConfig): Paise {
  const sign = s.direction === 'LONG' ? 1 : -1
  if (sign * (close - s.best) > 0) s.best = close
  const r = riskPerUnit(s)
  const bestR = inR(s, s.best)
  let candidate: number | null = null
  let stage: TrailStage = s.stage
  if (bestR >= cfg.breakevenAtR) {
    candidate = s.entry + sign * s.chargesPerUnit
    stage = 'BREAKEVEN'
  }
  if (bestR >= cfg.lockAtR) {
    candidate = s.entry + sign * cfg.lockR * r
    stage = 'LOCKED'
  }
  if (bestR > cfg.lockAtR) {
    const gain = sign * (s.best - s.entry)
    const giveback = s.entry + sign * gain * (1 - cfg.givebackPct / 100)
    const atrTrail = atrValue === null ? null : s.best - sign * cfg.trailAtrMultiple * atrValue
    // The tighter of the ATR trail and the giveback cap, never below the lock.
    const options = [s.entry + sign * cfg.lockR * r, giveback, ...(atrTrail === null ? [] : [atrTrail])]
    candidate = sign > 0 ? Math.max(...options) : Math.min(...options)
    stage = 'TRAILING'
  }
  if (candidate !== null) {
    // Snap toward the position (a long stop rounds down, a short stop rounds up) so rounding never
    // overstates the protection; then keep the old stop if it was tighter.
    const snapped = sign > 0 ? Math.floor(candidate / s.tick) * s.tick : Math.ceil(candidate / s.tick) * s.tick
    const tighter = sign > 0 ? snapped > s.stop : snapped < s.stop
    if (tighter) {
      s.stop = snapped
      s.stage = stage
    }
  }
  return s.stop
}

/** Order-flow exit warning (Phase 2 input): halve the remaining cushion when in profit > 1R. */
export function tightenOnWarning(s: TrailState, lastPrice: Paise): Paise {
  if (inR(s, lastPrice) <= 1) return s.stop
  const sign = s.direction === 'LONG' ? 1 : -1
  const target = s.stop + sign * Math.abs(lastPrice - s.stop) * 0.5
  const snapped = sign > 0 ? Math.floor(target / s.tick) * s.tick : Math.ceil(target / s.tick) * s.tick
  if (sign > 0 ? snapped > s.stop : snapped < s.stop) s.stop = snapped
  return s.stop
}
