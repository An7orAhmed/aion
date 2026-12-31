import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import test from 'node:test'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { shortLog } = await import('../apps/emulator/server/index.js')
const { androidItems, lastCrash, parseTree, webView } = await import('../apps/emulator/server/android.js')
const { bestModel, crashLines, iosItems, turnedTo } = await import('../apps/emulator/server/ios.js')
const { layoutProblems } = await import('../apps/emulator/server/layout.js')
const { Screen, lineOf } = await import('../apps/emulator/server/screen.js')
const { findBrowser } = await import('../core/browser.js')
const { androidSteps, iosSteps, kindsOn } = await import('../apps/emulator/server/setup.js')
const { isPhone } = await import('../core/http.js')
const { isOwnPage, webAddress, webSize } = await import('../apps/emulator/server/web.js')

const node = (attributes, inner = '') => `<node ${Object.entries({ text: '', 'resource-id': '', class: 'android.view.View', 'content-desc': '', checkable: false, checked: false, clickable: false, enabled: true, focused: false, password: false, selected: false, bounds: '[0,0][1080,2340]', ...attributes }).map(([key, value]) => `${key}="${value}"`).join(' ')}>${inner}</node>`

test('an Android screen becomes short lines', () => {
  const xml = `<hierarchy rotation="0">${node({}, [
    node({ text: 'Shop &amp; more', class: 'android.widget.TextView', bounds: '[0,100][500,200]' }),
    node({ clickable: true, bounds: '[0,300][1080,500]' }, node({ text: 'Open cart', class: 'android.widget.TextView', bounds: '[20,320][400,400]' })),
    node({ class: 'android.widget.EditText', clickable: true, password: true, text: '••••', 'resource-id': 'com.shop:id/pin', bounds: '[0,600][1080,700]' }),
    node({ class: 'android.widget.Switch', checkable: true, checked: true, 'content-desc': 'Dark', bounds: '[900,800][1080,900]' })
  ].join(''))}</hierarchy>`
  const items = androidItems(parseTree(xml), 2.75)
  assert.deepEqual(items.map(lineOf), ['text Shop & more', 'button Open cart', 'field [pin] = ••••', 'switch Dark (on)'])
  assert.deepEqual(items[1].box, [0, 109, 393, 73])
})

test('an iPhone screen becomes short lines', () => {
  const box = [0, 0, 100, 40]
  const { items, keyboard } = iosItems({ t: 2, f: [0, 0, 402, 874], c: [
    { t: 21, f: box, c: [{ t: 9, f: box, l: 'Back' }, { t: 48, f: box, l: 'Settings' }] },
    { t: 75, f: box, c: [{ t: 48, f: box, l: 'Wi-Fi' }, { t: 48, f: box, l: 'Home' }] },
    { t: 75, f: box, c: [{ t: 48, f: box, l: 'Airplane' }, { t: 40, f: box, l: 'Airplane', v: '1' }] },
    { t: 49, f: box, i: 'email', h: 'Email', v: 'Email' },
    { t: 22, f: box, c: [{ t: 9, f: box, l: 'Search', on: true }] },
    { t: 19, f: [0, 540, 402, 334], c: [{ t: 20, f: box, l: 'q' }] }
  ] })
  assert.deepEqual(items.map(lineOf), ['button Back', 'text Settings', 'row Wi-Fi, Home', 'text Airplane', 'switch Airplane (on)', 'field "Email"', 'tab Search (on)'])
  assert.equal(keyboard, 540)
})

test('an iPhone crash and a turned screen', () => {
  const report = [{ bundleID: 'com.shop.app' }, { exception: { type: 'EXC_BREAKPOINT', signal: 'SIGTRAP' }, asi: { 'libswiftCore.dylib': ['Fatal error: no cart'] }, faultingThread: 0, threads: [{ frames: [{ symbol: 'Cart.open()', imageIndex: 0, sourceFile: 'Cart.swift', sourceLine: 12 }] }], usedImages: [{ name: 'Shop' }] }].map(part => JSON.stringify(part)).join('\n')
  assert.deepEqual(crashLines(report), { app: 'com.shop.app', lines: ['Crash: EXC_BREAKPOINT, SIGTRAP', 'Fatal error: no cart', '  at Cart.open() in Shop Cart.swift:12'] })
  assert.deepEqual(turnedTo({ width: 402, height: 874 }, [0, 0, 874, 402]), { width: 874, height: 402 })
  assert.deepEqual(turnedTo({ width: 874, height: 402 }, [0, 0, 402, 874]), { width: 402, height: 874 })
})

