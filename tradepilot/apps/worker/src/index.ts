/**
 * TradePilot V2.1 Worker — Phase 1 surface only: health and the validated mode configs.
 * No broker routes, no order routes, no Telegram, no WebSockets (Phases 2-4).
 */
import { assertPaperOnly, computeMetrics, EXECUTION_MODE, MODE_A, MODE_B, type ModeConfig } from '@tradepilot/core'

export interface Env {
  /** Must be "PAPER_ONLY"; anything else stops every request. */
  EXECUTION_MODE: string
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })
}

function publicMode(m: ModeConfig) {
  return { id: m.id, name: m.name, executionMode: m.executionMode, segment: m.segment, sizing: m.sizing, risk: m.risk, strategy: m.strategy, trail: m.trail, slippage: m.slippage, fees: m.fees }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      assertPaperOnly(env.EXECUTION_MODE)
    } catch {
      return json(500, { ok: false, error: 'EXECUTION_MODE must be PAPER_ONLY. Refusing to serve.' })
    }
    if (request.method !== 'GET') return json(405, { ok: false, error: 'Read-only in Phase 1.' })
    const path = new URL(request.url).pathname
    if (path === '/health') return json(200, { ok: true, phase: 1, executionMode: EXECUTION_MODE })
    if (path === '/config/A') return json(200, publicMode(MODE_A))
    if (path === '/config/B') return json(200, publicMode(MODE_B))
    if (path === '/metrics/empty') return json(200, computeMetrics([], MODE_B.risk.capitalPaise))
    return json(404, { ok: false, error: 'Not found.' })
  },
}
