import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

const SECRET = 'TOP_VALUE=hunter2'
const write = (name, text, options) => {
  fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
  fs.writeFileSync(inHome(name), text, options)
}

test('a project on the phone', { timeout: 90000 }, async t => {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: inHome('Work/garden'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  write('.gitconfig', '[user]\n  name = T\n  email = t@example.com\n')
  write('.local/bin/claude', `#!/bin/sh\nread line\necho '${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'Watered' }] } })}'\necho '${JSON.stringify({ type: 'result', subtype: 'success', is_error: false, session_id: 's-1' })}'\n`, { mode: 0o755 })
  write('Work/garden/package.json', JSON.stringify({ name: 'garden', scripts: { hello: "node -e \"console.log('<b>pump on</b>')\"", wait: 'node -e "setInterval(() => {}, 1000)"' } }))
  write('Work/garden/src/pump.js', 'const speed = "<fast>"\n')
  write('Work/garden/TASKS.md', '# Tasks\n- [x] Buy seeds\n- [ ] Fix the pump\n')
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('commit', '-q', '-m', 'First')
  git('branch', 'dev')
  git('remote', 'add', 'origin', 'https://127.0.0.1:1/none.git')
  write('Work/garden/src/pump.js', 'const speed = "slow"\n')
  write('Work/garden/.env', SECRET)
  fs.symlinkSync(inHome('Work/garden/.env'), inHome('Work/garden/plain.txt'))

  process.env.PHONE_PORT = '0'
  const aion = await startAion()
  t.after(() => aion.stop())
  const pc = (name, body) => fetch(`${aion.url}/api/${name}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(res => res.json())
  await pc('workspace/pin', { path: inHome('Work/garden') })
  const phone = `http://127.0.0.1:${(await pc('phone', { on: true })).url.split(':').pop()}`
  const paired = await fetch(`${phone}/api/pair`, { method: 'POST', headers: { 'x-aion': '1' }, body: JSON.stringify({ code: (await pc('phone/code')).code, name: 'Test' }) })
  const cookie = paired.headers.get('set-cookie').split(';')[0]
  const call = async (place, body, headers = { cookie }) => {
    const res = await fetch(`${phone}/api/${place}`, { method: body ? 'POST' : 'GET', headers: { ...headers, 'x-aion': '1' }, body: body && JSON.stringify(body) })
    return { status: res.status, ...await res.json() }
  }
  const id = encodeURIComponent('~/Work/garden')

  await t.test('needs pairing and a known project', async () => {
    for (const place of [`projects/${id}`, `projects/${id}/git`, `projects/${id}/files`, 'procs/p1']) assert.equal((await call(place, null, {})).status, 401, place)
    for (const other of ['~', '~/.ssh', '/etc', '~/Work']) for (const step of ['', '/git', '/files', '/tasks']) assert.equal((await call(`projects/${encodeURIComponent(other)}${step}`)).status, 404, other + step)
    assert.equal((await call('projects/%E0%A4%A')).status, 400)
  })
  await t.test('runs only known commands, shows the log and stops', async () => {
    const { commands } = await call(`projects/${id}`)
    const find = name => commands.find(({ label }) => label.includes(name)).id
    assert.equal((await call(`projects/${id}/run`, { command: 'rm -rf /' })).status, 404)
    const { id: hello } = await call(`projects/${id}/run`, { command: find('hello') })
    await until(async () => (await call(`procs/${hello}`)).status === 200 && (await call(`procs/${hello}`)).state === 'done', 'the command')
    assert.match((await call(`procs/${hello}`)).log, /pump on/)
    const { id: wait } = await call(`projects/${id}/run`, { command: find('wait') })
    assert.equal((await call(`projects/${id}`)).procs.find(proc => proc.id === wait).state, 'running')
    await call(`procs/${wait}/stop`, {})
    await until(async () => (await call(`procs/${wait}`)).state === 'stopped', 'the stop')
  })
  await t.test('secret files stay on the computer', async () => {
    const { entries } = await call(`projects/${id}/files`)
    assert.equal(entries.find(({ name }) => name === '.env').secret, true)
    for (const file of ['.env', 'plain.txt']) {
      const answer = await call(`projects/${id}/file?path=${file}`)
      assert.equal(answer.status, 403, file)
      assert.ok(!JSON.stringify(answer).includes('hunter2'))
    }
    assert.equal((await call(`projects/${id}/diff?path=.env`)).status, 403)
    assert.equal((await call(`projects/${id}/file?path=../../.gitconfig`)).status, 400)
    assert.match((await call(`projects/${id}/file?path=src/pump.js`)).content, /slow/)
  })
  await t.test('git: only safe actions, no secret in a commit, sign in does not unpair', async () => {
    assert.match((await call(`projects/${id}/diff?path=src/pump.js`)).diff, /\+const speed = "slow"/)
    for (const action of ['discard-all', 'discard', 'delete-branch', 'init', 'remote-url', 'stash', 'constructor']) assert.equal((await call(`projects/${id}/git`, { action })).status, 403, action)
    const refused = await call(`projects/${id}/git`, { action: 'commit', message: 'All' })
    assert.equal(refused.status, 409)
    assert.match(refused.error, /\.env/)
    write('Work/garden/.gitignore', '.env\nplain.txt\n')
    assert.equal((await call(`projects/${id}/git`, { action: 'commit', message: 'Slow pump' })).status, 200)
    assert.equal(git('log', '-1', '--format=%s').trim(), 'Slow pump')
    assert.ok(!git('ls-files').includes('.env'))
    const push = await call(`projects/${id}/git`, { action: 'push' })
    assert.ok(push.status >= 400 && push.status !== 401, String(push.status))
    assert.equal((await call(`projects/${id}/git`, { action: 'checkout', branch: 'dev' })).status, 200)
    assert.equal((await call(`projects/${id}/git`)).branch, 'dev')
    await call(`projects/${id}/git`, { action: 'checkout', branch: 'main' })
  })
  await t.test('a task is ticked in the file', async () => {
    const { items } = await call(`projects/${id}/tasks`)
    const { file, line } = items.find(({ text }) => text === 'Fix the pump')
    assert.equal((await call(`projects/${id}/task`, { file, line, done: true })).status, 200)
    assert.match(fs.readFileSync(inHome('Work/garden/TASKS.md'), 'utf8'), /- \[x\] Fix the pump/)
    await call(`projects/${id}/task`, { file, line, done: false })
  })

  await t.test('the page in Chrome', { skip: !fs.existsSync(CHROME) && 'Chrome is missing' }, async t => {
    write('Work/garden/src/pump.js', 'const speed = "<fast>"\n')
    const page = await startBrowser()
    t.after(() => page.stop())
    await page.resize(360, 740)
    const text = selector => page.run(`return document.querySelector(${JSON.stringify(selector)})?.textContent || ''`)
    const click = async selector => {
      await until(() => page.run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`), selector)
      await page.run(`document.querySelector(${JSON.stringify(selector)}).click()`)
    }
    const shot = async name => process.env.SHOTS && fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.shot())
    const fits = async name => {
      await shot(name)
      assert.equal(await page.run('return document.documentElement.scrollWidth <= 360'), true, `${name} is too wide`)
      const small = await page.run('return [...document.querySelectorAll("#view button, #view select")].filter(el => el.offsetHeight && (el.offsetHeight < 40 || el.offsetWidth < 40)).map(el => el.outerHTML.slice(0, 90))')
      assert.deepEqual(small, [], `${name} has small buttons`)
    }
    await page.run(`location.href = '${phone}/#${(await pc('phone/code')).code}'`)
    await until(() => page.run('return document.querySelector("#code")?.value'), 'the code')
    await page.run('document.querySelector(".join").requestSubmit()')
    await click('nav [data-tab=projects]')
    await click('[data-project$=garden]')

    await until(async () => /garden/.test(await text('header')), 'the project')
    await fits('chat')
    await click('[data-part=run]')
    await until(async () => /hello/.test(await text('#part')), 'the commands')
    await fits('run')
    await page.run('[...document.querySelectorAll("[data-run]")].find(el => el.dataset.run.includes("hello")).click()')
    await until(async () => (await text('#part')).includes('<b>pump on</b>'), 'the log')
    await fits('log')
    await click('[data-back]')
    await click('[data-part=git]')
    await until(async () => /pump\.js/.test(await text('#part')), 'the changes')
    await page.run('const box = document.querySelector("#dock textarea"); box.value = "Keep this"; box.dispatchEvent(new Event("input", { bubbles: true }))')
    await fits('git')
    await click('[data-diff]')
    await until(async () => (await text('#part')).includes('+const speed = "<fast>"'), 'the diff')
    await fits('diff')
    await click('[data-back]')
    await until(() => page.run('return document.querySelector("#dock textarea")?.value === "Keep this"'), 'the kept message')
    await click('[data-commit]')
    await until(async () => /Nothing to commit/.test(await text('#part')), 'the commit')
    assert.equal(git('log', '-1', '--format=%s').trim(), 'Keep this')
    await click('[data-part=files]')
    await click('[data-dir=src]')
    await click('[data-file="src/pump.js"]')
    await until(async () => (await text('#part')).includes('"<fast>"'), 'the file')
    await fits('file')
    await click('[data-back]')
    await fits('files')
    await click('[data-part=tasks]')
    await until(async () => /Fix the pump/.test(await text('#part')), 'the tasks')
    await fits('tasks')
    assert.equal(await page.run('return document.querySelector("progress").position'), 0.5)
    await click('[data-ask-task]')
    await until(() => page.run('return document.querySelector(".composer textarea")?.value.includes("Fix the pump")'), 'the task as message')
    await page.run('document.querySelector(".composer").requestSubmit()')
    await until(async () => /Watered/.test(await text('#thread')), 'the answer')
    await click('[data-back]')
    await until(async () => /garden/.test(await text('header')) && /Fix the pump/.test(await text('#part')), 'the way back to the project')
    await click('[data-back]')
    await until(() => page.run('return Boolean(document.querySelector("#find"))'), 'the project list')
  })
})
