import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, tilde } from '../../../core/files.js'
import { SAFE_GIT } from '../../../core/platform.js'
import { createStore } from '../../../core/store.js'
import { addressOf } from '../../network/server/address.js'
import { runProgram } from './run.js'

const TARGET = /^(?:[a-z\d_][\w.-]*@)?[a-z\d][\w.-]*:(?:~\/|\/)[\w./-]*[\w-]\/?$/i
const PRIVATE = ['.git', 'node_modules', '.env', '.env.*', '.vercel', '.DS_Store', '*.pem', '*.key', '.venv', '__pycache__']
const SSH = 'ssh -o BatchMode=yes -o ConnectTimeout=10'
const SHOWN = 100
const KEPT = 200
const store = createStore(path.join(DATA_DIR, 'deploy.json'), [])

const readJson = async file => JSON.parse(await fsp.readFile(file, 'utf8').catch(() => 'null'))
const exists = file => fsp.access(file).then(() => true, () => false)
const remember = entry => store.change(list => {
  list.push({ at: new Date().toISOString(), ...entry })
  list.splice(0, list.length - KEPT)
})

async function lookAt(url) {
  const address = addressOf(url)
  try {
    const res = await fetch(address, { signal: AbortSignal.timeout(20000) })
    await res.body?.cancel()
    return { url: address.href, status: res.status, works: res.ok }
  } catch (error) {
    return { url: address.href, works: false, problem: error.cause?.code || error.message }
  }
}

async function sync({ folder, to, clean }, isTry) {
  if (!TARGET.test(to) || to.split(/[/:]/).includes('..')) throw new Error('"to" looks like me@example.com:/var/www/site')
  if (!(await fsp.stat(folder)).isDirectory()) throw new Error('"folder" is not a folder')
  const { out } = await runProgram('rsync', ['-rltz', '-i', ...(isTry ? ['-n'] : []), ...(clean ? ['--delete'] : []), ...PRIVATE.map(item => `--exclude=${item}`), '-e', SSH, `${folder}/`, to], { seconds: isTry ? 100 : 170 })
  const lines = out.split('\n').filter(Boolean)
  return {
    send: lines.filter(line => /^[<>]f/.test(line)).map(line => line.replace(/^\S+\s+/, '')),
    delete: lines.filter(line => line.startsWith('*deleting')).map(line => line.replace(/^\*deleting\s+/, ''))
  }
}
const shown = list => list.length > SHOWN ? [...list.slice(0, SHOWN), `and ${list.length - SHOWN} more`] : list

async function compare(input) {
  const plan = await sync(input, true)
  return { send: shown(plan.send), delete: shown(plan.delete), 'never sent': PRIVATE }
}

async function server({ most, url, ...input }) {
  if (input.clean) {
    const count = (await sync(input, true)).delete.length
    if (count > most) throw new Error(`This would delete ${count} files on the server, "most" allows ${most}. Look at deploy.compare first`)
  }
  const done = await sync(input, false)
  await remember({ kind: 'server', folder: tilde(input.folder), to: input.to, sent: done.send.length, deleted: done.delete.length })
  return { sent: done.send.length, deleted: done.delete.length, files: shown(done.send), ...(url ? { site: await lookAt(url) } : {}) }
}

const linkOf = async folder => (await readJson(path.join(folder, '.vercel', 'project.json'))) || ((await exists(path.join(folder, '.vercel', 'repo.json'))) ? { projectName: 'a repo' } : null)

async function vercel({ folder, live, create, look = true }) {
  if (!create && !(await linkOf(folder))) throw new Error('This folder is not linked to a Vercel project. Run "vercel link" in it, or set create=yes for a new project')
  const { out } = await runProgram('vercel', ['deploy', '--yes', ...(live ? ['--prod'] : []), '--cwd', folder], { seconds: 270 })
  const url = out.match(/https:\/\/[\w.-]+\.vercel\.app/g)?.at(-1)
  if (!url) throw new Error('Vercel gave no address, look at its dashboard')
  await remember({ kind: 'vercel', folder: tilde(folder), url, live })
  return { url, live, ...(look ? { site: await lookAt(url), note: 'Status 401 means only members of the Vercel team can open it' } : {}) }
}

async function check({ folder }) {
  const git = (...args) => runProgram('git', [...SAFE_GIT, '-C', folder, ...args]).then(({ out }) => out.trim(), () => null)
  const [link, scripts, changes, branch, saved] = await Promise.all([linkOf(folder), readJson(path.join(folder, 'package.json')).then(data => data?.scripts || {}), git('status', '--porcelain'), git('branch', '--show-current'), git('ls-files')])
  const names = await fsp.readdir(folder)
  const env = names.filter(name => /^\.env(\.|$)/.test(name) && !/example|sample/.test(name))
  const open = env.filter(name => saved?.split('\n').includes(name))
  const loose = (await Promise.all(env.filter(name => !open.includes(name)).map(async name => (await git('check-ignore', name)) ? null : name))).filter(Boolean)
  const problems = [
    changes === null ? 'No git here, there is no way back to an older version' : changes ? `${changes.split('\n').length} changes are not saved in git` : null,
    ...open.map(name => `${name} is saved in git, take it out and change its keys`),
    ...(changes === null ? [] : loose.map(name => `${name} is not in .gitignore`)),
    names.includes('package.json') && !scripts.build ? 'No build script' : null
  ].filter(Boolean)
  return { ready: !problems.length, problems, branch, scripts: Object.keys(scripts), vercel: link ? `linked to ${link.projectName || link.projectId}` : 'not linked', docker: names.some(name => /^(dockerfile|(docker-)?compose\.ya?ml)$/i.test(name)) }
}

const list = async ({ folder } = {}) => (await store.load()).filter(item => !folder || item.folder === tilde(folder)).slice(-30).reverse()

export const tools = { check, compare, server, vercel, list }
