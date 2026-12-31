import crypto from 'node:crypto'

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX_PAYLOAD = 1024 * 1024
const MAX_WAITING = 32 * 1024 * 1024
const CLOSE = { opcode: 8, payload: Buffer.alloc(0) }
const clients = new Set()
const listeners = new Set()

export function onBroadcast(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function encode(opcode, payload) {
  const len = payload.length
  const head = len < 126 ? Buffer.alloc(2) : len < 65536 ? Buffer.alloc(4) : Buffer.alloc(10)
  head[0] = 0x80 | opcode
  if (len < 126) head[1] = len
  else if (len < 65536) {
    head[1] = 126
    head.writeUInt16BE(len, 2)
  } else {
    head[1] = 127
    head.writeBigUInt64BE(BigInt(len), 2)
  }
  return Buffer.concat([head, payload])
}

function decode(buf) {
  if (buf.length < 2) return null
  const opcode = buf[0] & 0x0f
  const masked = buf[1] & 0x80
  if (!masked) return { ...CLOSE, size: buf.length }
  let len = buf[1] & 0x7f
  let offset = 2
  if (len === 126) {
    if (buf.length < 4) return null
    len = buf.readUInt16BE(2)
    offset = 4
  } else if (len === 127) {
    if (buf.length < 10) return null
    len = Number(buf.readBigUInt64BE(2))
    offset = 10
  }
  if (len > MAX_PAYLOAD) return { ...CLOSE, size: buf.length }
  const maskAt = offset
  offset += 4
  if (buf.length < offset + len) return null
  const payload = Buffer.from(buf.subarray(offset, offset + len))
  for (let i = 0; i < len; i++) payload[i] ^= buf[maskAt + (i % 4)]
  return { opcode, payload, size: offset + len }
}

function send(client, data) {
  if (client.socket.destroyed) return
  client.socket.write(encode(1, Buffer.from(JSON.stringify(data))))
}

export function broadcast(data) {
  for (const fn of listeners) {
    try {
      fn(data)
    } catch {}
  }
  if (!clients.size) return
  const frame = encode(1, Buffer.from(JSON.stringify(data)))
  for (const { socket } of clients) {
    if (socket.writableLength > MAX_WAITING) socket.destroy()
    else if (!socket.destroyed) socket.write(frame)
  }
}

export const clientCount = () => clients.size

function accept(req, socket, allowed) {
  const key = req.headers['sec-websocket-key']
  const origin = (req.headers.origin || '').replace(/^https?:\/\//, '')
  if (!allowed.has(req.headers.host || '') || !allowed.has(origin) || !key || req.headers.upgrade?.toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    return false
  }
  const digest = crypto.createHash('sha1').update(key + GUID).digest('base64')
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${digest}\r\n\r\n`)
  socket.setNoDelay(true)
  return true
}

function readFrames(socket, onFrame) {
  let buf = Buffer.alloc(0)
  socket.on('data', chunk => {
    buf = Buffer.concat([buf, chunk])
    for (let frame = decode(buf); frame; frame = decode(buf)) {
      buf = buf.subarray(frame.size)
      if (frame.opcode === 8) {
        socket.end(encode(8, Buffer.alloc(0)))
        onFrame(frame)
        return
      }
      if (frame.opcode === 9) socket.write(encode(10, frame.payload))
      onFrame(frame)
    }
  })
}

export function handleUpgrade(req, socket, { allowed, onConnect }) {
  if (!accept(req, socket, allowed)) return
  const client = { socket, alive: true }
  clients.add(client)
  readFrames(socket, ({ opcode }) => {
    if (opcode === 8) clients.delete(client)
    if (opcode === 10) client.alive = true
  })
  const drop = () => clients.delete(client)
  socket.on('close', drop)
  socket.on('error', drop)
  onConnect?.(data => send(client, data))
}

export function openChannel(req, socket, { allowed, onMessage, onClose }) {
  if (!accept(req, socket, allowed)) return null
  const write = (opcode, data) => {
    if (!socket.destroyed && socket.writable) socket.write(encode(opcode, data))
  }
  readFrames(socket, ({ opcode, payload }) => {
    if (opcode !== 1) return
    let message = null
    try {
      message = JSON.parse(payload.toString())
    } catch {}
    if (message) onMessage(message)
  })
  socket.on('error', () => {})
  socket.on('close', onClose)
  return {
    json: data => write(1, Buffer.from(JSON.stringify(data))),
    binary: data => write(2, data),
    backlog: () => socket.writableLength,
    close: () => {
      if (!socket.destroyed && socket.writable) socket.end(encode(8, Buffer.alloc(0)))
    }
  }
}

setInterval(() => {
  for (const c of clients) {
    if (!c.alive) {
      c.socket.destroy()
      clients.delete(c)
      continue
    }
    c.alive = false
    if (!c.socket.destroyed) c.socket.write(encode(9, Buffer.alloc(0)))
  }
}, 25000).unref()
