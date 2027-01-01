/**
 * Intraday test v1 (research/intraday-v1-rules.md).
 *   npm run intraday               build period only
 *   npm run intraday -- --noise    the Noise Area strategy instead (research/noise-area-rules.md)
 *   npm run intraday -- --night    buying at 15:10, selling next morning (research/overnight-rules.md)
 *   npm run intraday -- --blocks --all-years   order block retest (research/order-block-rules.md)
 *   npm run intraday -- --blocks --stocks      the same on three stocks (research/order-block-stocks-rules.md)
 *   add --all-years                2022 to 2026 in one run (research/all-years.md)
 *   npm run intraday -- --sealed   opens 2025 onward for the passing idea; refuses if none passes
 */
import { readFileSync } from 'node:fs'
import { parseCsvCandles } from '../data/candles'
import { IDEAS, runIntraday, runNoiseArea, runOvernight, toSessions, volumeByBar, type Idea } from '../intraday'
import { runOrderBlock } from '../orderblock'
import { swingStats, type SwingTrade } from '../swing'

const stocks = process.argv.includes('--blocks') && process.argv.includes('--stocks')
const allYears = stocks || process.argv.includes('--all-years')
const SEAL = allYears ? '9999-12-31' : '2025-01-01'
const YEARS = stocks ? ['2025', '2026'] : allYears ? ['2022', '2023', '2024', '2025', '2026'] : ['2022', '2023', '2024']
const MARKETS: { market: string; etf: string; lot: number; strikeStep: number; daysLeft?: number }[] = stocks ? [
  { market: 'RELIANCE', etf: '', lot: 500, strikeStep: 10, daysLeft: 15 },
  { market: 'HDFCBANK', etf: '', lot: 750, strikeStep: 10, daysLeft: 15 },
  { market: 'ICICIBANK', etf: '', lot: 700, strikeStep: 10, daysLeft: 15 },
] : [
  { market: 'NIFTY', etf: 'NIFTYBEES', lot: 65, strikeStep: 50 },
  { market: 'BANKNIFTY', etf: 'BANKBEES', lot: 30, strikeStep: 100 },
]
const NAMES = MARKETS.map((m) => m.market)
const START = stocks ? '2024-10-31' : '2022-01-31'
/** Trades whose option estimate is judged: Nifty, or all three stocks. */
const optionTrades = (t: readonly SwingTrade[]) => (stocks ? t : of(t, 'NIFTY'))
const read = (name: string) => parseCsvCandles(readFileSync(`data/${name}_5m.csv`, 'utf8'))
const noise = process.argv.includes('--noise')
const night = process.argv.includes('--night')
const blocks = process.argv.includes('--blocks')
if (blocks && !allYears) {
  console.error('NOT RUN. Use --blocks together with --all-years.')
  process.exit(1)
}
const all = MARKETS.map((m) => ({ ...m, volume: noise ? volumeByBar(read(m.etf)) : new Map<string, number>(), sessions: toSessions(read(m.market)) }))
for (const m of all) {
  const from = m.sessions[0]?.date ?? 'none', to = m.sessions[m.sessions.length - 1]?.date ?? 'none'
  if (!m.sessions.length || from > START || to < '2026-12-01') {
    console.error(`NOT RUN. ${m.market} data covers ${from} to ${to}. Download 60 months of ${m.market}.`)
    process.exit(1)
  }
}

