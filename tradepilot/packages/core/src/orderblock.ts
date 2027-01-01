/** Order block retest (research/order-block-rules.md, order-block-stocks-rules.md). Paper research only. */
import type { DaySession } from './intraday'
import { INDEX_COST_PCT, optionEstimate, realisedVol, type SwingTrade } from './swing'
import { hhmm } from './time'

const SIDE = 5
const LIFE = 5
const VOL_DAYS = 20
const MIN_ZONE = 0.1
const MAX_ZONE = 1
const REWARD = 2
const OPEN = hhmm('09:15')
const FIRST = hhmm('09:20')
const LAST = hhmm('14:30')
const EXIT = hhmm('15:10')

interface Bar { h: number; l: number; c: number }
interface Zone { sign: number; near: number; stop: number; day: number }
interface Position { sign: number; entry: number; stop: number; target: number; day: number; at: number }

/** Index of the newest swing point, if the bar SIDE bars back has just been confirmed as one. */
function confirmed(bars: readonly Bar[], sign: number): number | null {
  const k = bars.length - 1 - SIDE
  if (k < SIDE) return null
  const top = (b: Bar) => (sign > 0 ? b.h : -b.l)
  for (let j = k - SIDE; j <= k + SIDE; j++) if (j !== k && top(bars[j]!) >= top(bars[k]!)) return null
  return k
}

/** `holdDays` counts the entry session, so 1 means out the same day. */
export function runOrderBlock(sessions: readonly DaySession[], holdDays: number, m: { market: string; lot: number; strikeStep: number; daysLeft?: number }): SwingTrade[] {
  const trades: SwingTrade[] = []
  const bars: Bar[] = []
  const swing = new Map<number, number>()
  let zones: Zone[] = []
  let pos: Position | null = null

  const leave = (p: Position, day: number, at: number, exit: number, reason: SwingTrade['reason']) => {
    const from = sessions[p.day]!.date, to = sessions[day]!.date
    const direction = p.sign > 0 ? 'LONG' : 'SHORT'
    const calendarDays = (Date.parse(to) - Date.parse(from)) / 86_400_000 + (at - p.at) / 375
    const sigma = 1.2 * realisedVol(sessions.slice(p.day - VOL_DAYS - 1, p.day).map((s) => s.close))
    const option = optionEstimate({ direction, entry: p.entry, exit, calendarDays, sigma, lot: m.lot, strikeStep: m.strikeStep, daysLeft: holdDays === 1 ? (m.daysLeft ?? 4) : 30 })
    trades.push({
      market: m.market, direction, entryDate: from, exitDate: to, heldDays: day - p.day, entry: p.entry, exit, reason,
      netPct: (p.sign * (exit - p.entry) * 100) / p.entry - INDEX_COST_PCT, optionPremium: option.premium, optionNet: option.net,
    })
    pos = null
  }

  const closeBar = (b: Bar, day: number) => {
    bars.push(b)
    const n = bars.length - 1
    for (const sign of [1, -1]) {
      const k = confirmed(bars, sign)
      if (k !== null) swing.set(sign, k)
      const s = swing.get(sign)
      if (s === undefined) continue
      if (sign > 0 ? b.c <= bars[s]!.h : b.c >= bars[s]!.l) continue
      swing.delete(sign)
      const block = bars.slice(s, n).reduce((a, x) => (sign > 0 ? x.l < a.l : x.h > a.h) ? x : a)
      const width = ((block.h - block.l) * 100) / b.c
      const near = sign > 0 ? block.h : block.l
      if (width >= MIN_ZONE && width <= MAX_ZONE && sign * (b.c - near) > 0) zones.push({ sign, near, stop: sign > 0 ? block.l : block.h, day })
    }
  }

  sessions.forEach((s, day) => {
    zones = zones.filter((z) => day - z.day < LIFE)
    let part: Bar | null = null
    for (let t = OPEN; t < hhmm('15:30'); t += 5) {
      // The previous 15-minute bar is complete at this moment.
      if ((t - OPEN) % 15 === 0 && part) { closeBar(part, day); part = null }
      const b = s.bars.get(t)
      if (!b) continue
      if (pos && t >= EXIT && day - (pos as Position).day >= holdDays - 1) leave(pos, day, t, b.o, 'TIME')

      const touched = zones.filter((z) => z.sign * ((z.sign > 0 ? b.l : b.h) - z.near) <= 0)
      zones = zones.filter((z) => !touched.includes(z))
      const z = touched.filter((x) => x.sign * (b.o - x.stop) > 0).pop()
      let entered = false
      if (z && !pos && day > VOL_DAYS && t >= FIRST && t <= LAST) {
        const entry = z.sign * (b.o - z.near) < 0 ? b.o : z.near
        pos = { sign: z.sign, entry, stop: z.stop, target: entry + REWARD * (entry - z.stop), day, at: t }
        entered = true
      }
      if (pos) {
        const p: Position = pos
        const worst = p.sign > 0 ? b.l : b.h, best = p.sign > 0 ? b.h : b.l
        if (p.sign * (worst - p.stop) <= 0) leave(p, day, t + 5, !entered && p.sign * (b.o - p.stop) < 0 ? b.o : p.stop, 'STOP')
        else if (!entered && p.sign * (best - p.target) >= 0) leave(p, day, t + 5, p.target, 'TARGET')
      }
      part = part ? { h: Math.max(part.h, b.h), l: Math.min(part.l, b.l), c: b.c } : { h: b.h, l: b.l, c: b.c }
    }
    if (part) closeBar(part, day)
  })
  return trades
}
