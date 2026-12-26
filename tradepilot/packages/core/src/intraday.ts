/** Five intraday ideas on index bars (research/intraday-v1-rules.md). Paper research only. */
import { INDEX_COST_PCT, optionEstimate, realisedVol, type SwingTrade } from './swing'
import { hhmm, ist } from './time'
import type { Candle } from './types'

export const IDEAS = ['LATE', 'GAP_FADE', 'GAP_FOLLOW', 'TREND', 'REVERT'] as const
export type Idea = (typeof IDEAS)[number]

export interface DaySession {
  date: string
  /** Bars by IST start minute, prices in points. */
  bars: Map<number, { o: number; h: number; l: number; c: number }>
  close: number
}

const OPEN = hhmm('09:15')
const EXIT = hhmm('15:10')
const MIN_BARS = 70
const VOL_DAYS = 20

/** Full sessions only: at least 70 bars, including 09:15 and 15:10. */
export function toSessions(candles: readonly Candle[]): DaySession[] {
  const by = new Map<string, DaySession>()
  for (const c of candles) {
    const t = ist(c.t)
    if (t.minute < OPEN || t.minute >= hhmm('15:30')) continue
    const s = by.get(t.date) ?? { date: t.date, bars: new Map(), close: 0 }
    s.bars.set(t.minute, { o: c.o / 100, h: c.h / 100, l: c.l / 100, c: c.c / 100 })
    s.close = c.c / 100
    by.set(t.date, s)
  }
  return [...by.values()].filter((s) => s.bars.size >= MIN_BARS && s.bars.has(OPEN) && s.bars.has(EXIT))
}

/** What the idea wants to do today, from completed bars only. */
function plan(idea: Idea, s: DaySession, prevClose: number): { at: number; sign: number; stopPct: number | null; target: number | null } | null {
  const open = s.bars.get(OPEN)!.o
  const pick = (at: number, before: string, base: number, minPct: number, side: number, stopPct: number | null, target: number | null = null) => {
    const seen = before === 'OPEN' ? open : s.bars.get(hhmm(before))?.c
    if (seen === undefined) return null
    const move = (seen / base - 1) * 100
    return Math.abs(move) >= minPct ? { at, sign: Math.sign(move) * side, stopPct, target } : null
  }
  switch (idea) {
    case 'LATE': return pick(hhmm('14:40'), '09:40', prevClose, 0.2, 1, null)
    case 'GAP_FADE': return pick(hhmm('09:20'), 'OPEN', prevClose, 0.4, -1, 0.5, prevClose)
    case 'GAP_FOLLOW': return pick(hhmm('09:20'), 'OPEN', prevClose, 0.4, 1, 0.5)
    case 'TREND': return pick(hhmm('11:15'), '11:10', open, 0.5, 1, 0.5)
    case 'REVERT': return pick(hhmm('11:15'), '11:10', open, 0.5, -1, 0.5)
  }
}

type Market = { market: string; lot: number; strikeStep: number; tradeFrom?: string }

function volatility(sessions: readonly DaySession[], i: number): number {
  return 1.2 * realisedVol(sessions.slice(i - VOL_DAYS - 1, i).map((x) => x.close))
}

function record(m: Market, date: string, sign: number, from: number, to: number, entry: number, exit: number, reason: SwingTrade['reason'], sigma: number): SwingTrade {
  const direction = sign > 0 ? 'LONG' : 'SHORT'
  const option = optionEstimate({ direction, entry, exit, calendarDays: (to - from) / 375, sigma, lot: m.lot, strikeStep: m.strikeStep, daysLeft: 4 })
  return {
    market: m.market, direction, entryDate: date, exitDate: date, heldDays: 0, entry, exit, reason,
    netPct: (sign * (exit - entry) * 100) / entry - INDEX_COST_PCT, optionPremium: option.premium, optionNet: option.net,
  }
}

const NOISE_DAYS = 14

/**
 * Noise Area momentum (research/noise-area-rules.md). `volume` gives the traded volume of the matching ETF by date and
 * start minute, because an index has none. Every 30 minutes the position becomes long, short or flat.
 */
