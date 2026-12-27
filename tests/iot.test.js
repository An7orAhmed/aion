import './home.js'
import assert from 'node:assert/strict'
import net from 'node:net'
import test from 'node:test'
const { tools: iot } = await import('../apps/iot/server/index.js')
const { readMdns, askMdns } = await import('../apps/iot/server/mdns.js')

const listen = async server => {
  server.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  return server.address().port
}
const packet = (type, body) => {
  const sizes = []
  let left = body.length
  do {
    sizes.push(left % 128 | (left > 127 ? 128 : 0))
    left = Math.floor(left / 128)
  } while (left)
  return Buffer.concat([Buffer.from([type, ...sizes]), body])
}
const text = value => Buffer.concat([Buffer.from([value.length >> 8, value.length & 255]), Buffer.from(value)])

function broker({ code = 0, messages = [], grant = 0 } = {}) {
  const got = []
  const server = net.createServer(socket => {
    let data = Buffer.alloc(0)
    socket.on('error', () => {})
    socket.on('data', chunk => {
      data = Buffer.concat([data, chunk])
      while (data.length > 1) {
        let [size, at, shift] = [0, 1, 0]
        while (data[at] & 128) size |= (data[at++] & 127) << shift, shift += 7
        size |= data[at++] << shift
        if (data.length < at + size) return
        const [head, body] = [data[0], data.subarray(at, at + size)]
        data = data.subarray(at + size)
        got.push({ type: head >> 4, flags: head & 15, body: Buffer.from(body) })
        if (head >> 4 === 1) socket.write(packet(0x20, Buffer.from([0, code])))
        if (head >> 4 === 8) {
          socket.write(packet(0x90, Buffer.from([body[0], body[1], grant])))
          const all = Buffer.concat(messages.map(([topic, value]) => packet(0x30, Buffer.concat([text(topic), Buffer.from(value)]))))
          socket.write(all.subarray(0, 5))
          setTimeout(() => socket.write(all.subarray(5)), 20)
        }
        if (head >> 4 === 3 && (head & 6) === 2) {
          const length = body.readUInt16BE(0)
          socket.write(packet(0x40, body.subarray(2 + length, 4 + length)))
        }
      }
    })
  })
  return { server, got }
}
const plain = { host: '127.0.0.1', encrypted: false }

