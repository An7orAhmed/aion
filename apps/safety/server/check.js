import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'
import { tools as security } from '../../security/server/index.js'
import { runCommand } from './command.js'
import { design, isDesign } from './design.js'

const TOTAL_SECONDS = 250
const AT_ONCE = 2
const MAX_DESIGNS = 12
const MAX_DEPTH = 4
const SCRIPTS = ['test', 'typecheck', 'type-check', 'check', 'lint']
const EMPTY_TEST = /no test specified/
const SKIP = /^(\.|node_modules$|vendor$|build$|dist$|Pods$|versions$)/
const LOCKS = { 'pnpm-lock.yaml': 'pnpm', 'yarn.lock': 'yarn', 'bun.lock': 'bun', 'bun.lockb': 'bun' }
const NO_TESTS = { pytest: 5 }

async function filesIn(root, at = '', depth = 0) {
  const entries = await fsp.readdir(path.join(root, at), { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.filter(entry => !SKIP.test(entry.name)).map(entry => {
    const name = path.join(at, entry.name)
    if (entry.isDirectory()) return depth < MAX_DEPTH ? filesIn(root, name, depth + 1) : []
    return entry.isFile() ? [name] : []
  }))
  return nested.flat()
}

async function commandsOf(root, files) {
  const has = name => fs.existsSync(path.join(root, name))
  const found = []
  const add = (name, bin, args, proves = false) => found.push({ name, bin, args, proves })
  if (has('package.json')) {
    const { scripts = {}, workspaces } = JSON.parse(await fsp.readFile(path.join(root, 'package.json'), 'utf8'))
    const manager = LOCKS[Object.keys(LOCKS).find(has)] || 'npm'
    for (const name of SCRIPTS) if (scripts[name] && !EMPTY_TEST.test(scripts[name])) add(name, manager, ['run', name], name === 'test')
    const compiler = path.join(root, 'node_modules', '.bin', 'tsc')
    if (has('tsconfig.json') && !workspaces && !scripts.typecheck && !scripts['type-check'] && fs.existsSync(compiler)) add('types', compiler, ['--noEmit', '-p', '.'])
  }
  const nodeTests = files.filter(file => /^tests?\/.*\.test\.m?js$/.test(file))
  if (nodeTests.length && !found.some(({ proves }) => proves) && !['vitest', 'jest'].some(name => has(`node_modules/${name}`))) add('node tests', process.execPath, ['--test', ...nodeTests], true)
  if (files.some(file => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(file))) {
    const python = ['.venv/bin/python', 'venv/bin/python'].map(name => path.join(root, name)).find(fs.existsSync)
    add('pytest', python || 'python3', ['-m', 'pytest', '-q'], true)
  }
  if (has('Cargo.toml')) add('cargo test', 'cargo', ['test', '--quiet'], true)
  if (has('go.mod')) add('go test', 'go', ['test', './...'], true)
  if (has('pubspec.yaml')) {
    const bin = /^\s+sdk:\s*flutter/m.test(await fsp.readFile(path.join(root, 'pubspec.yaml'), 'utf8')) ? 'flutter' : 'dart'
    add('analyze', bin, ['analyze'])
    if (has('test')) add('tests', bin, ['test'], true)
  }
  if (has('platformio.ini')) add('firmware build', await which('pio') || expand('~/.platformio/penv/bin/pio'), ['run'])
  return found
}

async function runOne({ name, bin, args, proves }, root, until) {
  const seconds = Math.floor((until - Date.now()) / 1000)
  if (seconds < 1) return { name, state: 'not checked', detail: 'No time left' }
  const out = await runCommand(bin, args, { cwd: root, seconds })
  const tail = out.text.split('\n').slice(-25).join('\n')
  const skipped = out.missing ? `${path.basename(bin)} is not installed` : out.isLate ? `Stopped after ${out.seconds} s` : /No module named pytest/.test(out.text) ? 'pytest is not installed' : out.code === NO_TESTS[name] ? 'No tests found' : null
  if (skipped) return { name, state: 'not checked', detail: skipped }
  return out.code === 0 ? { name, state: 'passed', seconds: out.seconds, proves } : { name, state: 'failed', seconds: out.seconds, detail: tail || `Exit code ${out.code}` }
}

async function secretsOf(root) {
  const { found, scope } = await security.secrets({ folder: root })
  if (!found.length) return { name: 'secrets', state: 'passed' }
  const detail = found.slice(0, 15).map(({ file, line, kind }) => `${file}${line ? `:${line}` : ''} ${kind}`).join('\n')
  return { name: 'secrets', state: scope.startsWith('Files Git') ? 'failed' : 'not checked', detail: scope.startsWith('Files Git') ? detail : `No git repo, nothing can leak by a push yet:\n${detail}` }
}

async function designOf(root, file, until) {
  const seconds = Math.floor((until - Date.now()) / 1000)
  if (seconds < 1) return { name: file, state: 'not checked', detail: 'No time left' }
  const { result, report, why } = await design({ file: path.join(root, file) }, seconds)
  return { name: file, state: result, ...(result === 'passed' ? { proves: true } : { detail: why || report.slice(0, 15).join('\n') }) }
}

async function inTurns(jobs) {
  const out = []
  let next = 0
  const work = async () => {
    while (next < jobs.length) {
      const at = next++
      out[at] = await jobs[at]()
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, work))
  return out
}

export async function check({ project }) {
  if (!(await fsp.stat(project).catch(() => null))?.isDirectory()) throw new Error('"project" is not a folder')
  const until = Date.now() + TOTAL_SECONDS * 1000
  const files = await filesIn(project)
  const designs = files.filter(isDesign)
  let problem
  const commands = await commandsOf(project, files).catch(error => {
    problem = { name: 'project files', state: 'failed', detail: error.message }
    return []
  })
  const results = [...(problem ? [problem] : []), ...await inTurns([
    ...commands.map(command => () => runOne(command, project, until)),
    ...designs.slice(0, MAX_DESIGNS).map(file => () => designOf(project, file, until)),
    () => secretsOf(project)
  ])]
  if (designs.length > MAX_DESIGNS) results.push({ name: `${designs.length - MAX_DESIGNS} more designs`, state: 'not checked', detail: 'Use safety.design' })
  const isProven = results.some(({ proves }) => proves)
  const isFailed = results.some(({ state }) => state === 'failed')
  const isOpen = results.some(({ name, state }) => state === 'not checked' && name !== 'secrets')
  return {
    project: tilde(project),
    result: isFailed ? 'failed' : isProven && !isOpen ? 'passed' : 'not proven',
    ...(!isFailed && !isProven ? { why: 'No test or design rule ran. Add a test first' } : !isFailed && isOpen ? { why: 'Some checks could not run' } : {}),
    checks: results.map(({ proves, ...item }) => item)
  }
}
