import { describe, expect, it } from 'vitest'
import { mergeCandles } from '../src/data/candles'
import { followSwing, INDEX_COST_PCT, optionEstimate, runSwing, swingStats, toDays, type Day } from '../src/swing'
import { istToUtcMs } from '../src/time'

const M = { market: 'X', lot: 30, strikeStep: 100 }
const P = { lookback: 10, maxHold: 5 }
/** 60 quiet days that alternate 10000/10010, then the given prices. fill = price + 1 unless told otherwise. */
function days(after: number[], fillOffset = 1): Day[] {
  const p = [...Array.from({ length: 60 }, (_, i) => 10_000 + (i % 2) * 10), ...after]
  return p.map((price, i) => ({ date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10), price, fill: price + fillOffset }))
}

describe('swing test', () => {
  it('uses only the 15:05 close and the 15:10 open, and skips days missing either', () => {
    const bar = (d: string, t: string, o: number, c: number) => ({ t: istToUtcMs(d, t), o, h: 1e6, l: 1, c, v: null })
    const out = toDays([bar('2024-01-01', '15:00', 1, 2), bar('2024-01-01', '15:05', 100, 200), bar('2024-01-01', '15:10', 300, 400), bar('2024-01-02', '15:05', 100, 200)])
    expect(out).toEqual([{ date: '2024-01-01', price: 2, fill: 3 }])
  })

  it('enters a breakout at the fill price and leaves after maxHold days', () => {
    const d = days([10_050, 10_060, 10_070, 10_080, 10_090, 10_100, 10_110])
    const [t] = runSwing(d, P, M)
    expect(t).toMatchObject({ direction: 'LONG', entry: 10_051, exit: 10_101, heldDays: 5, reason: 'TIME' })
    expect(t!.netPct).toBeCloseTo((50 / 10_051) * 100 - INDEX_COST_PCT, 9)
  })

  it('goes short on the mirror image, and a gap can lose more than the stop', () => {
    const d = days([9_950, 9_940, 10_400, 10_400])
    const [t] = runSwing(d, P, M)
    expect(t).toMatchObject({ direction: 'SHORT', reason: 'STOP', entry: 9_951, exit: 10_401 })
    expect(t!.netPct).toBeLessThan(-4)
  })

  it('exits when price drops below the previous five days', () => {
    const quiet = days([]).map((x, i) => ({ ...x, price: 10_000 + (i % 2) * 100, fill: 10_000 + (i % 2) * 100 }))
    const late = days([10_150, 10_160, 9_990, 9_990], 0).slice(60)
    expect(runSwing([...quiet, ...late], P, M)[0]).toMatchObject({ direction: 'LONG', reason: 'REVERSAL', exit: 9_990 })
  })

  it('has no look-ahead: later days never change earlier closed trades', () => {
    const wave = Array.from({ length: 200 }, (_, i) => 10_000 + 400 * Math.sin(i / 9) + i * 3)
    const full = days(wave)
    const cut = runSwing(full.slice(0, 180), P, M).filter((t) => t.reason !== 'END_OF_DATA')
    expect(cut.length).toBeGreaterThan(3)
    expect(runSwing(full, P, M).slice(0, cut.length)).toEqual(cut)
  })

  it('live: opens on the last day, keeps it open, and agrees with the backtest day by day', () => {
    const wave = days(Array.from({ length: 160 }, (_, i) => 10_000 + 400 * Math.sin(i / 9) + i * 3))
    const all = runSwing(wave, P, M)
    let opened = 0
    for (let n = 70; n < wave.length; n++) {
      const { trades, open } = followSwing(wave.slice(0, n), P, M)
      expect(trades).toEqual(all.slice(0, trades.length))
      if (!open) continue
      const later = all[trades.length]!
      expect([open.direction, open.entryDate, open.entry]).toEqual([later.direction, later.entryDate, later.entry])
      expect(open.direction === 'LONG' ? open.stop < open.entry : open.stop > open.entry).toBe(true)
      if (open.heldDays === 0) opened++
    }
    expect(opened).toBeGreaterThan(3)
  })

  it('merges a short download into the saved history without gaps or repeats', () => {
    const c = (t: number, p: number) => ({ t, o: p, h: p, l: p, c: p, v: null })
    expect(mergeCandles([c(1, 1), c(2, 1), c(3, 1)], [c(3, 9), c(4, 9)]).map((x) => [x.t, x.c])).toEqual([[1, 1], [2, 1], [3, 9], [4, 9]])
    expect(mergeCandles([c(1, 1), c(5, 1)], [c(3, 9)]).map((x) => x.t)).toEqual([1, 3, 5])
    expect(mergeCandles([c(1, 1)], [])).toHaveLength(1)
  })

  it('trades nothing before tradeFrom', () => {
    const wave = days(Array.from({ length: 200 }, (_, i) => 10_000 + 400 * Math.sin(i / 9)))
    const from = wave[150]!.date
    const trades = runSwing(wave, P, { ...M, tradeFrom: from })
    expect(trades.length).toBeGreaterThan(0)
    expect(trades.every((t) => t.entryDate >= from)).toBe(true)
  })

  it('charges an option for time, slippage and fees when the index does not move', () => {
    const base = { direction: 'LONG' as const, entry: 50_000, exit: 50_000, sigma: 0.15, lot: 30, strikeStep: 100 }
    const same = optionEstimate({ ...base, calendarDays: 0 })
    const later = optionEstimate({ ...base, calendarDays: 7 })
    expect(same.net).toBeLessThan(0)
    expect(later.net).toBeLessThan(same.net - 1_000)
    expect(optionEstimate({ ...base, exit: 51_500, calendarDays: 7 }).net).toBeGreaterThan(0)
  })

  it('summarises trades', () => {
    const t = (netPct: number, optionNet: number) => ({ netPct, optionNet }) as never
    expect(swingStats([t(2, 100), t(-1, -50)])).toMatchObject({ trades: 2, winPct: 50, totalPct: 1, profitFactor: 2, optionNet: 50 })
    expect(swingStats([]).trades).toBe(0)
  })
})
