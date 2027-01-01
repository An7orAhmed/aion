import { inHome } from './home.js'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { promisify } from 'node:util'
import { startAion } from './browser.js'
import * as engine from '../apps/circuit/vendor/sim/engine.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { readFirmwareBytes } from '../apps/circuit/shared/sim/firmware.js'
import { autoRule } from '../apps/circuit/shared/sim/guess.js'
import { chipPins, chipRule } from '../apps/circuit/shared/sim/mcu.js'
import { libraryOf, measureDesign } from '../apps/circuit/shared/sim/measure.js'
import { firmwareChips } from '../apps/circuit/shared/sim/netlist.js'
import { createTrace } from '../apps/circuit/ui/scope.js'
import { levelsOf, pulseOf } from '../apps/circuit/ui/logic.js'
import { avr, chipBoard, draw, symbols } from './sim-boards.js'

const run = promisify(execFile)
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))
const read = file => fs.readFileSync(new URL(`../apps/circuit/${file}`, import.meta.url))
engine.initSync({ module: read('vendor/sim/engine_bg.wasm') })
const models = libraryOf(engine)
const presets = JSON.parse(read('library/sim/presets.json'))
const measure = (design, options) => measureDesign(engine, design, models, presets, options)
const texts = ({ issues }, level) => issues.filter(issue => issue.level === level).map(({ text }) => text)

test('chips are found by name and their pins by the names of KiCad, Arduino and the makers', () => {
  const modelOf = name => chipRule(name, models).model
  const names = { 'ATmega328P-PU': 'atmega328p', Arduino_UNO_R3: 'atmega328p', STM32F103C8T6: 'stm32f103', STM32F401CCU6: 'stm32f401', 'PIC16F877A-I/P': 'pic16f877a', 'dsPIC30F2010-30I/SP': 'dspic30f2010', 'ESP32-WROOM-32': 'esp32', 'ESP-12E': 'esp8266', 'ESP32-S3-WROOM-1': undefined, 'ATtiny85-20PU': undefined }
  for (const [name, wanted] of Object.entries(names)) assert.equal(modelOf(name), wanted, name)
  const nums = (model, list) => Object.fromEntries(Object.entries(chipPins(models[model], list.map((name, index) => ({ num: String(index + 1), name })))).filter(([, pins]) => pins.length).map(([port, pins]) => [port, pins.map(({ num }) => num).join()]))
  const uno = nums('atmega328p', ['D13', 'A0', 'D1/TX', '5V', 'GND', '~{RESET}/PC6'])
  assert.deepEqual([uno.pb5, uno.pc0, uno.pd1, uno.vcc, uno.avcc, uno.gnd, uno.pc6], ['1', '2', '3', '4', '4', '5', '6'])
  const dspic = nums('dspic30f2010', ['AN0/RB0', 'PWM1H/RE1', 'VDD', 'VSS', '~{MCLR}/VPP'])
  assert.deepEqual([dspic.rb0, dspic.re1, dspic.vdd, dspic.vss, dspic.mclr], ['1', '2', '3', '4', '5'])
})

test('a display gets the size of its name, else the usual one of its driver', () => {
  const pins = ['CS', 'DC', 'MOSI', 'SCK', 'VCC', 'GND'].map((name, index) => ({ num: String(index + 1), name }))
  const sizeOf = value => autoRule({ ref: 'U1', part: 'my:TFT', value }, pins, models, presets).fixed
  assert.deepEqual(['ST7735', 'ST7735 80x160', 'ST7789', 'ST7789 320x240', 'ILI9341', 'ILI9488', 'ILI9341 999x999'].map(value => sizeOf(value).size), [1, 2, 4, 5, 5, 6, 5])
})

const elf = (machine, { entry = 0, address = 0, data = [1, 2, 3, 4], offset = 84, size = data.length } = {}) => {
  const bytes = Buffer.alloc(84 + data.length)
  Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]).copy(bytes)
  bytes.writeUInt16LE(machine, 18)
  bytes.writeUInt32LE(entry, 24)
  bytes.writeUInt32LE(52, 28)
  bytes.writeUInt16LE(32, 42)
  bytes.writeUInt16LE(1, 44)
  for (const [index, value] of [1, offset, address, address, size, size].entries()) bytes.writeUInt32LE(value, 52 + index * 4)
  Buffer.from(data).copy(bytes, 84)
  return bytes
}

