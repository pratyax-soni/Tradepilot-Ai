import type { Paise } from './money'

/** One completed bar. t = bar OPEN time, UTC epoch ms. Prices in paise. */
export interface Candle {
  t: number
  o: Paise
  h: Paise
  l: Paise
  c: Paise
  /** Traded volume; null when the source has none (e.g. an index). Never invented. */
  v: number | null
}

export type Direction = 'LONG' | 'SHORT'

/** Indexed read that fails loudly instead of returning undefined. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new RangeError(`index ${index} out of range (length ${items.length})`)
  return item
}
