import { describe, expect, it } from 'vitest'
import { applyRate, DEFAULT_FEES, legCharges, roundTripCharges, rupeesToPaise, slippedFill, formatInr } from '../src'

describe('money', () => {
  it('converts rupees to integer paise exactly', () => {
    expect(rupeesToPaise('1382.70')).toBe(138_270)
    expect(rupeesToPaise(0.1 + 0.2)).toBe(30)
    expect(rupeesToPaise('2.345')).toBe(235)
    expect(formatInr(123_456_78)).toBe('₹1,23,456.78')
  })
  it('applies integer rates with half-up rounding and no float drift', () => {
    expect(applyRate(10_000_000, 2_970)).toBe(297)
    expect(applyRate(10_100_000, 2_970)).toBe(300) // 299.97
    expect(applyRate(9_007_199_254_740, 18_000_000)).toBe(1_621_295_865_853) // big turnover through BigInt
  })
})

describe('equity intraday charges (100 shares, buy ₹1000, sell ₹1010)', () => {
  const fees = DEFAULT_FEES.equityIntraday
  const buy = legCharges('BUY', 100_000, 100, fees)
  const sell = legCharges('SELL', 101_000, 100, fees)
  it('itemises the buy leg', () => {
    // turnover ₹1,00,000 = 1e7 paise
    expect(buy.brokerage).toBe(2_000) // min(₹20, 0.03% = ₹30)
    expect(buy.stt).toBe(0) // intraday STT is sell side only
    expect(buy.exchange).toBe(297) // 0.00297%
    expect(buy.sebi).toBe(10) // ₹10 per crore
    expect(buy.stamp).toBe(300) // 0.003% buy
    expect(buy.gst).toBe(415) // 18% of (2000 + 297 + 10) = 415.26
    expect(buy.total).toBe(3_022)
  })
  it('itemises the sell leg with STT rounded to the rupee', () => {
    expect(sell.stt).toBe(2_500) // 0.025% of ₹1,01,000 = ₹25.25 -> ₹25
    expect(sell.exchange).toBe(300)
    expect(sell.sebi).toBe(10)
    expect(sell.stamp).toBe(0)
    expect(sell.gst).toBe(416) // 18% of 2310 = 415.8
    expect(sell.total).toBe(2_000 + 2_500 + 300 + 10 + 416)
  })
  it('uses 0.03% brokerage when it is below ₹20', () => {
    expect(legCharges('BUY', 50_000, 10, fees).brokerage).toBe(150) // 0.03% of ₹5,000 = ₹1.50
  })
})

describe('option charges (1 NIFTY lot of 65, buy ₹100, sell ₹120)', () => {
  const fees = DEFAULT_FEES.options
  const rt = roundTripCharges('BUY', 10_000, 12_000, 65, fees)
  it('charges flat brokerage, sell-side STT, exchange, SEBI, buy stamp and GST', () => {
    // buy turnover ₹6,500 = 650000 paise
    expect(rt.entry.brokerage).toBe(2_000)
    expect(rt.entry.stt).toBe(0)
    expect(rt.entry.exchange).toBe(231) // 0.03553% of 650000 = 230.9
    expect(rt.entry.sebi).toBe(1) // 0.65
    expect(rt.entry.stamp).toBe(20) // 0.003% = 19.5
    expect(rt.entry.gst).toBe(402) // 18% of 2232 = 401.76
    // sell turnover ₹7,800 = 780000 paise
    expect(rt.exit.stt).toBe(1_200) // 0.15% = ₹11.70 -> ₹12
    expect(rt.exit.exchange).toBe(277) // 277.13
    expect(rt.exit.stamp).toBe(0)
    expect(rt.total).toBe(rt.entry.total + rt.exit.total)
  })
})

describe('slippage', () => {
  const slip = { bpsPerLeg: 3, ticksPerLeg: 1 }
  it('moves buys up and sells down by the larger of bps and ticks, on the tick grid', () => {
    expect(slippedFill('BUY', 100_000, slip, 5)).toBe(100_030) // 3 bps of ₹1000 = 30 paise > 1 tick
    expect(slippedFill('SELL', 100_000, slip, 5)).toBe(99_970)
    expect(slippedFill('BUY', 1_000, slip, 5)).toBe(1_005) // 1 tick > 0.3 paise
    expect(slippedFill('BUY', 100_001, { bpsPerLeg: 0, ticksPerLeg: 0 }, 5)).toBe(100_005)
  })
})
