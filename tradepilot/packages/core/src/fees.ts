import type { LegFeeSchedule, Slippage } from './config'
import { applyRate, roundToRupee, turnover, type Paise } from './money'

export type Side = 'BUY' | 'SELL'

export interface LegCharges {
  turnover: Paise
  brokerage: Paise
  stt: Paise
  exchange: Paise
  sebi: Paise
  stamp: Paise
  gst: Paise
  total: Paise
}

/** Statutory charges for one executed order (one leg). */
export function legCharges(side: Side, pricePaise: Paise, qty: number, fees: LegFeeSchedule): LegCharges {
  const value = turnover(pricePaise, qty)
  if (qty === 0) return { turnover: 0, brokerage: 0, stt: 0, exchange: 0, sebi: 0, stamp: 0, gst: 0, total: 0 }
  const brokerage =
    fees.brokerage.kind === 'FLAT'
      ? fees.brokerage.perOrderPaise
      : Math.min(fees.brokerage.perOrderPaise, applyRate(value, fees.brokerage.pctRate))
  const sttRaw = applyRate(value, side === 'BUY' ? fees.sttBuyRate : fees.sttSellRate)
  const stt = fees.sttRounding === 'RUPEE' ? roundToRupee(sttRaw) : sttRaw
  const exchange = applyRate(value, fees.exchangeRate)
  const sebi = applyRate(value, fees.sebiRate)
  const stamp = side === 'BUY' ? applyRate(value, fees.stampBuyRate) : 0
  const gst = applyRate(brokerage + exchange + sebi, fees.gstRate)
  return { turnover: value, brokerage, stt, exchange, sebi, stamp, gst, total: brokerage + stt + exchange + sebi + stamp + gst }
}

export interface RoundTrip {
  entry: LegCharges
  exit: LegCharges
  total: Paise
}

export function roundTripCharges(
  entrySide: Side,
  entryPaise: Paise,
  exitPaise: Paise,
  qty: number,
  fees: LegFeeSchedule,
): RoundTrip {
  const entry = legCharges(entrySide, entryPaise, qty, fees)
  const exit = legCharges(entrySide === 'BUY' ? 'SELL' : 'BUY', exitPaise, qty, fees)
  return { entry, exit, total: entry.total + exit.total }
}

/**
 * Fill price after slippage: the worse of bps and ticks, moved against the trader and snapped
 * to the tick grid (buys round up, sells round down).
 */
export function slippedFill(side: Side, pricePaise: Paise, slip: Slippage, tickPaise: Paise): Paise {
  if (tickPaise <= 0) throw new Error('tick size must be positive')
  const bps = (pricePaise * slip.bpsPerLeg) / 10_000
  const move = Math.max(bps, slip.ticksPerLeg * tickPaise)
  return side === 'BUY'
    ? Math.ceil((pricePaise + move) / tickPaise) * tickPaise
    : Math.max(tickPaise, Math.floor((pricePaise - move) / tickPaise) * tickPaise)
}
