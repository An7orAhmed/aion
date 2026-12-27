import { spawn } from 'node:child_process'
import { HOME } from '../../../core/files.js'
import { ENV_PATH, childEnv, killTree, shellArgs } from '../../../core/platform.js'

const NAME = /^[A-Z][A-Z0-9_]{1,63}$/
const HOST = /^(\*\.)?(?!\*)[a-z\d](?:[a-z\d.-]*[a-z\d])?$/i
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[a-z\d-]+\.local)$/i
const RESERVED = new Set(['PATH', 'HOME', 'SHELL', 'USER', 'NODE_OPTIONS'])
const MIN_LENGTH = 6
const MAX_BYTES = 1400
const RUN_MS = 4 * 60 * 1000
const MAX_OUTPUT = 200000
const SHOWN = 6000
const COVER = '•••'

export function hide(text, values) {
  const forms = values.flatMap(value => [value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1), Buffer.from(value).toString('base64'), Buffer.from(value).toString('base64').replace(/=+$/, ''), Buffer.from(value).toString('base64url'), Buffer.from(value).toString('hex')])
  return [...new Set(forms)].sort((a, b) => b.length - a.length).reduce((shown, form) => shown.replaceAll(form, COVER), text)
}

const isFor = (hosts, host) => hosts.some(item => item.startsWith('*.') ? host.endsWith(item.slice(1)) && host.length > item.length - 1 : item === host)

function runShell(command, folder, env) {
  const [shell, args] = shellArgs(command)
  return new Promise((resolve, reject) => {
    const child = spawn(shell, args, { cwd: folder, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    let isLate = false
    const add = data => (output = (output + data).slice(-MAX_OUTPUT))
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    const timer = setTimeout(() => {
      isLate = true
      killTree(child.pid, 'SIGKILL')
    }, RUN_MS)
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, output, isLate })
    })
  })
}

export function createVault({ store, keychain, ask }) {
  const known = async name => {
    const item = (await store.load()).find(entry => entry.name === name)
    if (!item) throw new Error(`No secret ${name}. The user can type it in with vault.add`)
    return item
  }

  async function add({ name, hosts = [], note }) {
    if (!NAME.test(name) || RESERVED.has(name)) throw new Error('"name" has capital letters, numbers and _, like SHOP_API_KEY')
    const places = hosts.map(host => String(host).trim().toLowerCase())
    if (!places.every(host => HOST.test(host) && (!host.startsWith('*.') || host.slice(2).includes('.')))) throw new Error('A host looks like api.example.com or *.example.com')
    const value = await ask(`${name}${note ? `\n${note}` : ''}\n\n${places.length ? `AION sends it only to ${places.join(', ')}` : 'Only for commands you allow'}`)
    if (!value) throw new Error('The user did not type the secret in')
    if (value.length < MIN_LENGTH) throw new Error(`This is too short for a secret, ${MIN_LENGTH} letters at least`)
    if (Buffer.byteLength(value) > MAX_BYTES) throw new Error(`This is too long, ${MAX_BYTES} bytes at most`)
    await keychain.set(name, value)
    await store.change(list => {
      const at = list.findIndex(entry => entry.name === name)
      list.splice(at < 0 ? list.length : at, at < 0 ? 0 : 1, { name, hosts: places, ...(note ? { note } : {}), at: Date.now() })
    })
    return { saved: name, hosts: places, use: places.length ? `[[${name}]] in api tools, secret=${name} in iot tools` : 'vault.run' }
  }

  const list = async () => (await store.load()).map(({ name, hosts, note, at }) => ({ name, hosts, note, saved: new Date(at).toISOString().slice(0, 10) }))

  async function remove({ name }) {
    await known(name)
    await keychain.remove(name).catch(error => {
      if (!/is not in/.test(error.message)) throw error
    })
    await store.change(items => void items.splice(items.findIndex(entry => entry.name === name), 1))
    return { removed: name }
  }

  async function secretFor(name, { host, isEncrypted }) {
    const { hosts } = await known(name)
    const plain = host.toLowerCase().replace(/^\[|\]$/g, '')
    if (!isFor(hosts, plain)) throw new Error(`${name} is not for ${host}${hosts.length ? `, only for ${hosts.join(', ')}` : ''}`)
    if (!isEncrypted && !LOCAL.test(plain)) throw new Error(`${name} needs an encrypted connection to ${host}`)
    return keychain.get(name)
  }

  async function run({ command, secrets, folder = HOME }) {
    if (!secrets.length) throw new Error('"secrets" is empty')
    await Promise.all(secrets.map(known))
    const values = await Promise.all(secrets.map(name => keychain.get(name)))
    const { code, output, isLate } = await runShell(command, folder, childEnv({ PATH: ENV_PATH, ...Object.fromEntries(secrets.map((name, i) => [name, values[i]])) }))
    return { code, ...(isLate ? { stopped: `After ${RUN_MS / 60000} minutes` } : {}), output: hide(output, values).slice(-SHOWN) }
  }

  return { add, list, remove, run, secretFor }
}
