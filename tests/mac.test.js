import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
const { createTweaks, TWEAKS } = await import('../apps/mac/server/tweaks.js')
const { createHelper } = await import('../apps/mac/server/helper.js')
const { createDisplays } = await import('../apps/mac/server/displays.js')
const { createStore } = await import('../core/store.js')
const { until } = await import('./browser.js')
const run = promisify(execFile)
const skip = process.platform !== 'darwin' && 'macOS only'
const HELPER = fileURLToPath(new URL('../native/target/release/aion-mac', import.meta.url))
const noHelper = skip || (!fs.existsSync(HELPER) && 'npm run native builds the helper')

test('a tweak goes on and back to what was there before', { skip }, async () => {
  const restarted = []
  const place = domain => inHome(`prefs-${domain}.plist`)
  const tweaks = createTweaks({ store: createStore(inHome('mac-tweaks.json'), {}), place, restart: async name => void restarted.push(name) })
  const read = async (domain, key) => (await run('defaults', ['read', place(domain), key]).catch(() => ({ stdout: 'none' }))).stdout.trim()
  const isOn = async id => (await tweaks.list()).find(item => item.id === id).on
  await run('defaults', ['write', place('com.apple.dock'), 'mru-spaces', '-bool', 'true'])
  assert.equal(await isOn('spaces'), false)
  await tweaks.set({ id: 'spaces', on: true })
  assert.deepEqual([await isOn('spaces'), await read('com.apple.dock', 'mru-spaces'), restarted], [true, '0', ['Dock']])
  await tweaks.set({ id: 'spaces', on: true })
  await tweaks.set({ id: 'spaces', on: false })
  assert.deepEqual([await isOn('spaces'), await read('com.apple.dock', 'mru-spaces')], [false, '1'])
  await tweaks.set({ id: 'repeat', on: true })
  assert.equal(await read('NSGlobalDomain', 'KeyRepeat'), '2')
  await tweaks.set({ id: 'repeat', on: false })
  assert.equal(await read('NSGlobalDomain', 'KeyRepeat'), 'none')
  await run('defaults', ['write', place('com.apple.finder'), 'ShowPathbar', '-bool', 'true'])
  assert.equal(await isOn('pathbar'), true)
  await tweaks.set({ id: 'pathbar', on: false })
  assert.equal(await isOn('pathbar'), false)
  await assert.rejects(tweaks.set({ id: '../x', on: true }), /No tweak/)
  assert.equal(new Set(TWEAKS.map(({ id }) => id)).size, TWEAKS.length)
})
test('a new screen size goes back when nobody keeps it', async () => {
  const calls = []
  const list = [{ id: 1, name: 'A', mode: { id: 10 }, modes: [{ id: 10 }, { id: 20 }] }]
  const displays = createDisplays({ keepMs: 60, call: async (...input) => {
    calls.push(input.join(' '))
    if (input[0] === 'mode') list[0].mode = { id: Number(input[2]) }
    return input[0] === 'displays' ? structuredClone(list) : { ok: true }
  } })
  await displays.set({ id: 1, what: 'mode', value: 20 })
  assert.equal(displays.waiting().id, 1)
  await until(() => list[0].mode.id === 10, 'the old size')
  await displays.set({ id: 1, what: 'mode', value: 20 })
  displays.keep()
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.equal(list[0].mode.id, 20)
  await displays.set({ id: 1, what: 'brightness', value: 40 })
  assert.equal(calls.at(-1), 'set 1 brightness 40')
  await assert.rejects(displays.set({ id: 1, what: 'brightness', value: 400 }), /0 to 100/)
  await assert.rejects(displays.set({ id: 1, what: 'power', value: 1 }), /power/)
  await assert.rejects(displays.set({ id: 9, what: 'mode', value: 20 }), /No display/)
})
test('helper changes only the wheel', { skip: noHelper }, async () => {
  const settings = { reverse: true, reverseSideways: false, smooth: false, lines: 3, sideButtons: false, clickGap: 50 }
  const events = [{ wheel: 1 }, { wheel: -7, side: 2 }, { wheel: 30, trackpad: 1 }, { down: 1, ms: 10 }, { down: 0, ms: 20 }, { down: 1, ms: 40 }, { down: 0, ms: 50 }, { down: 1, ms: 200 }]
  const { stdout } = await run(HELPER, ['try', JSON.stringify(settings), JSON.stringify(events)])
  const [one, fast, trackpad, ...clicks] = JSON.parse(stdout)
  assert.deepEqual([one.wheel, fast.wheel, fast.side], [-3, 3, 3])
  assert.ok(trackpad.wheel > 0)
  assert.deepEqual(clicks, ['passed', 'passed', 'kept', 'kept', 'passed'])
  const ddc = JSON.parse((await run(HELPER, ['ddc'])).stdout)
  assert.deepEqual(ddc.read, [75, 100])
  assert.equal(ddc.bad, true)
})
test('helper stays while needed and stops with its owner', { skip: noHelper }, async () => {
  const helper = createHelper({ find: async () => HELPER })
  await helper.use({ mouse: { reverse: false, reverseSideways: false, smooth: false, lines: 0, sideButtons: false, clickGap: 0 }, dim: {} })
  assert.equal(helper.pid(), null)
  await helper.use({ mouse: { reverse: false, reverseSideways: false, smooth: false, lines: 0, sideButtons: true, clickGap: 0 }, dim: {} })
  await until(() => helper.state() !== null, 'the first answer')
  const pid = helper.pid()
  assert.ok(pid)
  helper.stop()
  await until(() => {
    try {
      process.kill(pid, 0)
      return false
    } catch {
      return true
    }
  }, 'the end')
})
