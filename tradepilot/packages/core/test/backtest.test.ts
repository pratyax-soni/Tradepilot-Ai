import { describe, expect, it } from 'vitest'
import { computeMetrics, MODE_A, MODE_B, roundTripCharges, runBacktest, walkForward, type Candle } from '../src'
import { bar, breakoutDay, trendSession } from './fixtures/builders'

const opt = { symbol: 'FIXTURE', mode: MODE_B, tickPaise: 5, barMinutes: 5 }
const D1 = '2026-11-19'
const D2 = '2026-11-20'

describe('trending breakout day', () => {
  const candles = [...trendSession(D1, 950, 0.6), ...breakoutDay(D2)]
  const r = runBacktest(candles, opt)
  const t = r.trades[0]!
  it('takes a single LONG entry at the next bar open, with slippage', () => {
    expect(r.signals).toBe(1)
    expect(r.trades).toHaveLength(1)
    expect(t.direction).toBe('LONG')
    expect(t.entryTime).toBe(new Date(Date.parse(`${D2}T09:40:00+05:30`)).toISOString())
    expect(t.entry).toBe(100_575) // 09:40 open ₹1005.40 + 3 bps (₹0.3016), rounded UP to the 5-paise tick
  })
  it('sizes within the ₹200 risk budget and ₹10,000 buying power', () => {
    expect(t.qty * t.entry).toBeLessThanOrEqual(1_000_000)
    expect((t.entry - t.initialStop) * t.qty).toBeLessThanOrEqual(20_000)
  })
  it('holds the trend to the 15:10 square-off and books exact net P&L', () => {
    expect(t.exitReason).toBe('EOD_SQUARE_OFF')
    expect(t.exitTime).toBe(new Date(Date.parse(`${D2}T15:10:00+05:30`)).toISOString())
    const gross = (t.exit - t.entry) * t.qty
    const charges = roundTripCharges('BUY', t.entry, t.exit, t.qty, MODE_B.fees.equityIntraday)
    expect(t.gross).toBe(gross)
    expect(t.charges.total).toBe(charges.total)
    expect(t.net).toBe(gross - charges.total)
    expect(t.net).toBeGreaterThan(0)
  })
})

describe('stop-loss day', () => {
  it('exits at the stop (pessimistic fill) after a failed breakout', () => {
    const day = breakoutDay(D2).slice(0, 6)
    // 09:45 onward: a slide that takes out the stop.
    for (let k = 0; k < 40; k++) {
      const minute = 590 + 5 * k
      const p = 1005.4 - 0.8 * k
      day.push(bar(D2, `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, p, p + 0.2, p - 0.8, p - 0.8))
    }
    const r = runBacktest([...trendSession(D1, 950, 0.6), ...day], opt)
    const t = r.trades[0]!
    expect(['STOP', 'STOP_GAP']).toContain(t.exitReason)
    expect(t.net).toBeLessThan(0)
    expect(-t.net).toBeLessThanOrEqual(20_000 + 2_000) // planned risk plus exit slippage
  })
})

describe('sideways chop day', () => {
  it('regime filter blocks every entry', () => {
    const chop = (date: string) => trendSession(date, 1000, 0).map((c, k) => ({ ...c, o: k % 2 ? 100_030 : 100_000, c: k % 2 ? 100_000 : 100_030, h: 100_050, l: 99_980 }))
    const r = runBacktest([...chop(D1), ...chop(D2)], opt)
    expect(r.trades).toHaveLength(0)
    expect(r.signals).toBe(0)
  })
})

describe('bias checks', () => {
  it('trades before a cut-off are identical whatever happens after it', () => {
    const base = [...trendSession(D1, 950, 0.6), ...breakoutDay(D2)]
    const crash = trendSession('2026-11-23', 1040, -1.5, 3000)
    const a = runBacktest(base, opt).trades
    const b = runBacktest([...base, ...crash], opt).trades.filter((t) => t.entryTime < '2026-11-21')
    expect(b).toEqual(a)
  })
  it('Mode A cannot be backtested without option premium history', () => {
    expect(() => runBacktest([], { ...opt, mode: MODE_A })).toThrow(/option premium/)
  })
  it('tradeFrom only warms up indicators before the date', () => {
    const r = runBacktest([...trendSession(D1, 950, 0.6), ...breakoutDay(D2)], { ...opt, tradeFrom: '2026-11-21' })
    expect(r.trades).toHaveLength(0)
  })
})

describe('walk-forward', () => {
  function month(m: string): Candle[] {
    return [...trendSession(`2026-${m}-02`, 950, 0.6), ...breakoutDay(`2026-${m}-03`)]
  }
  it('chooses parameters on earlier months only and trades only out-of-sample months', () => {
    const candles = [...month('01'), ...month('02'), ...month('03')]
    const wf = walkForward(candles, opt, 1, 1, { volumeMultiple: [1.5, 2], adxMin: [18] }, 1)
    expect(wf.oosMonths).toEqual(['2026-02', '2026-03'])
    for (const w of wf.windows) expect(w.trainTo < w.testFrom).toBe(true)
    expect(wf.oos.trades.every((t) => t.month >= '2026-02')).toBe(true)
    expect(wf.oos.trades.length).toBe(2)
  })
})

describe('metrics', () => {
  it('computes profit factor, expectancy, drawdown and monthly stability net of costs', () => {
    const mk = (net: number, month: string) => ({ net, gross: net + 100, month, direction: 'LONG', regime: 'TREND_STRONG', rMultiple: net / 1000, charges: { total: 100 } }) as never
    const m = computeMetrics([mk(3000, '2026-01'), mk(-1000, '2026-01'), mk(-2000, '2026-02'), mk(1000, '2026-03')], 1_000_000)
    expect(m.trades).toBe(4)
    expect(m.winRatePct).toBe(50)
    expect(m.profitFactor).toBeCloseTo(4000 / 3000, 9)
    expect(m.netPnl).toBe(1000)
    expect(m.expectancyPerTrade).toBe(250)
    expect(m.totalCharges).toBe(400)
    expect(m.maxDrawdown).toBe(3000)
    expect(m.positiveMonthsPct).toBeCloseTo(200 / 3, 9)
    expect(m.byRegime.TREND_STRONG!.trades).toBe(4)
  })
})
