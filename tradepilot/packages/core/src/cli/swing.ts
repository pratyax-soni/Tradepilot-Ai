/**
 * Swing test v1 (research/swing-v1-rules.md).
 *   npm run swing               build period only; bars from 2025 on are dropped before anything is computed
 *   npm run swing -- --json F  also writes the build-period result for the dashboard
 *   npm run swing -- --all-years   2022 to 2026 in one run (research/all-years.md)
 *   npm run swing -- --signal F    writes the current paper signal (research/swing-paper-rules.md)
 *   npm run swing -- --sealed   opens 2025 onward; refuses unless the build period passes
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { parseCsvCandles } from '../data/candles'
import { followSwing, runSwing, swingStats, toDays, VERSIONS, type SwingTrade } from '../swing'

const allYears = process.argv.includes('--all-years')
const SEAL = allYears ? '9999-12-31' : '2025-01-01'
/** Paper test: fixed version, and only entries after the day the rules were written. */
const PAPER = { lookback: 10, maxHold: 5 }
const PAPER_FROM = '2026-12-27'
const MARKETS = [
  { market: 'NIFTY', file: 'data/NIFTY_5m.csv', lot: 65, strikeStep: 50 },
  { market: 'BANKNIFTY', file: 'data/BANKNIFTY_5m.csv', lot: 30, strikeStep: 100 },
]

function line(label: string, trades: readonly SwingTrade[]): void {
  const s = swingStats(trades)
  console.log(`  ${label.padEnd(18)} n ${String(s.trades).padStart(3)}  win ${s.winPct.toFixed(1)}%  avg ${s.avgPct.toFixed(3)}%  total ${s.totalPct.toFixed(1)}%  PF ${s.profitFactor.toFixed(2)}  t ${s.t.toFixed(2)}  | option est. Rs ${s.optionNet.toFixed(0)} (win ${s.optionWinPct.toFixed(1)}%)`)
}

function oneLot(trades: readonly SwingTrade[], lot: number): { cost: number; worst: number; fall: number } | null {
  if (!trades.length) return null
  let sum = 0, peak = 0, fall = 0
  for (const t of trades) { sum += t.optionNet; peak = Math.max(peak, sum); fall = Math.max(fall, peak - sum) }
  return { cost: Math.max(...trades.map((t) => t.optionPremium)) * lot, worst: Math.min(...trades.map((t) => t.optionNet)), fall }
}

function detail(trades: readonly SwingTrade[]): void {
  line('BOTH', trades)
  for (const m of MARKETS) line(m.market, trades.filter((t) => t.market === m.market))
  for (const y of [...new Set(trades.map((t) => t.entryDate.slice(0, 4)))].sort()) line(y, trades.filter((t) => t.entryDate.startsWith(y)))
  for (const d of ['LONG', 'SHORT']) line(d, trades.filter((t) => t.direction === d))
  for (const m of MARKETS) {
    const o = oneLot(trades.filter((t) => t.market === m.market), m.lot)
    if (o) console.log(`  ${m.market} 1 lot est.: costs up to Rs ${o.cost.toFixed(0)}, worst trade Rs ${o.worst.toFixed(0)}, deepest fall Rs ${o.fall.toFixed(0)}`)
  }
}

const sealed = process.argv.includes('--sealed') && !allYears
const all = MARKETS.map((m) => ({ ...m, days: toDays(parseCsvCandles(readFileSync(m.file, 'utf8'))) }))
for (const m of all) {
  const from = m.days[0]?.date ?? 'none', to = m.days[m.days.length - 1]?.date ?? 'none'
  if (!m.days.length || from > '2022-01-31' || to < '2026-12-01') {
    console.error(`NOT RUN. ${m.market} data covers ${from} to ${to}; it must start by 2022-01-31 and reach December 2026. Download 60 months of ${m.market}.`)
    process.exit(1)
  }
}
const signalAt = process.argv.indexOf('--signal')
if (signalAt > 0) {
  const followed = all.map((m) => ({ m, ...followSwing(m.days, PAPER, { ...m, tradeFrom: PAPER_FROM }) }))
  const markets = followed.map(({ m, trades, open }) => {
    const now = m.days[m.days.length - 1]!
    const closed = trades.find((t) => t.exitDate === now.date)
    const action = now.date < PAPER_FROM ? 'WAITING' : closed ? 'CLOSE' : !open ? 'NONE' : open.entryDate === now.date ? (open.direction === 'LONG' ? 'BUY_CALL' : 'BUY_PUT') : 'HOLD'
    const strike = open ? Math.round(open.entry / m.strikeStep) * m.strikeStep : null
    return { market: m.market, date: now.date, price: now.price, action, reason: closed?.reason ?? null, open, strike, maxHold: PAPER.maxHold }
  })
  const trades = followed.flatMap((f) => f.trades).sort((a, b) => b.exitDate.localeCompare(a.exitDate))
  writeFileSync(process.argv[signalAt + 1]!, JSON.stringify({ from: PAPER_FROM, markets, trades, stats: { ...swingStats(trades), needed: 30 } }, null, 2))
  for (const x of markets) console.log(`${x.market} ${x.date}: ${x.action}`)
  process.exit(0)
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
console.log(`${allYears ? '2022 TO 2026, BUILD MARKS' : 'BUILD PERIOD'}: ${fails.length ? `FAIL (${fails.join('; ')})` : 'PASS'}`)

const jsonAt = process.argv.indexOf('--json')
if (jsonAt > 0) {
  const markets = Object.fromEntries(MARKETS.map((m) => {
    const own = best.trades.filter((t) => t.market === m.market)
    const days = build.find((b) => b.market === m.market)!.days
    const years = [...new Set(own.map((t) => t.entryDate.slice(0, 4)))].sort().map((y) => ({ year: y, optionNet: swingStats(own.filter((t) => t.entryDate.startsWith(y))).optionNet }))
    return [m.market, { from: days[0]!.date, to: days[days.length - 1]!.date, lot: m.lot, ...swingStats(own), ...oneLot(own, m.lot), years }]
  }))
  writeFileSync(process.argv[jsonAt + 1]!, JSON.stringify({ pass: !fails.length, fails, markets }, null, 2))
}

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