test('picks the newest iPhone the installed iOS can run', () => {
  const type = name => ({ name, identifier: name.replace(/ /g, '-') })
  const ios = (version, names, isAvailable = true) => ({ identifier: `sim.iOS-${version.replace('.', '-')}`, version, isAvailable, supportedDeviceTypes: names.map(type) })
  const runtimes = [ios('27.0', ['iPhone 18 Pro', 'iPhone 16', 'iPhone 17', 'iPad mini']), ios('27.1', ['iPhone Duo']), ios('28.0', ['iPhone 19'], false)]
  assert.equal(bestModel(runtimes).name, 'iPhone 17')
  assert.equal(bestModel(runtimes.slice(1)).name, 'iPhone Duo')
  assert.equal(bestModel([]), null)
})

test('web addresses, and AION stays closed', () => {
  assert.equal(webAddress('localhost:3000/a'), 'http://localhost:3000/a')
  assert.equal(webAddress('example.com'), 'https://example.com/')
  for (const own of ['localhost:9999', 'http://127.0.0.1:9999/#/home', 'http://[::1]:9999']) assert.throws(() => webAddress(own), /closed here/)
  for (const bad of ['file:///etc/passwd', 'javascript://x', 'ftp://a.b']) assert.throws(() => webAddress(bad), /web address/)
  assert.equal(isOwnPage('http://localhost:3000'), false)
  assert.deepEqual(webSize('360x740'), [360, 740])
  assert.throws(() => webSize('9x9'), /size/)
})

test('layout rules name the fault', () => {
  const part = (id, box, more) => ({ id, kind: 'button', label: id, box, ...more })
  const problems = layoutProblems({ size: { width: 400, height: 800 }, items: [part('e1', [0, 0, 100, 50]), part('e2', [50, 10, 100, 50]), part('e3', [0, 200, 20, 20]), part('e4', [380, 300, 90, 50], { label: '' }), part('e5', [0, 400, 200, 60])] }, 44)
  assert.equal(problems.length, 4)
  for (const [i, words] of [/too small/, /no name/, /cut off/, /overlaps e2/].entries()) assert.match(problems[i], words)
})

test('a slow or vague answer is an error, not a guess', async () => {
  const items = ['Delete', 'Delete'].map((label, i) => ({ kind: 'button', label, box: [0, i * 50, 100, 40] }))
  const taps = []
  const screen = new Screen({ look: async () => ({ place: 'app', size: { width: 400, height: 800 }, items }), tap: async spot => taps.push(spot) })
  await assert.rejects(screen.press({ what: 'Delete' }), /2 things fit/)
  await assert.rejects(screen.press({ what: 'Save' }), /not on the screen/)
  assert.equal(taps.length, 0)
  assert.equal(await screen.press({ what: 'e2' }), 'Nothing changed on the screen')
  assert.deepEqual(taps, [{ x: 50, y: 70, how: 'press' }])
})

test('says when something is there but out of view', async () => {
  const screen = new Screen({ look: async () => ({ place: 'app', size: { width: 400, height: 800 }, items: [{ kind: 'text', label: 'Order sent', box: [0, 900, 100, 40] }] }) })
  await assert.rejects(screen.wait({ find: 'order sent', seconds: 0 }), /out of view/)
  await assert.rejects(screen.wait({ find: 'refund', seconds: 0 }), /not there/)
})

test('typing goes to the right field, or is tried again', async () => {
  const seen = { place: 'app', size: { width: 400, height: 800 }, items: [{ kind: 'field', label: 'Code', box: [0, 100, 100, 40] }] }
  let tries = 0
  const taps = []
  const screen = new Screen({ look: async () => seen, tap: async spot => taps.push(spot), write: async () => { if (!tries++) throw new Error('The cursor is in another field') } })
  await screen.write({ what: 'Code', text: 'a' })
  assert.deepEqual([tries, taps.length], [2, 2])
})

test('a button behind the keyboard is pressed after closing it', async () => {
  let isOpen = true
  const taps = []
  const button = (label, y) => ({ kind: 'button', label, box: [0, y, 100, 40] })
  const screen = new Screen({ look: async () => ({ place: 'app', size: { width: 400, height: 800 }, keyboard: isOpen ? 500 : null, items: [button('Send', 600), ...(isOpen ? [button('Done', 460)] : [])] }), scroll: async () => {}, tap: async ({ y }) => { taps.push(y); isOpen = false } })
  await screen.press({ what: 'Send' })
  assert.deepEqual(taps, [480, 620])
})

