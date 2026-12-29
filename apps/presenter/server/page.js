import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, httpError, isSecret } from '../../../core/files.js'
import { currentPlace } from '../../../core/output.js'
import { PORT } from '../../../core/http.js'

const MAX_BYTES = 20 * 1024 * 1024
const MAX_MEDIA = 300 * 1024 * 1024
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', csv: 'text/csv', txt: 'text/plain', glb: 'model/gltf-binary', stl: 'model/stl', woff2: 'font/woff2', wasm: 'application/wasm' }
const THEMES = {
  dark: 'color-scheme:dark;--bg:#0d0e11;--panel:#1b1d22;--line:#2b2e35;--text:#f2f2f0;--muted:#a09f98;--accent:#4b8ff0;--good:#34c477;--warn:#e6a817;--bad:#ef6b6b',
  light: 'color-scheme:light;--bg:#ffffff;--panel:#f4f4f2;--line:#dcdbd6;--text:#1c1c1a;--muted:#66655f;--accent:#1f6fe0;--good:#16834b;--warn:#9a6a00;--bad:#c93b3a'
}
const BASE = '*{box-sizing:border-box}body{margin:0;padding:20px;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,sans-serif}button{font:inherit;color:inherit;background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 14px;cursor:pointer}button:hover{border-color:var(--accent)}img,video,svg,canvas{max-width:100%}'
const typeOf = file => TYPES[path.extname(file).slice(1).toLowerCase()]
const escape = text => String(text).replace(/[&<>"]/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[mark]))

export const PAGE_HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': `sandbox allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; connect-src data: blob:; worker-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors http://localhost:${PORT} http://127.0.0.1:${PORT}`
}

async function load(file) {
  const real = await fsp.realpath(currentPlace(path.resolve(expand(file)))).catch(() => null)
  const stat = real && await fsp.stat(real)
  if (!stat?.isFile()) throw httpError(404, `No file ${file}`)
  if (isSecret(real)) throw httpError(403, 'Protected file')
  if (stat.size > MAX_BYTES) throw httpError(413, `${file} is above 20 MB`)
  return fsp.readFile(real)
}

async function addressOf(file) {
  const type = typeOf(file)
  if (!type) throw httpError(400, `This type of file cannot be shown: ${file}`)
  return `data:${type};base64,${(await load(file)).toString('base64')}`
}

export async function mediaAt(file) {
  const type = typeOf(file)
  if (!type || !/^(image|audio|video)\//.test(type)) throw httpError(400, `"media" is a video, sound or picture, not ${file}`)
  const real = await fsp.realpath(currentPlace(path.resolve(expand(file)))).catch(() => null)
  const stat = real && await fsp.stat(real)
  if (!stat?.isFile()) throw httpError(404, `No file ${file}`)
  if (isSecret(real)) throw httpError(403, 'Protected file')
  if (stat.size > MAX_MEDIA) throw httpError(413, `${file} is above ${MAX_MEDIA / 1024 / 1024} MB`)
  return { file: real, type, size: stat.size }
}

export async function build({ html, file, files = {} }) {
  if (Boolean(html) === Boolean(file)) throw httpError(400, 'Give "html" or "file"')
  let page = html
  if (file) page = /\.html?$/i.test(file) ? (await load(file)).toString('utf8') : typeOf(file)?.startsWith('image/') ? `<img alt="" style="display:block;margin:auto" src="${await addressOf(file)}">` : null
  if (page === null) throw httpError(400, '"file" must be .html, .svg or a picture')
  for (const [name, place] of Object.entries(files)) {
    if (!page.includes(`{{${name}}}`)) throw httpError(400, `{{${name}}} is not in the page`)
    const address = await addressOf(String(place))
    page = page.replaceAll(`{{${name}}}`, () => address)
  }
  if (Buffer.byteLength(page) > MAX_BYTES) throw httpError(413, 'The page is above 20 MB')
  return page
}

function bridge(first, version, themes) {
  const listeners = []
  const errors = []
  const post = message => parent.postMessage({ aion: version, ...message }, '*')
  const fail = text => errors.length < 10 && errors.push(text) && post({ error: String(text).slice(0, 500) })
  const aion = {
    data: first,
    on(work) {
      listeners.push(work)
      work(aion.data)
    },
    reply: value => post({ reply: value === undefined ? null : JSON.parse(JSON.stringify(value)) })
  }
  Object.defineProperty(window, 'aion', { value: aion })
  addEventListener('error', event => fail(event.message ? `${event.message} (line ${event.lineno})` : `Could not load ${event.target?.tagName?.toLowerCase() || 'a file'}, everything must be inside the page`), true)
  addEventListener('unhandledrejection', event => fail(event.reason?.message || event.reason))
  addEventListener('securitypolicyviolation', event => fail(`Blocked: ${event.blockedURI || event.violatedDirective}. The page has no network`))
  addEventListener('message', event => {
    if (event.source !== parent) return
    if (Object.hasOwn(themes, event.data?.aionTheme)) document.getElementById('aion-theme').textContent = `:root{${themes[event.data.aionTheme]}}`
    const { aionData, aionMedia } = event.data || {}
    if (!aionData && !aionMedia) return
    if (aionMedia) {
      URL.revokeObjectURL(aion.data[aionMedia.name])
      aion.data = { ...aion.data, [aionMedia.name]: URL.createObjectURL(aionMedia.blob) }
    } else aion.data = { ...aion.data, ...aionData }
    listeners.forEach(work => {
      try {
        work(aion.data)
      } catch (error) {
        fail(error.message)
      }
    })
  })
  addEventListener('load', () => setTimeout(() => post({ ready: true }), 50))
}

const INLINE_SCRIPT = /<script(\s+type=(["']?)(?:text|application)\/javascript\2)?\s*>([\s\S]*?)<\/script\s*>/gi
const withReadableErrors = page => page.replace(INLINE_SCRIPT, (all, type, quote, code) => code.trim() ? `<script src="data:text/javascript;charset=utf-8;base64,${Buffer.from(code).toString('base64')}"></script>` : all)

export function wrap({ title, page: given, data, version }, theme) {
  const page = withReadableErrors(given)
  const values = JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '')
  const head = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title><style id="aion-theme">:root{${THEMES[theme] || THEMES.dark}}</style><style>${BASE}</style><script>(${bridge})(${values},${version},${JSON.stringify(THEMES)})</script>`
  if (!/<(html|head|body)[\s>]/i.test(page)) return `<!doctype html><html lang="en"><head>${head}</head><body>${page}</body></html>`
  const spot = /<head(\s[^>]*)?>/i.exec(page) || /<html(\s[^>]*)?>/i.exec(page)
  if (!spot) return `<!doctype html>${head}${page}`
  const at = spot.index + spot[0].length
  return `${/^\s*<!doctype/i.test(page) ? '' : '<!doctype html>'}${page.slice(0, at)}${head}${page.slice(at)}`
}
