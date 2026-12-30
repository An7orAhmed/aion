import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER } from './browser.js'
import { checkWorld, guide, timeOf } from '../apps/studio/shared/world/spec.js'
import { KITS, ROBOT_MOODS, ROBOT_POSES } from '../apps/studio/shared/world/kit.js'
import { LIGHTS, MATERIALS } from '../apps/studio/shared/world/looks.js'
import { planMotion, stateAt } from '../apps/studio/shared/world/timeline.js'
const { tools } = await import('../apps/studio/server/index.js')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const options = { skip, timeout: 120000 }

const [WIDE, TALL] = [320, 180]
let drawn = 0
async function draw(world, times = [1], seconds = 2) {
  const out = inHome(`world${++drawn}.jpg`)
  const { warnings } = await tools.draw3d({ world, seconds, times, out, size: `${WIDE}x${TALL}` })
  const data = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1e8 })
  const mean = (x, y, side = 8) => {
    const sum = [0, 0, 0]
    for (let row = y - side; row < y + side; row++) for (let at = x - side; at < x + side; at++) for (let i = 0; i < 3; i++) sum[i] += data[(row * WIDE + at) * 3 + i]
    return sum.map(value => value / (side * side * 4))
  }
  return { data, warnings, mean, bright: (...place) => mean(...place).reduce((a, b) => a + b) / 3 }
}
const problemsOf = world => checkWorld(world).problems.join('; ')

test('mistakes are named with the closest right word', () => {
  assert.equal(problemsOf({ things: [{ kit: 'robot', mood: 'angry', pose: 'fists' }] }), '')
  assert.match(problemsOf({ things: [{ shape: 'spere' }] }), /spere.*sphere/)
  assert.match(problemsOf({ things: [{ kit: 'person', pose: 'fists' }] }), /pose "fists" is not known/)
  assert.match(problemsOf({ things: [{ kit: 'robot', mood: 'angri' }] }), /angry/)
  assert.match(problemsOf({ things: [{ shape: 'box' }], camera: { shot: 'push', on: 'nobody' } }), /no thing named "nobody"/)
  assert.match(problemsOf({ things: [{ shape: 'box', color: 'red;}' }] }), /color/)
  assert.match(problemsOf({ things: [{ shape: 'box', scatter: { count: 1e9, radius: 3 } }] }), /copies/)
})

test('times follow seconds, spoken lines and the end', () => {
  const clock = { seconds: 8, cues: [0.2, 3, 5.5] }
  assert.deepEqual([1.5, 'line2', 'line2+0.5', '50%', 'end-1'].map(value => timeOf(value, clock)), [1.5, 3, 3.5, 4, 7])
})

test('moves start and end where they should', () => {
  const plan = planMotion({ at: [0, 0, 0], move: [{ time: 1, for: 2, at: [4, 0, 0], ease: 'linear' }] }, { seconds: 5 })
  assert.deepEqual([0, 2, 4].map(time => stateAt(plan, time).at[0]), [0, 2, 4])
})

test('the guide names every light, material, kit, pose and mood', () => {
  const text = guide()
  for (const word of [...Object.keys(LIGHTS), ...Object.keys(MATERIALS), ...Object.keys(KITS), ...Object.keys(ROBOT_POSES), ...ROBOT_MOODS]) assert.ok(text.includes(word), word)
  assert.ok(text.length < 6000, 'the guide costs too many tokens')
})

test('the subject is framed and stands in its own shadow', options, async () => {
  const lit = await draw({ light: 'day', floor: '#ffffff', things: [{ shape: 'box', name: 'box', color: '#cc2020' }], camera: { shot: 'still', on: 'box', side: 0, height: 25 } })
  const [red, green] = lit.mean(WIDE / 2, TALL / 2)
  assert.ok(red > green * 1.6, `middle is ${red} ${green}`)
  assert.deepEqual(lit.warnings, [])
  const row = Array.from({ length: 30 }, (_, i) => lit.bright(10 + i * 10, 130, 3))
  assert.ok(Math.max(...row) - Math.min(...row) > 50, 'no shadow on the floor')
})

test('a lamp goes on and off at its time', options, async () => {
  const world = time => ({ light: { preset: 'night' }, exposure: 0, things: [{ shape: 'sphere', name: 'ball', color: '#ffffff' }], lights: [{ at: [0, 2, 3], aim: 'ball', color: '#ff3010', power: 8, ...time }], camera: { shot: 'still', on: 'ball' } })
  const [on, off] = await Promise.all([draw(world({ until: 1.5 })), draw(world({ until: 0.5 }))])
  const redness = ({ mean }) => { const [red, , blue] = mean(WIDE / 2, TALL / 2); return red / (blue + 1) }
  assert.ok(redness(on) > redness(off) * 1.5, `${redness(on)} and ${redness(off)}`)
})

test('the same world gives the same picture, another time moves it', options, async () => {
  const world = { light: 'studio', things: [{ kit: 'robot', mood: 'happy', pose: 'cheer' }], camera: '360' }
  const [one, two, later] = await Promise.all([draw(world), draw(world), draw(world, [1.6])])
  const apart = (a, b) => a.data.reduce((sum, value, i) => sum + Math.abs(value - b.data[i]), 0) / a.data.length
  assert.ok(apart(one, two) < 0.5, `${apart(one, two)}`)
  assert.ok(apart(one, later) > 2, `${apart(one, later)}`)
})

