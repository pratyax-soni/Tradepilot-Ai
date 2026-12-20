/**
 * SYNTHETIC TEST FIXTURES — hand-shaped bars for unit tests only. Not market data; never used by
 * the CLI or any live path.
 */
import { istToUtcMs, minuteText, type Candle } from '../../src'

export function bar(date: string, time: string, o: number, h: number, l: number, c: number, v: number | null = 1000): Candle {
  return { t: istToUtcMs(date, time), o: Math.round(o * 100), h: Math.round(h * 100), l: Math.round(l * 100), c: Math.round(c * 100), v }
}

/** A full 75-bar 5-minute session whose close moves by `step` rupees each bar. */
export function trendSession(date: string, start: number, step: number, volume = 1000): Candle[] {
  const out: Candle[] = []
  let price = start
  for (let k = 0; k < 75; k++) {
    const o = price
    const c = price + step
    out.push(bar(date, minuteText(555 + 5 * k), o, Math.max(o, c) + 0.3, Math.min(o, c) - 0.3, c, volume))
    price = c
  }
  return out
}

/**
 * Breakout day after a trending warm-up day: opening range 1000-1004, a high-volume close above it
 * at the 09:35 bar, then a steady climb. Used for the "trending breakout" scenario.
 */
export function breakoutDay(date: string, climb = 0.6, volume = 1000): Candle[] {
  const out: Candle[] = [
    bar(date, '09:15', 1001, 1004, 1000, 1003, volume),
    bar(date, '09:20', 1003, 1003.8, 1001, 1002, volume),
    bar(date, '09:25', 1002, 1003.5, 1001.5, 1003, volume),
    bar(date, '09:30', 1003, 1003.9, 1002.5, 1003.5, volume),
    bar(date, '09:35', 1003.5, 1005.6, 1003.4, 1005.4, volume * 4),
  ]
  let price = 1005.4
  for (let k = 5; k < 75; k++) {
    const o = price
    const c = price + climb
    out.push(bar(date, minuteText(555 + 5 * k), o, c + 0.2, o - 0.2, c, volume))
    price = c
  }
  return out
}
