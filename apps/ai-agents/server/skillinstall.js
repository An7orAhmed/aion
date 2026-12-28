import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { agent } from './registry.js'
import { frontmatter, clearSkillsCache } from './skills.js'
import { DATA_DIR, expand, httpError, atomicWrite } from '../../../core/files.js'

const REPOS_DIR = path.join(DATA_DIR, 'cache', 'skill-repos')
const REPO_ID_RX = /^[a-f0-9]{16}$/
const SKILL_NAME_RX = /^[a-z0-9][a-z0-9-]{0,63}$/
const GIT_URL_RX = /^(https:\/\/|ssh:\/\/|git:\/\/|file:\/\/|[\w.-]+@[\w.-]+:)[^\s]+$/
const SHORT_RX = /^([\w.-]+)\/([\w.-]+)((?:\/[^\s]+)?)$/
const GITHUB_TREE_RX = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/(?:tree|blob)\/([^/\s]+)\/?([^\s]*)$/
const CLONE_MS = 120000
const REPO_TTL_MS = 3600000
const MOST_SKILLS = 200
const MOST_SKILL_BYTES = 20 * 1024 * 1024
const MOST_FILES = 50
const MOST_FILE_CHARS = 512 * 1024
const SKIP_DIRS = new Set(['.git', 'node_modules'])

const cleanSub = sub => {
  const parts = sub.split('/').filter(Boolean)
  if (parts.some(p => p === '..' || p === '.')) throw httpError(400, 'Bad path in the git link')
  return parts.join('/').replace(/\/SKILL\.md$/, '')
}

export function readSource(input) {
  const text = String(input || '').trim().replace(/\/+$/, '')
  const tree = GITHUB_TREE_RX.exec(text)
  if (tree) return { url: `https://github.com/${tree[1]}/${tree[2]}.git`, branch: tree[3], sub: cleanSub(tree[4]) }
  if (GIT_URL_RX.test(text)) return { url: text, branch: null, sub: '' }
  const short = SHORT_RX.exec(text)
  if (short && !text.startsWith('-')) return { url: `https://github.com/${short[1]}/${short[2].replace(/\.git$/, '')}.git`, branch: null, sub: cleanSub(short[3]) }
  throw httpError(400, 'Use a git link like https://github.com/owner/repo or owner/repo')
}

function git(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { timeout: CLONE_MS, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'echo' } }, (error, _out, stderr) => {
      if (!error) return resolve()
      const line = `${stderr || error.message}`.split('\n').map(l => l.trim()).filter(l => l && !/^hint:/.test(l)).pop()
      reject(httpError(400, line || 'git clone failed'))
    })
  })
}

async function pruneOldRepos() {
  const entries = await fsp.readdir(REPOS_DIR, { withFileTypes: true }).catch(() => [])
  await Promise.all(entries.map(async e => {
    const full = path.join(REPOS_DIR, e.name)
    const stat = await fsp.stat(full).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > REPO_TTL_MS) await fsp.rm(full, { recursive: true, force: true })
  }))
}

async function walkSkills(root) {
  const found = []
  async function walk(dir, depth) {
    if (found.length >= MOST_SKILLS) return
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    if (entries.some(e => e.isFile() && e.name === 'SKILL.md')) found.push(dir)
    for (const e of entries) if (e.isDirectory() && !SKIP_DIRS.has(e.name) && depth < 6) await walk(path.join(dir, e.name), depth + 1)
  }
  await walk(root, 0)
  return found
}

const slug = text => String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)

async function describeDir(root, dir, fallback) {
  const meta = frontmatter(await fsp.readFile(path.join(dir, 'SKILL.md'), 'utf8'))
  const rel = path.relative(root, dir) || '.'
  return { name: slug(meta.name) || slug(path.basename(dir)) || slug(fallback), description: meta.description || '', rel }
}

export async function findRepoSkills({ url } = {}) {
  const source = readSource(url)
  await pruneOldRepos()
  const id = crypto.randomBytes(8).toString('hex')
  const dir = path.join(REPOS_DIR, id)
  await fsp.mkdir(REPOS_DIR, { recursive: true })
  try {
    await git(['clone', '--depth', '1', '--quiet', ...(source.branch ? ['--branch', source.branch] : []), '--', source.url, dir])
    const root = path.join(dir, source.sub)
    if (!root.startsWith(dir) || !(await fsp.stat(root).catch(() => null))?.isDirectory()) throw httpError(404, `No folder ${source.sub} in this repo`)
    const repoName = path.basename(source.url).replace(/\.git$/, '')
    const skills = await Promise.all((await walkSkills(root)).map(d => describeDir(dir, d, repoName)))
    if (!skills.length) throw httpError(404, 'No SKILL.md found in this repo')
    return { id, url: source.url, skills: skills.sort((a, b) => a.name.localeCompare(b.name)) }
  } catch (error) {
    await fsp.rm(dir, { recursive: true, force: true })
    throw error
  }
}

