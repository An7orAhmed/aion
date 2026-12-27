import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { riskOf } = await import('../apps/control/shared/risk.js')

test('looking around is free, the rest asks', () => {
  const risk = facts => riskOf({ tag: 'button', act: '', label: '', href: '', classes: '', ...facts })
  assert.equal(risk({ tag: 'a', href: '#/settings', label: 'Settings' }), 'free')
  assert.equal(risk({ act: 'pickTheme', label: 'Dark' }), 'free')
  assert.equal(risk({ act: 'ppGitCommit', label: 'Commit' }), 'always')
  assert.equal(risk({ act: 'phoneToggle', label: 'Phone access' }), 'always')
  assert.equal(risk({ act: 'bizSaleDel', classes: 'btn danger', label: 'Delete' }), 'always')
  assert.equal(risk({ label: 'Delete everything', tag: 'a', href: '#/home' }), 'always')
  assert.equal(risk({ act: 'somethingNew', label: 'Something new' }), 'ask')
  assert.equal(risk({ label: 'মুছুন' }), 'ask')
  assert.equal(risk({ tag: 'a', href: 'https://example.com', label: 'Site' }), 'ask')
  assert.equal(risk({ isConfirm: true, label: 'OK' }), 'always')
  assert.equal(risk({ tag: 'select', label: 'Permission' }), 'always')
  assert.equal(risk({ tag: 'textarea', label: 'Note' }), 'free')
})

test('the chat controls the window', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const project = inHome('demo')
  fs.mkdirSync(project)
  fs.writeFileSync(`${project}/package.json`, '{"name":"demo","scripts":{"dev":"echo"}}')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const post = async (path, body) => {
    const res = await fetch(`${aion.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) })
    const out = await res.json()
    if (!res.ok) throw new Error(out.error)
    return out
  }
  const tool = async (name, input = {}) => (await post(`/api/tools/control.${name}`, { input })).result
  const press = async selector => {
    const spot = await until(() => page.run(`const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return b && [b.x + b.width / 2, b.y + b.height / 2]`), selector)
    await page.drag(spot, spot)
  }
  const asks = () => page.run('return Boolean(document.querySelector(".ctl-ask"))')

  await t.test('says when no window is open', () => assert.rejects(tool('look'), /not open/))
  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return document.documentElement.dataset.live === "on"'), 'the connection')
  await t.test('opens a page and changes the theme without a question', async () => {
    const seen = await tool('open', { page: 'settings/appearance' })
    assert.equal(seen.page, 'settings/appearance')
    const { controls } = await tool('look', { find: 'midnight' })
    assert.equal(controls.length, 1)
    await tool('press', { target: controls[0].id })
    assert.equal(await page.run('return document.documentElement.dataset.theme'), 'midnight')
    await tool('press', { target: 'Frost' })
    assert.equal(await page.run('return document.documentElement.dataset.theme'), 'frost')
    await assert.rejects(tool('open', { page: 'nothing' }), /No page/)
    await assert.rejects(tool('press', { target: 'No such button' }), /Nothing/)
  })
  await t.test('a risky press waits for a real click of the user', async () => {
    await tool('open', { page: 'settings/general' })
    await until(() => page.run('return Boolean(document.querySelector("[data-act=bizPageToggle]"))'), 'the switch')
    const isOn = () => page.run('return document.querySelector("[data-act=bizPageToggle]").classList.contains("on")')
    const no = tool('press', { target: 'Business page' })
    const refused = assert.rejects(no, /said no/)
    await until(asks, 'the question')
    await page.run('document.querySelector(".ctl-ask [data-ctl=yes]").click()')
    assert.equal(await isOn(), true)
    assert.equal(await asks(), true)
    assert.ok(!JSON.stringify(await tool('look')).includes('ctl-'))
    if (process.env.SHOT_ASK) fs.writeFileSync(process.env.SHOT_ASK, await page.shot())
    await press('.ctl-ask [data-ctl=no]')
    await refused
    assert.equal(await isOn(), true)
    const yes = tool('press', { target: 'Business page' })
    await until(asks, 'the question')
    await press('.ctl-ask [data-ctl=yes]')
    await yes
    await until(async () => !await isOn(), 'the change')
  })
  await t.test('writes in a field, never sees the approval buttons', async () => {
    await tool('open', { page: 'backups' })
    const field = await until(async () => (await tool('look')).controls.find(({ kind }) => kind === 'text'), 'a field')
    await tool('write', { target: field.id, text: 'hello' })
    assert.equal(await page.run('return [...document.querySelectorAll("#main input")].some(item => item.value === "hello")'), true)
    await post('/api/tools/system.studio-switch', { input: { on: 'yes' } })
    await until(() => page.run('return Boolean(document.querySelector("[data-act=approve]"))'), 'the approval')
    const { controls } = await tool('look')
    assert.ok(!controls.some(({ label }) => /^(Allow|No|Later)$/.test(label)))
    await assert.rejects(tool('press', { target: 'Allow' }), /Nothing/)
    const [{ id }] = await (await fetch(`${aion.url}/api/approvals`)).json()
    await post(`/api/approvals/${id}`, { allow: false })
    await page.run('document.querySelector("#layer [data-act=close]")?.click()')
  })
  await t.test('opens a project', async () => {
    await post('/api/workspace/pin', { path: project })
    await page.go(`${aion.url}/?again#/settings`)
    await until(() => page.run('return document.documentElement.dataset.live === "on"'), 'the connection')
    await tool('open', { project: '~/demo' })
    assert.match((await tool('look', { text: true })).text, /demo/)
    await assert.rejects(tool('open', { project: '~/nothing' }), /No project/)
  })
})

test('Mac page', { skip: NO_BROWSER || (process.platform !== 'darwin' && 'macOS only'), timeout: 60000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/#/mac`)
  await until(() => page.run('return document.querySelectorAll("#main .mac-tweak").length > 10 && Boolean(document.querySelector("#main .mac-display"))'), 'the page')
  assert.equal(await page.run('return document.querySelector("#nav-mac").classList.contains("on")'), true)
  assert.equal(await page.run('return document.documentElement.scrollWidth <= innerWidth'), true)
  if (process.env.SHOT_MAC) {
    fs.writeFileSync(process.env.SHOT_MAC, await page.shot())
    await page.run('scrollTo(0, 99999)')
    fs.writeFileSync(process.env.SHOT_MAC.replace('.png', '2.png'), await page.shot())
  }
  await page.run('document.querySelector("[data-act=macMouse][data-key=reverse]").click()')
  await until(async () => (await (await fetch(`${aion.url}/api/mac`)).json()).mouse.reverse, 'the saved setting')
  await until(() => page.run('return document.querySelector("[data-act=macMouse][data-key=reverse]").classList.contains("on")'), 'the switch')
  await page.run('document.querySelector("[data-act=macMouse][data-key=reverse]").click()')
  await until(async () => !(await (await fetch(`${aion.url}/api/mac`)).json()).mouse.reverse, 'the way back')
})

test('an app for another system is not there', async () => {
  const { fitsSystem } = await import('../core/apps.js')
  assert.deepEqual([fitsSystem({}, 'linux'), fitsSystem({ os: ['darwin'] }, 'linux'), fitsSystem({ os: ['darwin'] }, 'darwin')], [true, false, true])
})
