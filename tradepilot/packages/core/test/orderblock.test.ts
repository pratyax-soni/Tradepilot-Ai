import { describe, expect, it } from 'vitest'
import type { DaySession } from '../src/intraday'
import { runOrderBlock } from '../src/orderblock'
import { hhmm } from '../src/time'

const M = { market: 'X', lot: 65, strikeStep: 50 }
const OPEN = hhmm('09:15')
type B = { o: number; h: number; l: number; c: number }
const bar = (o: number, c: number, h = Math.max(o, c), l = Math.min(o, c)): B => ({ o, h, l, c })

/** 22 flat days, then a day given as one price path per 15 minutes (each bar's three 5-minute parts are straight lines). */
function history(path: [o: number, c: number][], rest: number, edit: (b: Map<number, B>) => void = () => {}, flip = false): DaySession[] {
  const day = (i: number, f: (m: number) => B): DaySession => {
    const bars = new Map<number, B>()
    for (let m = OPEN; m < hhmm('15:30'); m += 5) bars.set(m, f(m))
    return { date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10), bars, close: 10_000 + (i % 2) }
  }
  const s = Array.from({ length: 22 }, (_, i) => day(i, () => bar(10_000, 10_000)))
  const x = day(22, (m) => {
    const p = path[Math.floor((m - OPEN) / 15)]
    if (!p) return bar(rest, rest)
    const k = ((m - OPEN) % 15) / 5
    return bar(p[0] + ((p[1] - p[0]) * k) / 3, p[0] + ((p[1] - p[0]) * (k + 1)) / 3)
  })
  edit(x.bars)
  s.push(x, day(23, () => bar(rest, rest)))
  if (flip) for (const d of s) for (const [m, b] of d.bars) d.bars.set(m, { o: 20_000 - b.o, h: 20_000 - b.l, l: 20_000 - b.h, c: 20_000 - b.c })
  return s
}
// Swing high 10060 at 09:30, falls to a low bar 9970-9991 at 10:45, breaks 10060 at 11:00. Zone: 9970 to 9991.
const SETUP: [number, number][] = [[10_000, 10_030], [10_030, 10_060], [10_050, 10_040], [10_040, 10_030], [10_030, 10_015], [10_015, 9_995], [9_991, 9_970], [9_995, 10_070]]
const touch = (low: number, after: number, before = 10_070) => (b: Map<number, B>) => {
  for (let m = hhmm('11:15'); m < hhmm('12:00'); m += 5) b.set(m, bar(before, before))
  b.set(hhmm('12:00'), bar(10_020, 10_000, 10_020, low))
  for (let m = hhmm('12:05'); m < hhmm('15:30'); m += 5) b.set(m, bar(after, after))
}

describe('order block retest', () => {
  it('enters at the zone on the first touch and takes twice the risk', () => {
    const [t, ...more] = runOrderBlock(history(SETUP, 10_040, touch(9_985, 10_040)), 1, M)
    expect(more).toEqual([])
    expect(t).toMatchObject({ direction: 'LONG', entry: 9_991, exit: 10_033, reason: 'TARGET', entryDate: '2023-01-23' })
  })

  it('mirrors for sells', () => {
    const [t] = runOrderBlock(history(SETUP, 10_040, touch(9_985, 10_040), true), 1, M)
    expect(t).toMatchObject({ direction: 'SHORT', entry: 10_009, exit: 9_967, reason: 'TARGET' })
  })

  it('counts the stop when the entry bar runs through the zone', () => {
    expect(runOrderBlock(history(SETUP, 10_040, touch(9_960, 10_040)), 1, M)[0]).toMatchObject({ entry: 9_991, exit: 9_970, reason: 'STOP' })
  })

  it('fills a gap beyond the stop at the open', () => {
    expect(runOrderBlock(history(SETUP, 9_950, touch(9_985, 9_950)), 1, M)[0]).toMatchObject({ exit: 9_950, reason: 'STOP' })
  })

  it('leaves at 15:10 the same day, or is still holding in the longer version', () => {
    const s = history(SETUP, 10_010, touch(9_985, 10_010))
    expect(runOrderBlock(s, 1, M)[0]).toMatchObject({ exit: 10_010, reason: 'TIME', heldDays: 0 })
    expect(runOrderBlock(s, 2, M)[0]).toMatchObject({ exit: 10_010, reason: 'TIME', heldDays: 1 })
    expect(runOrderBlock(s, 5, M)).toEqual([])
  })

  it('does not trade without a break, or when the first touch is too late in the day', () => {
    expect(runOrderBlock(history([...SETUP.slice(0, 7), [9_995, 10_050]], 10_040, touch(9_985, 10_040, 10_050)), 1, M)).toEqual([])
    const late = history(SETUP, 10_070, (b) => b.set(hhmm('14:35'), bar(10_020, 10_000, 10_020, 9_985)))
    expect(runOrderBlock(late, 1, M)).toEqual([])
  })

  it('has no look-ahead: later bars never change the entry', () => {
    const a = runOrderBlock(history(SETUP, 10_040, touch(9_985, 10_040)), 1, M)[0]!
    const b = runOrderBlock(history(SETUP, 9_900, touch(9_985, 9_900)), 1, M)[0]!
    expect([b.entry, b.direction, b.entryDate]).toEqual([a.entry, a.direction, a.entryDate])
  })
})
