/**
 * Backtest CLI.
 *   npm run backtest -- --mode B --symbol RELIANCE --csv data/RELIANCE_5m.csv [--vix vix.csv]
 *                       [--tick 5] [--bars 75] [--train 6] [--test 1] [--json report.json]
 * Mode A prints what data is missing instead of inventing option prices.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { auditCandles, parseCsvCandles, parseDailyCloses } from '../data/candles'
import { getMode } from '../config'
import { computeMetrics, type Metrics } from '../metrics'
import { formatInr } from '../money'
import { walkForward } from '../walkforward'

const MIN_MONTHS = 24

function args(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!
    if (!a.startsWith('--')) continue
    out[a.slice(2)] = argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[++i]! : 'true'
  }
  return out
}

function pct(x: number | null): string {
  return x === null ? 'n/a' : `${x.toFixed(1)}%`
}

function print(m: Metrics): void {
  console.log(`Trades ${m.trades}  wins ${m.wins}  losses ${m.losses}  win rate ${pct(m.winRatePct)}`)
  console.log(`Gross ${formatInr(m.grossPnl)}  charges ${formatInr(m.totalCharges)}  NET ${formatInr(m.netPnl)}`)
  console.log(`Profit factor ${m.profitFactor === null ? 'n/a' : m.profitFactor.toFixed(2)}  expectancy/trade ${m.expectancyPerTrade === null ? 'n/a' : formatInr(m.expectancyPerTrade)}  avg R ${m.avgR === null ? 'n/a' : m.avgR.toFixed(2)}`)
  console.log(`Avg win ${m.avgWin === null ? 'n/a' : formatInr(m.avgWin)}  avg loss ${m.avgLoss === null ? 'n/a' : formatInr(m.avgLoss)}`)
  console.log(`Max drawdown ${formatInr(m.maxDrawdown)} (${m.maxDrawdownPct.toFixed(2)}%)`)
  console.log(`Monthly stability: ${pct(m.positiveMonthsPct)} of months positive; stdev ${m.monthlyNetStdev === null ? 'n/a' : formatInr(m.monthlyNetStdev)}`)
  for (const mo of m.monthly) console.log(`  ${mo.month}  ${String(mo.trades).padStart(3)} trades  ${formatInr(mo.net)}`)
  console.log('Regime breakdown:')
  for (const [k, v] of Object.entries(m.byRegime)) console.log(`  ${k.padEnd(15)} ${String(v.trades).padStart(3)} trades  ${formatInr(v.net)}  win ${pct(v.winRatePct)}  PF ${v.profitFactor === null ? 'n/a' : v.profitFactor.toFixed(2)}`)
}

export function main(argv: string[]): number {
  const a = args(argv)
  const mode = getMode(a.mode === 'A' ? 'A' : 'B')
  console.log(`TradePilot V2.1 Phase 1 backtest — Mode ${mode.id}: ${mode.name} — EXECUTION_MODE ${mode.executionMode}`)
  if (mode.id === 'A') {
    console.log('NOT RUN. Mode A needs, and Phase 1 does not have:')
    console.log('  - historical NIFTY weekly option premiums (bid/ask or OHLC) per strike and expiry')
    console.log('  - NIFTY near-month futures volume (index spot has none) for the volume/VWAP trigger')
    console.log('  - option OI, IV history, and tick/5-depth recordings (Phase 2 recorder)')
    console.log('No option prices are synthesised. Sizing, Greeks and fees for Mode A are covered by unit tests.')
    return 2
  }
  if (!a.csv || !a.symbol) {
    console.error('Usage: npm run backtest -- --mode B --symbol SYMBOL --csv FILE [--vix FILE] [--tick 5] [--bars 75] [--train 6] [--test 1] [--json OUT]')
    return 1
  }
  const candles = parseCsvCandles(readFileSync(a.csv, 'utf8'))
  const vix = a.vix ? parseDailyCloses(readFileSync(a.vix, 'utf8')) : null
  const tick = Number(a.tick ?? 5)
  const train = Number(a.train ?? 6)
  const test = Number(a.test ?? 1)
  const missing = ['option chain / OI history (not needed for Mode B)', 'tick and 5-level depth history (Phase 2 recorder)']
  if (!vix) missing.push('India VIX daily closes (VIX band not applied)')
  const audit = auditCandles(candles, Number(a.bars ?? 75), missing)
  console.log(`Data: ${a.symbol} ${audit.bars} bars, ${audit.sessions} sessions, ${audit.firstDate} to ${audit.lastDate}, ${audit.monthsCovered} months, ${audit.barMinutes}-min bars`)
  console.log(`  incomplete sessions: ${audit.incompleteSessions.length}; bars without volume: ${audit.barsWithoutVolume}`)
  for (const m of audit.missing) console.log(`  missing: ${m}`)
  if (audit.barMinutes !== 5) console.log(`  WARNING: strategy is specified on 5-minute bars; this file has ${audit.barMinutes}-minute bars.`)

  const wf = walkForward(candles, { symbol: a.symbol, mode, tickPaise: tick, barMinutes: audit.barMinutes || 5, vixByDate: vix }, train, test)
  console.log(`Walk-forward: train ${train} months, test ${test} month(s); ${wf.windows.length} OOS windows; OOS months ${wf.oosMonths[0] ?? '-'} to ${wf.oosMonths[wf.oosMonths.length - 1] ?? '-'}`)
  for (const w of wf.windows) console.log(`  train ${w.trainFrom}..${w.trainTo} -> test ${w.testFrom}..${w.testTo}: volume x${w.chosen.volumeMultiple}, ADX>=${w.chosen.adxMin}${w.usedDefaults ? ' (defaults: <10 train trades)' : ` (train ${w.trainTrades} trades)`}`)
  const metrics = computeMetrics(wf.oos.trades, mode.risk.capitalPaise)
  console.log(`Signals ${wf.oos.signals}; entries rejected by risk/sizing ${wf.oos.rejected.length}; loss pauses ${wf.oos.pauses}; halted ${wf.oos.halted ? `yes (${wf.oos.haltedOn})` : 'no'}`)
  console.log('--- OUT-OF-SAMPLE, NET OF ALL CHARGES AND SLIPPAGE ---')
  print(metrics)
  const gateReasons: string[] = []
  if (audit.monthsCovered < MIN_MONTHS) gateReasons.push(`only ${audit.monthsCovered} months of data; the Phase 1 gate needs ${MIN_MONTHS}+`)
  if (metrics.trades < 30) gateReasons.push(`only ${metrics.trades} out-of-sample trades`)
  console.log(`Phase 1 data gate: ${gateReasons.length ? 'NOT MET — ' + gateReasons.join('; ') : 'met (unit tests must also pass)'}`)
  if (a.json) writeFileSync(a.json, JSON.stringify({ mode: mode.id, symbol: a.symbol, audit, windows: wf.windows, metrics, rejected: wf.oos.rejected, reasonCounts: wf.oos.reasonCounts, trades: wf.oos.trades, gate: { met: gateReasons.length === 0, reasons: gateReasons } }, null, 2))
  return 0
}

const invoked = process.argv[1] && /backtest\.ts$/.test(process.argv[1].replace(/\\/g, '/'))
if (invoked) process.exitCode = main(process.argv.slice(2))
