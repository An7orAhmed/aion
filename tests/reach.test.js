import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import test from 'node:test'
const load = async id => (await import(`../apps/${id}/server/index.js`)).tools
const [engineering, network] = await Promise.all(['engineering', 'network'].map(load))
const { findTools } = await import('../core/tools.js')
const { searchText } = await import('../apps/files/server/textsearch.js')
const calc = (expression, values = {}) => engineering.calc({ expression, values }).value
const solve = (equation, more = {}) => engineering.solve({ equation, values: {}, from: -1e6, to: 1e6, ...more }).answers

test('calc', () => {
  assert.deepEqual(['1 + 2 * 3', '-2^2', '2^3^2', '2^-1', '(1+2)*3', '10/4/5', 'max(1, 5, 3)', '.5e1'].map(item => calc(item)), [7, -4, 512, 0.5, 9, 0.5, 5, 5])
  near(calc('1/(2*pi*4.7k*100n)'), 338.63)
  near(calc('sqrt(L/C)', { L: '10u', C: '1n' }), 100)
  near(calc('sin(rad(30)) + log10(1000) + ln(e)'), 4.5)
  for (const bad of ['1 +', '2 pi', 'process.exit()', 'constructor', 'constructor(1)', '(1', '1/0', 'sqrt(-1)', 'x', '', '('.repeat(5000), 'sqrt()']) assert.throws(() => calc(bad), Error, bad.slice(0, 20))
})
test('solve', () => {
  assert.deepEqual(solve('x^2 = 2'), [-1.414213562, 1.414213562])
  assert.deepEqual(solve('2*x + 1 = 7'), [3])
  assert.deepEqual(solve('(x-3)^2 = 0'), [3])
  assert.deepEqual(solve('1/x = 0'), [])
  assert.deepEqual(solve('x^2 = -1'), [])
  assert.deepEqual(solve('x*(x-1)*(x+1) = 0'), [-1, 0, 1])
  near(solve('5*exp(-t/(R*C)) = 2.5', { values: { R: '10k', C: '1u' } })[0], 0.0069315)
  assert.throws(() => solve('x + y = 1'), /one unknown/)
  assert.throws(() => solve('1 = 1'), /one unknown/)
  assert.throws(() => solve('x + 1'), /=/)
})
test('text search', async () => {
  const root = inHome('code')
  fs.mkdirSync(`${root}/src`, { recursive: true })
  fs.mkdirSync(`${root}/node_modules`)
  fs.writeFileSync(`${root}/src/a.js`, 'let one = 1\nconst Total = a.b(1)\n')
  fs.writeFileSync(`${root}/src/long.js`, `Total ${'x'.repeat(5000)}`)
  fs.writeFileSync(`${root}/node_modules/a.js`, 'Total')
  fs.writeFileSync(`${root}/my-token.txt`, 'Total')
  fs.writeFileSync(`${root}/-e.txt`, 'Total')
  const { results } = await searchText(root, 'total')
  assert.deepEqual(results.map(({ file, line }) => `${file}:${line}`).sort(), ['-e.txt:1', 'src/a.js:2', 'src/long.js:1'])
  assert.ok(results.every(({ text }) => text.length < 250))
  assert.equal((await searchText(root, 'a.b(')).results.length, 1)
  assert.equal((await searchText(root, 'one|const', { pattern: true })).results.length, 2)
  assert.equal((await searchText(root, '--help')).results.length, 0)
  await assert.rejects(searchText(root, '(', { pattern: true }), /pattern/)
})
test('tool search finds the right tool', async () => {
  const wanted = {
    'run DRC on board': 'safety.design', 'undo file change': 'safety.undo', 'test my code': 'safety.check', 'search code': 'files.search', 'read a web page': 'network.read',
    'take website screenshot': 'network.shot', 'solve equation': 'engineering.solve', 'calculate a formula': 'engineering.calc', 'draw a diagram': 'painter', 'design an enclosure': 'enclosure',
    'remind me tomorrow': 'schedule.remind', 'what time is it in Tokyo': 'schedule.time', 'watch my site every hour': 'schedule.tool', 'compress video': 'video.change', 'merge pdf': 'documents.join',
    'write a contract': 'papers.contract', 'transcribe a recording': 'voice.write', 'seo audit': 'audit.site', 'loan payment': 'money.loan', 'track my expenses': 'money.add', 'solar system size': 'building.solar', 'how many bricks': 'building.wall', 'make an invoice': 'papers.bill', 'write a cv': 'papers.cv', 'voice over': 'voice.speak',
    'is my website up': 'network.site', 'phone screenshot': 'devices.screenshot', 'push to github': 'git.push', 'price of a component': 'circuit.shop', 'pdf from markdown': 'documents.write', 'resize image': 'images.change',
    'solve differential equation': 'simulation.motion', 'monte carlo tolerance': 'simulation.chance', 'tune a pid': 'simulation.control', 'design of experiments': 'lab.plan', 'find formula from data': 'lab.law', 'optimize settings': 'lab.next', 'meta analysis': 'lab.pool', 'fft of signal': 'signals.spectrum', 'balance a reaction': 'chemistry.balance', 'molar mass': 'chemistry.mass', 'open dataset': 'sources.datasets', 'read a patent': 'sources.patent', 'run python code': 'science.run', 'research gap': 'research.trend', 'is this paper retracted': 'research.check', 'speed of light': 'sources.constant', 'show visually in a popup window': 'presenter.show', 'show me an animation': 'presenter.show',
    'click a button in another app': 'desktop.press', 'open a website in safari': 'desktop.open', 'fill a form on a website': 'desktop.write'
  }
  for (const [query, id] of Object.entries(wanted)) {
    const ids = (await findTools(query)).slice(0, 3).map(item => item.id)
    assert.ok(ids.includes(id), `${query}: ${ids}`)
  }
  assert.deepEqual(await findTools('what is it in the'), [])
})
test('web page as text and as a picture', async t => {
  const html = '<html><head><title>Shop &amp; Co</title><style>.a{}</style></head><body><nav>Menu</nav><main><h2>Price</h2><p>5 &lt; 6 &#8364;</p><ul><li>One</li></ul><a href="/buy">Buy</a><table><tr><td>A</td><td>B</td></tr></table><script>document.querySelector("h2").textContent = "Drawn"</script></main></body></html>'
  const server = http.createServer((req, res) => {
    if (req.url === '/bin') return res.writeHead(200, { 'content-type': 'application/zip' }).end('x')
    if (req.url === '/gone') return res.writeHead(404, { 'content-type': 'text/html' }).end('no')
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const url = `http://127.0.0.1:${server.address().port}`
  try {
    const page = await network.read({ url, from: 0, size: 5000, render: false })
    assert.equal(page.title, 'Shop & Co')
    for (const part of ['## Price', '5 < 6 €', '- One', `[Buy](${url}/buy)`, 'A | B']) assert.ok(page.text.includes(part), part)
    assert.equal((await network.read({ url: url.slice(7), from: 0, size: 50, render: false })).title, 'Shop & Co')
    assert.doesNotMatch(page.text, /querySelector|\.a\{/)
    await assert.rejects(network.read({ url: `${url}/bin`, from: 0, size: 100, render: false }), /not a text page/)
    await assert.rejects(network.read({ url: `${url}/gone`, from: 0, size: 100, render: false }), /404/)
    await assert.rejects(network.shot({ url: 'file:///etc/passwd', out: inHome('x.png'), width: 800, height: 600 }))
    if (!fs.existsSync('/Applications/Google Chrome.app')) return t.diagnostic('Chrome is missing')
    const [drawn, shot] = await Promise.all([network.read({ url, from: 0, size: 5000, render: true }), network.shot({ url: url.slice(7), out: inHome('page.png'), width: 800, height: 600 })])
    assert.match(drawn.text, /## Drawn/)
    assert.deepEqual([shot.width, shot.height], [800, 600])
    assert.equal(fs.readFileSync(inHome('page.png')).subarray(1, 4).toString(), 'PNG')
  } finally {
    server.closeAllConnections()
    server.close()
  }
})
