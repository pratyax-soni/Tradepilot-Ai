import { describe, expect, it } from 'vitest'
import { IDEAS, runIntraday, toSessions, type DaySession } from '../src/intraday'
import { INDEX_COST_PCT } from '../src/swing'
import { hhmm, istToUtcMs } from '../src/time'

const M = { market: 'X', lot: 65, strikeStep: 50 }
/** 25 flat sessions closing near 10000, then one whose price at each minute comes from f. */
function sessions(f: (minute: number) => number): DaySession[] {
  const make = (i: number, g: (m: number) => number): DaySession => {
    const bars = new Map<number, { o: number; h: number; l: number; c: number }>()
    for (let m = hhmm('09:15'); m < hhmm('15:30'); m += 5) {
      const o = g(m), c = g(m + 5)
      bars.set(m, { o, c, h: Math.max(o, c), l: Math.min(o, c) })
    }
    return { date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10), bars, close: g(hhmm('15:30')) }
  }
  return [...Array.from({ length: 25 }, (_, i) => make(i, () => (i === 24 ? 10_000 : 10_000 + (i % 2) * 40))), make(25, f)]
}
const last = (f: (m: number) => number, idea: (typeof IDEAS)[number]) => runIntraday(sessions(f), idea, M).filter((t) => t.entryDate === '2023-01-26')

describe('intraday ideas', () => {
  it('fades a gap to the previous close and follows it into the stop', () => {
    const f = (m: number) => Math.max(9_900, 10_060 - (m - hhmm('09:15')) * 2)
    expect(last(f, 'GAP_FADE')[0]).toMatchObject({ direction: 'SHORT', entry: 10_050, exit: 10_000, reason: 'TARGET' })
    const [t] = last(f, 'GAP_FOLLOW')
    expect(t).toMatchObject({ direction: 'LONG', reason: 'STOP' })
    expect(t!.netPct).toBeCloseTo(-0.5 - INDEX_COST_PCT, 9)
  })

  it('goes with or against the morning move and leaves at 15:10', () => {
    const f = (m: number) => 10_000 + Math.min(m - hhmm('09:15'), 120) * 0.5 + Math.max(0, m - hhmm('11:15')) * 0.1
    const [t] = last(f, 'TREND')
    expect(t).toMatchObject({ direction: 'LONG', entry: 10_060, reason: 'TIME' })
    expect(t!.exit).toBeCloseTo(10_083.5, 6)
    expect(last(f, 'REVERT')[0]).toMatchObject({ direction: 'SHORT', entry: 10_060 })
  })

  it('trades late in the direction of the first half hour', () => {
    expect(last((m) => 10_000 - Math.min(m - hhmm('09:15'), 30), 'LATE')[0]).toMatchObject({ direction: 'SHORT', entry: 9_970 })
  })

  it('stays out on a quiet day', () => {
    for (const idea of IDEAS) expect(last(() => 10_005, idea)).toEqual([])
  })

  it('has no look-ahead: bars from the entry on never change the decision or the entry', () => {
    for (const [idea, at] of [['LATE', '14:40'], ['GAP_FADE', '09:20'], ['GAP_FOLLOW', '09:20'], ['TREND', '11:15'], ['REVERT', '11:15']] as const) {
      const f = (m: number) => 10_070 + (m - hhmm('09:15')) * 0.6
      const g = (m: number) => (m <= hhmm(at) ? f(m) : 9_000)
      const a = last(f, idea)[0]!, b = last(g, idea)[0]!
      expect([b.direction, b.entry]).toEqual([a.direction, a.entry])
      expect(b.exit).not.toBe(a.exit)
    }
  })

  it('drops short special sessions', () => {
    const bar = (time: string) => ({ t: istToUtcMs('2024-11-01', time), o: 100, h: 100, l: 100, c: 100, v: null })
    expect(toSessions([bar('09:15'), bar('15:10')])).toEqual([])
  })
})
