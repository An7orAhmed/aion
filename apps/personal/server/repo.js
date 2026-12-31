import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { SAFE_GIT } from '../../../core/platform.js'

const run = promisify(execFile)
const GITHUB = /^(?:https?:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w-]{1,39})\/([\w.-]{1,100}?)(?:\.git)?\/?$/i
const API = 'https://api.github.com/repos/'
const WAIT_MS = 10000
const README = /^readme(\.(md|markdown|txt))?$/i
const README_MAX = 64 * 1024
const ABOUT_MAX = 280
const STARTER = /starting point for a Flutter|your first Flutter project|bootstrapped with|template (provides|should help)|was generated (with|by)/i
const TYPES = { next: 'Next.js', expo: 'Expo', 'react-native': 'React Native', nuxt: 'Nuxt', svelte: 'Svelte', astro: 'Astro', electron: 'Electron', nest: 'NestJS', react: 'React', vue: 'Vue', vite: 'Vite', node: 'Node.js', flutter: 'Flutter', dart: 'Dart', python: 'Python', django: 'Django', fastapi: 'FastAPI', flask: 'Flask', streamlit: 'Streamlit', go: 'Go', rust: 'Rust', swift: 'Swift', xcode: 'Xcode', android: 'Android', docker: 'Docker', circuit: 'PCB design', enclosure: '3D case', kicad: 'KiCad', proteus: 'Proteus', firmware: 'Firmware', platformio: 'PlatformIO', arduino: 'Arduino', espidf: 'ESP-IDF', zephyr: 'Zephyr', kaggle: 'Kaggle' }

export function githubOf(remote) {
  const [, owner, name] = String(remote || '').trim().match(GITHUB) || []
  return owner && !/^\.+$/.test(name) ? { owner, name, code: `https://github.com/${owner}/${name}` } : null
}

export const sameCode = (a, b) => {
  const [one, two] = [githubOf(a), githubOf(b)]
  return Boolean(one && two && one.code.toLowerCase() === two.code.toLowerCase())
}

const git = (dir, ...args) => run('git', [...SAFE_GIT, '-C', dir, ...args], { timeout: 15000, maxBuffer: 8 * 1024 * 1024 }).then(({ stdout }) => stdout.trim(), () => '')

export async function localRepo(dir) {
  const [root, remote] = await Promise.all([git(dir, 'rev-parse', '--show-toplevel'), git(dir, 'remote', 'get-url', 'origin')])
  return { root, github: githubOf(remote) }
}

export async function isMainAuthor(dir) {
  const [email, authors] = await Promise.all([git(dir, 'config', 'user.email'), git(dir, 'shortlog', '-sne', 'HEAD')])
  const main = authors.split('\n')[0].match(/<([^>]*)>\s*$/)?.[1]
  return Boolean(email && main && main.toLowerCase() === email.toLowerCase())
}

const ask = (url, headers = {}) => fetch(url, { headers: { 'user-agent': 'AION', ...headers }, signal: AbortSignal.timeout(WAIT_MS) }).catch(() => null)

async function askGit({ code }) {
  const res = await ask(`${code}.git/info/refs?service=git-upload-pack`)
  await res?.body?.cancel()
  if (res?.status === 200) return { isPublic: true, isPartial: true, code }
  return res?.status === 401 || res?.status === 404 ? { isPublic: false } : null
}

export async function readGithub(github) {
  const res = await ask(`${API}${github.owner}/${github.name}`, { accept: 'application/vnd.github+json' })
  if (res?.status === 404) return { isPublic: false }
  if (!res?.ok) {
    await res?.body?.cancel()
    return askGit(github)
  }
  const { private: isPrivate, fork, description, homepage, language, html_url: code } = await res.json()
  return { isPublic: isPrivate === false, isFork: Boolean(fork), about: description || '', link: homepage || '', language: language || '', code: githubOf(code)?.code || '' }
}

const plain = text => text
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
  .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/<[^>]*>/g, ' ')
  .replace(/[*`~]+/g, '')
  .replace(/(?<!\w)_+|_+(?!\w)/g, '')
  .replace(/\s+/g, ' ')
  .trim()

export function readmeFacts(text) {
  const blocks = text.replace(/\r/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/<h1[^>]*>([\s\S]*?)<\/h1>/i, '\n\n# $1\n\n').replace(/<\/?(p|div|br|h[2-6]|table|tr|ul|li)\b[^>]*>/gi, '\n\n').replace(/^```[\s\S]*?^```/gm, '').split(/\n\s*\n|\n(?=#)|(?<=^#.*)\n/m)
  const title = plain(blocks.find(block => /^#\s/.test(block.trim()))?.trim().split('\n')[0].slice(1) || '')
  const about = blocks.map(block => block.trim()).filter(block => block && !/^([#|>\-*+]|\d+\.|={3,})/.test(block)).map(plain).find(line => line.length > 30 && !STARTER.test(line)) || ''
  const short = title.split(/\s+[—–|-]\s+|:\s/)[0]
  return { title: short.length <= 60 ? short : '', about: cut(about) }
}

function cut(text) {
  if (text.length <= ABOUT_MAX) return text
  const part = text.slice(0, ABOUT_MAX)
  const end = Math.max(part.lastIndexOf('. '), part.lastIndexOf('। '))
  return end > 80 ? part.slice(0, end + 1) : `${part.slice(0, part.lastIndexOf(' '))}…`
}

async function readmeOf(dir) {
  const name = (await fsp.readdir(dir).catch(() => [])).find(item => README.test(item))
  if (!name) return ''
  const file = path.join(dir, name)
  if (!(await fsp.lstat(file)).isFile()) return ''
  return (await fsp.readFile(file, 'utf8')).slice(0, README_MAX)
}

const niceName = name => name.replace(/[-_]+/g, ' ').trim().replace(/^\p{Ll}/u, letter => letter.toUpperCase())

export async function factsOf({ dir, name, types = [], online }) {
  const { title, about } = readmeFacts(await readmeOf(dir))
  const stack = [...new Set([...types.map(type => TYPES[type]), online?.language].filter(Boolean))]
  const link = /^https?:\/\//i.test(online?.link || '') && URL.canParse(online.link) ? new URL(online.link).href : ''
  const isSlug = !/\s/.test(title) && /[-_]/.test(title)
  return { name: title && !isSlug ? title : niceName(name), about: cut(online?.about || '') || about, stack, link, code: online?.isPublic ? online.code : '', status: link ? 'live' : 'building' }
}
