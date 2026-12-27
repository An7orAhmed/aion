import crypto from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'

const WAIT_MS = 10000
const KEEP_ALIVE_S = 120
const MAX_PACKET = 1024 * 1024
const REFUSED = { 1: 'wants another MQTT version', 2: 'refused the client name', 3: 'is not ready', 4: 'says the user name or password is wrong', 5: 'says this user is not allowed' }

const short = number => Buffer.from([number >> 8, number & 0xFF])
const word = text => {
  const data = Buffer.from(text, 'utf8')
  if (data.length > 0xFFFF) throw new Error('Text is too long for MQTT')
  return Buffer.concat([short(data.length), data])
}

function pack(type, ...parts) {
  const body = Buffer.concat(parts)
  const sizes = []
  let left = body.length
  do {
    sizes.push(left % 128 | (left > 127 ? 128 : 0))
    left = Math.floor(left / 128)
  } while (left)
  return Buffer.concat([Buffer.from([type, ...sizes]), body])
}

function createReader(onPacket) {
  let data = Buffer.alloc(0)
  return chunk => {
    data = Buffer.concat([data, chunk])
    while (data.length > 1) {
      let [size, at, scale] = [0, 1, 1]
      while (true) {
        if (at >= data.length) return
        const byte = data[at++]
        size += (byte & 127) * scale
        scale *= 128
        if (!(byte & 128)) break
        if (at > 4) throw new Error('The broker sent something that is not MQTT')
      }
      if (size > MAX_PACKET) throw new Error('A message is larger than 1 MB')
      if (data.length < at + size) return
      onPacket(data[0] >> 4, data[0] & 15, data.subarray(at, at + size))
      data = data.subarray(at + size)
    }
  }
}

export async function openMqtt({ host, port, encrypted, user, password }) {
  const socket = encrypted ? tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }) }) : net.connect({ host, port })
  const waiting = new Map()
  let onMessage = () => {}
  let failure = null
  const fail = error => {
    failure ??= error
    for (const { reject } of waiting.values()) reject(failure)
    waiting.clear()
    socket.destroy()
  }
  const answerTo = type => new Promise((resolve, reject) => {
    if (failure) return reject(failure)
    const timer = setTimeout(() => fail(new Error(`${host} did not answer in time`)), WAIT_MS)
    const end = finish => value => {
      clearTimeout(timer)
      finish(value)
    }
    waiting.set(type, { resolve: end(resolve), reject: end(reject) })
  })
  const read = createReader((type, flags, body) => {
    if (type !== 3) {
      waiting.get(type)?.resolve(body)
      waiting.delete(type)
      return
    }
    const quality = flags >> 1 & 3
    const end = 2 + body.readUInt16BE(0)
    if (quality === 1) socket.write(pack(0x40, body.subarray(end, end + 2)))
    onMessage({ topic: body.toString('utf8', 2, end), data: Buffer.from(body.subarray(end + (quality ? 2 : 0))), isKept: Boolean(flags & 1) })
  })
  socket.on('data', chunk => {
    try {
      read(chunk)
    } catch (error) {
      fail(error)
    }
  })
  socket.on('error', error => fail(new Error(`Cannot reach ${host}:${port}: ${error.code || error.message}`)))
  socket.on('close', () => fail(new Error(`${host} closed the connection`)))

  const flags = 2 | (user ? 128 : 0) | (password ? 64 : 0)
  socket.once(encrypted ? 'secureConnect' : 'connect', () => socket.write(pack(0x10, word('MQTT'), Buffer.from([4, flags]), short(KEEP_ALIVE_S), word(`aion-${crypto.randomBytes(6).toString('hex')}`), ...(user ? [word(user)] : []), ...(password ? [word(password)] : []))))
  const [, code] = await answerTo(2)
  if (code) {
    socket.destroy()
    throw new Error(`${host} ${REFUSED[code] || `refused with code ${code}`}`)
  }
  return {
    onMessage: listener => (onMessage = listener),
    subscribe: async topic => {
      const answer = answerTo(9)
      socket.write(pack(0x82, short(1), word(topic), Buffer.from([0])))
      if ((await answer)[2] === 0x80) throw new Error(`${host} refused the topic ${topic}`)
    },
    publish: async (topic, message, { sure, retain }) => {
      const answer = sure ? answerTo(4) : null
      const data = pack(0x30 | (sure ? 2 : 0) | (retain ? 1 : 0), word(topic), ...(sure ? [short(2)] : []), Buffer.from(message, 'utf8'))
      await new Promise((resolve, reject) => socket.write(data, error => error ? reject(error) : resolve()))
      await answer
    },
    failed: () => failure,
    close: () => {
      if (!failure) socket.end(pack(0xE0))
    }
  }
}
