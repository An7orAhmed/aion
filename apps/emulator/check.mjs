import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const kind = process.argv[2]
const keepsOn = process.argv.includes('--keep')
if (!['ios', 'android'].includes(kind)) {
  console.error('node apps/emulator/check.mjs ios|android [--keep]')
  process.exit(1)
}

const exec = promisify(execFile)
const realHome = os.homedir()
const env = { ANDROID_AVD_HOME: process.env.ANDROID_AVD_HOME || path.join(realHome, '.android', 'avd'), ANDROID_USER_HOME: path.join(realHome, '.android') }
const { adbPath } = await import('../devices/server/adb.js')
const adbFile = kind === 'android' ? await adbPath() : null
if (adbFile) env.ANDROID_HOME = path.dirname(path.dirname(adbFile))
const token = path.join(realHome, '.emulator_console_auth_token')
const { startAion, startBrowser, until, NO_BROWSER } = await import('../../tests/browser.js')

if (kind === 'android' && fs.existsSync(token)) fs.symlinkSync(token, path.join(process.env.HOME, '.emulator_console_auth_token'))

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shop</title>
<style>body{margin:16px;font:18px sans-serif}input,button{display:block;height:48px;width:90%;margin:12px 0;font-size:18px}#spin{width:20px;height:20px;background:#38f;animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-color-scheme:dark){body{background:#000;color:#fff}}</style>
<h1>Sign in</h1><div id="spin"></div><input id="email" aria-label="Email" type="email" autocomplete="off"><input aria-label="Code" type="password" autocomplete="off">
<button onclick="out.textContent='Welcome '+email.value">Go in</button><p id="out">Nobody here</p><div style="height:1800px"></div><p id="out2">No order</p><button onclick="out2.textContent='Order sent'">Send order</button>`

const site = http.createServer((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(PAGE)).listen(0, '127.0.0.1')
await new Promise(resolve => site.once('listening', resolve))
const { port } = site.address()
const url = `http://${kind === 'ios' ? 'localhost' : '10.0.2.2'}:${port}/`
const aion = await startAion(undefined, env)
const page = NO_BROWSER ? null : await startBrowser()

