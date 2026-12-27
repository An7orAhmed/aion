import net from 'node:net'

const WAIT_MS = 5000
const READ = { coils: 1, discrete: 2, holding: 3, input: 4 }
const WRITE = { coils: 5, holding: 6 }
const PROBLEMS = { 1: 'does not know this function', 2: 'has no such address', 3: 'does not take this value or count', 4: 'failed inside', 5: 'is still working on it', 6: 'is busy', 10: 'gateway has no path', 11: 'gateway got no answer from the unit' }
const LIMIT = { coils: 2000, discrete: 2000, holding: 125, input: 125 }

const whole = (name, number, low, high) => {
  if (!Number.isInteger(number) || number < low || number > high) throw new Error(`"${name}" is ${low} to ${high}`)
}

function ask({ host, port, unit }, body) {
  const id = Math.floor(Math.random() * 0xFFFF)
  const head = Buffer.alloc(7)
  head.writeUInt16BE(id, 0)
  head.writeUInt16BE(body.length + 1, 4)
  head[6] = unit
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port, timeout: WAIT_MS }, () => socket.write(Buffer.concat([head, body])))
    let data = Buffer.alloc(0)
    const end = (finish, value) => {
      socket.destroy()
      finish(value)
    }
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      if (data.length < 9 || data.length < 6 + data.readUInt16BE(4)) return
      if (data.readUInt16BE(0) !== id || (data[7] & 127) !== body[0]) return end(reject, new Error(`${host} sent an answer that does not fit the question`))
      if (data[7] & 128) return end(reject, new Error(`The device ${PROBLEMS[data[8]] || `answered error ${data[8]}`}`))
      end(resolve, data.subarray(7, 6 + data.readUInt16BE(4)))
    })
    socket.on('timeout', () => end(reject, new Error(`${host} did not answer in time`)))
    socket.on('error', error => end(reject, new Error(`Cannot reach ${host}:${port}: ${error.code}`)))
    socket.on('close', () => reject(new Error(`${host} closed the connection`)))
  })
}

function frame(code, first, second) {
  const body = Buffer.alloc(5)
  body[0] = code
  body.writeUInt16BE(first, 1)
  body.writeUInt16BE(second, 3)
  return body
}

export async function readModbus({ kind, address, count, ...at }) {
  whole('unit', at.unit, 0, 255)
  whole('address', address, 0, 0xFFFF)
  whole('count', count, 1, LIMIT[kind])
  const answer = await ask(at, frame(READ[kind], address, count))
  const data = answer.subarray(2)
  if (data.length !== answer[1] || data.length !== (READ[kind] > 2 ? count * 2 : Math.ceil(count / 8))) throw new Error('The device sent fewer values than asked')
  return data
}

export async function writeModbus({ kind, address, value, ...at }) {
  whole('unit', at.unit, 0, 255)
  whole('address', address, 0, 0xFFFF)
  whole('value', value, 0, kind === 'coils' ? 1 : 0xFFFF)
  const body = frame(WRITE[kind], address, kind === 'coils' ? value * 0xFF00 : value)
  if (!(await ask(at, body)).equals(body)) throw new Error('The device did not confirm the value, read it again')
}
