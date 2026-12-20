import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FEES, MODE_A, MODE_B, effectiveRisk, entryBlocks, newRiskState, newTrail, optionInitialStop, recordEntry, recordExit,
  resume, sizeLots, sizeShares, startDay, tightenOnWarning, updateTrail,
} from '../src'

const opt = DEFAULT_FEES.options
const eq = DEFAULT_FEES.equityIntraday

describe('Mode A lot sizing (whole lots only)', () => {
  it('sizes floor(risk / (lot x sl)) lots including charges', () => {
    const r = sizeLots({ entry: 10_000, stop: 8_000, lotSize: 65, effectiveRisk: 150_000, availableBalance: 10_000_000, fees: opt })
    expect(r.ok).toBe(true)
    expect(r.lots).toBe(1)
    expect(r.qty).toBe(65)
    expect(r.riskPaise).toBeLessThanOrEqual(150_000)
    expect(r.riskPaise).toBe(130_000 + r.chargesPaise)
  })
  it('rejects when one lot exceeds the risk cap', () => {
    const r = sizeLots({ entry: 20_000, stop: 16_000, lotSize: 75, effectiveRisk: 150_000, availableBalance: 10_000_000, fees: opt })
    expect(r.ok).toBe(false)
    expect(r.reason).toBe('ONE_LOT_EXCEEDS_RISK')
  })
  it('rejects when charges push one lot over the cap (148,005 paise of stop + charges > 1,50,000)', () => {
    const r = sizeLots({ entry: 10_000, stop: 10_000 - 2_277, lotSize: 65, effectiveRisk: 150_000, availableBalance: 10_000_000, fees: opt })
    expect(r.reason).toBe('ONE_LOT_EXCEEDS_RISK')
  })
  it('rejects when one lot costs more than the available balance', () => {
    const r = sizeLots({ entry: 200_000, stop: 199_000, lotSize: 65, effectiveRisk: 150_000, availableBalance: 10_000_000, fees: opt })
    expect(r.reason).toBe('ONE_LOT_EXCEEDS_BALANCE')
  })
  it('lot size must come from the instrument master', () => {
    expect(() => sizeLots({ entry: 10_000, stop: 8_000, lotSize: 0, effectiveRisk: 150_000, availableBalance: 1, fees: opt })).toThrow()
  })
  it('option initial stop = max(20% of premium, |delta| x 1.5 x ATR)', () => {
    expect(optionInitialStop(10_000, 0.55, 1_000)).toBe(10_000 - 2_000) // 20% wins (825 < 2000)
    expect(optionInitialStop(10_000, 0.6, 3_000)).toBe(10_000 - 2_700) // 0.6 x 1.5 x 3000 = 2700
  })
})

describe('Mode B share sizing (exact shares)', () => {
  it('floor(risk / sl) then reduced until stop loss + charges fit', () => {
    const r = sizeShares({ entry: 100_000, stop: 99_000, effectiveRisk: 20_000, buyingPower: 100_000_000, fees: eq, side: 'BUY' })
    expect(r.ok).toBe(true)
    // 20 or 19 shares: ₹200 / ₹190 of stop plus ~₹20 charges > ₹200. 18 shares: ₹180 + ₹19.25 fits.
    expect(r.qty).toBe(18)
    expect(r.riskPaise).toBeLessThanOrEqual(20_000)
  })
  it('is capped by buying power (₹10,000, no leverage)', () => {
    const r = sizeShares({ entry: 100_000, stop: 99_900, effectiveRisk: 20_000, buyingPower: 1_000_000, fees: eq, side: 'BUY' })
    expect(r.qty).toBe(10)
  })
  it('rejects a stop on the wrong side and an unaffordable share', () => {
    expect(sizeShares({ entry: 100_000, stop: 100_500, effectiveRisk: 20_000, buyingPower: 1_000_000, fees: eq, side: 'BUY' }).reason).toBe('STOP_DISTANCE_NOT_POSITIVE')
    expect(sizeShares({ entry: 2_000_000, stop: 1_999_000, effectiveRisk: 20_000, buyingPower: 1_000_000, fees: eq, side: 'BUY' }).reason).toBe('ONE_SHARE_EXCEEDS_BALANCE')
  })
  it('sizes shorts with the stop above entry', () => {
    expect(sizeShares({ entry: 100_000, stop: 101_000, effectiveRisk: 20_000, buyingPower: 100_000_000, fees: eq, side: 'SELL' }).qty).toBe(18)
  })
})

