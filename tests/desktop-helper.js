import fs from 'node:fs'
import net from 'node:net'
import { createInterface } from 'node:readline'

const [, , mode, file] = process.argv
const socket = net.connect(file)
const say = message => socket.write(`${JSON.stringify(message)}\n`)
const world = () => JSON.parse(fs.readFileSync(process.env.AION_DESKTOP_WORLD, 'utf8'))
const placeOf = ({ window, id }) => {
  const { items, windows } = world()
  const item = id ? items[id] : {}
  if (!item) throw new Error(`${id} is not known. Use desktop.look first`)
  return { ...windows[item.window || window], ...(id ? { kind: item.kind, name: item.name } : {}) }
}
const work = {
  status: () => ({ canControl: world().canControl }),
  windows: () => Object.entries(world().windows).map(([id, item]) => ({ id, ...item })),
  bundle: ({ app }) => app === 'Nothing' ? { app, bundle: '' } : { app: app || 'Safari', bundle: 'com.apple.Safari' },
  where: placeOf,
  look: ({ find }) => ({ items: world().shown.filter(item => item.includes(find || '')) }),
  slow: () => new Promise(() => {})
}
if (mode === 'listen') {
  const { AION_EAR_EVENTS: events, AION_EAR_LOG: log } = process.env
  let sent = 0
  say({ event: 'ready', microphone: 'Fake' })
  setInterval(() => {
    const lines = fs.existsSync(events) ? fs.readFileSync(events, 'utf8').split('\n').filter(Boolean) : []
    while (sent < lines.length) say(JSON.parse(lines[sent++]))
  }, 30)
  createInterface({ input: socket }).on('line', text => fs.appendFileSync(log, `${text}\n`))
} else createInterface({ input: socket }).on('line', async text => {
  const { call, op, input } = JSON.parse(text)
  if (op === 'scroll') return say({ event: 'stop' }) && process.exit(0)
  try {
    say({ call, value: work[op] ? work[op](input) : { done: op, ...input } })
  } catch (error) {
    say({ call, error: error.message })
  }
})
socket.on('close', () => process.exit(0))
