import { readFields, unpackFields } from '../../bytes/server/fields.js'
import { secretFor } from '../../vault/server/index.js'
import { findDevices } from './mdns.js'
import { readModbus, writeModbus } from './modbus.js'
import { openMqtt } from './mqtt.js'

const MAX_SECONDS = 90
const SHOWN = 2000

const hostOf = text => {
  const host = text.trim()
  if (!/^[\w.:-]+$/.test(host) || host.startsWith('-')) throw new Error('"host" looks like 192.168.1.10 or broker.example.com')
  return host
}
const secondsOf = number => {
  if (!(number > 0 && number <= MAX_SECONDS)) throw new Error(`"seconds" is up to ${MAX_SECONDS}`)
  return number
}

function valueOf(data) {
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return { hex: data.toString('hex', 0, SHOWN / 2) }
  }
  try {
    if (text.length <= SHOWN) return JSON.parse(text)
  } catch {}
  return text.slice(0, SHOWN)
}

async function open({ host, port, encrypted, user, secret }) {
  const name = hostOf(host)
  const password = secret ? await secretFor(secret, { host: name, isEncrypted: encrypted }) : undefined
  if (password && !user) throw new Error('"user" is missing')
  return openMqtt({ host: name, port: port || (encrypted ? 8883 : 1883), encrypted, user, password })
}

async function listen({ topic, seconds, limit, ...at }) {
  secondsOf(seconds)
  const client = await open(at)
  const messages = []
  try {
    const started = Date.now()
    const isFull = new Promise(resolve => client.onMessage(({ topic: name, data, isKept }) => {
      if (messages.length < limit) messages.push({ after: `${((Date.now() - started) / 1000).toFixed(1)} s`, topic: name, value: valueOf(data), ...(isKept ? { kept: true } : {}) })
      if (messages.length >= limit) resolve()
    }))
    await client.subscribe(topic)
    let timer
    await Promise.race([isFull, new Promise(resolve => (timer = setTimeout(resolve, seconds * 1000)))])
    clearTimeout(timer)
    if (client.failed() && !messages.length) throw client.failed()
  } finally {
    client.close()
  }
  return { count: messages.length, messages, ...(messages.length ? {} : { note: 'Nothing came in this time. Check the topic, # shows all' }) }
}

async function send({ topic, message, sure, retain, ...at }) {
  if (!topic || /[#+\0]/.test(topic)) throw new Error('"topic" to send has no # or +')
  const client = await open(at)
  try {
    await client.publish(topic, message, { sure, retain })
  } finally {
    client.close()
  }
  return { sent: true, topic, confirmed: sure }
}

async function find({ seconds, service }) {
  const devices = await findDevices(secondsOf(seconds))
  const list = service ? devices.filter(item => item.service.includes(service.toLowerCase())) : devices
  return { count: list.length, devices: list, ...(list.length ? {} : { note: 'Nothing answered. Same Wi-Fi? macOS must allow AION to use the local network' }) }
}

async function modbus({ host, fields, ...input }) {
  const shape = fields && readFields(fields)
  const data = await readModbus({ ...input, host: hostOf(host) })
  if (['coils', 'discrete'].includes(input.kind)) return { address: input.address, bits: Array.from({ length: input.count }, (_, i) => data[i >> 3] >> (i & 7) & 1) }
  const registers = Array.from({ length: input.count }, (_, i) => data.readUInt16BE(i * 2))
  return { address: input.address, registers, ...(shape ? { values: unpackFields(data, shape).values } : {}) }
}

async function modbusWrite({ host, ...input }) {
  await writeModbus({ ...input, host: hostOf(host) })
  return { written: input.value, address: input.address }
}

export const tools = { listen, send, find, modbus, 'modbus-write': modbusWrite }
