import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { countText, gitBadge, ordersBadge, procsBadge, runsBadge, tasksBadge, uploadsBadge } from '../apps/shell/shared/badges.js'

const NOW = Date.now()
const unread = () => false
const pick = badge => badge && [badge.text, badge.tone]

test('badge rules', async t => {
  await t.test('chats: a question first, then failed, then working', () => {
    const working = { id: 'a', status: 'running' }
    const failed = { id: 'b', status: 'failed', endedAt: NOW }
    const asking = { id: 'c', status: 'running', asks: [{ id: 1 }] }
    assert.deepEqual(pick(runsBadge([working, failed, asking], unread)), ['1', 'ask'])
    assert.deepEqual(pick(runsBadge([working, failed], unread)), ['1', 'bad'])
    assert.deepEqual(pick(runsBadge([working, failed], id => id === 'b')), ['1', 'live'])
    const attention = { id: 'e', status: 'attention', endedAt: NOW }
    assert.deepEqual(pick(runsBadge([working, failed, attention], unread)), ['1', 'bad'])
    assert.deepEqual(pick(runsBadge([working, attention], unread)), ['1', 'ask'])
    assert.deepEqual(pick(runsBadge([working, attention], id => id === 'e')), ['1', 'live'])
    assert.equal(runsBadge([{ ...failed, endedAt: NOW - 25 * 3600000 }, { id: 'd', status: 'done', endedAt: NOW }], unread), null)
  })
  await t.test('commands: only the last try of a command counts as failed', () => {
    const failed = { id: 'a', project: 'p', commandId: 'x', status: 'failed', startedAt: 1, endedAt: NOW }
    assert.deepEqual(pick(procsBadge([failed], unread).failed), ['1', 'bad'])
    const again = { ...failed, id: 'b', status: 'running', startedAt: 2 }
    const { failed: old, running } = procsBadge([failed, again], unread, [{ pid: 1 }, { pid: 2, self: true }])
    assert.equal(old, null)
    assert.deepEqual(pick(running), ['2', 'live'])
  })
  await t.test('git, tasks, orders and uploads', () => {
    assert.deepEqual(pick(gitBadge({ changed: 3, ahead: 1, behind: 0, conflicts: 0 })), ['3', 'live'])
    assert.deepEqual(pick(gitBadge({ changed: 3, conflicts: 2 })), ['2', 'bad'])
    assert.deepEqual(pick(gitBadge({ changed: 0, ahead: 2, behind: 0 })), ['↑2', 'quiet'])
    assert.deepEqual(pick(gitBadge({ changed: 0, ahead: 2, behind: 1 })), ['↓1', 'ask'])
    assert.equal(gitBadge({ changed: 0, ahead: 0, behind: 0 }), null)
    assert.equal(gitBadge(null), null)
    assert.deepEqual(pick(tasksBadge({ done: 1, total: 3 })), ['2', 'quiet'])
    assert.equal(tasksBadge({ done: 3, total: 3 }), null)
    assert.equal(tasksBadge(null), null)
    assert.deepEqual(pick(ordersBadge({ ship: 2, tickets: 1 })), ['3', 'ask'])
    assert.equal(ordersBadge({ ship: 0, tickets: 0 }), null)
    assert.deepEqual(pick(uploadsBadge([{ status: 'sending' }, { status: 'done' }])), ['1', 'live'])
    assert.deepEqual(pick(uploadsBadge([{ status: 'sending' }, { status: 'paused' }])), ['1', 'ask'])
    assert.equal(countText(100), '99+')
  })
})

