import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { KNOWLEDGE_DIR, LESSONS_DIR } from '../../../core/data.js'
import { atomicWrite, isSecret, tilde } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { secretsIn } from '../../security/server/secrets.js'

const run = promisify(execFile)
const SKIP = /^(\.|node_modules$|vendor$|build$|dist$|Pods$|managed_components$)/
const MAX_BYTES = 1024 * 1024
const MAX_FILES = 2000
const MAX_DEPTH = 5
const PIECE = 700
const COMMON = new Set('a an and are as at be by for from how in is it of on or that the this to was what when where which with'.split(' '))
const wordsOf = text => (text.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || []).filter(word => !COMMON.has(word))

async function markdownIn(folder, depth = 0, found = []) {
  for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
    if (found.length >= MAX_FILES || SKIP.test(entry.name)) continue
    const full = path.join(folder, entry.name)
    if (entry.isDirectory() && depth < MAX_DEPTH) await markdownIn(full, depth + 1, found)
    else if (entry.isFile() && /\.(md|txt)$/i.test(entry.name) && !isSecret(full)) found.push(full)
  }
  return found
}

function piecesOf(file, text) {
  const pieces = []
  let [title, lines, first, size] = ['', [], 1, 0]
  const close = () => {
    if (lines.some(line => line.trim())) pieces.push({ file, line: first, title, text: lines.join('\n').trim() })
    lines = []
    size = 0
  }
  text.split('\n').forEach((line, i) => {
    const heading = line.match(/^#{1,4}\s+(.+)/)
    if (heading || size > PIECE) close()
    if (heading) title = heading[1]
    if (!lines.length) first = i + 1
    lines.push(line)
    size += line.length
  })
  close()
  return pieces
}

async function search({ q, folder, limit }) {
  const wanted = [...new Set(wordsOf(q))]
  if (!wanted.length) throw new Error('"q" needs a word to find')
  const files = (await Promise.all([placeOf('notes'), KNOWLEDGE_DIR, LESSONS_DIR, ...(folder ? [folder] : [])].map(dir => markdownIn(dir)))).flat()
  const pieces = (await Promise.all([...new Set(files)].map(async file => (await fsp.stat(file)).size > MAX_BYTES ? [] : piecesOf(file, await fsp.readFile(file, 'utf8'))))).flat()
    .map(piece => ({ ...piece, words: wordsOf(piece.text), head: wordsOf(`${piece.title} ${path.basename(piece.file)}`) }))
  const hits = (list, word) => list.filter(item => item === word || word.length > 3 && item.startsWith(word)).length
  const weight = new Map(wanted.map(word => [word, Math.log(1 + pieces.length / (1 + pieces.filter(({ words, head }) => hits(words, word) || hits(head, word)).length))]))
  const scored = pieces.map(piece => {
    const points = wanted.map(word => {
      const count = hits(piece.words, word) + 2 * hits(piece.head, word)
      return weight.get(word) * count / (count + 1)
    })
    return { ...piece, matched: points.filter(Boolean).length, points: points.reduce((sum, item) => sum + item, 0) }
  }).filter(({ points }) => points).sort((a, b) => b.matched - a.matched || b.points - a.points)
  return { searched: files.length, found: scored.length, results: scored.slice(0, limit).map(({ file, line, title, text }) => ({ file: `${tilde(file)}:${line}`, title, text: text.length > PIECE ? `${text.slice(0, PIECE)}…` : text })) }
}

const git = (project, ...args) => run('git', ['-C', project, ...args]).then(({ stdout }) => stdout.trimEnd(), () => '')

async function brief({ project }) {
  const entries = await fsp.readdir(project, { withFileTypes: true }).catch(() => {
    throw new Error('"project" is not a folder')
  })
  const read = name => fsp.readFile(path.join(project, name), 'utf8').catch(() => '')
  const [readme, plan, tasks, manifest, branch, commits, changes] = await Promise.all([read('README.md'), read('PLAN.md'), read('TASKS.md'), read('package.json'), git(project, 'branch', '--show-current'), git(project, 'log', '-5', '--format=%h %s'), git(project, 'status', '--short')])
  const open = [...tasks.matchAll(/^\s*[-*] \[ \] (.+)/gm)].map(([, task]) => task)
  let scripts = {}
  try {
    scripts = JSON.parse(manifest || '{}').scripts || {}
  } catch {}
  const about = readme.replace(/^```[\s\S]*?^```/gm, '').replace(/<[^>]+>/g, ' ').split('\n').map(line => line.trim()).filter(line => line && !/^([#!<|>]|[*-]\s|\[!)/.test(line)).slice(0, 3).join(' ').slice(0, 400)
  return {
    project: tilde(project),
    about,
    folders: entries.filter(entry => entry.isDirectory() && !SKIP.test(entry.name)).map(({ name }) => name).slice(0, 40),
    files: entries.filter(entry => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => name).slice(0, 40),
    ...(Object.keys(scripts).length ? { scripts } : {}),
    ...(plan ? { 'PLAN.md parts': [...plan.matchAll(/^## (.+)/gm)].map(([, title]) => title).slice(-15) } : {}),
    'open tasks': open.slice(0, 15),
    ...(open.length > 15 ? { 'more open tasks': open.length - 15 } : {}),
    ...(branch || commits ? { branch, changes: changes ? changes.split('\n').length : 0, 'last commits': commits.split('\n').filter(Boolean) } : {})
  }
}

let turn = Promise.resolve()
const learn = ({ about, topic, text }) => {
  const next = turn.then(async () => {
    if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(topic)) throw new Error('"topic" is one short lower case word, like circuit')
    const line = text.trim().replace(/^[-*]\s+/, '')
    if (!line || line.includes('\n') || line.length > 300) throw new Error('"text" is one line, up to 300 characters')
    if (secretsIn(line).length || /[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(line)) throw new Error('This looks like a secret or an email address, it was not saved')
    const file = path.join(about === 'fact' ? KNOWLEDGE_DIR : LESSONS_DIR, `${topic}.md`)
    const old = await fsp.readFile(file, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return ''
      throw error
    })
    const plain = value => wordsOf(value).join(' ')
    if (old.split('\n').some(item => plain(item) === plain(line))) return { file: tilde(file), added: false, note: 'Already known' }
    await atomicWrite(file, `${old.trimEnd()}${old.trim() ? '\n' : ''}- ${line}\n`)
    return { file: tilde(file), added: true }
  })
  turn = next.catch(() => {})
  return next
}

export const tools = { search, brief, learn }
