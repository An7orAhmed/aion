import fs from 'node:fs'

const BASE = `http://localhost:${process.env.AION_PORT || 9999}`
const MAX_CHARS = 12000
const WAIT_SECONDS = Number(process.env.AION_WAIT || 100)
const HELP = `aion find <words>              search the tools
aion list [app]                all tools, or the tools of one app
aion help <app.tool>           inputs and an example
aion <app.tool> key=value ...  run it. key=@file reads the value from a file
aion <app.tool> --json '{...}' run it with JSON input
aion wait <approval>           wait again for the user's answer
--full                         do not shorten a long answer`

const args = process.argv.slice(2)
const isFull = args.includes('--full')
const [command, ...rest] = args.filter(arg => arg !== '--full')

async function call(path, body) {
  const res = await fetch(`${BASE}${path}`, body && { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) }).catch(() => {
    throw new Error(`AION is not running on ${BASE}`)
  })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}

function show(value) {
  const text = typeof value === 'string' ? value : Array.isArray(value) && value.every(item => item && typeof item === 'object') ? value.map(item => JSON.stringify(item)).join('\n') || 'Nothing found' : JSON.stringify(value, null, 1)
  console.log(isFull || text.length <= MAX_CHARS ? text : `${text.slice(0, MAX_CHARS)}\n… ${text.length - MAX_CHARS} more characters. Narrow the input, or add --full`)
}

const line = ({ id, kind, does, ask }) => `${id}  [${kind}${ask ? `, asks the user${ask === 'sometimes' ? ' when needed' : ''}` : ''}]  ${does}`

function readInput(list) {
  const at = list.indexOf('--json')
  if (at >= 0) return JSON.parse(list[at + 1] === '-' ? fs.readFileSync(0, 'utf8') : list[at + 1])
  return Object.fromEntries(list.map(item => {
    const cut = item.indexOf('=')
    if (cut < 1) throw new Error(`Write inputs as key=value, got "${item}"`)
    const value = item.slice(cut + 1)
    return [item.slice(0, cut), value.startsWith('@') && fs.existsSync(value.slice(1)) ? fs.readFileSync(value.slice(1), 'utf8') : value]
  }))
}

async function waitFor(id) {
  const until = Date.now() + WAIT_SECONDS * 1000
  while (Date.now() < until) {
    const item = await call(`/api/approvals/${id}?wait=${Math.min(25, WAIT_SECONDS)}`)
    if (item.status === 'done') return show(item.result)
    if (item.status === 'declined') throw new Error('The user said no. Do not try another way, ask them')
    if (item.status === 'failed') throw new Error(item.error)
  }
  console.log(`Still waiting for the user. Continue with: aion wait ${id}`)
}

async function main() {
  if (!command || command === '--help') return console.log(HELP)
  if (command === 'find') return console.log((await call(`/api/tools?q=${encodeURIComponent(rest.join(' '))}`)).map(line).join('\n') || 'Nothing found, try other words')
  if (command === 'list') return console.log((await call('/api/tools')).filter(({ id }) => !rest[0] || id.startsWith(`${rest[0]}.`)).map(line).join('\n'))
  if (command === 'wait') return waitFor(rest[0])
  if (command === 'help' || rest.includes('--help')) {
    const { input, example, ...tool } = await call(`/api/tools/${command === 'help' ? rest[0] : command}`)
    const inputs = Object.entries(input).map(([key, { type, does, need, options, default: usual }]) => `  ${key}${need ? ' (needed)' : ''}: ${options ? options.join(' | ') : type}${usual !== undefined ? `, usual ${JSON.stringify(usual)}` : ''}. ${does}`)
    return console.log([line(tool), ...inputs, `Example: aion ${example}`].join('\n'))
  }
  const { approval, result } = await call(`/api/tools/${command}`, { input: readInput(rest), by: process.env.AION_AGENT || 'agent', run: process.env.AION_RUN })
  if (!approval) return show(result)
  console.log('Waiting for the user to allow this in AION')
  return waitFor(approval)
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
