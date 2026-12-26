import crypto from 'node:crypto'
import http from 'node:http'
import { atomicWrite, httpError, readJson } from '../../../core/files.js'

const SIGN_IN = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN = 'https://oauth2.googleapis.com/token'
const REVOKE = 'https://oauth2.googleapis.com/revoke'
const CHANNELS = 'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true'
const UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload'
const SCOPES = [UPLOAD_SCOPE, 'https://www.googleapis.com/auth/youtube.readonly']
const SIGN_IN_MS = 10 * 60 * 1000
const WAIT_MS = 20 * 1000
const EARLY_MS = 60 * 1000
const CLIENT_ID = /^[\w.-]+\.apps\.googleusercontent\.com$/
const random = () => crypto.randomBytes(32).toString('base64url')

export function readClient(text) {
  const bad = httpError(400, 'This is not the client file from Google Cloud')
  let json
  try {
    json = JSON.parse(text)
  } catch {
    throw bad
  }
  if (json?.web) throw httpError(400, 'This client is a web client. Make one of the type Desktop app')
  const { client_id: id, client_secret: secret } = json?.installed || {}
  if (!CLIENT_ID.test(id) || typeof secret !== 'string' || !secret) throw bad
  return { id, secret }
}

const reach = (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(WAIT_MS) }).catch(() => {
  throw httpError(502, 'Google cannot be reached')
})
const sendForm = (url, form) => reach(url, { method: 'POST', body: new URLSearchParams(form) })

const isSame = (given, wanted) => {
  const [a, b] = [given, wanted].map(text => crypto.createHash('sha256').update(String(text)).digest())
  return crypto.timingSafeEqual(a, b)
}

const pageOf = text => `<!doctype html><meta charset="utf-8"><title>AION</title><body style="font:600 22px system-ui;display:grid;place-items:center;height:90vh;color-scheme:light dark">${text}</body>`

export function createAuth({ file, onChange = () => {} }) {
  let signIn = null
  let renewing = null
  let problem = ''

  const read = async () => await readJson(file, null) || {}
  const write = data => atomicWrite(file, JSON.stringify(data, null, 2), { mode: 0o600 })

  async function askToken(client, form) {
    const res = await sendForm(TOKEN, { client_id: client.id, client_secret: client.secret, ...form })
    const body = await res.json().catch(() => ({}))
    if (!res.ok) throw httpError(res.status >= 500 ? 502 : 400, `Google refused the sign in: ${body.error || res.status}`, { reason: body.error })
    return body
  }

  function closeSignIn() {
    if (!signIn) return
    clearTimeout(signIn.timer)
    signIn.server.close()
    signIn.server.closeIdleConnections()
    signIn = null
  }

  async function finish(code, { verifier, address }) {
    const { client } = await read()
    const given = await askToken(client, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: address })
    if (!given.refresh_token || !String(given.scope).split(' ').includes(UPLOAD_SCOPE)) throw httpError(400, 'The permission to upload was not given')
    const res = await reach(CHANNELS, { headers: { authorization: `Bearer ${given.access_token}` } })
    const { items: [channel] = [] } = res.ok ? await res.json() : {}
    if (res.ok && !channel) throw httpError(400, 'This Google account has no YouTube channel')
    await write({ client, refresh: given.refresh_token, access: given.access_token, until: Date.now() + given.expires_in * 1000, channel: channel?.snippet?.title || '' })
  }

  async function onReturn(req, res) {
    const reply = (status, text) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'referrer-policy': 'no-referrer', connection: 'close' }).end(pageOf(text))
    const current = signIn
    const url = new URL(req.url, 'http://127.0.0.1')
    const query = url.searchParams
    if (!current || current.used || url.pathname !== '/' || req.method !== 'GET' || !isSame(query.get('state'), current.state)) return reply(400, 'This sign in is not valid')
    current.used = true
    problem = ''
    try {
      if (query.has('error') || !query.get('code')) throw httpError(400, 'Access was not allowed')
      await finish(query.get('code'), current)
    } catch (error) {
      problem = error.message
    }
    reply(200, problem ? 'Not connected. Go back to AION' : 'Connected. You can close this tab')
    if (signIn === current) closeSignIn()
    onChange()
  }

  async function connect() {
    const { client } = await read()
    if (!client) throw httpError(400, 'Add the client file from Google Cloud first')
    closeSignIn()
    problem = ''
    const server = http.createServer(onReturn)
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const [state, verifier] = [random(), random()]
    const address = `http://127.0.0.1:${server.address().port}`
    signIn = { server, state, verifier, address, used: false, timer: setTimeout(closeSignIn, SIGN_IN_MS).unref() }
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url')
    return { url: `${SIGN_IN}?${new URLSearchParams({ client_id: client.id, redirect_uri: address, response_type: 'code', scope: SCOPES.join(' '), state, code_challenge: challenge, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent' })}` }
  }

  async function renew() {
    const saved = await read()
    if (!saved.refresh) throw httpError(401, 'Sign in to YouTube on the Studio page first')
    try {
      const given = await askToken(saved.client, { grant_type: 'refresh_token', refresh_token: saved.refresh })
      await write({ ...saved, refresh: given.refresh_token || saved.refresh, access: given.access_token, until: Date.now() + given.expires_in * 1000 })
      return given.access_token
    } catch (error) {
      if (error.extra?.reason !== 'invalid_grant') throw error
      await write({ client: saved.client })
      problem = 'The login has ended, sign in again'
      onChange()
      throw httpError(401, problem)
    }
  }

  async function token({ fresh = false } = {}) {
    const { access, until } = await read()
    if (!fresh && access && until - EARLY_MS > Date.now()) return access
    renewing ??= renew().finally(() => (renewing = null))
    return renewing
  }

  async function setClient(text) {
    const client = readClient(text)
    closeSignIn()
    await write({ client })
    problem = ''
    onChange()
  }

  async function disconnect() {
    const { client, refresh } = await read()
    closeSignIn()
    await write(client ? { client } : {})
    problem = ''
    onChange()
    if (refresh) await sendForm(REVOKE, { token: refresh }).catch(() => {})
  }

  async function status() {
    const { client, refresh, channel } = await read()
    return { client: Boolean(client), connected: Boolean(refresh), ...(refresh ? { channel } : {}), ...(problem ? { problem } : {}) }
  }

  return { setClient, connect, disconnect, token, status, stop: closeSignIn }
}
