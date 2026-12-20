/** Net-of-cost performance metrics (SPEC §2 Phase 1 gate). */
import type { Trade } from './backtest'
import type { Paise } from './money'

export interface Metrics {
  trades: number
  wins: number
  losses: number
  winRatePct: number | null
  grossPnl: Paise
  totalCharges: Paise
  netPnl: Paise
  profitFactor: number | null
  expectancyPerTrade: Paise | null
  avgWin: Paise | null
  avgLoss: Paise | null
  avgR: number | null
  maxDrawdown: Paise
  maxDrawdownPct: number
  monthly: { month: string; trades: number; net: Paise }[]
  positiveMonthsPct: number | null
  monthlyNetStdev: Paise | null
  byRegime: Record<string, { trades: number; net: Paise; winRatePct: number | null; profitFactor: number | null }>
  byDirection: Record<string, { trades: number; net: Paise }>
}

export function computeMetrics(trades: readonly Trade[], startingCapital: Paise): Metrics {
  const net = trades.map((t) => t.net)
  const wins = net.filter((n) => n > 0)
  const losses = net.filter((n) => n <= 0)
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0)
  const grossWin = sum(wins)
  const grossLoss = -sum(losses)
  let equity = startingCapital
  let peak = startingCapital
  let maxDd = 0
  let maxDdPct = 0
  for (const n of net) {
    equity += n
    if (equity > peak) peak = equity
    if (peak - equity > maxDd) maxDd = peak - equity
    if (peak > 0) maxDdPct = Math.max(maxDdPct, ((peak - equity) / peak) * 100)
  }
  const months = new Map<string, { trades: number; net: number }>()
  for (const t of trades) {
    const m = months.get(t.month) ?? { trades: 0, net: 0 }
    m.trades++
    m.net += t.net
    months.set(t.month, m)
  }
  const monthly = [...months.entries()].sort().map(([month, v]) => ({ month, ...v }))
  const mean = monthly.length ? sum(monthly.map((m) => m.net)) / monthly.length : 0
  const stdev = monthly.length > 1 ? Math.sqrt(sum(monthly.map((m) => (m.net - mean) ** 2)) / (monthly.length - 1)) : null
  const group = (key: (t: Trade) => string) => {
    const out: Record<string, Trade[]> = {}
    for (const t of trades) (out[key(t)] ??= []).push(t)
    return out
  }
  const byRegime: Metrics['byRegime'] = {}
  for (const [k, ts] of Object.entries(group((t) => t.regime ?? 'UNKNOWN'))) {
    const w = ts.filter((t) => t.net > 0)
    const gw = sum(w.map((t) => t.net))
    const gl = -sum(ts.filter((t) => t.net <= 0).map((t) => t.net))
    byRegime[k] = { trades: ts.length, net: sum(ts.map((t) => t.net)), winRatePct: ts.length ? (w.length / ts.length) * 100 : null, profitFactor: gl > 0 ? gw / gl : null }
  }
  const byDirection: Metrics['byDirection'] = {}
  for (const [k, ts] of Object.entries(group((t) => t.direction))) byDirection[k] = { trades: ts.length, net: sum(ts.map((t) => t.net)) }
  return {
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : null,
    grossPnl: sum(trades.map((t) => t.gross)),
    totalCharges: sum(trades.map((t) => t.charges.total)),
    netPnl: sum(net),
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    expectancyPerTrade: trades.length ? Math.round(sum(net) / trades.length) : null,
    avgWin: wins.length ? Math.round(grossWin / wins.length) : null,
    avgLoss: losses.length ? Math.round(-grossLoss / losses.length) : null,
    avgR: trades.length ? sum(trades.map((t) => t.rMultiple)) / trades.length : null,
    maxDrawdown: maxDd,
    maxDrawdownPct: maxDdPct,
    monthly,
    positiveMonthsPct: monthly.length ? (monthly.filter((m) => m.net > 0).length / monthly.length) * 100 : null,
    monthlyNetStdev: stdev === null ? null : Math.round(stdev),
    byRegime,
    byDirection,
  }
}