test('firmware files: hex, elf and bin load, broken and foreign ones are refused with the reason', () => {
  assert.match(readFirmwareBytes(Buffer.from(avr('blink.hex')), 'blink.hex', 'atmega328p'), /^:/)
  assert.match(readFirmwareBytes(elf(83), 'a.elf', 'atmega328p'), /:0400000001020304F2/)
  assert.match(readFirmwareBytes(elf(40, { address: 0x08000000 }), 'a.elf', 'stm32f103'), /^:020000040800F2/m)
  assert.match(readFirmwareBytes(Buffer.from([1, 2, 3, 4]), 'a.bin', 'stm32f103'), /^:020000040800F2/m)
  const broken = [
    [Buffer.from('hello'), 'a.hex', 'atmega328p'], [Buffer.alloc(0), 'a.hex', 'atmega328p'], [elf(40), 'a.elf', 'atmega328p'],
    [elf(83).subarray(0, 60), 'a.elf', 'atmega328p'], [elf(83, { offset: 0xfffffff0 }), 'a.elf', 'atmega328p'], [elf(83, { size: 0x7fffffff }), 'a.elf', 'atmega328p'],
    [Buffer.from([1, 2]), 'a.bin', 'atmega328p'], [elf(83), 'a.elf', 'dspic30f2010']
  ]
  for (const [index, [bytes, name, model]] of broken.entries()) assert.throws(() => readFirmwareBytes(bytes, name, model), error => error instanceof Error && !/RangeError|TypeError/.test(error.name), `case ${index}`)
})

test('real firmware runs: an LED blinks, a button is read, serial comes back, an LCD shows its text', () => {
  const blink = measure(chipBoard('blink'), { firmware: { U1: avr('blink.hex') }, span: 2.2 })
  assert.deepEqual(texts(blink, 'error'), [])
  const glow = blink.outputs['D1 glow']
  assert.ok(glow.min < 0.01 && glow.max > 0.5 && glow.average > 0.2 * glow.max && glow.average < 0.8 * glow.max, JSON.stringify(glow))
  const echo = measure(chipBoard('blink'), { firmware: { U1: avr('serial_echo.hex') }, send: { U1: 'salam' }, span: 0.4 })
  assert.match(echo.serial.U1, /Got s\r\nGot a\r\nGot l/)
  const lcd = measure(chipBoard('lcd'), { firmware: { U1: avr('lcd_hello.hex') }, span: 1.3 })
  assert.equal(lcd.displays.LCD1[0], 'Hello, KitSim!  ')
  assert.match(lcd.displays.LCD1[1], /^Up 1 s/)
})

test('a chip without firmware stays open and says so, one that stops says why, text for it is refused', () => {
  const empty = measure(chipBoard('blink'), { span: 0.01 })
  assert.ok(texts(empty, 'warn').some(text => /U1: no firmware/.test(text)))
  assert.throws(() => measure(chipBoard('blink'), { send: { U1: 'x' }, span: 0.01 }), /U1 has no firmware/)
  assert.throws(() => measure(chipBoard('blink'), { firmware: { U1: ':0400000001020304FF\n' }, span: 0.01 }), /U1.*Bad HEX checksum on line 1/)
  const chip = firmwareChips(chipBoard('blink', { firmware: 'a.hex' }), models, presets)
  assert.deepEqual(chip.map(({ ref, firmware, model }) => [ref, firmware, model]), [['U1', 'a.hex', 'atmega328p']])
  const esp = { kind: 'symbol', name: 'ESP32-WROOM-32', prefix: 'U', pins: ['3V3', 'GND', 'EN', 'IO2'].map((name, index) => ({ num: String(index + 1), name, x: 0, y: index * 2.54 })), draw: [] }
  const design = draw([['custom:ESP', 'U1', 'ESP32-WROOM-32', 76.2, 50.8, { '3V3': 'V', EN: 'V', GND: 'GND' }], ['kitsim:VoltageSource', 'V1', '3.3', 25.4, 50.8, { P: 'V', N: 'GND' }]], { ...symbols, 'custom:ESP': esp })
  const foreign = readFirmwareBytes(elf(94, { entry: 0x400d0000, address: 0x400d0000, data: [0, 0, 0, 0, 0, 0, 0, 0] }), 'a.elf', 'esp32')
  const stopped = measure(design, { firmware: { U1: foreign }, span: 0.01 })
  assert.ok(texts(stopped, 'error').some(text => /^U1: firmware stopped, ./.test(text)), JSON.stringify(stopped.issues))
  assert.ok(texts(stopped, 'info').some(text => /only bare firmware runs/.test(text)))
})

