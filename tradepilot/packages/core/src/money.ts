/**
 * Money is integer paise everywhere (SPEC §3). Rates are integers in units of 1e-8
 * (RATE_SCALE), so 0.03553% = 35_530 and 18% = 18_000_000. Products go through BigInt,
 * so turnover x rate never loses precision.
 */
export type Paise = number

export const RATE_SCALE = 100_000_000
const SCALE = BigInt(RATE_SCALE)

export function assertPaise(value: number, label = 'amount'): Paise {
  if (!Number.isSafeInteger(value)) throw new Error(`${label} must be whole paise, got ${value}`)
  return value
}

/** ₹ (as a decimal string or number with at most 2 decimals) to paise, exactly. */
export function rupeesToPaise(rupees: number | string): Paise {
  const text = typeof rupees === 'number' ? rupees.toFixed(6) : rupees.trim()
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text)
  if (!m) throw new Error(`Not a rupee amount: ${rupees}`)
  const frac = (m[3] ?? '').padEnd(6, '0')
  if (/[1-9]/.test(frac.slice(2))) {
    // More than 2 decimals: round half away from zero to the paisa.
    const raw = BigInt(m[2] + frac)
    const paise = (raw + 5_000n) / 10_000n
    return (m[1] ? -1 : 1) * Number(paise)
  }
  return (m[1] ? -1 : 1) * Number(BigInt(m[2] + frac.slice(0, 2)))
}

export function paiseToRupees(paise: Paise): string {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(paise)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

export function formatInr(paise: Paise): string {
  const sign = paise < 0 ? '-' : ''
  const abs = Math.abs(paise)
  const whole = Math.floor(abs / 100).toLocaleString('en-IN')
  return `${sign}₹${whole}.${String(abs % 100).padStart(2, '0')}`
}

/** amount x rate / 1e8, rounded half up (amount >= 0). */
export function applyRate(amount: Paise, rate: number): Paise {
  assertPaise(amount)
  if (!Number.isSafeInteger(rate) || rate < 0) throw new Error(`Rate must be a non-negative integer, got ${rate}`)
  if (amount < 0) return -applyRate(-amount, rate)
  return Number((BigInt(amount) * BigInt(rate) + SCALE / 2n) / SCALE)
}

/** Rounds paise to the nearest whole rupee, half up. */
export function roundToRupee(amount: Paise): Paise {
  return Math.round(amount / 100) * 100
}

/** price x qty for whole-paise prices. */
export function turnover(pricePaise: Paise, qty: number): Paise {
  assertPaise(pricePaise, 'price')
  if (!Number.isSafeInteger(qty) || qty < 0) throw new Error(`Quantity must be a whole number, got ${qty}`)
  return assertPaise(pricePaise * qty, 'turnover')
}