const of = (t: readonly SwingTrade[], key: string) => t.filter((x) => x.market === key || x.entryDate.startsWith(key))
function show(trades: readonly SwingTrade[], years: string[]): void {
  for (const [name, part] of [['BOTH', trades], ...[...NAMES, ...years].map((k) => [k, of(trades, k)])] as [string, SwingTrade[]][]) {
    const s = swingStats(part)
    console.log(`  ${name.padEnd(10)} n ${String(s.trades).padStart(4)}  win ${s.winPct.toFixed(1)}%  avg ${s.avgPct.toFixed(3)}%  total ${s.totalPct.toFixed(1)}%  PF ${s.profitFactor.toFixed(2)}  t ${s.t.toFixed(2)}`)
  }
  for (const [name, lot, n] of (stocks ? MARKETS : MARKETS.slice(0, 1)).map((m) => [m.market, m.lot, of(trades, m.market)] as const)) {
    if (!n.length) continue
    const s = swingStats(n)
    let sum = 0, peak = 0, fall = 0
    for (const t of n) { sum += t.optionNet; peak = Math.max(peak, sum); fall = Math.max(fall, peak - sum) }
    console.log(`  ${name} 1 lot est.: total Rs ${s.optionNet.toFixed(0)}, per trade Rs ${(s.optionNet / n.length).toFixed(0)}, win ${s.optionWinPct.toFixed(1)}%, average cost Rs ${((lot * n.reduce((a, t) => a + t.optionPremium, 0)) / n.length).toFixed(0)}, worst Rs ${Math.min(...n.map((t) => t.optionNet)).toFixed(0)}, deepest fall Rs ${fall.toFixed(0)}`)
  }
}
function fails(trades: readonly SwingTrade[], min: { n: number; t: number; pf: number }, keys: string[]): string[] {
  const s = swingStats(trades)
  return [
    ...(s.trades < min.n ? [`fewer than ${min.n} trades`] : []), ...(s.t < min.t ? [`t below ${min.t}`] : []), ...(s.profitFactor < min.pf ? [`profit factor below ${min.pf}`] : []),
    ...keys.filter((k) => swingStats(of(trades, k)).totalPct <= 0).map((k) => `${k} lost`), ...(swingStats(optionTrades(trades)).optionNet <= 0 ? ['option estimate not positive'] : []),
  ]
}

const run = (idea: Idea | 'NOISE_AREA' | 'NIGHT_ALL' | 'NIGHT_UP' | 'OB_DAY' | 'OB_HOLD', m: (typeof all)[number], tradeFrom?: string) => {
  const sessions = tradeFrom ? m.sessions : m.sessions.filter((s) => s.date < SEAL)
  const market = { ...m, ...(tradeFrom ? { tradeFrom } : {}) }
  if (idea === 'OB_DAY' || idea === 'OB_HOLD') return runOrderBlock(sessions, idea === 'OB_DAY' ? 1 : 5, market)
  if (idea === 'NIGHT_ALL' || idea === 'NIGHT_UP') return runOvernight(sessions, idea === 'NIGHT_UP', market)
  return idea === 'NOISE_AREA' ? runNoiseArea(sessions, m.volume, market) : runIntraday(sessions, idea, market)
}
const runs = (blocks ? (['OB_DAY', 'OB_HOLD'] as const) : night ? (['NIGHT_ALL', 'NIGHT_UP'] as const) : noise ? (['NOISE_AREA'] as const) : IDEAS).map((idea) => {
  const trades = all.flatMap((m) => run(idea, m))
  const bad = fails(trades, { n: 100, t: night || allYears ? 2.8 : 2.4, pf: 1.2 }, [...NAMES, ...YEARS])
  console.log(`${idea}: ${bad.length ? `FAIL (${bad.join('; ')})` : 'PASS'}`)
  show(trades, YEARS)
  return { idea, trades, bad }
})
const passed = runs.filter((r) => !r.bad.length).sort((a, b) => swingStats(b.trades).t - swingStats(a.trades).t)[0]
console.log(`${allYears ? `${YEARS[0]} TO 2026` : 'BUILD PERIOD'}: ${passed ? `${passed.idea} passes` : 'no idea passes'}`)
if (process.argv.includes('--sealed') && !allYears) {
  if (!passed) {
    console.log('The sealed period stays closed.')
    process.exitCode = 2
  } else {
    const trades = all.flatMap((m) => run(passed.idea, m, SEAL))
    const bad = fails(trades, { n: 50, t: -Infinity, pf: 1.1 }, ['2025', '2026'])
    console.log(`SEALED PERIOD ${passed.idea}: ${bad.length ? `FAIL (${bad.join('; ')})` : 'PASS'}`)
    show(trades, ['2025', '2026'])
  }
}
