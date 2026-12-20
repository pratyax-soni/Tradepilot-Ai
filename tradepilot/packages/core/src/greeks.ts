/**
 * Black-Scholes (European, continuous dividend yield q) prices, Greeks and implied volatility.
 * Every value carries its provenance: these are SOURCE BLACK_SCHOLES_CALC, never presented as
 * broker data, and nothing is returned when an input is missing (SPEC §4 Pillar 4).
 */
export type OptionType = 'CE' | 'PE'
export type GreeksSource = 'BROKER' | 'BLACK_SCHOLES_CALC'

export interface BsInput {
  type: OptionType
  spot: number
  strike: number
  /** Years to expiry (> 0). */
  t: number
  /** Annual risk-free rate, continuous (0.065 = 6.5%). */
  r: number
  /** Annual volatility (0.15 = 15%). */
  sigma: number
  /** Annual dividend yield, continuous. */
  q?: number
}

export interface Greeks {
  source: GreeksSource
  price: number
  delta: number
  gamma: number
  /** Per calendar day. */
  theta: number
  /** Per 1 volatility point (1%). */
  vega: number
  /** Per 1% change in r. */
  rho: number
}

/** Standard normal CDF via erfc (W. J. Cody style rational approximation, |error| < 1.2e-7). */
export function normCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2)
}

export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI)
}

function erfc(x: number): number {
  // Numerical Recipes erfcc (Chebyshev), fractional error < 1.2e-7.
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    )
  return x >= 0 ? r : 2 - r
}

function check(input: BsInput): void {
  const { spot, strike, t, sigma } = input
  if (!(spot > 0 && strike > 0 && t > 0 && sigma > 0)) throw new Error('Black-Scholes needs spot, strike, time and volatility > 0')
}

export function bsPrice(input: BsInput): number {
  check(input)
  const { type, spot: s, strike: k, t, r, sigma } = input
  const q = input.q ?? 0
  const sq = sigma * Math.sqrt(t)
  const d1 = (Math.log(s / k) + (r - q + (sigma * sigma) / 2) * t) / sq
  const d2 = d1 - sq
  return type === 'CE'
    ? s * Math.exp(-q * t) * normCdf(d1) - k * Math.exp(-r * t) * normCdf(d2)
    : k * Math.exp(-r * t) * normCdf(-d2) - s * Math.exp(-q * t) * normCdf(-d1)
}

export function bsGreeks(input: BsInput): Greeks {
  check(input)
  const { type, spot: s, strike: k, t, r, sigma } = input
  const q = input.q ?? 0
  const sq = sigma * Math.sqrt(t)
  const d1 = (Math.log(s / k) + (r - q + (sigma * sigma) / 2) * t) / sq
  const d2 = d1 - sq
  const eq = Math.exp(-q * t)
  const er = Math.exp(-r * t)
  const pdf = normPdf(d1)
  const gamma = (eq * pdf) / (s * sq)
  const vega = (s * eq * pdf * Math.sqrt(t)) / 100
  let delta: number
  let thetaYear: number
  let rho: number
  if (type === 'CE') {
    delta = eq * normCdf(d1)
    thetaYear = (-s * eq * pdf * sigma) / (2 * Math.sqrt(t)) - r * k * er * normCdf(d2) + q * s * eq * normCdf(d1)
    rho = (k * t * er * normCdf(d2)) / 100
  } else {
    delta = eq * (normCdf(d1) - 1)
    thetaYear = (-s * eq * pdf * sigma) / (2 * Math.sqrt(t)) + r * k * er * normCdf(-d2) - q * s * eq * normCdf(-d1)
    rho = (-k * t * er * normCdf(-d2)) / 100
  }
  return { source: 'BLACK_SCHOLES_CALC', price: bsPrice(input), delta, gamma, theta: thetaYear / 365, vega, rho }
}

/**
 * Implied volatility from a market price: Newton steps guarded by bisection on [1e-4, 5].
 * Returns null when the price is outside no-arbitrage bounds (no fabricated IV).
 */
export function impliedVol(price: number, input: Omit<BsInput, 'sigma'>, tolerance = 1e-8): number | null {
  const q = input.q ?? 0
  const lower = input.type === 'CE'
    ? Math.max(0, input.spot * Math.exp(-q * input.t) - input.strike * Math.exp(-input.r * input.t))
    : Math.max(0, input.strike * Math.exp(-input.r * input.t) - input.spot * Math.exp(-q * input.t))
  const upper = input.type === 'CE' ? input.spot * Math.exp(-q * input.t) : input.strike * Math.exp(-input.r * input.t)
  if (!(price > lower && price < upper)) return null
  let lo = 1e-4
  let hi = 5
  let sigma = 0.2
  for (let i = 0; i < 100; i++) {
    const p = bsPrice({ ...input, sigma })
    const diff = p - price
    if (Math.abs(diff) < tolerance) return sigma
    if (diff > 0) hi = sigma
    else lo = sigma
    const vega = bsGreeks({ ...input, sigma }).vega * 100
    const next = vega > 1e-10 ? sigma - diff / vega : NaN
    sigma = next > lo && next < hi ? next : (lo + hi) / 2
  }
  return Math.abs(bsPrice({ ...input, sigma }) - price) < 1e-5 ? sigma : null
}

/** Pillar 4 contract test: |delta| within [min, max]. Missing Greeks fail, never assumed. */
export function deltaInBand(greeks: Pick<Greeks, 'delta'> | null, min = 0.5, max = 0.65): boolean {
  if (!greeks) return false
  const d = Math.abs(greeks.delta)
  return d >= min && d <= max
}
