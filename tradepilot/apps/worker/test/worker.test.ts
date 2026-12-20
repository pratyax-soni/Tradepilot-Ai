import { describe, expect, it } from 'vitest'
import worker from '../src/index'

const req = (path: string, method = 'GET') => new Request(`https://tradepilot.test${path}`, { method })

describe('worker (Phase 1 surface)', () => {
  it('reports health with PAPER_ONLY', async () => {
    const res = await worker.fetch(req('/health'), { EXECUTION_MODE: 'PAPER_ONLY' })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, phase: 1, executionMode: 'PAPER_ONLY' })
  })
  it('refuses to serve if EXECUTION_MODE is anything else', async () => {
    expect((await worker.fetch(req('/health'), { EXECUTION_MODE: 'LIVE' })).status).toBe(500)
  })
  it('serves validated mode configs and is read-only', async () => {
    const a = await worker.fetch(req('/config/A'), { EXECUTION_MODE: 'PAPER_ONLY' })
    expect(((await a.json()) as { executionMode: string }).executionMode).toBe('PAPER_ONLY')
    expect((await worker.fetch(req('/config/A', 'POST'), { EXECUTION_MODE: 'PAPER_ONLY' })).status).toBe(405)
    expect((await worker.fetch(req('/orders'), { EXECUTION_MODE: 'PAPER_ONLY' })).status).toBe(404)
  })
})