test('a log says a repeated line once', () => {
  assert.equal(shortLog(['E/a(12): no cart 1', 'E/b(12): slow', 'E/a(12): no cart 2']), 'E/b(12): slow\nE/a(12): no cart 2 (2 times)')
})

test('shows the last Android crash from its first line', () => {
  const crash = name => [`E/AndroidRuntime(1): FATAL EXCEPTION: ${name}`, ...Array.from({ length: 40 }, (_, i) => `E/AndroidRuntime(1): at line${i}`)]
  const lines = lastCrash([...crash('old'), ...crash('new')])
  assert.match(lines[0], /new$/)
  assert.equal(lines.length, 12)
  assert.deepEqual(lastCrash(['E/x: slow']), [])
})

test('finds the page inside an Android app', () => {
  const root = parseTree(node({}, node({ class: 'android.webkit.WebView', bounds: '[0,300][1080,2000]' }) + node({ class: 'android.webkit.WebView', bounds: '[0,0][0,0]' })))
  assert.equal(webView(root).bounds, '[0,300][1080,2000]')
  assert.equal(webView(parseTree(node({}))), undefined)
})

test('AION is closed for test phones', () => {
  const phone = agent => isPhone({ headers: { 'user-agent': agent } })
  assert.deepEqual(['Mozilla/5.0 (iPhone; CPU iPhone OS 27_0)', 'Mozilla/5.0 (Linux; Android 11)', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', undefined].map(phone), [true, true, false, false])
})

test('uses the newest page drawer, not the old one of the installed app', async () => {
  const [old, fresh] = ['old-render', 'new-render'].map(inHome)
  for (const [file, age] of [[old, 1000], [fresh, 2000]]) {
    fs.writeFileSync(file, '', { mode: 0o755 })
    fs.utimesSync(file, age, age)
  }
  assert.equal(await findBrowser([old, inHome('missing'), fresh]), fresh)
  await assert.rejects(findBrowser([inHome('missing')]), /drawer|Mac/)
})

test('setup names what is missing, and iPhone is only for a Mac', () => {
  const missing = steps => steps.filter(({ isDone }) => !isDone).map(({ title }) => title)
  assert.deepEqual([kindsOn(true), kindsOn(false)], [['android', 'ios', 'web'], ['android', 'web']])
  assert.deepEqual(missing(androidSteps({})), ['Android Studio', 'Android Emulator', 'Command-line Tools', 'Android image'])
  const noImage = androidSteps({ hasEmulator: true, hasMaker: true, installer: '"/sdk/sdkmanager"' })
  assert.deepEqual(missing(noImage), ['Android image'])
  assert.match(noImage[3].cmd, /^"\/sdk\/sdkmanager" "system-images;android-\d+;google_apis;[\w-]+"$/)
  assert.deepEqual(missing(androidSteps({ hasEmulator: true, hasDevice: true, hasImage: true })), [])
  assert.deepEqual(missing(iosSteps({ app: '', isSetUp: false, hasIos: false })), ['Xcode', 'Xcode setup', 'iOS simulator'])
  assert.match(iosSteps({ app: '/Applications/Xcode.app', isSetUp: false })[1].cmd, /xcode-select -s "\/Applications\/Xcode.app/)
  assert.deepEqual(missing(iosSteps({ app: '/Applications/Xcode.app', isSetUp: true, hasIos: false })), ['iOS simulator'])
})

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><title>Shop</title>
<style>body{margin:0;font:16px sans-serif}button{height:44px}#wide{width:700px;height:10px}@media(min-width:800px){#wide{width:10px}}@media(prefers-color-scheme:dark){body{background:#000;color:#fff}}</style>
<h1>Sign in</h1><form><label>Email <input id="email" type="email"></label><input type="password" placeholder="Password">
<select aria-label="Country"><option>Bangladesh<option>Japan</select><label><input type="checkbox">Remember me</label><button>Sign in</button></form>
<p id="out"></p><button id="tiny" style="width:12px;height:12px;padding:0" aria-label="Tiny"></button><div id="wide"></div>
<div style="position:relative;height:60px"><button>Hidden</button><div style="position:absolute;inset:0;background:#ccc">Cover</div></div>
<div style="height:2000px"></div><a href="/next" target="_blank">Next page</a>
<script>const f=document.forms[0];f.onsubmit=e=>{e.preventDefault();setTimeout(()=>{out.textContent='Welcome '+email.value+' '+f.querySelector('select').value+' '+f.querySelector('[type=checkbox]').checked},400);console.error('broken cart')};fetch('/missing')</script>`

test('a web page is tested through the tools', { skip: NO_BROWSER, timeout: 120000 }, async t => {
  const site = http.createServer((req, res) => {
    if (req.url === '/to-aion') return res.writeHead(302, { location: aion.url }).end()
    res.writeHead(['/', '/next'].includes(req.url) ? 200 : 404, { 'content-type': 'text/html' }).end(req.url === '/' ? PAGE : `<title>Next</title><h1>${req.url === '/next' ? 'Second page' : 'Not here'}</h1>`)
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => site.once('listening', resolve))
  const [aion, page] = await Promise.all([startAion(undefined, { ANDROID_HOME: '', ANDROID_SDK_ROOT: '' }), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop(), site.close()]))
  const url = `http://127.0.0.1:${site.address().port}/`
  const tool = async (name, input = {}) => {
    const res = await fetch(`${aion.url}/api/tools/emulator.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ input }) })
    const out = await res.json()
    if (!res.ok) throw new Error(out.error)
    return out.result
  }
  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return document.documentElement.dataset.live === "on"'), 'the connection')

  await t.test('a missing Android opens the guide, not a phone', async step => {
    if ((await (await fetch(`${aion.url}/api/emulator/setup?kind=android`)).json()).isReady) return step.skip('Android is installed for everyone here')
    await until(() => page.run('return Boolean(document.querySelector("#appcenter [data-act=emuAndroid]"))'), 'the icon')
    await page.run('for (let i = 0; i < 2; i++) document.querySelector("#appcenter [data-act=emuAndroid]").click()')
    await until(() => page.run('return document.querySelectorAll(".emu-guide .emu-step").length === 4'), 'the guide')
    if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}.guide.png`, await page.shot())
    await page.run('document.querySelector("[data-act=emuCheck]").click()')
    await until(() => page.run('return !document.querySelector("[data-act=emuCheck]").disabled'), 'the second check')
    assert.deepEqual(await page.run('return [document.querySelectorAll(".emu-guide").length, document.querySelectorAll(".mirror-drawer").length]'), [1, 0])
    await page.run('document.querySelector(".emu-guide [data-act=close]").click()')
  })
  const head = '#win-stage .emu-web .drawer-head'
  await t.test('the icon opens one window with address and device in the title bar', async () => {
    await until(() => page.run('return Boolean(document.querySelector("#appcenter [data-act=emuWeb]"))'), 'the icon')
    await page.run('for (let i = 0; i < 2; i++) document.querySelector("#appcenter [data-act=emuWeb]").click()')
    await until(() => page.run('return document.querySelector("#win-stage .mirror-drawer canvas")?.width > 300 && document.querySelector("#win-stage .mirror-cover").hidden'), 'the empty page')
    assert.deepEqual(await page.run(`return [document.querySelectorAll('#win-stage .drawer').length, document.querySelectorAll('${head} [name=url]').length, document.querySelectorAll('${head} .emu-sizes button').length]`), [1, 1, 3])
    assert.deepEqual(await page.run(`const bar = document.querySelector('${head}'); return [bar.scrollWidth <= bar.clientWidth, bar.querySelector('input').clientWidth > 150]`), [true, true])
    await page.run(`const form = document.querySelector('${head} form'); form.url.value = '${url}'; form.requestSubmit()`)
    await until(() => page.run(`return localStorage['aion.emulator.url'] === '${url}'`), 'the address')
    await page.run(`document.querySelector('${head} [data-value=tablet]').click()`)
    await until(() => page.run(`return document.querySelector('${head} [data-value=tablet]').getAttribute('aria-pressed') === 'true'`), 'the tablet')
    if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}.tablet.png`, await page.shot())
  })
  await t.test('starting again uses the same page', async () => {
    const target = await tool('start', { kind: 'web', url, size: 'phone' })
    assert.deepEqual([target.id, target.state, target.size], ['web', 'ready', { width: 390, height: 844 }])
    await until(() => page.run('return document.querySelector("#win-stage .mirror-drawer canvas")?.width > 300'), 'the live picture')
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
  })
  await t.test('starts at the same moment share one page', async () => {
    const all = await Promise.all([1, 2, 3].map(() => tool('start', { kind: 'web', window: false })))
    assert.deepEqual(all.map(({ id, address }) => [id, address]), Array(3).fill(['web', url]))
    assert.equal(await page.run('return document.querySelectorAll("#win-stage .mirror-drawer").length'), 1)
  })
  await t.test('reads it as short text', async () => {
    const seen = await tool('look')
    for (const line of [/heading Sign in/, /field Email/, /field "Password"/, /choice Country = Bangladesh/, /switch Remember me/, /button Sign in/, /out of view/]) assert.match(seen, line)
    assert.ok(seen.length < 700, `${seen.length} characters`)
    assert.match(await tool('look', { find: 'password' }), /^\S+ "Shop"\n.*\ne\d+ field "Password"$/)
  })
  await t.test('fills the form and sees the answer', async () => {
    await tool('write', { what: 'Email', text: 'wrong' })
    assert.match(await tool('write', { what: 'Email', text: 'a@b.co' }), /field Email = a@b\.co/)
    const secret = await tool('write', { what: 'Password', text: 'hunter2' })
    assert.ok(!secret.includes('hunter2'))
    await tool('write', { what: 'Country', text: 'Japan' })
    assert.match(await tool('press', { what: 'Remember me' }), /Remember me \(on\)/)
    await tool('press', { what: 'Sign in' }).catch(error => assert.fail(error))
    assert.match(await tool('wait', { find: 'welcome' }), /Welcome a@b\.co Japan true/)
  })
  await t.test('says when a user cannot press it', () => assert.rejects(tool('press', { what: 'Hidden' }), /Cover.*lies on top/))
  await t.test('finds layout problems and page errors', async () => {
    const found = await tool('check')
    for (const line of [/scrolls sideways: div#wide/, /Tiny.*12x\d+, too small/]) assert.match(found, line)
    const errors = await tool('logs')
    for (const line of [/404 .*missing/, /console: broken cart/]) assert.match(errors, line)
    await tool('mode', { size: 'desktop', theme: 'dark' })
    assert.doesNotMatch(await tool('check'), /sideways/)
  })
  await t.test('takes a small picture, also of one part', async () => {
    const whole = await tool('shot')
    assert.deepEqual([whole.width, whole.height], [1280, 800])
    const part = await tool('shot', { of: 'Sign in' })
    assert.ok(part.width < 400 && part.height < 200)
    for (const { file } of [whole, part]) assert.ok(fs.statSync(file.replace('~', process.env.HOME)).size > 100)
  })
  await t.test('runs a whole test in one call', async () => {
    const file = inHome('ui-tests.json')
    fs.writeFileSync(file, JSON.stringify([{ mode: { size: 'phone' } }, { open: url }, { write: 'Email', text: 'x@y.z', enter: true }, { see: 'Welcome x@y.z' }, { scroll: 'down', find: 'next page' }, { press: 'Next page' }, { see: 'Second page' }, { key: 'back' }, { see: 'next page' }]))
    assert.match(await tool('run', { file }), /^passed, 9 steps/)
    assert.match(await tool('run', { steps: [{ press: 'Sign in' }, { see: 'Nothing like it', seconds: 1 }] }), /^failed at step 2 of 2[\s\S]*The screen now/)
    await assert.rejects(tool('run', { steps: [{ jump: 1 }] }), /Step 1 needs/)
  })
  await t.test('never opens AION itself, also after a redirect', async () => {
    await assert.rejects(tool('open', { what: aion.url }), /closed here/)
    await assert.rejects(tool('open', { what: `${url}to-aion` }), /closed here/)
    await tool('open', { what: url })
  })
  await t.test('the user works in the same page', async () => {
    await until(() => page.run('return document.querySelector("#win-stage [name=url]")?.value.startsWith("http://127")'), 'the address')
    await page.run(`const f = document.querySelector('#win-stage [data-e=address]'); f.url.value = '${url}next'; f.requestSubmit()`)
    assert.match(await tool('wait', { find: 'second page' }), /Second page/)
  })
  await t.test('stops and closes the window', async () => {
    await page.run(`document.querySelector('${head} .emu-off').click()`)
    await until(() => page.run('return !document.querySelector("#win-stage .mirror-drawer")'), 'the window to close')
    await assert.rejects(tool('look', { target: 'web' }), /not running/)
  })
})