test('badges in the page', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const write = (name, text, options) => {
    fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
    fs.writeFileSync(inHome(name), text, options)
  }
  const git = (...args) => execFileSync('git', args, { cwd: inHome('Work/garden'), stdio: 'ignore' })
  write('.gitconfig', '[user]\n  name = T\n  email = t@example.com\n')
  write('.aion/business/sales.json', JSON.stringify([{ id: 's1', status: 'new', items: [] }, { id: 's2', status: 'delivered', items: [] }]))
  write('.local/bin/claude', '#!/bin/sh\nread line\nexit 3\n', { mode: 0o755 })
  write('Work/garden/package.json', JSON.stringify({ name: 'garden', scripts: { wait: 'node -e "setInterval(() => {}, 1000)"', broken: 'node -e "process.exit(2)"' } }))
  write('Work/garden/TASKS.md', '# Tasks\n- [x] Buy seeds\n- [ ] Fix the pump\n- [ ] Water\n')
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'First')
  write('Work/garden/pump.js', 'const speed = 1\n')

  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const send = (name, body, method = 'POST') => fetch(`${aion.url}/api/${name}`, { method, headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(res => res.json())
  await send('workspace/pin', { path: inHome('Work/garden') })
  const { projects } = await (await fetch(`${aion.url}/api/workspace`)).json()
  const garden = projects.find(({ name }) => name === 'garden')
  const start = label => send('procs', { project: garden.path, commandId: garden.commands.find(command => command.label.includes(label)).id })

  const badge = selector => page.run(`const el = document.querySelector(${JSON.stringify(`${selector} .count-badge`)}); return el && !el.hidden && el.getClientRects().length ? [el.textContent, el.dataset.tone] : null`)
  const nav = id => badge(`#nav-${id}`)
  const tab = id => badge(`#ppanel .tab[data-tab="${id}"]`)
  const shows = (read, wanted, what) => until(async () => JSON.stringify(await read()) === JSON.stringify(wanted), what)

  await page.go(`${aion.url}/#/home`)
  await t.test('sidebar starts with orders only', async () => {
    await shows(() => nav('business'), ['1', 'ask'], 'the order')
    assert.equal(await nav('home'), null)
    assert.equal(await nav('ai'), null)
  })
  await t.test('project tabs show changes and open tasks', async () => {
    await page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(${JSON.stringify(garden.path)}, 'run')`)
    await shows(() => tab('git'), ['1', 'live'], 'the change')
    await shows(() => tab('tasks'), ['2', 'quiet'], 'the tasks')
    assert.equal(await tab('run'), null)
    assert.equal(await tab('files'), null)
  })
  await t.test('content scrolls with a gap under the tabs', async () => {
    const gap = await page.run('const at = name => document.querySelector(`#ppanel ${name}`).getBoundingClientRect(); return getComputedStyle(document.querySelector("#ppanel .pp-body")).paddingTop === "4px" && at(".pp-body").top - at(".pp-tabs").bottom')
    assert.ok(gap >= 8 && gap <= 14, `${gap}`)
  })
  await t.test('running and failed commands, seen in Logs', async () => {
    const { id } = await start('wait')
    await shows(() => tab('run'), ['1', 'live'], 'the running command')
    await shows(() => nav('home'), ['1', 'live'], 'home')
    await start('broken')
    await shows(() => tab('logs'), ['1', 'bad'], 'the failed command')
    await shows(() => nav('home'), ['1', 'bad'], 'home in red')
    await page.run('document.querySelector("#ppanel .tab[data-tab=logs]").click()')
    await shows(() => tab('logs'), null, 'the seen log')
    await shows(() => nav('home'), ['1', 'live'], 'home after reading')
    await send(`procs/${id}/stop`)
    await shows(() => nav('home'), null, 'home after the stop')
    await shows(() => tab('run'), null, 'the stopped command')
  })
  await t.test('a finished task and a commit lower the count', async () => {
    await page.run('document.querySelector("#ppanel .tab[data-tab=tasks]").click()')
    await until(() => page.run('return Boolean(document.querySelector("#ppanel [data-task][data-done=false]"))'), 'the task list')
    await page.run('document.querySelector("#ppanel [data-task][data-done=false] [data-act=taskMark]").click()')
    await shows(() => tab('tasks'), ['1', 'quiet'], 'one task')
    git('add', '-A')
    git('commit', '-q', '-m', 'Second')
    await page.run('document.querySelector("#ppanel .tab[data-tab=git]").click()')
    await shows(() => tab('git'), null, 'a clean project')
  })
  await t.test('a failed chat, in a closed sidebar too', async () => {
    const [run] = await send('runs', { agent: 'claude', project: garden.path, prompt: 'Hello' })
    await shows(() => tab('ai'), ['1', 'bad'], 'the failed chat')
    await page.run('document.documentElement.dataset.side = "closed"')
    await shows(() => nav('ai'), ['1', 'bad'], 'the closed sidebar')
    await page.run(`const { markRead } = await import('/apps/shell/ui/live.js'); markRead(${JSON.stringify(run.id)})`)
    await shows(() => nav('ai'), null, 'the read chat')
    await shows(() => tab('ai'), null, 'the read chat in the tab')
  })
  await t.test('phone width keeps the badge', async () => {
    await page.resize(390, 800)
    await shows(() => nav('business'), ['1', 'ask'], 'the narrow bar')
  })
})
