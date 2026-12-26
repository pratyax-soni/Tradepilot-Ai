/**
 * Multi-day swing test (research/swing-v1-rules.md). One decision per day at 15:10 IST on the completed 15:05
 * bar, filled at the open of the 15:10 bar. Paper research only. Option figures are Black-Scholes estimates.
 */
import { DEFAULT_FEES } from './config'
import { roundTripCharges } from './fees'
import { bsPrice } from './greeks'
import { hhmm, ist } from './time'
import type { Candle, Direction } from './types'

export interface Day {
  date: string
  /** Close of the 15:05 bar: the only price decisions use. */
  price: number
  /** Open of the 15:10 bar: the only price fills use. */
  fill: number
}

export interface SwingParams {
  lookback: number
  maxHold: number
}

export interface SwingTrade {
  market: string
  direction: Direction
  entryDate: string
  exitDate: string
  heldDays: number
  entry: number
  exit: number
  reason: 'STOP' | 'TARGET' | 'REVERSAL' | 'TIME' | 'END_OF_DATA'
  /** Percent of entry price, after INDEX_COST_PCT. */
  netPct: number
  optionPremium: number
  /** Rupees for one lot after charges and slippage; estimated. */
  optionNet: number
}

export const VERSIONS: readonly SwingParams[] = [
  { lookback: 10, maxHold: 5 },
  { lookback: 10, maxHold: 10 },
  { lookback: 20, maxHold: 5 },
  { lookback: 20, maxHold: 10 },
]
export const INDEX_COST_PCT = 0.08
const TREND_DAYS = 50
const EXIT_DAYS = 5
const MOVE_DAYS = 14
const STOP_MOVES = 2.5
const VOL_DAYS = 20

/** Daily decision and fill prices in points; days without both bars are skipped. */
export function toDays(candles: readonly Candle[]): Day[] {
  const decide = hhmm('15:05')
  const act = hhmm('15:10')
  const seen = new Map<string, { price?: number; fill?: number }>()
  for (const c of candles) {
    const t = ist(c.t)
    if (t.minute !== decide && t.minute !== act) continue
    const d = seen.get(t.date) ?? {}
    if (t.minute === decide) d.price = c.c / 100
    else d.fill = c.o / 100
    seen.set(t.date, d)
  }
  return [...seen].flatMap(([date, d]) => (d.price && d.fill ? [{ date, price: d.price, fill: d.fill }] : []))
}

const mean = (x: readonly number[]) => x.reduce((a, b) => a + b, 0) / x.length

export function realisedVol(prices: readonly number[]): number {
  const r = prices.slice(1).map((p, i) => Math.log(p / prices[i]!))
  const m = mean(r)
  return Math.sqrt((r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1)) * 252)
}

/** One lot of an at-the-money option with `daysLeft` (default 30) days left, bought at `entry` and sold at `exit` index points. */
export function optionEstimate(p: { direction: Direction; entry: number; exit: number; calendarDays: number; sigma: number; lot: number; strikeStep: number; daysLeft?: number }): { premium: number; net: number } {
  const type = p.direction === 'LONG' ? 'CE' : 'PE'
  const strike = Math.round(p.entry / p.strikeStep) * p.strikeStep
  const at = (spot: number, days: number) => bsPrice({ type, spot, strike, t: Math.max(days, 0.01) / 365, r: 0.065, sigma: p.sigma })
  const left = p.daysLeft ?? 30
  const buy = Math.round(at(p.entry, left) * 1.005 * 100)
  const sell = Math.round(at(p.exit, left - p.calendarDays) * 0.995 * 100)
  return { premium: buy / 100, net: ((sell - buy) * p.lot - roundTripCharges('BUY', buy, sell, p.lot, DEFAULT_FEES.options).total) / 100 }
}

interface SwingMarket {
  market: string
  lot: number
  strikeStep: number
  tradeFrom?: string
}

export interface OpenPosition {
  direction: Direction
  entryDate: string
  entry: number
  /** Index level that ends the trade when a daily check finds price beyond it. */
  stop: number
  heldDays: number
}

export function runSwing(days: readonly Day[], params: SwingParams, m: SwingMarket): SwingTrade[] {
  return walkSwing(days, params, m, false).trades
}