const call = async (name, input = {}) => {
  const res = await fetch(`${aion.url}/api/tools/emulator.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ input: ['start', 'list'].includes(name) ? input : { target: kind, ...input } }), signal: AbortSignal.timeout(150000) })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out.result
}
let failed = 0
const step = async (title, work) => {
  const begin = Date.now()
  try {
    const note = await work()
    console.log(`ok    ${title}  ${Date.now() - begin} ms${note ? `  ${note}` : ''}`)
  } catch (error) {
    failed++
    console.log(`FAIL  ${title}  ${Date.now() - begin} ms\n${error.message}`)
  }
}
const fileOf = shot => shot.file.replace(/^~/, process.env.HOME)
const settingsApp = kind === 'ios' ? 'com.apple.Preferences' : 'com.android.settings'
const out = path.join(os.tmpdir(), `aion-check-${kind}`)
fs.mkdirSync(out, { recursive: true })

try {
  if (page) {
    await page.go(`${aion.url}/#/home`)
    await until(() => page.run('return document.documentElement.dataset.live === "on"'), 'the connection')
  }
  if (page) await step('one window opens from the icon and shows the start', async () => {
    const icon = `#appcenter [data-act=${kind === 'ios' ? 'emuIos' : 'emuAndroid'}]`
    await until(() => page.run(`return Boolean(document.querySelector('${icon}'))`), 'the icon')
    await page.run(`for (let i = 0; i < 2; i++) document.querySelector('${icon}').click()`)
    const label = await until(() => page.run('const text = document.querySelector("[data-booting]")?.textContent; return text !== "Starting" && text'), 'the first step', 60)
    fs.writeFileSync(path.join(out, 'booting.png'), await page.shot())
    assert.equal(await page.run('return document.querySelectorAll("#win-stage .drawer").length'), 1)
    return label
  })
  await step('starts', async () => {
    for (const end = Date.now() + 600000; Date.now() < end;) {
      const { state, name } = await call('start', { kind })
      if (state === 'ready') return name
      console.log(`      ${state}`)
    }
    throw new Error('It never was ready')
  })
  await step('refuses a second device', () => assert.rejects(call('start', { kind, name: 'Other phone' }), /only one/))
  await step('opens the settings app', async () => {
    const seen = await call('open', { what: settingsApp, fresh: true })
    assert.match(seen, /settings|preferences/i)
    return `${seen.length} characters`
  })
  await step('looks for one thing', async () => assert.match(await call('look', { find: kind === 'ios' ? 'general' : 'display' }), /^e\d+ /m))
  await step('presses by its text', async () => assert.match(await call('press', { what: kind === 'ios' ? 'General' : 'Display' }), /^\+ /m))
  await step('scrolls until something shows up', async () => assert.match(await call('scroll', { find: kind === 'ios' ? 'vpn' : 'screen saver' }), /\S/))
  await step('goes home', async () => assert.match(await call('key', { key: 'home' }), kind === 'ios' ? /home screen/ : /launcher|home/i))
  await step('opens a website', async () => {
    await call('open', { what: url })
    if (kind === 'android') for (let i = 0; i < 4; i++) {
      const seen = await call('look')
      const button = ['Use without an account', 'Accept & continue', 'No thanks', 'Got it'].find(text => seen.includes(text))
      if (/Sign in/.test(seen) && !button) break
      if (button) await call('press', { what: button })
      else await new Promise(resolve => setTimeout(resolve, 1500))
    }
    assert.match(await call('wait', { find: 'nobody here', seconds: 40 }), /Nobody here/)
  })
  await step('writes in a field', async () => assert.match(await call('write', { what: 'Email', text: 'wrong one' }), /wrong one/))
  await step('replaces what was there', async () => {
    const seen = await call('write', { what: 'Email', text: 'a@b.co' })
    assert.match(seen, /a@b\.co/)
    assert.doesNotMatch(seen, /\+.*wrong/)
  })
  if (kind === 'android') await step('writes Bangla in a web page', async () => assert.match(await call('write', { what: 'Email', text: 'আমার' }), /আমার/))
  await step('empties a field', async () => assert.doesNotMatch(await call('write', { what: 'Email' }), /\\+ .*Email = ./))
  await step('writes again', async () => assert.match(await call('write', { what: 'Email', text: 'a@b.co' }), /a@b\.co/))
  await step('hides a password', async () => assert.doesNotMatch(await call('write', { what: 'Code', text: 'hunter2' }), /hunter2/))
  await step('sends the form', async () => {
    await call('press', { what: 'Go in' })
    assert.match(await call('wait', { find: 'welcome' }), /Welcome a@b\.co/)
  })
  await step('runs a whole test in one call', async () => {
    const result = await call('run', { steps: [{ write: 'Email', text: 'x@y.z' }, { press: 'Go in' }, { see: 'Welcome x@y.z' }, { scroll: 'down', find: 'send order' }, { press: 'Send order' }, { see: 'Order sent' }] })
    assert.match(result, /^passed/)
    return result
  })
  await step('takes a small picture', async () => {
    const shot = await call('shot')
    fs.copyFileSync(fileOf(shot), path.join(out, `screen${path.extname(shot.file)}`))
    return `${shot.width}x${shot.height}, ${Math.round(fs.statSync(fileOf(shot)).size / 1024)} KB`
  })
  await step('takes a picture of one part', async () => {
    const shot = await call('shot', { of: 'Send order' })
    fs.copyFileSync(fileOf(shot), path.join(out, `part${path.extname(shot.file)}`))
    assert.ok(shot.height < 250, `${shot.height} high`)
  })
  await step('turns dark and sideways, and back', async () => {
    await call('mode', { theme: 'dark', size: 'landscape' })
    const wide = await call('shot')
    assert.ok(wide.width > wide.height)
    await call('press', { what: 'Email' })
    assert.match(await call('write', { what: 'Email', text: 'side@ways.io' }), /side@ways/)
    fs.copyFileSync(fileOf(wide), path.join(out, `wide${path.extname(wide.file)}`))
    await call('mode', { theme: 'light', size: 'portrait' })
    const tall = await call('shot')
    assert.ok(tall.width < tall.height)
  })
  await step('checks the layout', async () => assert.match(await call('check'), /problems/i))
  await step('reads the errors', async () => {
    const { length } = await call('logs')
    assert.ok(length < 3000, `${length} characters is too much`)
    return `${length} characters`
  })
  await step('names a crash', async () => {
    await call('open', { what: settingsApp, fresh: true })
    if (kind === 'ios') {
      const { targets } = await call('list', { kind })
      const { udid } = Object.values(JSON.parse((await exec('xcrun', ['simctl', 'list', 'devices', 'booted', '-j'])).stdout).devices).flat().find(({ udid }) => targets.some(({ id, isOn }) => isOn && id === `ios-${udid.slice(0, 8)}`))
      const { stdout } = await exec('xcrun', ['simctl', 'spawn', udid, 'launchctl', 'list'])
      process.kill(Number(stdout.split('\n').find(line => line.includes(`UIKitApplication:${settingsApp}[`)).split('\t')[0]), 'SIGTRAP')
    } else {
      const { targets } = await call('list', { kind })
      await exec(adbFile, ['-s', targets.find(({ isOn }) => isOn).id, 'shell', 'am', 'crash', settingsApp])
    }
    return until(async () => (await call('logs')).match(/Crash: .*|FATAL EXCEPTION.*|CrashedByAdb.*/i)?.[0], 'the crash', 40)
  })
  if (page) await step('shows the live window in AION', async () => {
    const seen = await until(() => page.run('const c = document.querySelector(".mirror-drawer canvas"); return c?.width > 100 && `${c.width}x${c.height}`'), 'the live picture', 30)
    fs.writeFileSync(path.join(out, 'window.png'), await page.shot())
    assert.equal(await page.run('return document.querySelectorAll("#win-stage .drawer").length'), 1)
    return seen
  })
  if (!keepsOn) await step('turns off', async () => {
    if (!page) return assert.match(await call('stop'), /is off/)
    await page.run('document.querySelector("#win-stage .emu-off").click()')
    await until(() => page.run('return !document.querySelector("#win-stage .drawer")'), 'the window to close', 60)
    await until(async () => (await call('list', { kind })).targets.every(({ isOn }) => !isOn), 'the device to turn off', 30)
  })
} finally {
  await Promise.all([aion.stop(), page?.stop()])
  site.close()
}
console.log(`${failed ? `${failed} failed` : 'passed'}, pictures in ${out}`)
process.exit(failed ? 1 : 0)
