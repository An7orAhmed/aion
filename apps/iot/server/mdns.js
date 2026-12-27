import dgram from 'node:dgram'
import os from 'node:os'

const GROUP = '224.0.0.251'
const PORT = 5353
const HEADER = 12
const TYPES = { 1: 'A', 12: 'PTR', 16: 'TXT', 33: 'SRV' }
const ALL = '_services._dns-sd._udp.local'
const COMMON = ['_http._tcp', '_mqtt._tcp', '_esphomelib._tcp', '_arduino._tcp', '_hap._tcp', '_matter._tcp', '_googlecast._tcp', '_airplay._tcp', '_ipp._tcp', '_printer._tcp', '_ssh._tcp', '_modbus._tcp', '_shelly._tcp', '_home-assistant._tcp'].map(name => `${name}.local`)
const MAX_NAMES = 200

export function askMdns(names) {
  const head = Buffer.alloc(HEADER)
  head.writeUInt16BE(names.length, 4)
  return Buffer.concat([head, ...names.flatMap(name => [...name.split('.').map(part => Buffer.concat([Buffer.from([Buffer.byteLength(part)]), Buffer.from(part)])), Buffer.from([0, 0, 12, 0x80, 1])])])
}

function readName(data, start) {
  const parts = []
  let [at, end, jumps] = [start, 0, 0]
  while (true) {
    const size = data.readUInt8(at)
    if (size >= 0xC0) {
      end ||= at + 2
      at = data.readUInt16BE(at) & 0x3FFF
      if (++jumps > 20) throw new RangeError('Name goes in circles')
    } else if (size) {
      if (at + 1 + size > data.length) throw new RangeError('Name is cut')
      parts.push(data.toString('utf8', at + 1, at + 1 + size))
      at += 1 + size
    } else return { name: parts.join('.'), end: end || at + 1 }
  }
}

const VALUES = {
  A: (data, at) => [...data.subarray(at, at + 4)].join('.'),
  PTR: (data, at) => readName(data, at).name,
  SRV: (data, at) => ({ port: data.readUInt16BE(at + 4), target: readName(data, at + 6).name }),
  TXT: (data, at, size) => {
    const list = []
    for (let from = at; from < at + size; from += 1 + data[from]) if (data[from]) list.push(data.toString('utf8', from + 1, Math.min(from + 1 + data[from], at + size)))
    return list
  }
}

export function readMdns(data) {
  const records = []
  try {
    if (!(data.readUInt16BE(2) & 0x8000)) return records
    let at = HEADER
    for (let i = data.readUInt16BE(4); i > 0; i--) at = readName(data, at).end + 4
    for (let i = data.readUInt16BE(6) + data.readUInt16BE(8) + data.readUInt16BE(10); i > 0; i--) {
      const { name, end } = readName(data, at)
      const type = TYPES[data.readUInt16BE(end)]
      const size = data.readUInt16BE(end + 8)
      if (end + 10 + size > data.length) break
      if (type) records.push({ name, type, value: VALUES[type](data, end + 10, size) })
      at = end + 10 + size
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error
  }
  return records
}

const ownAddresses = () => Object.values(os.networkInterfaces()).flat().filter(({ family, internal }) => family === 'IPv4' && !internal).map(({ address }) => address)

function listenOn(address, seconds, onRecords) {
  const socket = dgram.createSocket('udp4')
  const asked = new Set()
  const send = names => {
    const fresh = names.filter(name => !asked.has(name)).slice(0, MAX_NAMES)
    fresh.forEach(name => asked.add(name))
    for (let i = 0; i < fresh.length; i += 10) socket.send(askMdns(fresh.slice(i, i + 10)), PORT, GROUP, error => error && socket.emit('error', error))
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => end(resolve), seconds * 1000)
    let isOpen = true
    const end = (finish, value) => {
      if (!isOpen) return
      isOpen = false
      clearTimeout(timer)
      socket.close()
      finish(value)
    }
    socket.on('error', error => end(reject, error))
    socket.on('message', (data, { address: from }) => send(onRecords(readMdns(data), from)))
    socket.bind(0, address, () => {
      socket.setMulticastInterface(address)
      send([ALL, ...COMMON])
    })
  })
}

export async function findDevices(seconds) {
  const services = new Map()
  const addresses = new Map()
  const serviceOf = name => services.get(name) || services.set(name, {}).get(name)
  const collect = (records, from) => {
    for (const { name, type, value } of records) {
      if (type === 'A') addresses.set(name, value)
      if (type === 'PTR' && name !== ALL) serviceOf(value).from = from
      if (type === 'SRV') Object.assign(serviceOf(name), value, { from })
      if (type === 'TXT') Object.assign(serviceOf(name), { facts: value })
    }
    return records.filter(({ type, name }) => type === 'PTR' && name === ALL).map(({ value }) => value)
  }
  const own = ownAddresses()
  if (!own.length) throw new Error('This computer is in no local network')
  const done = await Promise.allSettled(own.map(address => listenOn(address, seconds, collect)))
  if (done.every(({ status }) => status === 'rejected')) throw new Error(`The local network does not let AION look for devices: ${done[0].reason.code || done[0].reason.message}. Look in System Settings, Privacy, Local Network`)
  return [...services].filter(([name]) => name.includes('._')).map(([name, { port, target, facts, from }]) => {
    const cut = name.indexOf('._')
    return { name: name.slice(0, cut), service: name.slice(cut + 1).replace(/\.local$/, ''), address: addresses.get(target) || from, port, host: target, facts: facts?.slice(0, 8) }
  }).sort((a, b) => String(a.address).localeCompare(String(b.address), 'en', { numeric: true }))
}