test('the logic view measures frequency and duty and ignores noise', () => {
  const trace = createTrace(3)
  const rows = Array.from({ length: 1001 }, (_, index) => [index * 1e-5, index % 100 < 25 ? 5 : 0, 2 + (index % 2) * 0.01])
  trace.add(Float64Array.from(rows.flat()))
  const pulse = pulseOf(levelsOf(trace, 1, 0))
  assert.ok(Math.abs(pulse.frequency - 1000) < 1 && Math.abs(pulse.duty - 0.25) < 0.005, JSON.stringify(pulse))
  assert.equal(pulseOf(levelsOf(trace, 2, 0)), null)
  assert.deepEqual(levelsOf(createTrace(3), 1, 0), { started: false, edges: [] })
})

test('the server lists and loads firmware of the project only', { timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const hub = await startAion()
  open.push(hub)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'chip', parent: '~/MyWork', kind: 'sch' }) })
  const file = inHome('MyWork/chip/chip.ahsch')
  fs.writeFileSync(file, JSON.stringify(chipBoard('blink', { firmware: 'fw/echo.hex' })))
  fs.mkdirSync(inHome('MyWork/chip/fw'))
  fs.mkdirSync(inHome('.ssh'), { recursive: true })
  fs.writeFileSync(inHome('.ssh/key.hex'), avr('blink.hex'))
  fs.writeFileSync(inHome('MyWork/chip/fw/echo.hex'), avr('serial_echo.hex'))
  fs.writeFileSync(inHome('MyWork/chip/fw/bad.hex'), 'hello')
  fs.writeFileSync(inHome('MyWork/chip/fw/notes.txt'), 'private')
  fs.writeFileSync(inHome('MyWork/chip/fw/big.bin'), Buffer.alloc(8 * 1024 * 1024 + 1))
  fs.symlinkSync(inHome('.ssh/key.hex'), inHome('MyWork/chip/fw/link.hex'))
  fs.symlinkSync(inHome('MyWork/chip/fw/notes.txt'), inHome('MyWork/chip/fw/text.hex'))
  const ask = async (route, given, extra = {}) => {
    const answer = await fetch(`${hub.url}/api/circuit/${route}?${new URLSearchParams({ project: '~/MyWork/chip', ...given })}`, { headers, ...extra })
    return { status: answer.status, body: await answer.json() }
  }
  const load = (name, model = 'atmega328p') => ask('firmware/hex', { file: name, model })
  const list = await ask('firmware', {})
  assert.deepEqual(list.body.toSorted(), ['fw/bad.hex', 'fw/echo.hex'])
  assert.match((await load('fw/echo.hex')).body.hex, /^:/)
  const refused = [['/etc/hosts.hex'], ['../../.ssh/key.hex'], ['fw/link.hex'], ['fw/text.hex'], ['fw/notes.txt'], ['fw/bad.hex'], ['fw/big.bin', 'stm32f103'], ['fw/none.hex'], ['fw/echo.hex', 'resistor'], ['fw/echo.hex', '__proto__'], ['fw/echo.hex\0.hex'], ['a'.repeat(500) + '.hex']]
  for (const [name, model] of refused) {
    const { status, body } = await load(name, model)
    assert.ok(status >= 400 && status < 500, `${name.slice(0, 40)} ${model} gives ${status}`)
    assert.ok(!body.hex && !/private/.test(body.error))
  }
  assert.equal((await ask('firmware', {}, { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } })).status, 403)
  const simulate = given => ask('simulate', { file: 'chip.ahsch', span: '0.3', ...given })
  assert.match((await simulate({ send: 'U1=salam' })).body.serial.U1, /Got s\r\nGot a\r\nGot l/)
  assert.match((await simulate({ firmware: 'R1=fw/echo.hex' })).body.error, /R1 is no chip/)
  assert.match((await simulate({ firmware: 'U1=fw/none.hex' })).body.error, /No firmware at/)
  const cli = (...args) => run(process.execPath, [new URL('../bin/design.js', import.meta.url).pathname, ...args])
  await cli('set', file, 'U1', '--sim', 'auto', '--sim-firmware', 'fw/other.hex')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).parts.find(({ ref }) => ref === 'U1').sim, { firmware: 'fw/other.hex' })
  await assert.rejects(cli('set', file, 'U1', '--sim-firmware', 'notes.txt'), /must be a .hex/)
})