export function runNoiseArea(sessions: readonly DaySession[], volume: ReadonlyMap<string, number>, m: Market): SwingTrade[] {
  const trades: SwingTrade[] = []
  for (let i = VOL_DAYS + 1; i < sessions.length; i++) {
    const s = sessions[i]!
    if (m.tradeFrom && s.date < m.tradeFrom) continue
    const open = s.bars.get(OPEN)!.o
    const prevClose = sessions[i - 1]!.close
    const sigma = volatility(sessions, i)
    let pos: { sign: number; at: number; entry: number } | null = null
    let paid = 0, shares = 0, seen = OPEN
    for (let t = hhmm('09:45'); t <= hhmm('14:45'); t += 30) {
      for (; seen < t; seen += 5) {
        const b = s.bars.get(seen)
        const v = volume.get(`${s.date} ${seen}`) ?? 0
        if (b) { paid += ((b.h + b.l + b.c) / 3) * v; shares += v }
      }
      const last = s.bars.get(t - 5)
      const fill = s.bars.get(t)
      const moves = sessions.slice(i - NOISE_DAYS, i).flatMap((x) => {
        const c = x.bars.get(t - 5)
        return c ? [Math.abs(c.c / x.bars.get(OPEN)!.o - 1)] : []
      })
      if (!last || !fill || !moves.length || shares <= 0) continue
      const noise = moves.reduce((a, b) => a + b, 0) / moves.length
      const vwap = paid / shares
      const want = last.c > Math.max(open, prevClose) * (1 + noise) && last.c > vwap ? 1 : last.c < Math.min(open, prevClose) * (1 - noise) && last.c < vwap ? -1 : 0
      if (pos && pos.sign !== want) {
        trades.push(record(m, s.date, pos.sign, pos.at, t, pos.entry, fill.o, 'STOP', sigma))
        pos = null
      }
      if (!pos && want) pos = { sign: want, at: t, entry: fill.o }
    }
    if (pos) trades.push(record(m, s.date, pos.sign, pos.at, EXIT, pos.entry, s.bars.get(EXIT)!.o, 'TIME', sigma))
  }
  return trades
}

const TREND_DAYS = 50

/** Buys at 15:10 and sells at 09:20 next session (research/overnight-rules.md). */
export function runOvernight(sessions: readonly DaySession[], onlyUptrend: boolean, m: Market): SwingTrade[] {
  const trades: SwingTrade[] = []
  for (let i = TREND_DAYS; i < sessions.length - 1; i++) {
    const s = sessions[i]!
    const next = sessions[i + 1]!
    const last = s.bars.get(hhmm('15:05'))
    const out = next.bars.get(hhmm('09:20'))
    if ((m.tradeFrom && s.date < m.tradeFrom) || !last || !out) continue
    if (onlyUptrend && last.c <= sessions.slice(i - TREND_DAYS, i).reduce((a, x) => a + x.close, 0) / TREND_DAYS) continue
    const entry = s.bars.get(EXIT)!.o
    const nights = (Date.parse(next.date) - Date.parse(s.date)) / 86_400_000
    const option = optionEstimate({ direction: 'LONG', entry, exit: out.o, calendarDays: nights - 0.25, sigma: volatility(sessions, i), lot: m.lot, strikeStep: m.strikeStep, daysLeft: 7 })
    trades.push({
      market: m.market, direction: 'LONG', entryDate: s.date, exitDate: next.date, heldDays: 1, entry, exit: out.o, reason: 'TIME',
      netPct: ((out.o - entry) * 100) / entry - INDEX_COST_PCT, optionPremium: option.premium, optionNet: option.net,
    })
  }
  return trades
}

/** Traded volume keyed the way runNoiseArea reads it. */
export function volumeByBar(candles: readonly Candle[]): Map<string, number> {
  return new Map(candles.map((c) => { const t = ist(c.t); return [`${t.date} ${t.minute}`, c.v ?? 0] }))
}

export function runIntraday(sessions: readonly DaySession[], idea: Idea, m: Market): SwingTrade[] {
  const trades: SwingTrade[] = []
  for (let i = VOL_DAYS + 1; i < sessions.length; i++) {
    const s = sessions[i]!
    if (m.tradeFrom && s.date < m.tradeFrom) continue
    const p = plan(idea, s, sessions[i - 1]!.close)
    const first = p && s.bars.get(p.at)
    if (!p || !first) continue
    const entry = first.o
    if (p.target !== null && p.sign * (p.target - entry) <= 0) continue
    const stop = p.stopPct === null ? null : entry * (1 - (p.sign * p.stopPct) / 100)
    let exit = s.bars.get(EXIT)!.o
    let left = EXIT
    let reason: SwingTrade['reason'] = 'TIME'
    for (let t = p.at; t < EXIT; t += 5) {
      const b = s.bars.get(t)
      if (!b) continue
      const worst = p.sign > 0 ? b.l : b.h
      const best = p.sign > 0 ? b.h : b.l
      if (stop !== null && p.sign * (worst - stop) <= 0) {
        exit = p.sign * (b.o - stop) < 0 ? b.o : stop
        reason = 'STOP'
      } else if (p.target !== null && p.sign * (best - p.target) >= 0) {
        exit = p.target
        reason = 'TARGET'
      } else continue
      left = t + 5
      break
    }
    trades.push(record(m, s.date, p.sign, p.at, left, entry, exit, reason, volatility(sessions, i)))
  }
  return trades
}
