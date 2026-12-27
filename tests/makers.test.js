import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const load = async id => (await import(`../apps/${id}/server/index.js`)).tools
const [bytes, radio, workshop] = await Promise.all(['bytes', 'radio', 'workshop'].map(load))

test('crc values of the public catalogue', () => {
  const wanted = { crc8: '0xF4', 'crc8-maxim': '0xA1', 'crc16-modbus': '0x4B37', 'crc16-ccitt': '0x29B1', 'crc16-xmodem': '0x31C3', 'crc16-kermit': '0x2189', 'crc16-arc': '0xBB3D', crc32: '0xCBF43926', 'crc32-c': '0xE3069283', 'crc32-mpeg': '0x0376E6E7' }
  for (const [kind, value] of Object.entries(wanted)) assert.equal(bytes.crc({ data: '123456789', from: 'text', kind }).value, value, kind)
  const frame = bytes.crc({ data: '01 03 00 00 00 0A', from: 'hex', kind: 'crc16-modbus' })
  assert.equal(frame['low byte first'], 'C5 CD')
  assert.equal(bytes.crc({ data: '0x01 0x02 0xFF', from: 'hex', kind: 'sum8' }).value, '0x02')
  assert.throws(() => bytes.crc({ data: '123', from: 'hex', kind: 'crc8' }), /pairs/)
  assert.throws(() => bytes.crc({ data: 'zz', from: 'hex', kind: 'crc8' }), /hex/)
})
test('bytes change form', () => {
  const out = bytes.convert({ data: 'আমি', from: 'text' })
  assert.equal(out.hex, 'E0 A6 86 E0 A6 AE E0 A6 BF')
  assert.equal(bytes.convert({ data: out.base64, from: 'base64' }).text, 'আমি')
  assert.equal(bytes.convert({ data: 'FF FE', from: 'hex' }).text, undefined)
  assert.throws(() => bytes.convert({ data: 'a*b', from: 'base64' }), /base64/)
})
test('pack and unpack', () => {
  const fields = 'id:u8 temp:i16be/100 pressure:u32le volts:f32le name:text4'
  const hex = bytes.pack({ fields, values: { id: 7, temp: -12.34, pressure: 101325, volts: 3.3, name: 'ab' } }).hex
  assert.equal(hex, '07 FB 2E CD 8B 01 00 33 33 53 40 61 62 00 00')
  const { values, left } = bytes.unpack({ data: hex, fields })
  assert.deepEqual([values.id, values.temp, values.pressure, values.name, left], [7, -12.34, 101325, 'ab', 0])
  near(values.volts, 3.3, 1e-6)
  assert.throws(() => bytes.unpack({ data: '01', fields: 'a:u16be' }), /too short/)
  assert.throws(() => bytes.pack({ fields: 'a:u8', values: { a: 256 } }), /a does not fit/)
  assert.throws(() => bytes.unpack({ data: '01', fields: 'a:u9' }), /type/)
})
test('register bits, time and token', () => {
  assert.deepEqual(bytes.bits({ value: '0x1A2B', fields: { EN: '0', MODE: '3:1', TOP: '15:12' } }).fields, { EN: 1, MODE: 5, TOP: 1 })
  assert.equal(bytes.bits({ value: '0xFFFFFFFF', fields: { ALL: '31:0' } }).fields.ALL, 4294967295)
  assert.throws(() => bytes.bits({ value: '1', fields: { X: '1:4' } }), /high:low/)
  assert.equal(bytes.time({ value: '1700000000', zone: 'Asia/Dhaka' }).utc, '2023-11-14T22:13:20.000Z')
  assert.match(bytes.time({ value: '1700000000000', zone: 'Asia/Dhaka' }).local, /2023-11-15 04:13:20/)
  assert.equal(bytes.time({ value: '2023-11-14T22:13:20Z', zone: 'UTC' }).seconds, 1700000000)
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const out = bytes.token({ token: `${part({ alg: 'HS256' })}.${part({ sub: 'sample', exp: 1700000000 })}.c2FtcGxl` })
  assert.deepEqual([out.header.alg, out.expired], ['HS256', true])
  assert.throws(() => bytes.token({ token: 'a.b' }), /three parts/)
})