/** The same rules on live data: the last day may open a position, and an open one is left open and returned. */
export function followSwing(days: readonly Day[], params: SwingParams, m: SwingMarket): { trades: SwingTrade[]; open: OpenPosition | null } {
  return walkSwing(days, params, m, true)
}

function walkSwing(days: readonly Day[], params: SwingParams, m: SwingMarket, live: boolean): { trades: SwingTrade[]; open: OpenPosition | null } {
  const trades: SwingTrade[] = []
  let open: { i: number; dir: Direction; stop: number; sigma: number } | null = null
  const price = days.map((d) => d.price)
  for (let i = TREND_DAYS; i < days.length; i++) {
    const now = days[i]!
    if (open) {
      const o: { i: number; dir: Direction; stop: number; sigma: number } = open
      const from = days[o.i]!
      const sign = o.dir === 'LONG' ? 1 : -1
      const recent = price.slice(i - EXIT_DAYS, i)
      const held = i - o.i
      const reason: SwingTrade['reason'] | null =
        sign * (now.price - from.fill) <= -o.stop ? 'STOP'
        : sign > 0 ? (now.price < Math.min(...recent) ? 'REVERSAL' : null)
        : now.price > Math.max(...recent) ? 'REVERSAL' : null
      const why = reason ?? (held >= params.maxHold ? 'TIME' : !live && i === days.length - 1 ? 'END_OF_DATA' : null)
      if (!why) continue
      const calendarDays = (Date.parse(now.date) - Date.parse(from.date)) / 86_400_000
      const option = optionEstimate({ direction: o.dir, entry: from.fill, exit: now.fill, calendarDays, sigma: o.sigma, lot: m.lot, strikeStep: m.strikeStep })
      trades.push({
        market: m.market, direction: o.dir, entryDate: from.date, exitDate: now.date, heldDays: held, entry: from.fill, exit: now.fill, reason: why,
        netPct: (sign * (now.fill - from.fill) * 100) / from.fill - INDEX_COST_PCT, optionPremium: option.premium, optionNet: option.net,
      })
      open = null
      continue
    }
    if ((!live && i === days.length - 1) || (m.tradeFrom && now.date < m.tradeFrom)) continue
    const before = price.slice(i - params.lookback, i)
    const average = mean(price.slice(i - TREND_DAYS + 1, i + 1))
    const dir: Direction | null =
      now.price > Math.max(...before) && now.price > average ? 'LONG'
      : now.price < Math.min(...before) && now.price < average ? 'SHORT' : null
    if (!dir) continue
    const move = mean(price.slice(i - MOVE_DAYS + 1, i + 1).map((p, k) => Math.abs(p - price[i - MOVE_DAYS + k]!)))
    open = { i, dir, stop: STOP_MOVES * move, sigma: 1.2 * realisedVol(price.slice(i - VOL_DAYS, i + 1)) }
  }
  if (!open) return { trades, open: null }
  const o: { i: number; dir: Direction; stop: number } = open
  const from = days[o.i]!
  return { trades, open: { direction: o.dir, entryDate: from.date, entry: from.fill, stop: from.fill - (o.dir === 'LONG' ? 1 : -1) * o.stop, heldDays: days.length - 1 - o.i } }
}

export interface SwingStats {
  trades: number
  winPct: number
  avgPct: number
  totalPct: number
  profitFactor: number
  t: number
  optionNet: number
  optionWinPct: number
}

export function swingStats(trades: readonly SwingTrade[]): SwingStats {
  const x = trades.map((t) => t.netPct)
  const n = x.length
  if (!n) return { trades: 0, winPct: 0, avgPct: 0, totalPct: 0, profitFactor: 0, t: 0, optionNet: 0, optionWinPct: 0 }
  const avg = mean(x)
  const sd = n > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - avg) ** 2, 0) / (n - 1)) : 0
  const won = x.filter((v) => v > 0).reduce((a, b) => a + b, 0)
  const lost = -x.filter((v) => v < 0).reduce((a, b) => a + b, 0)
  return {
    trades: n, winPct: (100 * x.filter((v) => v > 0).length) / n, avgPct: avg, totalPct: avg * n,
    profitFactor: lost ? won / lost : Infinity, t: sd ? avg / (sd / Math.sqrt(n)) : 0,
    optionNet: trades.reduce((a, t) => a + t.optionNet, 0), optionWinPct: (100 * trades.filter((t) => t.optionNet > 0).length) / n,
  }
}