test('every kit, light and effect draws something', options, async () => {
  const kits = await draw({ light: 'studio', things: Object.keys(KITS).map((kit, i) => ({ kit, size: 1, at: [i % 8 * 1.6, 0, Math.floor(i / 8) * 2] })) })
  assert.ok(kits.data.filter(value => value < 60).length > 500 && kits.data.filter(value => value > 180).length > 500)
  const each = await Promise.all(['burst', 'shockwave', 'beam', 'smoke', 'fire', 'lightning', 'portal'].map(async kind => {
    const world = effects => ({ light: 'night', things: [{ shape: 'box', name: 'box', size: 0.4 }], effects, camera: { shot: 'still', on: 'box', zoom: 0.4 } })
    const [without, withIt] = [await draw(world([]), [0.9]), await draw(world([{ do: kind, on: 'box', time: 0.5, for: 1.4, size: 1 }]), [0.9])]
    return [kind, withIt.data.reduce((sum, value, i) => sum + Math.abs(value - without.data[i]), 0) / withIt.data.length]
  }))
  for (const [kind, change] of each) assert.ok(change > 0.4, `${kind} changes only ${change}`)
})

test('an STL file and a thing kept for later can be used', options, async () => {
  const [a, b, c, d] = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]]
  const stl = `solid a\n${[[a, c, b], [a, b, d], [a, d, c], [b, c, d]].map(face => `facet normal 0 0 0\nouter loop\n${face.map(point => `vertex ${point.join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid a`
  const file = inHome('part.stl')
  fs.writeFileSync(file, stl)
  await tools.keep3d({ name: 'red-flag', parts: [{ shape: 'cylinder', size: [0.05, 2, 0.05] }, { shape: 'box', size: [0.8, 0.5, 0.03], at: [0.4, 1.45, 0], color: '#d01818' }] })
  await assert.rejects(tools.keep3d({ name: 'loop', parts: [{ use: 'loop' }] }), /itself/)
  const { data } = await draw({ light: 'studio', things: [{ shape: 'model', file, size: 1 }, { use: 'red-flag', at: [1.2, 0, 0] }] })
  let reds = 0
  for (let i = 0; i < data.length; i += 3) if (data[i] > data[i + 1] * 2 && data[i] > 60) reds++
  assert.ok(reds > 100, `${reds} red points`)
  await assert.rejects(draw({ things: [{ shape: 'model', file: inHome('none.stl') }] }), /none\.stl|No file/)
})

const pads = [-2, 2].map((x, index) => ({ num: String(index + 1), x, y: 0, w: 1.6, h: 2.6, shape: 'rect' }))
const boardFile = () => {
  const file = inHome('demo.ahpcb')
  fs.writeFileSync(file, JSON.stringify({
    version: 1, kind: 'pcb', layers: 2, outline: { x: 0, y: 0, w: 40, h: 30 }, defs: { R_1206: { name: 'R_1206', draw: [], pads } }, vias: [], texts: [], tracks: [], pours: [], nets: {}, highlights: [],
    parts: [['U1', 20, 15], ['R2', 8, 8], ['R10', 32, 8]].map(([ref, x, y], index) => ({ id: `p${index}`, ref, x, y, side: 'F', rot: 0, value: '10k', footprint: 'R_1206' }))
  }))
  return file
}

test('explode pulls the parts of a board file up', options, async () => {
  const world = move => ({ light: 'studio', room: 'none', things: [{ shape: 'design', file: boardFile(), name: 'pcb', move }], camera: { shot: 'still', side: 30, height: 20 } })
  const [still, apart] = [await draw(world(undefined)), await draw(world({ time: 0, for: 0.5, explode: 1 }))]
  const change = apart.data.reduce((sum, value, i) => sum + Math.abs(value - still.data[i]), 0) / apart.data.length
  assert.ok(change > 1, `only ${change}`)
})

test('a tiny product in the picture is named', options, async () => {
  const world = zoom => ({ light: 'studio', room: 'none', things: [{ shape: 'design', file: boardFile(), name: 'pcb' }], camera: { shot: 'still', on: 'pcb', height: 50, zoom } })
  assert.match((await draw(world(0.4))).warnings.join(), /pcb fills only \d+% of the picture/)
  assert.deepEqual((await draw(world(1))).warnings, [])
})

test('a board is kept once, not in every scene', async () => {
  const { worldPage } = await import('../apps/studio/server/world.js')
  const { withDesigns } = await import('../apps/studio/server/designs.js')
  const { input } = await worldPage({ things: [{ shape: 'design', file: boardFile(), name: 'pcb' }] }, { seconds: 2 })
  const text = JSON.stringify(input)
  assert.ok(text.length < 2000, `${text.length} letters in a scene`)
  const [[board]] = Object.values(JSON.parse(await withDesigns(text)).designs)
  assert.ok(board.isBoard && board.parts.some(({ name, data }) => name === 'U1' && data.length))
})