test('lora airtime matches the Semtech calculator', () => {
  const base = { bytes: 10, bandwidth: 125, coding: 5, preamble: 8, header: true, duty: 1 }
  near(radio.lora({ ...base, spread: 7 })['airtime ms'], 41.216, 1e-4)
  near(radio.lora({ ...base, spread: 12 })['airtime ms'], 991.232, 1e-4)
  near(radio.lora({ ...base, spread: 10, bytes: 20 })['airtime ms'], 370.688, 1e-4)
  assert.throws(() => radio.lora({ ...base, spread: 13 }), /7 to 12|6 to 12/)
})
test('radio link, antenna and power', () => {
  near(radio.link({ mhz: 2400, km: 1, power: 0, sendGain: 0, receiveGain: 0, losses: 0, sensitivity: -100, spare: 0 })['path loss dB'], 100.05, 0.001)
  const link = radio.link({ mhz: 868, km: 2, power: 14, sendGain: 2, receiveGain: 2, losses: 2, sensitivity: -137, spare: 10 })
  near(link['received dBm'], 14 + 2 + 2 - 2 - link['path loss dB'], 1e-3)
  const edge = radio.link({ mhz: 868, km: link['longest km'], power: 14, sendGain: 2, receiveGain: 2, losses: 2, sensitivity: -137, spare: 10 })
  near(edge['margin dB'], 10, 0.01)
  near(radio.antenna({ mhz: 433.92, speed: 1 })['quarter wave mm'], 172.72, 0.001)
  const power = radio.power({ value: 20, unit: 'dBm', ohm: 50 })
  near(power.watts, 0.1, 1e-6)
  near(power['volts rms'], Math.sqrt(5), 1e-4)
  near(radio.power({ value: 1, unit: 'W', ohm: 50 }).dBm, 30, 1e-6)
  near(radio.reflect({ value: 2, unit: 'swr' })['return loss dB'], 9.542, 0.001)
  near(radio.reflect({ value: 10, unit: 'return loss' }).swr, 1.925, 0.001)
  assert.throws(() => radio.reflect({ value: 0.5, unit: 'swr' }), /1 or more/)
})
test('matching network really matches', () => {
  const add = ([a, b], [c, d]) => [a + c, b + d]
  const flip = ([a, b]) => [a / (a * a + b * b), -b / (a * a + b * b)]
  const w = 2 * Math.PI * 868e6
  const reactance = part => part.nH ? w * part.nH * 1e-9 : -1 / (w * part.pF * 1e-12)
  for (const load of [[10, 0], [35, -45], [200, 0], [120, 80], [15, 60], [50, 30]]) {
    const { ways } = radio.match({ mhz: 868, source: 50, load })
    assert.ok(ways.length, String(load))
    for (const { series, shunt, 'shunt at': side } of ways) {
      const across = z => shunt ? flip(add(flip(z), flip([0, reactance(shunt)]))) : z
      const along = z => series ? add(z, [0, reactance(series)]) : z
      const [r, x] = side === 'load' ? along(across(load)) : across(along(load))
      assert.ok(Math.abs(r - 50) < 0.2 && Math.abs(x) < 0.2, `${load} gives ${r} ${x}`)
    }
  }
  assert.throws(() => radio.match({ mhz: 868, source: 50, load: [0, 10] }), /above 0/)
})

test('screws follow ISO', () => {
  const m3 = workshop.screw({ size: 'M3' })
  assert.deepEqual([m3['tap drill mm'], m3['hole mm'].normal, m3.pitch], [2.5, 3.4, 0.5])
  assert.deepEqual([workshop.screw({ size: 'm8' })['tap drill mm'], workshop.screw({ size: 'M8' })['hole mm'].normal], [6.8, 9])
  near(workshop.screw({ size: 'M8' })['stress area mm²'], 36.6, 0.005)
  assert.throws(() => workshop.screw({ size: 'M7.7' }), /M2/)
})
test('metal weight, cutting and bending', () => {
  near(workshop.weight({ shape: 'sheet', size: [1000, 1000, 1], metal: 'steel', count: 1 }).kg, 7.85, 1e-6)
  near(workshop.weight({ shape: 'rod', size: [20, 1000], metal: 'aluminium', count: 2 }).kg, 2 * Math.PI * 100 * 1000 * 2.7e-6, 0.001)
  near(workshop.weight({ shape: 'pipe', size: [50, 2, 1000], metal: 'steel', count: 1 }).kg, 2.368, 0.001)
  assert.throws(() => workshop.weight({ shape: 'pipe', size: [50, 30, 1000], metal: 'steel', count: 1 }), /wall/)
  const cut = workshop.cut({ tool: 6, teeth: 2, material: 'aluminium', depth: 1, width: 3, most: 100000 })
  near(cut.rpm, cut['speed m/min'] * 1000 / (Math.PI * 6), 0.001)
  near(cut['feed mm/min'], cut.rpm * 2 * cut['tooth mm'], 0.001)
  assert.equal(workshop.cut({ tool: 6, teeth: 2, material: 'aluminium', depth: 1, width: 3, most: 10000 }).rpm, 10000)
  const bend = workshop.bend({ thickness: 2, radius: 2, angle: 90, k: 0.44, sides: [50, 30] })
  near(bend['bend allowance mm'], Math.PI / 2 * (2 + 0.88), 0.001)
  near(bend['flat length mm'], 80 - bend['bend deduction mm'], 1e-4)
})
test('gcode and price of a print', async () => {
  const file = inHome('cube.gcode')
  fs.writeFileSync(file, 'G21\nG90\nM82\nM104 S210\nM140 S60\nG92 E0\nG1 Z0.2 F600\nG1 X10 Y10 F6000\nG1 X60 Y10 E2 F1200\nG1 X60 Y60 E4\nG1 E3 F1800\nG1 Z0.4\nG1 E4\nG1 X10 Y60 E6 ; back\n')
  const out = await workshop.gcode({ file, bed: [220, 220, 250], filament: 1.75, density: 1.24 })
  assert.deepEqual([out.layers, out['filament mm'], out.nozzle, out.bed], [2, 6, 210, 60])
  assert.deepEqual(out.size, { x: [10, 60], y: [10, 60], z: [0.2, 0.4] })
  assert.equal(out.fits, true)
  assert.equal((await workshop.gcode({ file, bed: [50, 50, 50], filament: 1.75, density: 1.24 })).fits, false)
  const cost = workshop.print({ grams: 100, hours: 5, spool: 1500, watts: 120, power: 10, machine: 20, fails: 0, markup: 50 })
  assert.deepEqual([cost.filament, cost.electricity, cost.machine, cost.cost, cost.price], [150, 6, 100, 256, 384])
})
