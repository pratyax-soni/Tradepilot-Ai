/**
 * Swing test v1 (research/swing-v1-rules.md).
 *   npm run swing               build period only; bars from 2025 on are dropped before anything is computed
 *   npm run swing -- --sealed   opens 2025 onward; refuses unless the build period passes
 */
import { readFileSync } from 'node:fs'
import { parseCsvCandles } from '../data/candles'
import { runSwing, swingStats, toDays, VERSIONS, type SwingTrade } from '../swing'

const SEAL = '2025-01-01'
const MARKETS = [
  { market: 'NIFTY', file: 'data/NIFTY_5m.csv', lot: 65, strikeStep: 50 },
  { market: 'BANKNIFTY', file: 'data/BANKNIFTY_5m.csv', lot: 30, strikeStep: 100 },
]

function line(label: string, trades: readonly SwingTrade[]): void {
  const s = swingStats(trades)
  console.log(`  ${label.padEnd(18)} n ${String(s.trades).padStart(3)}  win ${s.winPct.toFixed(1)}%  avg ${s.avgPct.toFixed(3)}%  total ${s.totalPct.toFixed(1)}%  PF ${s.profitFactor.toFixed(2)}  t ${s.t.toFixed(2)}  | option est. Rs ${s.optionNet.toFixed(0)} (win ${s.optionWinPct.toFixed(1)}%)`)
}

function detail(trades: readonly SwingTrade[]): void {
  line('BOTH', trades)
  for (const m of MARKETS) line(m.market, trades.filter((t) => t.market === m.market))
  for (const y of [...new Set(trades.map((t) => t.entryDate.slice(0, 4)))].sort()) line(y, trades.filter((t) => t.entryDate.startsWith(y)))
  for (const d of ['LONG', 'SHORT']) line(d, trades.filter((t) => t.direction === d))
  for (const m of MARKETS) {
    const o = trades.filter((t) => t.market === m.market)
    let sum = 0, peak = 0, fall = 0
    for (const t of o) { sum += t.optionNet; peak = Math.max(peak, sum); fall = Math.max(fall, peak - sum) }
    if (o.length) console.log(`  ${m.market} 1 lot est.: costs up to Rs ${(Math.max(...o.map((t) => t.optionPremium)) * m.lot).toFixed(0)}, worst trade Rs ${Math.min(...o.map((t) => t.optionNet)).toFixed(0)}, deepest fall Rs ${fall.toFixed(0)}`)
  }
}

const sealed = process.argv.includes('--sealed')
const all = MARKETS.map((m) => ({ ...m, days: toDays(parseCsvCandles(readFileSync(m.file, 'utf8'))) }))
for (const m of all) {
  const from = m.days[0]?.date ?? 'none', to = m.days[m.days.length - 1]?.date ?? 'none'
  if (!m.days.length || from > '2022-01-31' || to < '2026-12-01') {
    console.error(`NOT RUN. ${m.market} data covers ${from} to ${to}; it must start by 2022-01-31 and reach December 2026. Download 60 months of ${m.market}.`)
    process.exit(1)
  }
}
const build = all.map((m) => ({ ...m, days: m.days.filter((d) => d.date < SEAL) }))
for (const m of build) console.log(`${m.market}: ${m.days.length} build days, ${m.days[0]?.date} to ${m.days[m.days.length - 1]?.date}`)

const runs = VERSIONS.map((v) => ({ v, trades: build.flatMap((m) => runSwing(m.days, v, m)) }))
for (const r of runs) line(`N${r.v.lookback} H${r.v.maxHold}`, r.trades)
const best = runs.reduce((a, b) => (swingStats(b.trades).t > swingStats(a.trades).t ? b : a))
console.log(`Chosen on the build period: N${best.v.lookback} H${best.v.maxHold}`)
detail(best.trades)
const s = swingStats(best.trades)
const each = MARKETS.map((m) => swingStats(best.trades.filter((t) => t.market === m.market)))
const fails = [
  s.trades < 30 && 'fewer than 30 trades', s.profitFactor < 1.3 && 'profit factor below 1.3', s.t < 1.5 && 't below 1.5',
  each.some((e) => e.totalPct <= 0) && 'a market lost after index costs', each.some((e) => e.optionNet <= 0) && 'option estimate not positive in each market',
].filter(Boolean)
console.log(`BUILD PERIOD: ${fails.length ? `FAIL (${fails.join('; ')})` : 'PASS'}`)

if (sealed && fails.length) {
  console.log('The sealed period stays closed: the build period did not pass.')
  process.exitCode = 2
} else if (sealed) {
  const trades = all.flatMap((m) => runSwing(m.days, best.v, { ...m, tradeFrom: SEAL }))
  console.log(`Sealed period, ${SEAL} onward`)
  detail(trades)
  const h = swingStats(trades)
  const bad = [
    h.trades < 15 && 'fewer than 15 trades', h.profitFactor < 1.2 && 'profit factor below 1.2', h.optionNet <= 0 && 'option estimate not positive',
    ['2025', '2026'].some((y) => swingStats(trades.filter((t) => t.entryDate.startsWith(y))).totalPct <= 0) && 'a year lost after index costs',
  ].filter(Boolean)
  console.log(`SEALED PERIOD: ${bad.length ? `FAIL (${bad.join('; ')})` : 'PASS'}`)
}
