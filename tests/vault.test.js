import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
const { createKeychain } = await import('../apps/vault/server/keychain.js')
const { createVault } = await import('../apps/vault/server/vault.js')
const { createApi } = await import('../apps/api/server/api.js')
const { createStore } = await import('../core/store.js')

const VALUE = 'sample "quote" \\ বাংলা $HOME value'
const memoryKeychain = () => {
  const items = new Map()
  return { set: async (name, value) => void items.set(name, value), get: async name => items.get(name), remove: async name => items.delete(name) }
}
const vaultOf = (name, typed) => createVault({ store: createStore(inHome(`${name}.json`), []), keychain: memoryKeychain(), ask: async () => typed })

test('real keychain keeps any text', { skip: process.platform !== 'darwin' && 'macOS only' }, async () => {
  const file = inHome('sample.keychain-db')
  execFileSync('security', ['create-keychain', '-p', 'sample', file])
  try {
    const keychain = createKeychain({ file })
    await keychain.set('A_KEY', VALUE)
    assert.equal(await keychain.get('A_KEY'), VALUE)
    await keychain.set('A_KEY', 'sample second')
    assert.equal(await keychain.get('A_KEY'), 'sample second')
    await keychain.remove('A_KEY')
    await assert.rejects(keychain.get('A_KEY'), /not in the keychain/)
  } finally {
    execFileSync('security', ['delete-keychain', file])
  }
})
test('a secret goes only to its hosts and never into the list', async () => {
  const vault = vaultOf('hosts', VALUE)
  const added = await vault.add({ name: 'SHOP_KEY', hosts: ['api.example.com', '*.shop.test'], note: 'Shop' })
  assert.ok(!JSON.stringify([added, await vault.list(), fs.readFileSync(inHome('hosts.json'), 'utf8')]).includes('sample'))
  const get = (host, isEncrypted = true) => vault.secretFor('SHOP_KEY', { host, isEncrypted })
  assert.equal(await get('api.example.com'), VALUE)
  assert.equal(await get('eu.shop.test'), VALUE)
  for (const host of ['example.com', 'api.example.com.evil.test', 'shop.test', 'evilshop.test']) await assert.rejects(get(host), /not for/)
  await assert.rejects(get('api.example.com', false), /encrypted/)
  await assert.rejects(vault.secretFor('OTHER', { host: 'api.example.com', isEncrypted: true }), /vault.add/)
  await assert.rejects(vault.add({ name: 'bad name', hosts: [] }), /capital/)
  await assert.rejects(vault.add({ name: 'A_KEY', hosts: ['*'] }), /host/)
  await assert.rejects(vaultOf('short', 'abc').add({ name: 'A_KEY', hosts: [] }), /short/)
  await assert.rejects(vaultOf('cancel', null).add({ name: 'A_KEY', hosts: [] }), /did not/)
})
test('run hides the value in every form', async () => {
  const vault = vaultOf('run', 'sample-value-123')
  await vault.add({ name: 'A_KEY', hosts: [] })
  const out = await vault.run({ command: 'echo "$A_KEY"; printf %s "$A_KEY" | base64; echo fine; exit 3', secrets: ['A_KEY'], folder: inHome('.') })
  assert.equal(out.code, 3)
  assert.match(out.output, /fine/)
  assert.ok(!out.output.includes('sample-value') && !out.output.includes(Buffer.from('sample-value-123').toString('base64')))
  assert.deepEqual((await vault.list()).map(({ name }) => name), ['A_KEY'])
  await vault.remove({ name: 'A_KEY' })
  assert.deepEqual(await vault.list(), [])
})
test('api calls, checks and secrets', async () => {
  const seen = []
  const server = http.createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization, body })
    if (req.url === '/away') return res.writeHead(302, { location: 'https://evil.test/' }).end()
    if (req.url === '/echo') return res.writeHead(200, { 'content-type': 'text/plain' }).end(`you sent ${req.headers.authorization}`)
    if (req.url === '/items' && req.method === 'POST') return res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({ id: 42, ...JSON.parse(body) }))
    if (req.url === '/items/42') return res.writeHead(200, { 'content-type': 'application/json' }).end('{"id":42,"price":15,"tags":["a","b"]}')
    res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"none"}')
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const vault = vaultOf('api', 'sample-value-123')
  await vault.add({ name: 'A_KEY', hosts: ['127.0.0.1'] })
  await vault.add({ name: 'B_KEY', hosts: ['api.example.com'] })
  const api = createApi({ secretFor: vault.secretFor })
  try {
    const item = await api.get({ url: `${base}/items/42`, headers: {}, pick: 'tags.1' })
    assert.deepEqual([item.status, item.body], [200, 'b'])
    const echo = await api.get({ url: `${base}/echo`, headers: { authorization: 'Bearer [[A_KEY]]' } })
    assert.equal(seen.at(-1).auth, 'Bearer sample-value-123')
    assert.ok(!JSON.stringify(echo).includes('sample-value'))
    const count = seen.length
    await assert.rejects(api.get({ url: `${base}/echo`, headers: { authorization: '[[B_KEY]]' } }), /not for/)
    await assert.rejects(api.get({ url: 'http://[[A_KEY]].evil.test/', headers: {} }), /host/)
    assert.equal(seen.length, count)
    const away = await api.get({ url: `${base}/away`, headers: {} })
    assert.deepEqual([away.status, away.location], [302, 'https://evil.test/'])
    const steps = [
      { name: 'make', method: 'POST', url: '/items', body: { price: 15 }, expect: { status: 201, 'body.id': '>1' }, keep: { id: 'body.id' } },
      { name: 'read', url: '/items/[[id]]', expect: { 'body.price': 15, ms: '<5000' } },
      { name: 'wrong', url: '/items/[[id]]', expect: { 'body.price': 16 } },
      { name: 'lost', url: '/[[nothing]]' }
    ]
    const report = await api.test({ base, steps })
    assert.deepEqual(report.steps.map(({ name, ok }) => [name, ok]), [['make', true], ['read', true], ['wrong', false], ['lost', false]])
    assert.deepEqual([report.result, report.passed, report.failed], ['failed', 2, 2])
    assert.match(report.steps[2].problem, /body\.price is 15, wanted 16/)
    assert.equal((await api.test({ base, steps: [{ url: '/nope' }] })).result, 'failed')
    await assert.rejects(api.test({ base, steps: [] }), /steps/)
  } finally {
    server.close()
  }
})
