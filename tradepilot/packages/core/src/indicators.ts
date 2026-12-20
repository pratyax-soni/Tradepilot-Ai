/**
 * Indicators on completed candles. Every series is aligned with the candle array and
 * value[i] uses candles[0..i] only, so appending future candles never changes a past value
 * (tested). null = not enough history (never back-filled).
 */
import { ist, hhmm } from './time'
import { at, type Candle } from './types'

export type Series = (number | null)[]

export function trueRange(candles: readonly Candle[]): number[] {
  return candles.map((c, i) => {
    if (i === 0) return c.h - c.l
    const prev = at(candles, i - 1).c
    return Math.max(c.h - c.l, Math.abs(c.h - prev), Math.abs(c.l - prev))
  })
}

/** Wilder ATR: first value = mean of the first n true ranges, then (prev*(n-1)+tr)/n. */
export function atr(candles: readonly Candle[], n: number): Series {
  const tr = trueRange(candles)
  const out: Series = new Array(candles.length).fill(null)
  let value = 0
  for (let i = 0; i < tr.length; i++) {
    if (i < n - 1) continue
    if (i === n - 1) value = tr.slice(0, n).reduce((a, b) => a + b, 0) / n
    else value = (value * (n - 1) + at(tr, i)) / n
    out[i] = value
  }
  return out
}

export interface AdxPoint {
  adx: number | null
  plusDi: number | null
  minusDi: number | null
}

/**
 * Wilder ADX. +DM/-DM and TR from bar 1; Wilder sums seeded with the first n values
 * (bars 1..n); DX from bar n; ADX = mean of the first n DX values (first at bar 2n-1), then Wilder.
 */
export function adx(candles: readonly Candle[], n: number): AdxPoint[] {
  const out: AdxPoint[] = candles.map(() => ({ adx: null, plusDi: null, minusDi: null }))
  let trS = 0
  let pS = 0
  let mS = 0
  const dx: number[] = []
  let adxValue: number | null = null
  for (let i = 1; i < candles.length; i++) {
    const c = at(candles, i)
    const p = at(candles, i - 1)
    const up = c.h - p.h
    const down = p.l - c.l
    const pdm = up > down && up > 0 ? up : 0
    const mdm = down > up && down > 0 ? down : 0
    const tr = Math.max(c.h - c.l, Math.abs(c.h - p.c), Math.abs(c.l - p.c))
    if (i <= n) {
      trS += tr
      pS += pdm
      mS += mdm
      if (i < n) continue
    } else {
      trS = trS - trS / n + tr
      pS = pS - pS / n + pdm
      mS = mS - mS / n + mdm
    }
    const plusDi = trS === 0 ? 0 : (100 * pS) / trS
    const minusDi = trS === 0 ? 0 : (100 * mS) / trS
    const sum = plusDi + minusDi
    const dxi = sum === 0 ? 0 : (100 * Math.abs(plusDi - minusDi)) / sum
    dx.push(dxi)
    if (dx.length === n) adxValue = dx.reduce((a, b) => a + b, 0) / n
    else if (dx.length > n && adxValue !== null) adxValue = (adxValue * (n - 1) + dxi) / n
    out[i] = { adx: dx.length >= n ? adxValue : null, plusDi, minusDi }
  }
  return out
}

/** Session VWAP (typical price), reset at each IST date. null while volume is missing or zero. */
export function sessionVwap(candles: readonly Candle[]): Series {
  const out: Series = []
  let date = ''
  let pv = 0
  let vol = 0
  let missing = false
  for (const c of candles) {
    const d = ist(c.t).date
    if (d !== date) {
      date = d
      pv = 0
      vol = 0
      missing = false
    }
    if (c.v === null) missing = true
    else {
      pv += ((c.h + c.l + c.c) / 3) * c.v
      vol += c.v
    }
    out.push(missing || vol === 0 ? null : pv / vol)
  }
  return out
}

/** Mean volume of the n bars BEFORE bar i (the bar itself is excluded). */
export function priorAverageVolume(candles: readonly Candle[], n: number): Series {
  const out: Series = []
  for (let i = 0; i < candles.length; i++) {
    if (i < n) {
      out.push(null)
      continue
    }
    let sum = 0
    let ok = true
    for (let k = i - n; k < i; k++) {
      const v = at(candles, k).v
      if (v === null) {
        ok = false
        break
      }
      sum += v
    }
    out.push(ok ? sum / n : null)
  }
  return out
}

export interface OpeningRange {
  high: number
  low: number
  /** Close of the last opening-range bar (the "spot" for the width test). */
  close: number
  widthPct: number
}

/**
 * Opening range per IST session, from bars that START in [from, to). Known only once the last
 * of them has completed, so orb[i] is null for bars inside the range. A session missing any
 * opening-range bar has no range (reported, not guessed).
 */
export function openingRange(candles: readonly Candle[], from: string, to: string, barMinutes: number): (OpeningRange | null)[] {
  const start = hhmm(from)
  const end = hhmm(to)
  const needed = Math.round((end - start) / barMinutes)
  const out: (OpeningRange | null)[] = []
  let date = ''
  let bars: Candle[] = []
  let range: OpeningRange | null = null
  for (const c of candles) {
    const t = ist(c.t)
    if (t.date !== date) {
      date = t.date
      bars = []
      range = null
    }
    if (t.minute >= start && t.minute < end) {
      bars.push(c)
      if (bars.length === needed && t.minute === end - barMinutes) {
        const high = Math.max(...bars.map((b) => b.h))
        const low = Math.min(...bars.map((b) => b.l))
        const close = c.c
        range = { high, low, close, widthPct: ((high - low) / close) * 100 }
      }
      out.push(null)
      continue
    }
    out.push(t.minute >= end ? range : null)
  }
  return out
}
