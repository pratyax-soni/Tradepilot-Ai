import { z } from 'zod'

/**
 * Live trading is not part of this build. The type has exactly one value, the schema accepts
 * exactly one value, and assertPaperOnly() throws on anything else, so "LIVE" cannot be
 * configured, compiled in, or loaded at runtime (SPEC §10 rule 4).
 */
export const EXECUTION_MODE = 'PAPER_ONLY' as const
export type ExecutionMode = typeof EXECUTION_MODE
export const ExecutionModeSchema = z.literal(EXECUTION_MODE)

export function assertPaperOnly(value: unknown): ExecutionMode {
  if (value !== EXECUTION_MODE) throw new Error(`EXECUTION_MODE must be "PAPER_ONLY"; live execution is disabled.`)
  return EXECUTION_MODE
}

const paise = z.number().int().nonnegative()
/** Integer rate in units of 1e-8 (see money.ts). */
const rate = z.number().int().nonnegative()
const clock = z.string().regex(/^\d{2}:\d{2}$/)

export const LegFeeSchema = z.object({
  brokerage: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('FLAT'), perOrderPaise: paise }),
    z.object({ kind: z.literal('MIN_FLAT_PCT'), perOrderPaise: paise, pctRate: rate }),
  ]),
  sttBuyRate: rate,
  sttSellRate: rate,
  /** Contract notes round STT to the rupee. */
  sttRounding: z.enum(['RUPEE', 'PAISE']),
  exchangeRate: rate,
  sebiRate: rate,
  stampBuyRate: rate,
  gstRate: rate,
})
export type LegFeeSchedule = z.infer<typeof LegFeeSchema>

export const FeeScheduleSchema = z.object({
  /** When these rates were last checked. Rates change by budget/circular: keep them in config. */
  asOf: z.string(),
  source: z.string(),
  options: LegFeeSchema,
  equityIntraday: LegFeeSchema,
})
export type FeeSchedule = z.infer<typeof FeeScheduleSchema>

export const SlippageSchema = z.object({
  bpsPerLeg: z.number().nonnegative(),
  ticksPerLeg: z.number().int().nonnegative(),
})
export type Slippage = z.infer<typeof SlippageSchema>

export const StrategySchema = z.object({
  windows: z.array(z.object({ from: clock, to: clock })).min(1),
  orbFrom: clock,
  orbTo: clock,
  orbMinWidthPct: z.number().positive(),
  orbMaxWidthPct: z.number().positive(),
  adxPeriod: z.number().int().min(2),
  adxMin: z.number().nonnegative(),
  atrPeriod: z.number().int().min(2),
  volumePeriod: z.number().int().min(2),
  volumeMultiple: z.number().positive(),
  antiChaseAtrMultiple: z.number().positive(),
  vixBand: z.object({ min: z.number(), max: z.number(), required: z.boolean() }),
  allowShort: z.boolean(),
  /** Equity initial stop = this x ATR(5m). Options use the premium rule in risk.ts. */
  stopAtrMultiple: z.number().positive(),
  squareOff: clock,
})
export type StrategyConfig = z.infer<typeof StrategySchema>

export const TrailSchema = z.object({
  breakevenAtR: z.number().positive(),
  lockAtR: z.number().positive(),
  lockR: z.number().nonnegative(),
  trailAtrMultiple: z.number().positive(),
  givebackPct: z.number().min(0).max(100),
})
export type TrailConfig = z.infer<typeof TrailSchema>

export const RiskSchema = z.object({
  capitalPaise: paise,
  baseRiskPct: z.number().positive(),
  throttledRiskPct: z.number().positive(),
  throttleDrawdownPct: z.number().positive(),
  throttleAfterLosses: z.number().int().positive(),
  restoreBelowDrawdownPct: z.number().nonnegative(),
  restoreAfterWins: z.number().int().positive(),
  maxDailyLossPct: z.number().positive(),
  pauseAfterLosses: z.number().int().positive(),
  haltDrawdownPct: z.number().positive(),
  maxTradesPerDay: z.number().int().positive(),
  maxOpenPositions: z.literal(1),
  /** Buying power as a multiple of available balance. 1 = no leverage. */
  marginMultiple: z.number().positive(),
})
export type RiskConfig = z.infer<typeof RiskSchema>

export const ModeSchema = z.object({
  id: z.enum(['A', 'B']),
  name: z.string(),
  executionMode: ExecutionModeSchema,
  segment: z.enum(['OPTIONS', 'EQ_INTRADAY']),
  /** Mode A: whole lots only; Mode B: exact shares. */
  sizing: z.enum(['LOTS', 'SHARES']),
  allowOptionSelling: z.literal(false),
  allowZeroDte: z.boolean(),
  risk: RiskSchema,
  strategy: StrategySchema,
  trail: TrailSchema,
  slippage: SlippageSchema,
  fees: FeeScheduleSchema,
})
export type ModeConfig = z.infer<typeof ModeSchema>

