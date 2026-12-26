import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const load = async id => (await import(`../apps/${id}/server/index.js`)).tools
const [chemistry, signals, science] = await Promise.all(['chemistry', 'signals', 'science'].map(load))
const save = (name, list, head = 'v') => {
  fs.writeFileSync(inHome(name), `${head}\n${list.join('\n')}`)
  return inHome(name)
}

test('mass and solution', () => {
  near(chemistry.mass({ formula: 'H2SO4' })['g per mol'], 98.07, 0.0002)
  near(chemistry.mass({ formula: 'CuSO4·5H2O' })['g per mol'], 249.68, 0.0002)
  near(chemistry.mass({ formula: 'Ca₃(PO₄)₂' })['g per mol'], 310.17, 0.0002)
  near(chemistry.mass({ formula: 'K4[Fe(CN)6]', grams: 368.34 }).moles, 1, 0.001)
  near(chemistry.solution({ formula: 'NaCl', molar: 0.5, litres: 0.25, purity: 100 }).grams, 7.305, 0.001)
  near(chemistry.solution({ molar: 1, litres: 0.5, stock: 12 })['take ml of stock'], 41.667, 0.001)
  for (const bad of ['Xx2', 'H2(', 'h2o', '', 'H2)', '(H2]']) assert.throws(() => chemistry.mass({ formula: bad }), Error, bad)
})
test('balance', () => {
  const same = { 'C3H8 + O2 -> CO2 + H2O': 'C3H8 + 5 O2 -> 3 CO2 + 4 H2O', 'KMnO4 + HCl = KCl + MnCl2 + H2O + Cl2': '2 KMnO4 + 16 HCl -> 2 KCl + 2 MnCl2 + 8 H2O + 5 Cl2', 'MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O': 'MnO4^- + 5 Fe^2+ + 8 H^+ -> Mn^2+ + 5 Fe^3+ + 4 H2O', '2 H2 + O2 -> H2O': '2 H2 + O2 -> 2 H2O', 'Cu -> Cu^2+ + e-': 'Cu -> Cu^2+ + 2 e-' }
  for (const [reaction, wanted] of Object.entries(same)) assert.equal(chemistry.balance({ reaction }).balanced, wanted)
  assert.throws(() => chemistry.balance({ reaction: 'H2 -> O2' }), /cannot/)
  assert.throws(() => chemistry.balance({ reaction: 'H2 + O2' }), /Write/)
  assert.throws(() => chemistry.balance({ reaction: 'C + O2 -> CO + CO2' }), /more than one/)
})
test('signals', async () => {
  const rate = 10000
  const wave = Array.from({ length: 5000 }, (_, i) => 1 + 2 * Math.sin(2 * Math.PI * 123.4 * i / rate) + 0.2 * Math.sin(2 * Math.PI * 246.8 * i / rate + 1))
  const file = save('wave.csv', wave)
  const { peaks, distortion, mean } = await signals.spectrum({ file, column: 'v', rate, peaks: 2 })
  near(peaks[0].hertz, 123.4, 0.0005)
  near(peaks[0].size, 2, 0.005)
  near(peaks[1].hertz, 246.8, 0.002)
  near(parseFloat(distortion), 10, 0.02)
  near(mean, 1, 0.02)
  near((await signals.measure({ file, column: 'v', rate })).hertz, 123.4, 0.001)
  const square = await signals.measure({ file: save('square.csv', Array.from({ length: 1000 }, (_, i) => i % 100 < 25 ? 5 : 0)), column: 'v', rate: 1000 })
  assert.deepEqual([square.hertz, square.duty], [10, '25 %'])
  const timed = save('timed.csv', wave.map((item, i) => `${i / rate},${item}`), 't,v')
  near((await signals.measure({ file: timed, column: 'v', time: 't' })).rate, rate, 1e-4)
  await assert.rejects(signals.measure({ file: save('gap.csv', [0, 1, 2, 3, 9, 10, 11, 12, 13].map(t => `${t},1`), 't,v'), column: 'v', time: 't' }), /evenly/)
})
test('filter', async () => {
  const rate = 1000
  const tone = hertz => Array.from({ length: 4000 }, (_, i) => Math.sin(2 * Math.PI * hertz * i / rate))
  const run = async (hertz, more) => {
    const result = await signals.filter({ file: save(`tone.csv`, tone(hertz)), column: 'v', rate, kind: 'low', cutoff: 50, order: 2, live: true, out: inHome(`${Math.random()}.csv`), ...more })
    return result['rms after'] / result['rms before']
  }
  near(await run(50), Math.SQRT1_2, 0.01)
  near(await run(50, { order: 5 }), Math.SQRT1_2, 0.01)
  near(await run(50, { kind: 'high', order: 3 }), Math.SQRT1_2, 0.01)
  near(await run(50, { live: false }), 0.5, 0.01)
  assert.ok(await run(5) > 0.99)
  const out = inHome('strong.csv')
  await signals.filter({ file: save('fast.csv', tone(300)), column: 'v', rate, kind: 'low', cutoff: 50, order: 4, live: true, out })
  const settled = fs.readFileSync(out, 'utf8').trim().split('\n').slice(1001).map(line => Number(line.split(',')[1]))
  near(Math.sqrt(2 * settled.reduce((total, item) => total + item * item, 0) / settled.length), (Math.tan(0.05 * Math.PI) / Math.tan(0.3 * Math.PI)) ** 4, 0.01)
  await assert.rejects(run(5, { cutoff: 600 }), /cutoff/)
})
test('science sandbox', { skip: (process.platform !== 'darwin' && 'macOS only') || (process.env.OFFLINE && 'offline'), timeout: 120000 }, async () => {
  await assert.rejects(science.run({ kit: 'tiny', code: 'print(1)', seconds: 5 }), /science.setup/)
  await assert.rejects(science.setup({ kit: 'tiny', packages: ['--index-url=http://x'] }), /not a package/)
  await assert.rejects(science.setup({ kit: '../x', packages: ['six'] }), /short name/)
  const { packages } = await science.setup({ kit: 'tiny', packages: ['six'] })
  assert.ok(packages.some(item => item.startsWith('six ')))
  assert.ok('tiny' in (await science.kits()).ready)
  fs.mkdirSync(inHome('input'))
  fs.writeFileSync(inHome('input/a.txt'), 'seen')
  fs.writeFileSync(inHome('private.txt'), 'hidden')
  const code = `
import os, sys, socket, subprocess, six
print(open(sys.argv[1] + '/a.txt').read())
os.makedirs('sub'); open('sub/result.txt', 'w').write('made')
def attempt(name, work):
  try: work(); print('LEAK', name)
  except Exception: print('blocked', name)
attempt('read', lambda: open(${JSON.stringify(inHome('private.txt'))}).read())
attempt('list', lambda: os.listdir(${JSON.stringify(process.env.HOME)}))
attempt('write', lambda: open(sys.argv[1] + '/b.txt', 'w'))
attempt('network', lambda: socket.create_connection(('1.1.1.1', 443), 3))
attempt('local', lambda: socket.create_connection(('127.0.0.1', 9999), 3))
attempt('shell', lambda: subprocess.run(['/bin/sh', '-c', 'true'], check=True))
attempt('open', lambda: subprocess.run(['/usr/bin/open', '-g', '/'], check=True))
attempt('kill', lambda: os.kill(os.getppid(), 0))
`
  const result = await science.run({ kit: 'tiny', code, folder: inHome('input'), out: inHome('output'), seconds: 30 })
  assert.ok(result.worked, result.problem)
  assert.ok(result.output.startsWith('seen') && !result.output.includes('LEAK') && result.output.match(/blocked/g).length === 8, result.output)
  assert.equal(fs.readFileSync(inHome('output/sub/result.txt'), 'utf8'), 'made')
  const slow = await science.run({ kit: 'tiny', code: 'while True: pass', seconds: 1 })
  assert.ok(!slow.worked && /Stopped/.test(slow.problem))
  assert.match((await science.run({ kit: 'tiny', code: '1/0', seconds: 5 })).problem, /ZeroDivisionError/)
  await assert.rejects(science.run({ kit: 'tiny', code: '1', folder: process.env.HOME, seconds: 5 }), /one project folder/)
})
