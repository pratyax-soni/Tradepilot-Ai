import { describe, expect, it } from 'vitest'
import { bsGreeks, bsPrice, deltaInBand, impliedVol, normCdf } from '../src'

// Benchmarks from Hull, "Options, Futures, and Other Derivatives": the S=42/K=40 pricing example and
// the S=49/K=50, 20-week Greeks example.
describe('Black-Scholes', () => {
  it('normal CDF', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7)
    expect(normCdf(1.96)).toBeCloseTo(0.9750021, 6)
    expect(normCdf(-1)).toBeCloseTo(0.1586553, 6)
  })
  it('prices the textbook call and put', () => {
    const base = { spot: 42, strike: 40, t: 0.5, r: 0.1, sigma: 0.2 }
    expect(bsPrice({ ...base, type: 'CE' })).toBeCloseTo(4.76, 2)
    expect(bsPrice({ ...base, type: 'PE' })).toBeCloseTo(0.81, 2)
  })
  it('matches benchmark Greeks and labels their source', () => {
    const g = bsGreeks({ type: 'CE', spot: 49, strike: 50, t: 0.3846, r: 0.05, sigma: 0.2 })
    expect(g.source).toBe('BLACK_SCHOLES_CALC')
    expect(g.price).toBeCloseTo(2.4, 1)
    expect(g.delta).toBeCloseTo(0.522, 3)
    expect(g.gamma).toBeCloseTo(0.066, 3)
    expect(g.theta * 365).toBeCloseTo(-4.31, 2)
    expect(g.vega * 100).toBeCloseTo(12.1, 1)
    expect(g.rho * 100).toBeCloseTo(8.91, 2)
  })
  it('satisfies put-call parity and put delta = call delta - 1', () => {
    const base = { spot: 25800, strike: 25800, t: 7 / 365, r: 0.065, sigma: 0.15 }
    const c = bsGreeks({ ...base, type: 'CE' })
    const p = bsGreeks({ ...base, type: 'PE' })
    expect(c.price - p.price).toBeCloseTo(base.spot - base.strike * Math.exp(-base.r * base.t), 6)
    expect(p.delta).toBeCloseTo(c.delta - 1, 10)
  })
  it('solves implied volatility back to the input', () => {
    const input = { type: 'CE' as const, spot: 25800, strike: 25900, t: 5 / 365, r: 0.065 }
    for (const sigma of [0.08, 0.15, 0.32, 0.9]) {
      expect(impliedVol(bsPrice({ ...input, sigma }), input)).toBeCloseTo(sigma, 6)
    }
  })
  it('returns no IV for prices outside no-arbitrage bounds (never invents one)', () => {
    const input = { type: 'CE' as const, spot: 100, strike: 90, t: 0.1, r: 0.05 }
    expect(impliedVol(5, input)).toBeNull() // below intrinsic
    expect(impliedVol(150, input)).toBeNull() // above spot
  })
  it('delta band filter rejects missing Greeks', () => {
    expect(deltaInBand({ delta: 0.55 })).toBe(true)
    expect(deltaInBand({ delta: -0.6 })).toBe(true)
    expect(deltaInBand({ delta: 0.4 })).toBe(false)
    expect(deltaInBand(null)).toBe(false)
  })
})