function targetRoots(targets) {
  const list = [...new Set(Array.isArray(targets) ? targets.map(String) : [])]
  if (!list.length) throw httpError(400, 'Pick at least one agent')
  return list.map(id => {
    const a = agent(id)
    if (!a?.skills) throw httpError(400, `No skills folder for ${id}`)
    return { id, root: expand(a.skills) }
  })
}

async function sizeOf(dir) {
  let total = 0
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory() && !SKIP_DIRS.has(e.name)) total += await sizeOf(full)
    else if (e.isFile()) total += (await fsp.stat(full)).size
  }
  return total
}

export const copyFilter = async src => {
  if (SKIP_DIRS.has(path.basename(src))) return false
  const stat = await fsp.lstat(src)
  return stat.isFile() || stat.isDirectory()
}

export async function installFromRepo({ repo, skills, targets } = {}) {
  const dir = path.join(REPOS_DIR, String(repo || ''))
  if (!REPO_ID_RX.test(String(repo)) || !fs.existsSync(dir)) throw httpError(410, 'Find the repo again')
  const roots = targetRoots(targets)
  const picked = [...new Set(Array.isArray(skills) ? skills.map(String) : [])]
  if (!picked.length) throw httpError(400, 'Pick at least one skill')
  const sources = await Promise.all(picked.map(async rel => {
    const src = path.resolve(dir, rel)
    if ((src !== dir && !src.startsWith(dir + path.sep)) || !fs.existsSync(path.join(src, 'SKILL.md'))) throw httpError(400, `${rel} is not in this repo`)
    if (await sizeOf(src) > MOST_SKILL_BYTES) throw httpError(413, `${rel} is too big`)
    return { src, ...(await describeDir(dir, src, path.basename(dir))) }
  }))
  const results = []
  for (const { src, name } of sources) {
    for (const { id, root } of roots) {
      const dest = path.join(root, name)
      if (fs.existsSync(dest)) {
        results.push({ agent: id, skill: name, ok: false, error: 'Already exists' })
        continue
      }
      await fsp.cp(src, dest, { recursive: true, filter: copyFilter })
      results.push({ agent: id, skill: name, ok: true })
    }
  }
  await fsp.rm(dir, { recursive: true, force: true })
  clearSkillsCache()
  return results
}

const firstLine = body => body.split('\n').map(l => l.trim()).find(l => l && !l.startsWith('#') && !l.startsWith('---')) || ''

function readMd({ name, text }) {
  const file = String(name || '')
  const body = String(text ?? '')
  if (!/\.md$/i.test(file)) throw httpError(400, `Only .md files: ${file}`)
  if (body.length > MOST_FILE_CHARS) throw httpError(413, `${file} is too big`)
  const meta = frontmatter(body)
  const base = /^skill\.md$/i.test(file) ? '' : file.replace(/\.md$/i, '')
  const skill = slug(meta.name) || slug(base)
  if (!SKILL_NAME_RX.test(skill)) throw httpError(400, `${file} needs a name in its frontmatter`)
  if (meta.name && meta.description) return { skill, text: body }
  const description = (meta.description || firstLine(body.replace(/^---\n[\s\S]*?\n---\n?/, '')) || skill).replace(/\s+/g, ' ').slice(0, 300)
  const rest = body.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/^\n+/, '')
  return { skill, text: `---\nname: ${skill}\ndescription: ${description}\n---\n\n${rest}` }
}

export async function installFiles({ files, targets } = {}) {
  const list = Array.isArray(files) ? files : []
  if (!list.length) throw httpError(400, 'Add at least one .md file')
  if (list.length > MOST_FILES) throw httpError(400, `At most ${MOST_FILES} files at once`)
  const roots = targetRoots(targets)
  const skills = list.map(readMd)
  const results = []
  for (const { skill, text } of skills) {
    for (const { id, root } of roots) {
      const file = path.join(root, skill, 'SKILL.md')
      if (fs.existsSync(path.dirname(file))) {
        results.push({ agent: id, skill, ok: false, error: 'Already exists' })
        continue
      }
      await atomicWrite(file, text)
      results.push({ agent: id, skill, ok: true })
    }
  }
  clearSkillsCache()
  return results
}
