/**
 * Anchored-free rolling walk-forward. For each test window, parameters are chosen ONLY on the
 * preceding train window (by net expectancy with a minimum trade count, else the defaults), then
 * applied out of sample. The reported result is one continuous simulation over the OOS months.
 */
import { runBacktest, type BacktestOptions, type BacktestResult } from './backtest'
import type { StrategyConfig } from './config'
import { computeMetrics } from './metrics'
import { ist } from './time'
import type { Candle } from './types'

export interface ParamGrid {
  volumeMultiple: number[]
  adxMin: number[]
}

export const DEFAULT_GRID: ParamGrid = { volumeMultiple: [1.5, 2], adxMin: [18, 22] }

export interface WindowChoice {
  trainFrom: string
  trainTo: string
  testFrom: string
  testTo: string
  chosen: Pick<StrategyConfig, 'volumeMultiple' | 'adxMin'>
  trainTrades: number
  trainExpectancy: number | null
  usedDefaults: boolean
}

export interface WalkForwardResult {
  windows: WindowChoice[]
  oos: BacktestResult
  oosMonths: string[]
}

export function walkForward(candles: readonly Candle[], opt: BacktestOptions, trainMonths: number, testMonths: number, grid: ParamGrid = DEFAULT_GRID, minTrainTrades = 10): WalkForwardResult {
  const months = [...new Set(candles.map((c) => ist(c.t).month))].sort()
  const base = opt.mode.strategy
  const windows: WindowChoice[] = []
  const paramsByMonth = new Map<string, StrategyConfig>()
  for (let s = trainMonths; s < months.length; s += testMonths) {
    const train = months.slice(s - trainMonths, s)
    const test = months.slice(s, s + testMonths)
    const trainSet = new Set(train)
    const trainCandles = candles.filter((c) => trainSet.has(ist(c.t).month))
    let best: { cfg: StrategyConfig; exp: number; n: number } | null = null
    for (const vm of grid.volumeMultiple) {
      for (const am of grid.adxMin) {
        const cfg = { ...base, volumeMultiple: vm, adxMin: am }
        const r = runBacktest(trainCandles, { ...opt, strategyFor: () => cfg })
        const m = computeMetrics(r.trades, opt.mode.risk.capitalPaise)
        if (m.trades >= minTrainTrades && m.expectancyPerTrade !== null && (best === null || m.expectancyPerTrade > best.exp)) {
          best = { cfg, exp: m.expectancyPerTrade, n: m.trades }
        }
      }
    }
    const chosen = best?.cfg ?? base
    for (const m of test) paramsByMonth.set(m, chosen)
    windows.push({
      trainFrom: train[0]!,
      trainTo: train[train.length - 1]!,
      testFrom: test[0]!,
      testTo: test[test.length - 1]!,
      chosen: { volumeMultiple: chosen.volumeMultiple, adxMin: chosen.adxMin },
      trainTrades: best?.n ?? 0,
      trainExpectancy: best?.exp ?? null,
      usedDefaults: best === null,
    })
  }
  const oosMonths = [...paramsByMonth.keys()].sort()
  const first = oosMonths[0]
  // Earlier bars only warm up ATR/ADX/volume averages; nothing before the first OOS month trades.
  const oos = runBacktest(candles, {
    ...opt,
    tradeFrom: first ? `${first}-01` : '9999-12-31',
    strategyFor: (date) => paramsByMonth.get(date.slice(0, 7)) ?? base,
  })
  return { windows, oos, oosMonths }
}
