/**
 * TradePilot online: the NSE Paper Trader dashboard at a fixed Cloudflare address.
 *
 * Everything is behind a passcode (secret PASSCODE). After sign-in a signed cookie (secret SESSION_KEY)
 * keeps the browser signed in for 30 days. The page reads /api/state, which this Worker fetches from the
 * PC through its Cloudflare tunnel (current address in KV "url", written by start-online.ps1) at the
 * read-only route /api/remote-state, with the shared EDGE_KEY.
 *
 * Read-only by design: no route here saves a token, starts the bot, runs a scan or places anything.
 */
const COOKIE = 'npt_s'
const DAYS = 30
const PAGE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; " +
  "base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
const enc = new TextEncoder()

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const path = url.pathname

    if (path === '/app.css' || path === '/login.css') return secure(await env.ASSETS.fetch(new URL(path, url)))
    if (path === '/login' && request.method === 'POST') return login(request, env)
    if (path === '/logout' && request.method === 'POST') return redirect('/login', `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`)

    const signedIn = await validSession(request, env)
    if (!signedIn) {
      if (path.startsWith('/api/')) return json(401, { ok: false, message: 'Sign in again.' })
      if (path === '/login') return loginPage(200, '')
      return redirect('/login')
    }
    if (path === '/login') return redirect('/')
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return json(405, { ok: false, message: 'The online dashboard is read-only. Use the dashboard on your PC for actions.' })
    }
    if (path === '/api/state') return state(env)
    if (path === '/') {
      const page = await env.ASSETS.fetch(new URL('/index.html', url))
      const html = (await page.text()).replace('__CSRF__', 'remote')
      return secure(new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
    }
    if (path === '/app.js') return secure(await env.ASSETS.fetch(new URL(path, url)))
    return json(404, { ok: false, message: 'Not found.' })
  },
}

async function state(env) {
  const origin = await env.ORIGIN.get('url', { cacheTtl: 60 })
  if (!origin || !env.EDGE_KEY) return offline()
  try {
    const response = await fetch(new URL('/api/remote-state', origin), {
      headers: { 'X-NPT-Edge-Key': env.EDGE_KEY, Accept: 'application/json' },
      redirect: 'manual',
    })
    if (!response.ok) return offline()
    return json(200, await response.json())
  } catch {
    return offline()
  }
}

function offline() {
  return json(503, { ok: false, message: 'Your PC is offline.' })
}

// ---------------------------------------------------------------- sign-in

async function login(request, env) {
  if (!env.PASSCODE || !env.SESSION_KEY) return loginPage(503, 'Online sign-in is not set up yet.')
  // Same-site form posts only.
  const origin = request.headers.get('Origin')
  if (origin && origin !== new URL(request.url).origin) return loginPage(403, 'Open this page directly and try again.')
  let given = ''
  try {
    const form = await request.formData()
    given = String(form.get('passcode') || '').trim()
  } catch {
    return loginPage(400, 'Try again.')
  }
  if (!(await sameText(given, env.PASSCODE, env.SESSION_KEY))) return loginPage(401, 'Wrong passcode.')
  const expires = Math.floor(Date.now() / 1000) + DAYS * 86400
  const value = `${expires}.${await sign(String(expires), env.SESSION_KEY)}`
  return redirect('/', `${COOKIE}=${value}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; Secure; SameSite=Strict`)
}

async function validSession(request, env) {
  if (!env.SESSION_KEY) return false
  const cookie = (request.headers.get('Cookie') || '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))
  if (!cookie) return false
  const [expires, sig] = cookie.slice(COOKIE.length + 1).split('.')
  if (!/^\d+$/.test(expires || '') || !sig || Number(expires) < Date.now() / 1000) return false
  return sameText(sig, await sign(expires, env.SESSION_KEY), env.SESSION_KEY)
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
}

async function sign(text, secret) {
  const mac = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode('session:' + text))
  return btoa(String.fromCharCode(...new Uint8Array(mac))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Compares two strings in constant time by comparing their HMACs. */
async function sameText(a, b, secret) {
  const key = await hmacKey(secret)
  const [x, y] = await Promise.all([a, b].map((t) => crypto.subtle.sign('HMAC', key, enc.encode('cmp:' + t))))
  const p = new Uint8Array(x)
  const q = new Uint8Array(y)
  let diff = 0
  for (let i = 0; i < p.length; i++) diff |= p[i] ^ q[i]
  return diff === 0
}

// ---------------------------------------------------------------- responses

function loginPage(status, message) {
  const note = message ? `<p class="error" role="alert">${message}</p>` : ''
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>TradePilot - sign in</title>
<link rel="icon" href="data:,"><link rel="stylesheet" href="/app.css"><link rel="stylesheet" href="/login.css"></head>
<body><main class="login"><form method="post" action="/login">
<h1>TradePilot</h1><p class="muted">NSE paper-trading dashboard. Read-only.</p>${note}
<label for="passcode">Passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" required autofocus>
<button type="submit">Open dashboard</button></form></main></body></html>`
  return secure(new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
}

function redirect(location, cookie) {
  const headers = { Location: location, 'Cache-Control': 'no-store' }
  if (cookie) headers['Set-Cookie'] = cookie
  return new Response(null, { status: 303, headers })
}

function json(status, doc) {
  return secure(new Response(JSON.stringify(doc), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } }))
}

function secure(response) {
  const out = new Response(response.body, response)
  out.headers.set('Cache-Control', 'no-store')
  out.headers.set('Content-Security-Policy', PAGE_CSP)
  out.headers.set('X-Content-Type-Options', 'nosniff')
  out.headers.set('X-Frame-Options', 'DENY')
  out.headers.set('Referrer-Policy', 'no-referrer')
  out.headers.set('Strict-Transport-Security', 'max-age=31536000')
  return out
}
