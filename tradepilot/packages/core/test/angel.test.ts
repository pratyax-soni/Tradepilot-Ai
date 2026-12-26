import { describe, expect, it } from 'vitest'
import { AngelError, candlesToCsv, chunkDates, downloadCandles, findNseToken, login, parseCsvCandles, totpCode, type Fetch } from '../src'

const creds = { apiKey: 'test-api-key', clientCode: 'A123456', pin: '1234', totp: '123456' }

function fakeFetch(handler: (url: string, body: Record<string, string>, headers: Record<string, string>) => unknown, status = 200) {
  const calls: { url: string; body: Record<string, string>; headers: Record<string, string> }[] = []
  const f: Fetch = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    const headers = init?.headers as Record<string, string>
    calls.push({ url, body, headers })
    return new Response(JSON.stringify(handler(url, body, headers)), { status })
  }
  return { f, calls }
}

describe('SmartAPI client (mocked, no network)', () => {
  it('logs in with client code, PIN and TOTP and the API key header only', async () => {
    const { f, calls } = fakeFetch(() => ({ status: true, message: 'SUCCESS', errorcode: '', data: { jwtToken: 'jwt-token-value' } }))
    const s = await login(f, creds)
    expect(s.jwt).toBe('jwt-token-value')
    expect(calls[0]!.url).toMatch(/loginByPassword$/)
    expect(calls[0]!.body).toEqual({ clientcode: 'A123456', password: '1234', totp: '123456' })
    expect(calls[0]!.headers['X-PrivateKey']).toBe('test-api-key')
    expect(calls[0]!.headers.Authorization).toBeUndefined()
  })
  it('makes TOTP codes that match RFC 6238', async () => {
    const seed = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' // the RFC's published test key
    expect(await totpCode(seed, 59_000)).toBe('287082')
    expect(await totpCode(seed.toLowerCase(), 1_111_111_109_000)).toBe('081804')
    expect(await totpCode(seed, 20_000_000_000_000)).toBe('353130')
    const err = await totpCode('NOT-A-KEY-1890', 0).catch((e) => e)
    expect(err).toBeInstanceOf(AngelError)
    expect(err.message).not.toContain('1890')
  })
  it('reports login failures without echoing secrets', async () => {
    const { f } = fakeFetch(() => ({ success: false, message: 'Invalid totp', errorCode: 'AB1050', data: '' }))
    const err = await login(f, creds).catch((e) => e)
    expect(err).toBeInstanceOf(AngelError)
    expect(err.message).toContain('Invalid totp')
    for (const secret of ['test-api-key', '1234', '123456']) expect(err.message).not.toContain(secret)
    await expect(login(f, { ...creds, totp: '12a456' })).rejects.toThrow(/6-digit/)
  })
  it('splits a long range into <=90-day windows with no gaps or overlaps', () => {
    const w = chunkDates('2024-11-01', '2026-12-20', 90)
    expect(w[0]!.from).toBe('2024-11-01')
    expect(w[w.length - 1]!.to).toBe('2026-12-20')
    for (let k = 1; k < w.length; k++) expect(Date.parse(w[k]!.from) - Date.parse(w[k - 1]!.to)).toBe(86_400_000)
    for (const x of w) expect((Date.parse(x.to) - Date.parse(x.from)) / 86_400_000).toBeLessThan(90)
  })
  it('downloads every window, retries rate limits, de-duplicates and writes a CSV the backtest reads', async () => {
    let n = 0
    const { f, calls } = fakeFetch((_url, body) => {
      n++
      if (n === 2) return { status: false, message: 'Access denied because of exceeding access rate', errorcode: 'AB1004', data: null }
      const day = body.fromdate!.slice(0, 10)
      return { status: true, message: 'SUCCESS', errorcode: '', data: [[`${day}T09:15:00+05:30`, 100, 101, 99, 100.5, 1000], [`${day}T09:15:00+05:30`, 100, 101, 99, 100.5, 1000]] }
    })
    const session = { apiKey: 'k', clientCode: 'A1', jwt: 'jwt' }
    const candles = await downloadCandles(f, session, { exchange: 'NSE', symbolToken: '2885', interval: 'FIVE_MINUTE', fromDate: '2026-01-01', toDate: '2026-06-30', volumeIsReal: true }, { sleep: async () => {}, gapMs: 0 })
    expect(calls.length).toBe(4) // 3 windows + 1 retry
    expect(calls[0]!.headers.Authorization).toBe('Bearer jwt')
    expect(calls[0]!.body).toMatchObject({ exchange: 'NSE', symboltoken: '2885', interval: 'FIVE_MINUTE', fromdate: '2026-01-01 09:15' })
    expect(candles).toHaveLength(3)
    const back = parseCsvCandles(candlesToCsv(candles))
    expect(back).toEqual(candles)
  })
  it('finds equity and index tokens in the instrument master', () => {
    const master = [
      { token: '2885', symbol: 'RELIANCE-EQ', name: 'RELIANCE', exch_seg: 'NSE', instrumenttype: '' },
      { token: '99926000', symbol: 'Nifty 50', name: 'NIFTY', exch_seg: 'NSE', instrumenttype: 'AMXIDX' },
    ]
    expect(findNseToken(master, 'reliance')).toEqual({ token: '2885', isIndex: false })
    expect(findNseToken(master, 'NIFTY')).toEqual({ token: '99926000', isIndex: true })
    expect(findNseToken(master, 'XYZ')).toBeNull()
  })
})
