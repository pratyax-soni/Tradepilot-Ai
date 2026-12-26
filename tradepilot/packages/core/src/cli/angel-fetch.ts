/**
 * Downloads 5-minute candles from Angel One SmartAPI into data/<SYMBOL>_5m.csv.
 * Run it through tools/angel-fetch.ps1, which asks for the PIN and TOTP without showing them and
 * passes them to this process only. Read-only: no order is ever sent.
 *
 *   tsx packages/core/src/cli/angel-fetch.ts --symbols RELIANCE,HDFCBANK --months 26 [--out data]
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { auditCandles, mergeCandles, parseCsvCandles } from '../data/candles'
import { AngelError, candlesToCsv, downloadCandles, findNseToken, INSTRUMENT_MASTER_URL, login, logout, totpCode } from '../data/angel'

function arg(name: string, argv: string[]): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : undefined
}

function need(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`${name} is not set. Run tools/angel-fetch.ps1 instead of this file directly.`)
  return v
}

async function master(outDir: string): Promise<{ token: string; symbol: string; name: string; exch_seg: string; instrumenttype: string }[]> {
  const file = join(outDir, 'angel-instruments.json')
  const fresh = existsSync(file) && Date.now() - statSync(file).mtimeMs < 20 * 3600_000
  if (!fresh) {
    console.log('Downloading the Angel One instrument master...')
    const res = await fetch(INSTRUMENT_MASTER_URL)
    if (!res.ok) throw new Error(`Instrument master download failed (HTTP ${res.status})`)
    writeFileSync(file, await res.text())
  }
  return JSON.parse(readFileSync(file, 'utf8'))
}

export async function main(argv: string[]): Promise<number> {
  const symbols = (arg('symbols', argv) ?? 'RELIANCE,HDFCBANK,ICICIBANK').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const months = Number(arg('months', argv) ?? 26)
  const outDir = arg('out', argv) ?? 'data'
  if (!Number.isInteger(months) || months < 1 || months > 120) throw new Error('--months must be 1..120')
  const seed = process.env.ANGEL_TOTP_SEED
  const creds = { apiKey: need('ANGEL_API_KEY'), clientCode: need('ANGEL_CLIENT_CODE'), pin: need('ANGEL_PIN'), totp: seed ? await totpCode(seed, Date.now()) : need('ANGEL_TOTP') }
  mkdirSync(outDir, { recursive: true })
  const today = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10)
  const from = new Date(Date.parse(`${today}T00:00:00Z`))
  from.setUTCMonth(from.getUTCMonth() - months)
  const fromDate = from.toISOString().slice(0, 10)

  // Sign in first: the TOTP lives 30 seconds and the instrument list is a 40 MB download.
  const session = await login(fetch, creds)
  console.log(`Signed in to SmartAPI. Downloading ${fromDate} to ${today}, 5-minute bars.`)
  let failed = 0
  try {
    const rows = await master(outDir)
    for (const sym of symbols) {
      const hit = findNseToken(rows, sym)
      if (!hit) {
        console.log(`${sym}: not found in the instrument master (use the NSE symbol, e.g. RELIANCE)`)
        failed++
        continue
      }
      try {
        const fresh = await downloadCandles(fetch, session, { exchange: 'NSE', symbolToken: hit.token, interval: 'FIVE_MINUTE', fromDate, toDate: today, volumeIsReal: !hit.isIndex }, {
          onChunk: (c) => process.stdout.write(`  ${sym} ${c.from}..${c.to}: ${c.bars} bars\n`),
        })
        const file = join(outDir, `${sym}_5m.csv`)
        // An index is never adjusted for splits, so a short download can safely extend the saved history.
        const candles = hit.isIndex && existsSync(file) ? mergeCandles(parseCsvCandles(readFileSync(file, 'utf8')), fresh) : fresh
        writeFileSync(file, candlesToCsv(candles))
        const a = auditCandles(candles, 75, [])
        console.log(`${sym}: ${a.bars} bars, ${a.sessions} sessions, ${a.firstDate} to ${a.lastDate} (${a.monthsCovered} months), incomplete sessions ${a.incompleteSessions.length} -> ${file}`)
      } catch (e) {
        failed++
        console.log(`${sym}: ${e instanceof AngelError ? e.message : 'download failed'}`)
      }
    }
  } finally {
    await logout(fetch, session)
  }
  return failed ? 1 : 0
}

const invoked = process.argv[1] && /angel-fetch\.ts$/.test(process.argv[1].replace(/\\/g, '/'))
if (invoked) {
  main(process.argv.slice(2)).then(
    (code) => (process.exitCode = code),
    (e) => {
      console.error(e instanceof Error ? e.message : 'failed')
      process.exitCode = 1
    },
  )
}