test('mqtt listen reads split and long messages', async () => {
  const long = 'x'.repeat(300)
  const { server, got } = broker({ messages: [['home/temp', '{"c":21.5}'], ['home/long', long]] })
  const port = await listen(server)
  const out = await iot.listen({ ...plain, port, topic: 'home/#', seconds: 5, limit: 2 })
  assert.deepEqual(out.messages.map(({ topic, value }) => [topic, value]), [['home/temp', { c: 21.5 }], ['home/long', long]])
  assert.equal(got[1].flags, 2)
  assert.equal((await iot.listen({ ...plain, port, topic: 'home/#', seconds: 0.3, limit: 50 })).messages.length, 2)
  server.close()
})
test('mqtt send waits for the answer, refusals are clear', async () => {
  const { server, got } = broker()
  const port = await listen(server)
  assert.equal((await iot.send({ ...plain, port, topic: 'lamp/set', message: 'on', sure: true, retain: true })).confirmed, true)
  const sent = got.find(({ type }) => type === 3)
  assert.deepEqual([sent.flags, sent.body.subarray(12).toString()], [3, 'on'])
  await assert.rejects(iot.send({ ...plain, port, topic: 'lamp/#', message: 'on', sure: true, retain: false }), /topic/)
  server.close()
  const closed = broker({ code: 5 })
  await assert.rejects(iot.listen({ ...plain, port: await listen(closed.server), topic: 'a', seconds: 1, limit: 1 }), /not allowed/)
  closed.server.close()
  const refused = broker({ grant: 0x80 })
  await assert.rejects(iot.listen({ ...plain, port: await listen(refused.server), topic: 'a', seconds: 1, limit: 1 }), /refused/)
  refused.server.close()
  await assert.rejects(iot.send({ ...plain, port, topic: 'a', message: 'b', sure: true, retain: false }), /Cannot reach/)
})
test('modbus reads, writes and names errors', async () => {
  const registers = new Map([[0, 235], [1, 0xFFF6], [2, 1], [3, 0x86A0]])
  const server = net.createServer(socket => socket.on('data', data => {
    const [id, unit, code, address, count] = [data.subarray(0, 2), data[6], data[7], data.readUInt16BE(8), data.readUInt16BE(10)]
    const answer = body => socket.write(Buffer.concat([id, Buffer.from([0, 0, 0, body.length + 1, unit]), body]))
    if (address > 90) return answer(Buffer.from([code | 128, 2]))
    if (code === 3) return answer(Buffer.concat([Buffer.from([3, count * 2]), ...Array.from({ length: count }, (_, i) => {
      const value = registers.get(address + i) || 0
      return Buffer.from([value >> 8, value & 255])
    })]))
    if (code === 1) return answer(Buffer.from([1, 2, 0b00000101, 0b1]))
    if (code === 6) registers.set(address, count)
    answer(data.subarray(7, 12))
  }))
  const at = { host: '127.0.0.1', port: await listen(server), unit: 1 }
  const read = await iot.modbus({ ...at, kind: 'holding', address: 0, count: 4, fields: 'temp:i16be/10 low:i16be total:u32be' })
  assert.deepEqual(read.registers, [235, 65526, 1, 34464])
  assert.deepEqual(read.values, { temp: 23.5, low: -10, total: 100000 })
  assert.deepEqual((await iot.modbus({ ...at, kind: 'coils', address: 0, count: 9 })).bits, [1, 0, 1, 0, 0, 0, 0, 0, 1])
  assert.equal((await iot['modbus-write']({ ...at, kind: 'holding', address: 5, value: 77 })).written, 77)
  assert.equal(registers.get(5), 77)
  await assert.rejects(iot.modbus({ ...at, kind: 'holding', address: 95, count: 1 }), /address/)
  await assert.rejects(iot.modbus({ ...at, kind: 'holding', address: 0, count: 200 }), /125/)
  server.close()
})
test('mdns answers with name compression, bad packets do no harm', () => {
  assert.equal(askMdns(['_http._tcp.local']).toString('hex'), '000000000001000000000000055f68747470045f746370056c6f63616c00000c8001')
  const name = label => Buffer.concat([...label.split('.').map(part => Buffer.concat([Buffer.from([part.length]), Buffer.from(part)])), Buffer.from([0])])
  const record = (owner, type, data) => Buffer.concat([owner, Buffer.from([0, type, 0, 1, 0, 0, 0, 120, data.length >> 8, data.length]), data])
  const service = name('_http._tcp.local')
  const message = Buffer.concat([
    Buffer.from('000084000000000300000000', 'hex'),
    record(service, 12, Buffer.concat([Buffer.from([4]), Buffer.from('lamp'), Buffer.from([0xC0, 12])])),
    record(name('lamp._http._tcp.local'), 33, Buffer.concat([Buffer.from([0, 0, 0, 0, 0, 80]), name('esp.local')])),
    record(name('esp.local'), 1, Buffer.from([192, 168, 1, 9]))
  ])
  assert.deepEqual(readMdns(message), [{ name: '_http._tcp.local', type: 'PTR', value: 'lamp._http._tcp.local' }, { name: 'lamp._http._tcp.local', type: 'SRV', value: { port: 80, target: 'esp.local' } }, { name: 'esp.local', type: 'A', value: '192.168.1.9' }])
  assert.deepEqual(readMdns(Buffer.from('000084000000000100000000c00c', 'hex')), [])
  assert.deepEqual(readMdns(Buffer.from([1, 2])), [])
})