describe('account risk state machine', () => {
  const cfg = MODE_A.risk // ₹1,00,000 capital
  it('base risk ₹1,500, halved to ₹750 at >= 4% drawdown (boundary)', () => {
    const s = newRiskState(cfg)
    expect(effectiveRisk(s, cfg)).toBe(150_000)
    recordExit(s, -399_999, cfg)
    expect(s.throttled).toBe(false)
    const t = newRiskState(cfg)
    recordExit(t, -400_000, cfg)
    expect(t.throttled).toBe(true)
    expect(effectiveRisk(t, cfg)).toBe(75_000)
  })
  it('throttles after 2 consecutive losses and restores only after 2 wins and drawdown < 2%', () => {
    const s = newRiskState(cfg)
    recordExit(s, -10_000, cfg)
    expect(s.throttled).toBe(false)
    recordExit(s, -10_000, cfg)
    expect(s.throttled).toBe(true)
    recordExit(s, 5_000, cfg)
    expect(s.throttled).toBe(true)
    recordExit(s, 5_000, cfg)
    expect(s.throttled).toBe(false)
  })
  it('daily loss limit blocks new entries at -3% (Mode A) and -5% (Mode B)', () => {
    const s = newRiskState(cfg)
    startDay(s, '2026-11-20')
    recordExit(s, -299_999, cfg)
    expect(entryBlocks(s, cfg)).not.toContain('DAILY_LOSS_LIMIT')
    recordExit(s, -1, cfg)
    expect(entryBlocks(s, cfg)).toContain('DAILY_LOSS_LIMIT')
    startDay(s, '2026-11-23')
    expect(entryBlocks(s, cfg)).not.toContain('DAILY_LOSS_LIMIT')
    const b = newRiskState(MODE_B.risk)
    recordExit(b, -50_000, MODE_B.risk)
    expect(entryBlocks(b, MODE_B.risk)).toContain('DAILY_LOSS_LIMIT')
  })
  it('pauses after 3 consecutive losses until resumed', () => {
    const s = newRiskState(cfg)
    for (let k = 0; k < 3; k++) recordExit(s, -1_000, cfg)
    expect(entryBlocks(s, cfg)).toContain('PAUSED_CONSECUTIVE_LOSSES')
    resume(s)
    expect(entryBlocks(s, cfg)).not.toContain('PAUSED_CONSECUTIVE_LOSSES')
  })
  it('halts at 8% drawdown from the equity peak', () => {
    const s = newRiskState(cfg)
    recordExit(s, 1_000_000, cfg) // peak ₹1,10,000
    recordExit(s, -879_999, cfg)
    expect(s.halted).toBe(false)
    recordExit(s, -1, cfg) // 8.0% of ₹1,10,000
    expect(entryBlocks(s, cfg)).toContain('HALTED_MAX_DRAWDOWN')
  })
  it('max 2 new trades a day and 1 open position', () => {
    const s = newRiskState(cfg)
    startDay(s, '2026-11-20')
    recordEntry(s)
    expect(entryBlocks(s, cfg)).toEqual(['POSITION_OPEN'])
    recordExit(s, 100, cfg)
    recordEntry(s)
    recordExit(s, 100, cfg)
    expect(entryBlocks(s, cfg)).toEqual(['MAX_TRADES_PER_DAY'])
  })
})

describe('trailing stop state machine', () => {
  const trail = MODE_B.trail
  it('moves to true net breakeven at +1R, locks +0.75R at +1.5R, then trails; never loosens', () => {
    const s = newTrail('LONG', 100_000, 99_000, 40, 5)
    expect(updateTrail(s, 100_500, 300, trail)).toBe(99_000)
    expect(updateTrail(s, 101_000, 300, trail)).toBe(100_040) // entry + round-trip charges per share
    expect(s.stage).toBe('BREAKEVEN')
    expect(updateTrail(s, 101_500, 300, trail)).toBe(100_750) // +0.75R
    expect(s.stage).toBe('LOCKED')
    expect(updateTrail(s, 103_000, 400, trail)).toBe(102_400) // max(lock, 40% giveback 101,800, ATR trail 102,400)
    expect(updateTrail(s, 102_000, 5_000, trail)).toBe(102_400) // price falls / ATR widens: unchanged
    expect(updateTrail(s, 99_000, null, trail)).toBe(102_400)
  })
  it('mirrors for shorts and rounds toward the position', () => {
    const s = newTrail('SHORT', 100_000, 101_000, 37, 5)
    expect(updateTrail(s, 99_000, 300, trail)).toBe(99_965) // 100,000 - 37 rounded up to the tick
    expect(updateTrail(s, 98_500, 300, trail)).toBe(99_250)
  })
  it('rejects an initial stop on the wrong side', () => {
    expect(() => newTrail('LONG', 100_000, 100_000, 0, 5)).toThrow()
  })
  it('order-flow warning halves the remaining cushion only beyond +1R', () => {
    const s = newTrail('LONG', 100_000, 99_000, 0, 5)
    expect(tightenOnWarning(s, 100_800)).toBe(99_000)
    expect(tightenOnWarning(s, 102_000)).toBe(100_500)
  })
})
