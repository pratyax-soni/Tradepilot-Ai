import { describe, expect, it } from 'vitest'
import { IDEAS, runIntraday, runNoiseArea, runOvernight, toSessions, type DaySession } from '../src/intraday'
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

  const noise = (f: (m: number) => number) => {
    const s = sessions(f)
    const volume = new Map(s.flatMap((d) => [...d.bars.keys()].map((m) => [`${d.date} ${m}`, 100] as const)))
    return { trades: runNoiseArea(s, volume, M).filter((t) => t.entryDate === '2023-01-26'), s, volume }
  }

  it('noise area: rides a trend day from the first check to 15:10', () => {
    const { trades, s } = noise((m) => 10_000 + (m - hhmm('09:15')) * 0.5)
    expect(trades).toHaveLength(1)
    expect(trades[0]).toMatchObject({ direction: 'LONG', entry: 10_015, exit: 10_177.5, reason: 'TIME' })
    expect(runNoiseArea(s, new Map(), M)).toEqual([]) // no volume, no VWAP, no trade
  })

  it('noise area: leaves at a check when price falls back, and can turn short', () => {
    const f = (m: number) => (m <= hhmm('10:30') ? 10_000 + (m - hhmm('09:15')) : 10_075 - (m - hhmm('10:30')) * 2)
    const { trades } = noise(f)
    expect(trades.map((t) => t.direction)).toEqual(['LONG', 'SHORT'])
    expect(trades[0]).toMatchObject({ entry: 10_030, exit: f(hhmm('11:15')), reason: 'STOP' }) // 10:45 is still just above VWAP
    expect(trades[1]!.entry).toBe(f(hhmm('11:15')))
  })

  it('noise area: a gap must be beaten, and later bars never change an earlier entry', () => {
    expect(noise(() => 10_100).trades).toEqual([])
    const f = (m: number) => 10_000 + (m - hhmm('09:15')) * 0.5
    const a = noise(f).trades[0]!, b = noise((m) => (m <= hhmm('09:45') ? f(m) : 9_500)).trades[0]!
    expect([b.direction, b.entry]).toEqual([a.direction, a.entry])
  })

  it('overnight: buys at 15:10, sells at 09:20 next session, and charges a weekend more', () => {
    const base = sessions(() => 10_000)
    const flat = Array.from({ length: 60 }, (_, i) => ({ ...base[i % 2]!, date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10), close: 10_000 + (i % 2) * 40 }))
    const gap = { ...sessions(() => 10_200)[25]!, date: '2023-03-02', close: 10_200 }
    const [t] = runOvernight([...flat, gap], false, { ...M, tradeFrom: '2023-03-01' })
    expect(t).toMatchObject({ entryDate: '2023-03-01', exitDate: '2023-03-02', exit: 10_200 })
    expect(t!.entry).toBe(flat[59]!.bars.get(hhmm('15:10'))!.o)
    const [later] = runOvernight([...flat, { ...gap, date: '2023-03-04' }], false, { ...M, tradeFrom: '2023-03-01' })
    expect(later!.netPct).toBe(t!.netPct)
    expect(later!.optionNet).toBeLessThan(t!.optionNet)
  })

  it('overnight: the uptrend version needs price above the previous 50 closes', () => {
    const flat = Array.from({ length: 52 }, (_, i) => ({ ...sessions(() => 10_000)[25]!, date: new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10) }))
    const closes = (c: number) => flat.map((s, i) => ({ ...s, close: c + (i % 2) }))
    expect(runOvernight(closes(9_900), true, M)).toHaveLength(1)
    expect(runOvernight(closes(10_100), true, M)).toEqual([])
    expect(runOvernight(closes(10_100), false, M)).toHaveLength(1)
  })

  it('drops short special sessions', () => {
    const bar = (time: string) => ({ t: istToUtcMs('2024-11-01', time), o: 100, h: 100, l: 100, c: 100, v: null })
    expect(toSessions([bar('09:15'), bar('15:10')])).toEqual([])
  })
})
