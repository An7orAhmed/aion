import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'

const run = promisify(execFile)
const isMac = process.platform === 'darwin'

test('AION waits for its chats, closes, gets the new build and opens again', { skip: isMac ? false : 'macOS only', timeout: 60000 }, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aion-reinstall-')))
  const native = path.join(root, 'native')
  const installed = path.join(root, 'AION.app')
  const tools = path.join(root, 'tools')
  const notes = path.join(root, 'notes')
  const put = (file, text, mode = 0o755) => {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text, { mode })
  }
  for (const name of ['install.sh', 'reinstall.sh']) put(path.join(native, name), fs.readFileSync(new URL(`../native/${name}`, import.meta.url)))
  put(path.join(native, 'target/release/bundle/macos/AION.app/Contents/MacOS/AION'), 'new')
  const program = path.join(installed, 'Contents/MacOS/AION')
  fs.mkdirSync(path.dirname(program), { recursive: true })
  fs.copyFileSync('/bin/sleep', program)
  await run('/usr/bin/codesign', ['-f', '-s', '-', program])
  for (const name of ['open', 'launchctl']) put(path.join(tools, name), `#!/bin/zsh\necho "${name} $@" >> ${notes}\n`)

  let status = 'running'
  const server = http.createServer((req, res) => res.end(JSON.stringify([{ id: 'a', status }]))).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const app = spawn(program, ['120'])
  t.after(() => {
    app.kill('SIGKILL')
    server.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  const env = { ...process.env, HOME: root, PATH: `${tools}:${process.env.PATH}`, AION_APP: installed, AION_PORT: String(server.address().port), AION_WAIT: '0.2' }
  const script = (...args) => run('/bin/zsh', [path.join(native, 'reinstall.sh'), ...args], { env })
  const plist = path.join(root, 'Library/LaunchAgents/local.aion.reinstall.plist')

  for (const time of ['24:00', '4', '04:00; rm x', '']) await assert.rejects(script('at', time))
  assert.ok(!fs.existsSync(plist))
  await script('at', '08:09')
  const planned = JSON.parse((await run('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plist])).stdout)
  assert.deepEqual(planned.StartCalendarInterval, { Hour: 8, Minute: 9 })
  assert.equal(planned.ProgramArguments.at(-1), 'now')
  assert.ok(!planned.RunAtLoad)

  const done = script('now')
  await new Promise(resolve => setTimeout(resolve, 1200))
  assert.equal(app.exitCode ?? app.signalCode, null)
  assert.notEqual(fs.readFileSync(program, 'latin1'), 'new')
  status = 'done'
  await done
  assert.equal(app.signalCode, 'SIGTERM')
  assert.equal(fs.readFileSync(program, 'utf8'), 'new')
  assert.match(fs.readFileSync(notes, 'utf8'), new RegExp(`open ${installed}\nlaunchctl bootout gui/\\d+/local\\.aion\\.reinstall\n$`))
  assert.ok(!fs.existsSync(plist))
})
