import './home.js'
import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import { fetchText } from '../core/web.js'

test('a busy server is asked again, but not for ever', async () => {
  const asked = { soon: 0, never: 0, broken: 0 }
  const server = http.createServer((req, res) => {
    const name = req.url.slice(1)
    asked[name]++
    if (name === 'broken') return res.writeHead(503).end()
    if (name === 'soon' && asked.soon > 1) return res.end('ready')
    res.writeHead(name === 'soon' ? 503 : 429, { 'retry-after': '0.05' }).end('busy')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const at = name => `http://127.0.0.1:${server.address().port}/${name}`
  try {
    assert.equal(await fetchText(at('soon')), 'ready')
    await assert.rejects(fetchText(at('never')), { status: 429 })
    await assert.rejects(fetchText(at('broken')), { status: 502 })
    assert.deepEqual(asked, { soon: 2, never: 3, broken: 1 })
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
