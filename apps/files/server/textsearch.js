import path from 'node:path'
import { execFile } from 'node:child_process'
import { httpError, isSecret } from '../../../core/files.js'

const LIMIT = 100
const PER_FILE = 20
const LINE = 200
const WAIT_MS = 20000
const MAX_BYTES = 16 * 1024 * 1024
const HEAVY = ['node_modules', '.next', '.dart_tool', 'build', 'dist', '.venv', 'venv', '__pycache__', 'Pods', '.pio', 'target', 'coverage']

const git = (root, args) => new Promise((resolve, reject) => {
  execFile('git', ['-C', root, ...args], { timeout: WAIT_MS, maxBuffer: MAX_BYTES }, (error, stdout, stderr) => {
    if (!error || error.code === 1 || error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return resolve(stdout)
    if (error.killed) return reject(httpError(504, 'The search took too long, give a folder in "path"'))
    reject(httpError(400, /regex|parenthes|bracket|brace|repetition|backslash/i.test(stderr) ? 'The "pattern" is not a valid regular expression' : stderr.trim().split('\n')[0] || error.message))
  })
})

const around = (text, q) => {
  const line = text.trim()
  if (line.length <= LINE) return line
  const at = Math.max(0, line.toLowerCase().indexOf(q.toLowerCase()) - LINE / 4)
  return `${at ? '…' : ''}${line.slice(at, at + LINE)}…`
}

export async function searchText(root, query, { pattern = false, within = '' } = {}) {
  const q = String(query || '')
  if (!q.trim() || q.includes('\n')) throw httpError(400, '"q" must be one line of text')
  const out = await git(root, ['grep', '--no-index', '--exclude-standard', '-n', '-I', '-i', '-z', `--max-count=${PER_FILE}`, pattern ? '-E' : '-F', '-e', q, '--', within ? `:(literal)${within}` : '.', ...HEAVY.map(name => `:(exclude,glob)**/${name}/**`)])
  const found = out.split('\n').map(line => line.split('\0')).filter(([file, line, text]) => text !== undefined && !isSecret(path.join(root, file)))
  return {
    results: found.slice(0, LIMIT).map(([file, line, ...text]) => ({ file, line: Number(line), text: around(text.join(' '), q) })),
    ...(found.length > LIMIT ? { more: found.length - LIMIT } : {})
  }
}
