import { describe, expect, it } from 'vitest'
import { adx, atr, openingRange, priorAverageVolume, sessionVwap } from '../src'
import { bar, breakoutDay, trendSession } from './fixtures/builders'

describe('ATR (Wilder)', () => {
  it('matches a hand-computed example', () => {
    const c = [
      bar('2026-11-20', '09:15', 9, 10, 8, 9),
      bar('2026-11-20', '09:20', 9, 11, 9, 10),
      bar('2026-11-20', '09:25', 10, 12, 10, 11),
      bar('2026-11-20', '09:30', 11, 15, 11, 14),
    ]
    const v = atr(c, 3)
    expect(v[0]).toBeNull()
    expect(v[1]).toBeNull()
    expect(v[2]).toBeCloseTo(200, 9) // mean TR of 2,2,2 rupees
    expect(v[3]).toBeCloseTo((200 * 2 + 400) / 3, 9)
  })
})

describe('ADX (Wilder)', () => {
  it('needs 2n-1 bars, reads high in a steady trend with +DI above -DI', () => {
    const c = trendSession('2026-11-19', 950, 0.6)
    const a = adx(c, 14)
    expect(a[26]!.adx).toBeNull()
    expect(a[27]!.adx).not.toBeNull()
    const last = a[a.length - 1]!
    expect(last.adx!).toBeGreaterThan(40)
    expect(last.plusDi!).toBeGreaterThan(last.minusDi!)
  })
  it('reads low in a choppy market', () => {
    const c = Array.from({ length: 75 }, (_, k) => {
      const up = k % 2 === 0
      return bar('2026-11-19', `${String(9 + Math.floor((15 + 5 * k) / 60)).padStart(2, '0')}:${String((15 + 5 * k) % 60).padStart(2, '0')}`, up ? 1000 : 1001, 1001.5, 999.5, up ? 1001 : 1000)
    })
    expect(adx(c, 14)[74]!.adx!).toBeLessThan(18)
  })
})

describe('VWAP, volume average and opening range', () => {
  it('computes session VWAP from typical price and resets each day', () => {
    const c = [bar('2026-11-19', '15:25', 100, 102, 98, 101, 10), bar('2026-11-20', '09:15', 200, 210, 190, 200, 100), bar('2026-11-20', '09:20', 200, 203, 197, 200, 300)]
    const v = sessionVwap(c)
    expect(v[0]).toBeCloseTo(((102 + 98 + 101) / 3) * 100, 9)
    expect(v[1]).toBeCloseTo(20_000, 9)
    expect(v[2]).toBeCloseTo(20_000, 9)
    expect(sessionVwap([bar('2026-11-20', '09:15', 1, 1, 1, 1, null)])[0]).toBeNull()
  })
  it('averages the previous n volumes, excluding the current bar', () => {
    const c = [1, 2, 3, 100].map((v, k) => bar('2026-11-20', `09:${15 + 5 * k}`, 10, 10, 10, 10, v))
    expect(priorAverageVolume(c, 3)).toEqual([null, null, null, 2])
  })
  it('opening range is known only after 09:25 completes; a missing bar means no range', () => {
    const day = breakoutDay('2026-11-20')
    const orb = openingRange(day, '09:15', '09:30', 5)
    expect(orb.slice(0, 3)).toEqual([null, null, null])
    expect(orb[3]).toMatchObject({ high: 100_400, low: 100_000 })
    expect(orb[3]!.widthPct).toBeCloseTo((400 / 100_300) * 100, 9)
    const gap = day.filter((_, k) => k !== 1)
    expect(openingRange(gap, '09:15', '09:30', 5).every((x) => x === null)).toBe(true)
  })
})

describe('no look-ahead', () => {
  it('values for past bars never change when future bars are appended', () => {
    const all = [...trendSession('2026-11-19', 950, 0.6), ...breakoutDay('2026-11-20'), ...trendSession('2026-11-23', 1060, -0.9, 3000)]
    const cut = 75 + 40
    const prefix = all.slice(0, cut)
    expect(atr(prefix, 14)).toEqual(atr(all, 14).slice(0, cut))
    expect(adx(prefix, 14)).toEqual(adx(all, 14).slice(0, cut))
    expect(sessionVwap(prefix)).toEqual(sessionVwap(all).slice(0, cut))
    expect(priorAverageVolume(prefix, 20)).toEqual(priorAverageVolume(all, 20).slice(0, cut))
    expect(openingRange(prefix, '09:15', '09:30', 5)).toEqual(openingRange(all, '09:15', '09:30', 5).slice(0, cut))
  })
})
