import { describe, expect, it } from 'vitest'
import { buildContext, evaluate, inWindow, MODE_A, MODE_B, newLock, vixFor, type Candle, type StrategyConfig } from '../src'
import { bar, breakoutDay, trendSession } from './fixtures/builders'

const cfg: StrategyConfig = MODE_B.strategy
const D1 = '2026-11-19'
const D2 = '2026-11-20'

function at935(candles: Candle[]): number {
  return candles.findIndex((c) => c.t === Date.parse(`${D2}T09:35:00+05:30`))
}

function run(candles: Candle[], c: StrategyConfig = cfg, vix: Map<string, number> | null = null) {
  const ctx = buildContext(candles, c, 5, vix)
  return { ctx, ev: evaluate(ctx, at935(candles), c, newLock()) }
}

describe('Pillar 1 time windows', () => {
  it('allows 09:35-12:00 and 13:15-14:15 only', () => {
    expect(inWindow(574, cfg)).toBe(false)
    expect(inWindow(575, cfg)).toBe(true)
    expect(inWindow(719, cfg)).toBe(true)
    expect(inWindow(720, cfg)).toBe(false) // 12:00 dead zone starts
    expect(inWindow(794, cfg)).toBe(false)
    expect(inWindow(795, cfg)).toBe(true)
    expect(inWindow(855, cfg)).toBe(false) // after 14:15
  })
})

describe('Pillar 2 breakout trigger', () => {
  const candles = [...trendSession(D1, 950, 0.6), ...breakoutDay(D2)]
  it('signals LONG on a high-volume close above the opening range and VWAP', () => {
    const { ev } = run(candles)
    expect(ev.reasons).toEqual([])
    expect(ev.signal).toBe('LONG')
    expect(ev.decisionMinute).toBe(580)
    expect(ev.score).toBeGreaterThan(0)
    expect(ev.scoreComponents.find((s) => s.name === 'order_flow_cvd_obi')!.available).toBe(false)
  })
  it('one breakout = one signal per direction per session', () => {
    const ctx = buildContext(candles, cfg, 5)
    const lock = newLock()
    const i = at935(candles)
    expect(evaluate(ctx, i, cfg, lock).signal).toBe('LONG')
    expect(evaluate(ctx, i + 1, cfg, lock).reasons).toContain('ALREADY_SIGNALLED_THIS_BREAKOUT')
  })
  it('rejects low volume', () => {
    const day = breakoutDay(D2)
    day[4] = { ...day[4]!, v: 1200 }
    expect(run([...trendSession(D1, 950, 0.6), ...day]).ev.reasons).toContain('VOLUME_TOO_LOW')
  })
  it('anti-chase: rejects a breakout bar whose body exceeds 2x ATR', () => {
    const day = breakoutDay(D2)
    day[4] = bar(D2, '09:35', 1003.5, 1012.2, 1003.4, 1012, 4000)
    expect(run([...trendSession(D1, 950, 0.6), ...day]).ev.reasons).toContain('ANTI_CHASE_BODY_TOO_LARGE')
  })
  it('reports missing volume instead of assuming it', () => {
    const noVol = [...trendSession(D1, 950, 0.6), ...breakoutDay(D2)].map((c) => ({ ...c, v: null }))
    const { ev } = run(noVol)
    expect(ev.signal).toBeNull()
    expect(ev.reasons).toContain('DATA_MISSING_VOLUME')
  })
})

describe('Pillar 1 regime filters', () => {
  it('blocks a dead-chop opening range narrower than 0.25%', () => {
    const day = breakoutDay(D2)
    day[0] = bar(D2, '09:15', 1001, 1001.5, 1000.5, 1001)
    day[1] = bar(D2, '09:20', 1001, 1001.6, 1000.6, 1001.2)
    day[2] = bar(D2, '09:25', 1001.2, 1001.7, 1000.8, 1001.5)
    expect(run([...trendSession(D1, 950, 0.6), ...day]).ev.reasons).toContain('ORB_TOO_NARROW')
  })
  it('blocks an exhausted opening range wider than 1.35%', () => {
    const day = breakoutDay(D2)
    day[0] = bar(D2, '09:15', 1001, 1004, 985, 1003)
    expect(run([...trendSession(D1, 950, 0.6), ...day]).ev.reasons).toContain('ORB_TOO_WIDE')
  })
  it('blocks when ADX(14) is below 18', () => {
    // Wide two-way swings: +DM and -DM alternate, so the trend reading stays low into the breakout.
    const chop = trendSession(D1, 1000, 0).map((c, k) => ({ ...c, o: k % 2 ? 100_300 : 100_000, c: k % 2 ? 100_000 : 100_300, h: k % 2 ? 100_600 : 100_800, l: k % 2 ? 99_600 : 99_800 }))
    expect(run([...chop, ...breakoutDay(D2, 0)]).ev.reasons).toContain('ADX_BELOW_MIN')
  })
  it('Mode A requires India VIX: missing blocks, out of band blocks, and only the previous day is used', () => {
    const candles = [...trendSession(D1, 950, 0.6), ...breakoutDay(D2)]
    expect(run(candles, MODE_A.strategy).ev.reasons).toContain('DATA_MISSING_VIX')
    expect(run(candles, MODE_A.strategy, new Map([[D2, 15]])).ev.reasons).toContain('DATA_MISSING_VIX') // same-day value is not known yet
    expect(run(candles, MODE_A.strategy, new Map([[D1, 30]])).ev.reasons).toContain('VIX_OUTSIDE_BAND')
    expect(run(candles, MODE_A.strategy, new Map([[D1, 15]])).ev.signal).toBe('LONG')
    expect(vixFor(D2, new Map([['2026-11-18', 12], [D1, 14]]))).toBe(14)
  })
})
