import { describe, expect, it } from 'vitest'
import { assertPaperOnly, auditCandles, chooseExpiry, EXECUTION_MODE, MODE_A, MODE_B, parseAngelCandles, parseCsvCandles, parseInstrumentMaster, parseMode } from '../src'

describe('PAPER_ONLY lock', () => {
  it('both modes are paper only and option selling is off', () => {
    expect(EXECUTION_MODE).toBe('PAPER_ONLY')
    for (const m of [MODE_A, MODE_B]) {
      expect(m.executionMode).toBe('PAPER_ONLY')
      expect(m.allowOptionSelling).toBe(false)
      expect(m.allowZeroDte).toBe(false)
    }
  })
  it('rejects LIVE at the config boundary', () => {
    expect(() => parseMode({ ...MODE_B, executionMode: 'LIVE' })).toThrow()
    expect(() => parseMode({ ...MODE_A, allowOptionSelling: true })).toThrow()
    expect(() => assertPaperOnly('LIVE')).toThrow(/PAPER_ONLY/)
    expect(parseMode(MODE_A).id).toBe('A')
  })
  it('Mode A ₹1L at 1.5% / 0.75% throttled / 3% daily; Mode B ₹10K at 2% / 1% / 5%', () => {
    expect(MODE_A.risk).toMatchObject({ capitalPaise: 10_000_000, baseRiskPct: 1.5, throttledRiskPct: 0.75, maxDailyLossPct: 3 })
    expect(MODE_A.sizing).toBe('LOTS')
    expect(MODE_B.risk).toMatchObject({ capitalPaise: 1_000_000, baseRiskPct: 2, throttledRiskPct: 1, maxDailyLossPct: 5 })
    expect(MODE_B.sizing).toBe('SHARES')
    expect(MODE_A.risk.maxTradesPerDay).toBe(2)
    expect(MODE_A.risk.maxOpenPositions).toBe(1)
  })
})

describe('candle loaders (fixture text, not market data)', () => {
  it('parses CSV with epoch seconds or ISO-with-offset, sorted and de-duplicated', () => {
    const csv = 'time,open,high,low,close,Volume\n1763695800,100,101,99,100.5,10\n1763695500,99,100,98,99.5,20\n1763695800,100,101,99,100.5,10\n'
    const c = parseCsvCandles(csv)
    expect(c.map((x) => x.t)).toEqual([1763695500000, 1763695800000])
    expect(c[1]).toMatchObject({ o: 10_000, h: 10_100, l: 9_900, c: 10_050, v: 10 })
    expect(parseCsvCandles('date,open,high,low,close\n2026-11-20T09:15:00+05:30,1,1,1,1')[0]!.v).toBeNull()
  })
  it('refuses times without a timezone and impossible bars', () => {
    expect(() => parseCsvCandles('time,open,high,low,close\n2026-11-20 09:15,1,1,1,1')).toThrow(/timezone/)
    expect(() => parseCsvCandles('time,open,high,low,close\n1763695500,10,9,8,10')).toThrow(/Impossible/)
  })
  it('parses an Angel One getCandleData response and drops index volume', () => {
    const json = { status: true, message: 'SUCCESS', data: [['2026-11-20T09:15:00+05:30', 25368, 25400.5, 25345.2, 25390, 0]] }
    const c = parseAngelCandles(json, { volumeIsReal: false })
    expect(c[0]).toMatchObject({ t: Date.parse('2026-11-20T03:45:00Z'), o: 2_536_800, h: 2_540_050, v: null })
    expect(() => parseAngelCandles({ status: false, message: 'Invalid token', data: null }, { volumeIsReal: true })).toThrow(/Invalid token/)
  })
  it('audits coverage and lists missing datasets', () => {
    const csv = 'time,open,high,low,close,volume\n2026-11-20T09:15:00+05:30,1,1,1,1,5\n2026-11-20T09:20:00+05:30,1,1,1,1,\n'
    const a = auditCandles(parseCsvCandles(csv), 75, ['option chain'])
    expect(a).toMatchObject({ bars: 2, sessions: 1, monthsCovered: 1, barMinutes: 5, barsWithoutVolume: 1, incompleteSessions: ['2026-11-20'], missing: ['option chain'] })
  })
})

describe('instrument master and expiry choice', () => {
  const rows = [
    { token: '1', symbol: 'NIFTY24NOV2625800CE', name: 'NIFTY', expiry: '24NOV2026', strike: '2580000.000000', lotsize: '65', instrumenttype: 'OPTIDX', exch_seg: 'NFO', tick_size: '5.000000' },
    { token: '2', symbol: 'RELIANCE-EQ', name: 'RELIANCE', expiry: '', strike: '-1.000000', lotsize: '1', instrumenttype: '', exch_seg: 'NSE', tick_size: '10.000000' },
  ]
  it('reads lot size, tick size, strike and expiry from the master', () => {
    const [opt, eq] = parseInstrumentMaster(rows)
    expect(opt).toMatchObject({ lotSize: 65, tickPaise: 5, strikePaise: 2_580_000, expiry: '2026-11-24', optionType: 'CE' })
    expect(eq).toMatchObject({ lotSize: 1, tickPaise: 10, strikePaise: null, expiry: null, optionType: null })
    expect(() => parseInstrumentMaster([{ ...rows[0], lotsize: '0' }])).toThrow(/lot size/)
  })
  it('0-DTE protection rolls to the next expiry on expiry day', () => {
    const exp = ['2026-11-24', '2026-12-01', '2026-11-24']
    expect(chooseExpiry(exp, '2026-11-24', false)).toBe('2026-12-01')
    expect(chooseExpiry(exp, '2026-11-24', true)).toBe('2026-11-24')
    expect(chooseExpiry(exp, '2026-11-20', false)).toBe('2026-11-24')
    expect(chooseExpiry(exp, '2026-12-02', false)).toBeNull()
  })
})