/**
 * Indian charges as published for 2026 (verify before relying on them; all are config).
 * Options: STT 0.15% on sell premium from 1 Apr 2026; NSE txn 0.03553%; stamp 0.003% buy.
 * Equity intraday: STT 0.025% sell; NSE txn 0.00297%; stamp 0.003% buy.
 * SEBI ₹10 per crore; GST 18% on brokerage + exchange + SEBI.
 */
export const DEFAULT_FEES: FeeSchedule = {
  asOf: '2026-11-21',
  source: 'NSE/SEBI circulars and Finance Act 2026 as summarised by discount-broker charge pages; re-check each budget',
  options: {
    brokerage: { kind: 'FLAT', perOrderPaise: 2_000 },
    sttBuyRate: 0,
    sttSellRate: 150_000,
    sttRounding: 'RUPEE',
    exchangeRate: 35_530,
    sebiRate: 100,
    stampBuyRate: 3_000,
    gstRate: 18_000_000,
  },
  equityIntraday: {
    brokerage: { kind: 'MIN_FLAT_PCT', perOrderPaise: 2_000, pctRate: 30_000 },
    sttBuyRate: 0,
    sttSellRate: 25_000,
    sttRounding: 'RUPEE',
    exchangeRate: 2_970,
    sebiRate: 100,
    stampBuyRate: 3_000,
    gstRate: 18_000_000,
  },
}

const BASE_STRATEGY: StrategyConfig = {
  windows: [
    { from: '09:35', to: '12:00' },
    { from: '13:15', to: '14:15' },
  ],
  orbFrom: '09:15',
  orbTo: '09:30',
  orbMinWidthPct: 0.25,
  orbMaxWidthPct: 1.35,
  adxPeriod: 14,
  adxMin: 18,
  atrPeriod: 14,
  volumePeriod: 20,
  volumeMultiple: 1.5,
  antiChaseAtrMultiple: 2,
  vixBand: { min: 10, max: 26, required: true },
  allowShort: true,
  stopAtrMultiple: 1.5,
  squareOff: '15:10',
}

const BASE_TRAIL: TrailConfig = { breakevenAtR: 1, lockAtR: 1.5, lockR: 0.75, trailAtrMultiple: 1.5, givebackPct: 40 }

export const MODE_A: ModeConfig = ModeSchema.parse({
  id: 'A',
  name: 'Index options buying (NIFTY weekly CE/PE)',
  executionMode: EXECUTION_MODE,
  segment: 'OPTIONS',
  sizing: 'LOTS',
  allowOptionSelling: false,
  allowZeroDte: false,
  risk: {
    capitalPaise: 10_000_000,
    baseRiskPct: 1.5,
    throttledRiskPct: 0.75,
    throttleDrawdownPct: 4,
    throttleAfterLosses: 2,
    restoreBelowDrawdownPct: 2,
    restoreAfterWins: 2,
    maxDailyLossPct: 3,
    pauseAfterLosses: 3,
    haltDrawdownPct: 8,
    maxTradesPerDay: 2,
    maxOpenPositions: 1,
    marginMultiple: 1,
  },
  strategy: BASE_STRATEGY,
  trail: BASE_TRAIL,
  slippage: { bpsPerLeg: 10, ticksPerLeg: 1 },
  fees: DEFAULT_FEES,
})

export const MODE_B: ModeConfig = ModeSchema.parse({
  id: 'B',
  name: 'Small-capital equity intraday (liquid NIFTY 50 stocks)',
  executionMode: EXECUTION_MODE,
  segment: 'EQ_INTRADAY',
  sizing: 'SHARES',
  allowOptionSelling: false,
  allowZeroDte: false,
  risk: {
    capitalPaise: 1_000_000,
    baseRiskPct: 2,
    throttledRiskPct: 1,
    throttleDrawdownPct: 4,
    throttleAfterLosses: 2,
    restoreBelowDrawdownPct: 2,
    restoreAfterWins: 2,
    maxDailyLossPct: 5,
    pauseAfterLosses: 3,
    haltDrawdownPct: 8,
    maxTradesPerDay: 2,
    maxOpenPositions: 1,
    marginMultiple: 1,
  },
  strategy: { ...BASE_STRATEGY, vixBand: { min: 10, max: 26, required: false } },
  trail: BASE_TRAIL,
  slippage: { bpsPerLeg: 3, ticksPerLeg: 1 },
  fees: DEFAULT_FEES,
})

export function getMode(id: 'A' | 'B'): ModeConfig {
  return id === 'A' ? MODE_A : MODE_B
}

/** Validates a user-supplied mode (e.g. from D1 app_settings). Throws on anything but PAPER_ONLY. */
export function parseMode(input: unknown): ModeConfig {
  const mode = ModeSchema.parse(input)
  assertPaperOnly(mode.executionMode)
  return mode
}
