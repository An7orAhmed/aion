import { RAD, add, clamp, cornersOf, joinBounds, mix, mixAll, movedBounds, placed, randomFrom, scaled, seedOf, sub, times, unit } from './math.js'
import { GRADES, LIGHTS, MATERIALS, PATTERNS, colorOf } from './looks.js'
import { KITS } from './kit.js'
import { floorOf, MOST_COPIES, QUALITY, listOf, timeOf } from './spec.js'
import { planMotion, stateAt } from './timeline.js'
import { fitDistance, planCamera, unionOf } from './camera.js'
import { STRIDE, meshKey, shapeOf } from './mesh.js'
import { EFFECTS_3D } from './effects.js'
import { COPY_SIZE, openRenderer } from './render.js'

const SHUTTER = 1 / 60
const TRAIL = 60
const PROBES = 3
const SHINY = 0.3
const KIT_PARTS = ['picture', 'pose', 'mood', 'eyes', 'skin', 'hair', 'legs', 'roof', 'lit']
const WIDE_KITS = ['cloud']
const SIDES = [24, -26, 48, -50, 75, -75, 105, -105, 150, 180]

const lightOf = light => light && typeof light === 'object' ? light : { preset: light }

function lookOf(world, light) {
  const given = lightOf(light)
  const preset = LIGHTS[given.preset || 'studio']
  const { side, height, power, color, soft, sky } = { ...preset, ...Object.fromEntries(Object.entries(given).filter(([key]) => !['preset', 'time', 'for', 'sweep'].includes(key))) }
  const flat = Math.cos(height * RAD)
  const keyDir = [Math.sin(side * RAD) * flat, Math.sin(height * RAD), Math.cos(side * RAD) * flat]
  const keyColor = scaled(colorOf(color), power * 0.62)
  const [low, high] = [scaled(colorOf(preset.low), 1), scaled(colorOf(preset.high), 1)]
  const boxes = Array.from({ length: 4 }, (_, i) => preset.boxes[i])
  const dirs = boxes.map(box => box ? unit(box.dir) : [0, 0, 1])
  const glows = boxes.map(box => box ? scaled(colorOf(box.color), box.power) : [0, 0, 0])
  const domeOf = dir => {
    const base = mixAll(low, high, clamp(dir[1] * 1.1))
    const boxed = dirs.reduce((sum, way, i) => boxes[i] ? add(sum, scaled(glows[i], Math.max(0, way[0] * dir[0] + way[1] * dir[1] + way[2] * dir[2]) ** 6 * boxes[i].size[0] * boxes[i].size[1] * 0.8)) : sum, [0, 0, 0])
    return scaled(add(add(base, boxed), scaled(keyColor, (preset.clouds || 0) * 0.05)), sky)
  }
  const wanted = world.floor === undefined ? preset.floor : world.floor === false ? null : typeof world.floor === 'string' && !world.floor.startsWith('#') ? { material: world.floor } : { ...(preset.floor || {}), ...floorOf(world.floor) }
  const surface = wanted && MATERIALS[wanted.material || 'matte']
  const floor = wanted && { ...surface, rough: wanted.rough ?? surface.rough, color: colorOf(wanted.color || surface.color || preset.floor?.color || '#cccccc'), pattern: PATTERNS.indexOf(surface.pattern || 'plain'), bump: surface.bump || 0, coat: surface.coat || 0, soft: surface.soft || 0, isShiny: (wanted.rough ?? surface.rough) < 0.5 || Boolean(surface.coat) }
  const skyLight = domeOf([0, 1, 0])
  const floorLit = floor ? floor.color.map((value, i) => value * (1 - floor.metal * 0.6) * (keyColor[i] * keyDir[1] + skyLight[i])) : [0, 0, 0]
  const back = world.back ? colorOf(world.back) : preset.back ? colorOf(preset.back) : null
  const fogColor = back || mixAll(low, keyColor, 0.12)
  const rims = preset.pair ? [['pair', 0], ['pair', 1]] : preset.rim ? [['rim', 0]] : []
  return { preset, keyDir, keyColor, soft, low, high, back, floor, floorLit, floorEdge: floor && back ? mixAll(floorLit, back, 0.35) : back || low, bounce: floor ? scaled(floorLit, 0.62) : scaled(low, 0.3), fog: world.fog || 0, fogColor, clouds: preset.clouds || 0, sun: preset.sun || 0, stars: preset.stars || 0, moon: preset.moon || 0, boxDirs: dirs.flat(), boxColors: glows.flat(), boxSizes: boxes.flatMap(box => box ? box.size : [0, 0]), domeOf, rims, lamps: [], aim: AIMS[given.preset || 'studio'] ?? 0.27 }
}

const AIMS = { dramatic: 0.1, night: 0.06, neon: 0.09, space: 0.08, product: 0.13, sunset: 0.2, soft: 0.42, studio: 0.38 }
const BLENDED = ['keyDir', 'keyColor', 'low', 'high', 'floorLit', 'floorEdge', 'bounce', 'fogColor', 'boxDirs', 'boxColors', 'boxSizes']
const SCALARS = ['soft', 'clouds', 'sun', 'stars', 'moon', 'aim']
function blendLooks(a, b, k) {
  if (k <= 0) return a
  if (k >= 1) return { ...b, lamps: a.lamps }
  const both = Object.fromEntries([...BLENDED.map(key => [key, mixAll(a[key], b[key], k)]), ...SCALARS.map(key => [key, mix(a[key], b[key], k)])])
  const back = a.back && b.back ? mixAll(a.back, b.back, k) : k < 0.5 ? a.back : b.back
  const floor = a.floor && b.floor ? { ...a.floor, color: mixAll(a.floor.color, b.floor.color, k) } : k < 0.5 ? a.floor : b.floor
  return { ...a, ...both, keyDir: unit(both.keyDir), back, floor, domeOf: dir => mixAll(a.domeOf(dir), b.domeOf(dir), k) }
}
function turned(look, degrees) {
  if (!degrees) return look
  const [c, s] = [Math.cos(degrees * RAD), Math.sin(degrees * RAD)]
  const around = ([x, y, z]) => [x * c + z * s, y, z * c - x * s]
  return { ...look, keyDir: around(look.keyDir), boxDirs: [0, 3, 6, 9].flatMap(i => around(look.boxDirs.slice(i, i + 3))), domeOf: ([x, y, z]) => look.domeOf([x * c - z * s, y, z * c + x * s]) }
}

function copiesOf({ repeat, ring, scatter }, seed) {
  const random = randomFrom(seed)
  const spin = () => (random() - 0.5) * 2
  if (repeat) {
    const { count, step, jitter = 0 } = repeat
    return Array.from({ length: count[0] * count[1] * count[2] }, (_, i) => {
      const at = [i % count[0], Math.floor(i / count[0]) % count[1], Math.floor(i / count[0] / count[1])]
      return { at: at.map((value, k) => (value - (k === 1 ? 0 : (count[k] - 1) / 2)) * step[k] + (k === 1 ? 0 : spin() * jitter * step[k])), turn: 0, scale: 1 }
    })
  }
  if (ring) return Array.from({ length: ring.count }, (_, i) => ({ at: [Math.sin(i / ring.count * 2 * Math.PI) * ring.radius, 0, Math.cos(i / ring.count * 2 * Math.PI) * ring.radius], turn: i / ring.count * 360, scale: 1 }))
  if (!scatter) return [{ at: [0, 0, 0], turn: 0, scale: 1 }]
  const { count, radius, gap = 0, vary = 0.35 } = scatter
  const taken = []
  const space = Math.sqrt((radius * radius - gap * gap) / count) * 0.75
  return Array.from({ length: count }, () => {
    let best
    for (let i = 0; i < 12; i++) {
      const turn = random() * 2 * Math.PI
      const far = Math.sqrt(gap * gap + random() * Math.max(0, radius * radius - gap * gap))
      const at = [Math.sin(turn) * far, 0, Math.cos(turn) * far]
      const near = taken.reduce((least, other) => Math.min(least, Math.hypot(at[0] - other[0], at[2] - other[2])), Infinity)
      if (!best || near > best.near) best = { at, near }
      if (near > space) break
    }
    taken.push(best.at)
    return { at: best.at, turn: random() * 360, scale: 1 + spin() * vary }
  })
}

const PARTICLE = {
  snow: { count: 420, size: 0.012, color: '#ffffff', material: 'snow' },
  rain: { count: 520, size: [0.0022, 0.14, 0.0022], color: '#cfe2f2', material: 'glow', opacity: 0.4 },
  dust: { count: 170, size: 0.003, color: '#fff2d8', material: 'glow', opacity: 0.4 },
  sparks: { count: 150, size: 0.008, color: '#ff9b3d', material: 'neon' },
  confetti: { count: 260, size: [0.022, 0.0012, 0.013], color: null, material: 'satin' },
  bubbles: { count: 80, size: 0.035, color: '#eaf8ff', material: 'glass' }
}
const PARTY = ['#ff4d6d', '#ffd166', '#06d6a0', '#4cc9f0', '#9b5de5']

function particleAt(kind, { x, y, z, u }, time, reach) {
  const wrap = value => (value % 1 + 1) % 1
  const wave = Math.sin(time * (0.6 + u) + u * 40)
  const wide = 2.4 * reach
  const at = (dx, height, dz) => [(wrap(x + dx) - 0.5) * wide, height * reach * 1.9, (wrap(z + dz) - 0.5) * wide]
  if (kind === 'snow') return { at: at(wave * 0.012 + time * 0.012, wrap(y - time * (0.05 + u * 0.04)), wave * 0.01), turn: [0, 0, 0] }
  if (kind === 'rain') return { at: at(0, wrap(y - time * (0.95 + u * 0.3)), 0), turn: [0, 0, 2] }
  if (kind === 'dust') return { at: at(wave * 0.02 + time * 0.006, wrap(y + wave * 0.01 + time * 0.004), wave * 0.015), turn: [0, 0, 0] }
  if (kind === 'bubbles') return { at: at(wave * 0.015, wrap(y + time * (0.05 + u * 0.05)), 0), turn: [0, 0, 0] }
  if (kind === 'confetti') return { at: at(wave * 0.03, wrap(y - time * (0.1 + u * 0.08)), wave * 0.02), turn: [time * 300 * (0.5 + u) + u * 360, u * 720, time * 210 * u] }
  const age = wrap(y + time * (0.35 + u * 0.3))
  const push = reach * (0.35 + u * 0.8)
  const turn = x * 2 * Math.PI
  return { at: [Math.sin(turn) * push * age * z, Math.max(0, reach * (2.6 * age * (0.4 + u * 0.6) - 2.6 * age * age)), Math.cos(turn) * push * age * z], turn: [0, 0, 0], scale: 1 - age }
}

const PLATE = ['front', 'back', 'edge']
const SMALL_SHARE = { whole: 0.3, part: 0.05 }
const burstOf = move => listOf(move).filter(({ explode }) => explode !== undefined).map(({ time, for: length, ease, explode }) => ({ time, for: length, ease, explode }))

export async function openStage(world, { canvas, width, height, seconds, cues = [], hasWords = false, models = {}, pictures = {}, designs = {} }) {
  const clock = { seconds, cues }
  const renderer = openRenderer(canvas, { width, height })
  const lightSteps = (Array.isArray(world.light) ? world.light : [world.light]).map(light => ({ look: lookOf(world, light), from: timeOf(lightOf(light).time ?? 0, clock), length: lightOf(light).for ?? 1.5, sweep: lightOf(light).sweep || 0 }))
  const look = lightSteps[0].look
  let gainNow = 1
  const lookAt = time => {
    let now = look
    for (const { look: next, from, length } of lightSteps.slice(1)) now = blendLooks(now, next, length ? clamp((time - from) / length) : Number(time >= from))
    const lamps = look.lamps.map(lamp => ({ ...lamp, color: scaled(lamp.color, lampPower(lamp, time)) }))
    if (world.back) now = { ...now, back: scaled(now.back, 1 / gainNow), floorEdge: look.floor ? now.floorEdge : scaled(now.back, 1 / gainNow) }
    return { ...turned(now, lightSteps.at(-1).sweep * (time / seconds - 0.5)), lamps }
  }
  const lampPower = ({ from = 0, until = Infinity, flicker = 0 }, time) => {
    if (time >= until) return 0
    if (time < from) return 0
    const start = clamp((time - from) / 0.25)
    const wave = 0.5 + 0.25 * Math.sin(time * 23) + 0.25 * Math.sin(time * 41 + 1)
    return start * (1 - flicker * wave)
  }
  const seed = (world.seed ?? 1) * 7919
  const meshes = new Map()
  const batches = new Map()
  const overrides = new Map()
  const images = Object.fromEntries(await Promise.all(Object.entries(pictures).map(async ([file, data]) => {
    const image = new Image()
    image.src = data
    await image.decode()
    return [file, renderer.picture(image)]
  })))
  const decoded = Object.fromEntries(Object.entries(models).map(([file, text]) => [file, new Float32Array(Uint8Array.from(atob(text), char => char.charCodeAt(0)).buffer)]))
  const partsOf = (parts, key) => parts.map((part, i) => {
    const file = `${key}/${i}`
    if (part.parts) return { name: part.name, isBoard: part.isBoard, parts: partsOf(part.parts, file) }
    decoded[file] = new Float32Array(Uint8Array.from(atob(part.data), char => char.charCodeAt(0)).buffer)
    return { name: part.name, shape: 'raw', file, material: part.material, color: '#ffffff', picture: part.picture && file, art: part.picture }
  })
  const arts = []
  const gather = part => part.parts ? part.parts.forEach(gather) : part.art && arts.push(part)
  const products = Object.fromEntries(Object.entries(designs).map(([key, parts]) => [key, partsOf(parts, key)]))
  Object.values(products).flat().forEach(gather)
  await Promise.all(arts.map(async ({ art, picture }) => {
    const image = new Image()
    image.src = art
    await image.decode()
    images[picture] = renderer.picture(image)
  }))
  let serial = 0

  const meshOf = thing => {
    const key = meshKey(thing)
    if (!meshes.has(key)) {
      const { data, bounds, count } = shapeOf(thing, decoded)
      meshes.set(key, { key, data, bounds, count, buffer: renderer.upload(data) })
    }
    return meshes.get(key)
  }
  const surfaceOf = ({ material = 'satin', color, rough }) => {
    const base = MATERIALS[material]
    return { ...base, rough: rough ?? base.rough, tone: colorOf(color || base.color || '#d5d9df'), code: PATTERNS.indexOf(base.pattern || 'plain') }
  }
  const restOf = (thing, mesh) => {
    const [low, high] = mesh.bounds
    const middle = (low[1] + high[1]) / 2
    if (!thing.turn || (!thing.turn[0] && !thing.turn[2]) || thing.shape === 'tube') return { middle, lift: middle }
    const m = placed([0, 0, 0], thing.turn)
    let least = Infinity
    for (let i = 0; i < mesh.data.length; i += STRIDE) least = Math.min(least, m[1] * mesh.data[i] + m[5] * (mesh.data[i + 1] - middle) + m[9] * mesh.data[i + 2])
    return { middle, lift: -least }
  }

  const build = (thing, parent) => {
    const path = [parent?.path, thing.name].filter(Boolean).join('/')
    const node = { thing, path, name: thing.name, copies: copiesOf(thing, seed + seedOf(path || String(++serial))), plan: planMotion(thing, clock), swing: thing.swing, roll: thing.roll, phase: serial++ * 1.7 }
    const design = thing.shape === 'design' && products[`${thing.file}|${thing.mask}`]
    if (thing.shape && !design) {
      node.mesh = meshOf(thing)
      node.surface = surfaceOf(thing)
      Object.assign(node, restOf(thing, node.mesh))
      node.bounds = node.mesh.bounds
      node.children = []
      return node
    }
    const kit = thing.kit && KITS[thing.kit]
    const parts = design || (kit ? kit.make(thing.color || kit.color, { seed: seedOf(path || `${thing.kit}${serial}`), ...Object.fromEntries(KIT_PARTS.filter(key => thing[key] !== undefined).map(key => [key, thing[key]])) }) : thing.parts || world.define[thing.use])
    const isWhole = design?.length === 1 && design[0].parts
    node.children = parts.map(part => build(isWhole ? { ...part, move: burstOf(thing.move) } : part, { path }))
    node.bounds = joinBounds(node.children.map(child => boundsIn(child, 0)))
    node.unit = 1
    if (design || thing.size !== undefined) {
      const size = thing.size ?? 1
      const wide = sub(node.bounds[1], node.bounds[0])
      node.unit = Array.isArray(size) ? Math.min(...size.map((side, i) => side / wide[i])) : size / (kit ? kit.tall : Math.max(...wide))
    }
    node.isSolid = !thing.parts
    spread(node)
    node.middle = node.isSolid ? (node.bounds[0][1] + node.bounds[1][1]) / 2 : 0
    const turned = node.isSolid && thing.turn && (thing.turn[0] || thing.turn[2]) ? movedBounds(times(placed([0, 0, 0], thing.turn), placed([0, -node.middle, 0])), node.bounds) : null
    node.lift = turned ? -turned[0][1] : design ? node.middle - node.bounds[0][1] : node.middle
    return node
  }

  function spreadBoard({ children }) {
    const plate = children.filter(({ name }) => PLATE.includes(name))
    const [low, high] = joinBounds(plate.map(child => boundsIn(child, 0)))
    const middle = (low[1] + high[1]) / 2
    const reach = Math.max(high[0] - low[0], high[2] - low[2])
    const heightOf = child => {
      const [from, to] = boundsIn(child, 0)
      return to[1] - from[1]
    }
    const rest = children.filter(child => !plate.includes(child)).sort((one, other) => heightOf(one) - heightOf(other))
    rest.forEach((child, i) => {
      const [from, to] = boundsIn(child, 0)
      const side = from[1] + to[1] < middle * 2 ? -1 : 1
      child.apart = [0, side * reach * (child.name === 'chips' ? 0.07 : 0.14 + 0.2 * i / rest.length), 0]
    })
  }
  function spread(node) {
    if (node.thing.isBoard) return spreadBoard(node)
    const [low, high] = node.bounds
    const [wide, tall, deep] = sub(high, low)
    const center = scaled(add(low, high), 0.5)
    const gap = Math.max(tall * 0.35, Math.max(wide, deep) * 0.1)
    const stacked = []
    for (const child of node.children) {
      const [from, to] = boundsIn(child, 0)
      const size = sub(to, from)
      const off = sub(scaled(add(from, to), 0.5), center)
      const isAside = Math.max(size[0] / wide, size[2] / deep) < 0.4 && Math.max(Math.abs(off[0]) / wide, Math.abs(off[2]) / deep) > 0.38
      if (isAside) child.apart = Math.abs(off[0]) / wide > Math.abs(off[2]) / deep ? [Math.sign(off[0]) * wide * 0.3, 0, 0] : [0, 0, Math.sign(off[2]) * deep * 0.3]
      else stacked.push({ child, from: from[1], to: to[1], wide: [size[0], size[2]] })
    }
    stacked.sort((a, b) => a.from + a.to - b.from - b.to)
    let top = null
    for (const item of stacked) {
      const part = clamp(Math.max(...item.wide) / Math.max(wide, deep) * 1.4, 0.18, 1)
      item.lift = top === null ? 0 : Math.max(0, top + gap * part - item.from)
      top = item.to + item.lift
      item.child.apart = [0, item.lift, 0]
    }
  }
  const pushed = (child, state) => state.explode ? placed(scaled(child.apart || [0, 0, 0], state.explode)) : null

  const matrixOf = (node, copy, state, travel, time) => {
    const size = state.scale * copy.scale * (node.unit ?? 1)
    const turn = [...state.turn]
    turn[1] += copy.turn
    if (node.swing) turn[0] += node.swing[0] * Math.sin(time * node.swing[1] + (node.swing[2] || 0))
    if (node.swing?.[3]) turn[2] += node.swing[3] * Math.sin(time * node.swing[1])
    if (node.roll) turn[0] -= travel / node.roll / RAD
    const rise = state.stretch ?? 1
    const at = add(add(state.at, copy.at), [0, node.lift * size * rise, 0])
    const m = placed(at, turn, [size, size * rise, size])
    const base = node.anchor ? times(placed(node.anchor), m) : m
    return node.middle ? times(base, placed([0, -node.middle, 0])) : base
  }
  const settled = (node, time) => {
    const plan = { ...node.plan, enter: null, exit: null }
    const state = { ...stateAt(plan, time, { phase: node.phase }), stretch: 1, ...overrides.get(node.path) }
    return state
  }
  function boundsIn(node, time) {
    const state = settled(node, time)
    const own = state.explode ? joinBounds(node.children.map(child => boundsIn(child, time).map(point => add(point, scaled(child.apart || [0, 0, 0], state.explode))))) : node.bounds
    return joinBounds(node.copies.map(copy => movedBounds(matrixOf(node, copy, state, 0, time), own)))
  }

  const roots = listOf(world.things).map(thing => build(thing, null))
  const named = new Map(roots.filter(({ name }) => name).map(node => [node.name, node]))
  const boundsAt = (path, time) => {
    const [root, ...rest] = path.split('/')
    let node = named.get(root)
    if (!rest.length) return boundsIn(node, time)
    let m = null
    for (const name of rest) {
      const state = settled(node, time)
      const child = node.children.find(item => item.name === name)
      if (!child) throw new Error(`"${root}" has no part "${name}". It has: ${[...new Set(node.children.map(item => item.name).filter(Boolean))].join(', ') || 'no named parts'}`)
      const own = matrixOf(node, node.copies[0], state, 0, time)
      m = m ? times(m, own) : own
      if (state.explode) m = times(m, pushed(child, state))
      node = child
    }
    return movedBounds(m, boundsIn(node, time))
  }
  const anchorOf = (node, seen = new Set()) => {
    if (!node.thing.on || node.anchor || seen.has(node)) return
    seen.add(node)
    const under = named.get(node.thing.on)
    if (under === node) return
    anchorOf(under, seen)
    const [low, high] = boundsIn(under, 0)
    node.anchor = [(low[0] + high[0]) / 2, high[1], (low[2] + high[2]) / 2]
  }
  roots.forEach(node => anchorOf(node))

  const stands = roots.filter(({ thing }) => !thing.hidden)
  const isMain = ({ thing }) => !thing.scatter && !WIDE_KITS.includes(thing.kit)
  const mains = stands.some(isMain) ? stands.filter(isMain) : stands
  const boundsOf = (names, time) => unionOf(names, name => boundsAt(name, time), names === undefined ? joinBounds(mains.map(node => boundsIn(node, time))) : null)
  const subject = boundsOf(undefined, seconds / 2)
  const whole = joinBounds(stands.map(node => boundsIn(node, 0)))
  const reach = Math.max(0.02, Math.hypot(...sub(subject[1], subject[0])) / 2)
  const middle = scaled(add(...subject), 0.5)

  const addLamp = ({ at, aim, color = '#ffffff', power = 3, size, cone = 70, time = 0, until, flicker = 0 }, onFloor = 1) => {
    const to = typeof aim === 'string' ? scaled(add(...boundsOf(aim, 0)), 0.5) : aim || middle
    const away = Math.hypot(...sub(to, at))
    look.lamps.push({ at, aim: to, color: scaled(colorOf(color), power * away * away * 0.5), size: size ?? away * 0.12, cone, onFloor, flicker, from: timeOf(time, clock), until: until === undefined ? Infinity : timeOf(until, clock) })
  }
  listOf(world.lights).forEach(lamp => addLamp(lamp))
  for (const [kind, i] of look.rims) {
    if (look.lamps.length >= 4) break
    const side = kind === 'pair' ? i ? 1 : -1 : 0.9
    addLamp({ at: add(middle, [side * reach * 2.4, reach * 1.5, kind === 'pair' ? reach * 0.9 : -reach * 2.2]), color: kind === 'pair' ? look.preset.pair[i] : '#cfe2ff', power: kind === 'pair' ? 3 : look.preset.rim, size: reach * 0.5, cone: 120 }, kind === 'pair' ? 0.5 : 0.08)
  }

  const flatten = (node, sink) => {
    if (node.thing.hidden) return
    if (node.mesh) sink.push(node)
    node.children.forEach(child => flatten(child, sink))
  }
  const total = (node, all = 1) => node.copies.length * all * (node.mesh ? 1 : 0) + node.children.reduce((sum, child) => sum + total(child, all * node.copies.length), 0)
  const copies = stands.reduce((sum, node) => sum + total(node), 0)
  if (copies > MOST_COPIES) throw new Error(`The world has ${copies} pieces with all copies, up to ${MOST_COPIES}`)

  const isGlassy = node => Boolean(node.surface.glass)
  const shineOf = node => isGlassy(node) || node.surface.rough < SHINY && (node.surface.metal > 0.5 || node.surface.coat > 0.5)
  const rooted = stands.map(node => {
    const leaves = []
    flatten(node, leaves)
    return { node, leaves, isShiny: node.copies.length === 1 && leaves.some(shineOf) }
  })
  const spots = rooted.filter(({ isShiny }) => isShiny).map(({ node, leaves }) => ({ node, leaves, size: Math.hypot(...sub(...boundsIn(node, 0))) })).sort((a, b) => b.size - a.size).slice(0, PROBES).map(({ node, leaves }) => ({ node, leaves, probe: renderer.addProbe(), skip: new Set() }))
  for (const { node, leaves } of rooted) {
    const spot = spots.find(item => item.node === node)
    const most = new Map()
    const count = (item, all) => {
      const here = all * item.copies.length
      if (item.mesh) most.set(item, here)
      item.children.forEach(child => count(child, here))
    }
    count(node, 1)
    for (const leaf of leaves) {
      const image = leaf.thing.picture ? images[leaf.thing.picture] : null
      const key = [leaf.mesh.key, leaf.thing.picture || '', isGlassy(leaf), spot?.probe ?? -1].join('|')
      const group = batches.get(key) || { mesh: leaf.mesh, picture: image, isGlass: isGlassy(leaf), probe: spot?.probe ?? -1, most: 0, used: 0 }
      group.most += most.get(leaf)
      batches.set(key, group)
      leaf.group = group
    }
  }

  const flakes = world.particles && { kind: world.particles, ...PARTICLE[world.particles] }
  if (flakes) {
    const random = randomFrom(seed + 5)
    const size = Math.min(reach, 6)
    const shape = Array.isArray(flakes.size) ? { shape: 'box', size: flakes.size.map(side => side * size), round: 0 } : { shape: 'sphere', size: flakes.size * size }
    flakes.mesh = meshOf(shape)
    flakes.reach = Math.max(reach, 0.1)
    flakes.list = Array.from({ length: flakes.count }, (_, i) => ({ x: random(), y: random(), z: random(), u: random(), surface: surfaceOf({ material: flakes.material, color: flakes.color || PARTY[i % PARTY.length] }) }))
    flakes.group = { mesh: flakes.mesh, picture: null, isGlass: flakes.material === 'glass', probe: -1, most: flakes.count, used: 0 }
    batches.set('particles', flakes.group)
  }
  const sparks = listOf(world.effects).map((effect, i) => {
    const kind = EFFECTS_3D[effect.do]
    const random = randomFrom(seed + 31 * (i + 1))
    const from = timeOf(effect.time ?? 0, clock)
    const box = effect.on ? boundsOf(effect.on, from) : null
    const at = effect.at || (box ? [(box[0][0] + box[1][0]) / 2, effect.do === 'burst' ? (box[0][1] + box[1][1]) / 2 : box[0][1], (box[0][2] + box[1][2]) / 2] : [middle[0], 0, middle[2]])
    return { kind, at, from, length: effect.for ?? 2, size: effect.size ?? (box ? Math.max(...sub(box[1], box[0])) * 0.6 : reach * 0.6), seed: seed + i * 7, items: kind.plan(random), surface: { ...surfaceOf({ material: 'matte', color: effect.color || kind.color }) }, puffy: null }
  })
  const PRIMITIVES = { streak: { shape: 'capsule', size: 1 }, ring: { shape: 'torus', size: [1, 0.05, 1] }, pole: { shape: 'cylinder', size: 1, round: 0.001 }, puff: { shape: 'sphere', size: 1 } }
  for (const [name, shape] of Object.entries(PRIMITIVES)) {
    const most = sparks.filter(({ kind }) => kind.mesh === name).reduce((sum, { items }) => sum + items.length, 0) + (name === 'puff' ? stands.filter(({ thing }) => thing.trail).length * TRAIL : 0)
    if (!most) continue
    const group = { mesh: meshOf(shape), picture: null, isGlass: false, probe: -1, most, used: 0 }
    batches.set(`effect ${name}`, group)
  }
  for (const group of batches.values()) {
    group.data = new Float32Array(group.most * COPY_SIZE)
    group.gpu = renderer.batch({ buffer: group.mesh.buffer, count: group.mesh.count, picture: group.picture, isGlass: group.isGlass, probe: group.probe, most: group.most })
  }
  for (const spot of spots) spot.skip = new Set(spot.leaves.map(({ group }) => group.gpu))

  const patternOf = side => clamp(side, 0.03, 1)
  const floorUnit = clamp(reach / 2.2, 0.03, 1)
  const write = (group, m, surface, glow, opacity, size, cut = 1e6) => {
    const [d, i] = [group.data, group.used++ * COPY_SIZE]
    d[i] = m[0]; d[i + 1] = m[4]; d[i + 2] = m[8]; d[i + 3] = m[12]
    d[i + 4] = m[1]; d[i + 5] = m[5]; d[i + 6] = m[9]; d[i + 7] = m[13]
    d[i + 8] = m[2]; d[i + 9] = m[6]; d[i + 10] = m[10]; d[i + 11] = m[14]
    d[i + 12] = surface.tone[0]; d[i + 13] = surface.tone[1]; d[i + 14] = surface.tone[2]; d[i + 15] = opacity
    d[i + 16] = surface.rough; d[i + 17] = surface.metal; d[i + 18] = glow ?? surface.glow ?? 0; d[i + 19] = surface.code
    d[i + 20] = surface.bump || 0; d[i + 21] = surface.coat || 0; d[i + 22] = surface.soft || 0; d[i + 23] = surface.glass || 0
    d[i + 24] = patternOf(size); d[i + 25] = cut
  }
  const emit = (node, parent, time, glow, opacity, travel, cut) => {
    const { thing, plan, bounds } = node
    if (thing.hidden) return
    const tall = (bounds[1][1] - bounds[0][1]) * (node.unit ?? 1)
    const count = node.copies.length
    const changed = overrides.get(node.path)
    node.copies.forEach((copy, i) => {
      if (cleared.has(copy)) return
      const state = Object.assign(stateAt(plan, time, { delay: count > 1 ? i / count * Math.min(1.2, count * 0.08) : 0, tall, phase: node.phase + i * 2.1 }), changed)
      if (state.isHidden) return
      const gone = parent ? travel : Math.hypot(state.at[0] - plan.start.at[0], state.at[2] - plan.start.at[2]) / (node.unit ?? 1)
      const local = matrixOf(node, copy, state, gone, time)
      const m = parent ? times(parent, local) : local
      if (state.cut !== undefined) {
        const [low, high] = boundsIn(node, time)
        cut = mix(low[1], high[1] * 1.02 + reach * 0.03, state.cut)
      }
      const [shine, clear] = [state.glow ?? glow, state.opacity * opacity]
      if (node.mesh) write(node.group, m, node.surface, shine, clear, Math.max(...sub(node.bounds[1], node.bounds[0])) * Math.hypot(m[0], m[1], m[2]), cut)
      for (const child of node.children) emit(child, state.explode ? times(m, pushed(child, state)) : m, time, shine, clear, gone, cut)
    })
  }
  let cleared = new Set()
  const isStill = node => node.plan.isStill && !node.swing && node.children.every(isStill)
  const staysStill = stands.every(isStill) && !flakes && !sparks.length
  let filledAt = null
  const fill = time => {
    if (filledAt !== null && (staysStill && !overrides.size || filledAt === time)) return
    for (const group of batches.values()) group.used = 0
    for (const node of stands) emit(node, null, time, null, 1, 0)
    if (flakes) {
      for (const item of flakes.list) {
        const { at, turn, scale = 1 } = particleAt(flakes.kind, item, time, flakes.reach)
        write(flakes.group, placed(add([middle[0], 0, middle[2]], at), turn, [scale, scale, scale]), item.surface, null, flakes.opacity ?? 1, 1)
      }
    }
    for (const { kind, at, from, length, size, seed: own, items, surface } of sparks) {
      const age = time - from
      if (age < 0) continue
      const group = batches.get(`effect ${kind.mesh}`)
      for (const item of items) {
        const drawn = kind.draw(item, { age, size, length, seed: own })
        if (drawn) write(group, times(placed(at), drawn.m), { ...surface, tone: drawn.tone || surface.tone, glass: drawn.isPuff ? -1 : 0 }, drawn.glow ?? 0, drawn.opacity ?? 1, 1)
      }
    }
    for (const node of stands) {
      if (!node.thing.trail) continue
      const group = batches.get('effect puff')
      const surface = surfaceOf({ material: 'matte', color: node.thing.trail })
      const wide = Math.min(...sub(node.bounds[1], node.bounds[0])) * (node.unit ?? 1) * 0.5
      const now = scaled(add(...boundsIn(node, time)), 0.5)
      for (let i = 1; i <= TRAIL; i++) {
        const past = time - i * 0.011
        if (past < 0) break
        const spot = scaled(add(...boundsIn(node, past)), 0.5)
        if (Math.hypot(...sub(spot, now)) < wide * 0.2) continue
        const left = 1 - i / TRAIL
        write(group, placed(spot, [0, 0, 0], Array(3).fill(wide * left + 1e-5)), { ...surface, glass: -1 }, 5 * left, 0.9 * left, 1)
      }
    }
    for (const group of batches.values()) group.gpu.fill(group.data, group.used)
    filledAt = time
  }

  const aspect = width / height
  const isWide = aspect > 1.2
  const room = world.room || (hasWords ? isWide ? 'left' : 'top' : !isWide && listOf(world.labels).length ? 'sides' : 'none')
  const blockers = (eye, target, names) => stands.filter(node => {
    if (listOf(names).some(name => name.split('/')[0] === node.name) || node.children.length + 1 > 0 && node.copies.length > 40) return false
    return node.copies.some(copy => {
      const [low, high] = movedBounds(matrixOf(node, copy, settled(node, 0), 0, 0), node.bounds)
      const way = sub(target, eye)
      let [from, to] = [0, 0.93]
      for (let i = 0; i < 3; i++) {
        const [a, b] = [(low[i] - eye[i]) / (way[i] || 1e-9), (high[i] - eye[i]) / (way[i] || 1e-9)]
        from = Math.max(from, Math.min(a, b))
        to = Math.min(to, Math.max(a, b))
      }
      return from < to
    })
  })
  const chooseSide = (given, i) => {
    const shot = typeof given === 'string' ? { shot: given } : given
    if (shot.side !== undefined || !shot.on || shot.shot === 'fly' || shot.shot === 'top') return shot
    const bounds = boundsOf(shot.on, timeOf(shot.time ?? 0, clock))
    const target = scaled(add(...bounds), 0.5)
    const order = i % 2 ? SIDES.map(side => -side) : SIDES
    const free = order.find(side => {
      const pitch = (shot.height ?? 9) * RAD
      const dir = [Math.sin(side * RAD) * Math.cos(pitch), Math.sin(pitch), Math.cos(side * RAD) * Math.cos(pitch)]
      const far = fitDistance(bounds, dir, 24 / (2 * (shot.lens ?? 50)), aspect, [0, 0, 1, 1]) * 1.1 / (shot.zoom ?? 1)
      return !blockers(add(target, scaled(dir, far)), target, shot.on).length
    })
    return { ...shot, side: free ?? order[0] }
  }
  const camera = planCamera(listOf(world.camera ?? 'orbit').map(chooseSide), { clock, aspect, room, boundsOf, hasFloor: Boolean(look.floor), seed })

  const samples = QUALITY[world.quality || 'good']
  const vignette = 0.32
  const [contrast, color, warmth] = GRADES[world.grade || 'clean']
  const farthest = Math.max(reach, Math.hypot(...sub(whole[1], whole[0])) / 2)
  const boxOf = pose => {
    const away = Math.hypot(...sub(pose.target, pose.eye))
    const span = Math.min(farthest * 1.04 + 0.01, Math.max(reach * 1.4, away * 1.5))
    const inner = scaled(add(...whole), 0.5)
    const center = span >= farthest ? inner : [pose.target[0], Math.min(pose.target[1], span * 0.5), pose.target[2]]
    return { span, center }
  }
  const clearings = new Map()
  const clearingOf = held => {
    if (clearings.has(held)) return clearings.get(held)
    const shot = camera.shots[held]
    const found = new Set()
    for (const part of [0, 0.25, 0.5, 0.75, 1]) {
      const time = mix(shot.from, shot.until - 0.02, part)
      const pose = camera.poseAt(time, held)
      const box = cornersOf(boundsOf(shot.on, time)).map(point => screenOf(point, pose))
      const near = Math.min(...box.map(({ deep }) => deep))
      const [left, right, up, low] = [Math.min(...box.map(({ x }) => x)), Math.max(...box.map(({ x }) => x)), Math.min(...box.map(({ y }) => y)), Math.max(...box.map(({ y }) => y))]
      for (const node of stands.filter(({ thing }) => thing.scatter)) {
        const state = settled(node, 0)
        for (const copy of node.copies) {
          const [min, max] = movedBounds(matrixOf(node, copy, state, 0, 0), node.bounds)
          const [center, size] = [scaled(add(min, max), 0.5), Math.hypot(...sub(max, min)) / 2]
          if (size < reach * 0.12) continue
          const { deep, x, y } = screenOf(center, pose)
          const wide = size / Math.max(deep, 0.01) / pose.tangent / 2
          const isNear = Math.hypot(...sub(center, pose.eye)) < size * 1.5
          if (isNear || deep > 0 && deep < near + size * 0.3 && x + wide / aspect * 0.8 > left && x - wide / aspect * 0.8 < right && y + wide * 0.8 > up && y - wide * 0.8 < low) found.add(copy)
        }
      }
    }
    clearings.set(held, found)
    return found
  }
  const shoot = (time, count, held) => {
    const wanted = clearingOf(held)
    if (wanted !== cleared) {
      cleared = wanted
      filledAt = null
    }
    const pose = camera.poseAt(time, held)
    const { span, center } = boxOf(pose)
    const away = Math.hypot(...sub(pose.target, pose.eye))
    for (let pass = 0; pass < count; pass++) {
      const at = Math.max(0, time + (pass + 0.5) / count * SHUTTER)
      fill(at)
      const moving = camera.poseAt(at, held)
      renderer.drawSample({ look: lookAt(at), pose: moving, shift: camera.shift, center, span, unit: floorUnit, batches: drawn, time: at, pass, count, spots: spots.map(({ node, skip }) => ({ center: scaled(add(...boundsIn(node, time)), 0.5), skip })), near: Math.max(away * 0.02, 0.001), far: Math.max(away * 12, farthest * 90) })
    }
    return pose
  }
  const drawn = [...batches.values()].map(({ gpu }) => gpu)

  const gains = new Map()
  const gainOf = held => {
    gainNow = gains.get(held) ?? 1
    if (!gains.has(held)) {
      const { from, until } = camera.shots[held]
      shoot(from + (until - from) * 0.6, 4, held)
      const light = renderer.brightness(4)
      const mean = Math.exp(light.reduce((total, value) => total + Math.log(value), 0) / light.length)
      const bright = [...light].sort((a, b) => a - b)[Math.floor(light.length * 0.985)]
      gains.set(held, Math.max(0.35, Math.min((lookAt(mix(from, until, 0.6)).aim / mean) ** 0.65, 2.6, Math.max(0.7, 1.15 / bright))) * 2 ** (world.exposure || 0))
    }
    gainNow = gains.get(held)
    return gainNow
  }

  const screenOf = (point, pose) => {
    const back = unit(sub(pose.eye, pose.target))
    const right = unit([back[2], 0, -back[0]])
    const up = [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]]
    const way = sub(point, pose.eye)
    const dotOf = a => way[0] * a[0] + way[1] * a[1] + way[2] * a[2]
    const deep = -dotOf(back)
    return { deep, x: 0.5 + 0.5 * (dotOf(right) / (deep * pose.tangent * aspect) + camera.shift[0]), y: 0.5 - 0.5 * (dotOf(up) / (deep * pose.tangent) + camera.shift[1]) }
  }

  const draw = (time, count = samples) => {
    const held = Math.max(0, camera.cutAt(time))
    const gain = gainOf(held)
    const pose = shoot(time, count, held)
    renderer.finish({ count, gain, bloom: 0.075 * (world.bloom ?? 1), grade: [contrast, color, warmth], vignette })
    renderer.check()
    return pose
  }

  const shareOf = corners => {
    const wide = [corners.map(({ x }) => clamp(x)), corners.map(({ y }) => clamp(y))].map(places => Math.max(...places) - Math.min(...places))
    return wide[0] * wide[1]
  }

  const notesAt = time => {
    const held = Math.max(0, camera.cutAt(time))
    const shot = camera.shots[held]
    const pose = camera.poseAt(time)
    const notes = []
    const names = listOf(shot.on)
    const label = names.length ? names.join(' and ') : 'the scene'
    const inside = blockers(pose.eye, add(pose.eye, scaled(sub(pose.target, pose.eye), 1e-4)), [])
    if (inside.length) notes.push(`the camera is inside ${inside.map(({ name, thing }) => name || thing.kit || thing.shape).join(', ')}`)
    else if (names.length) {
      const between = blockers(pose.eye, pose.target, names)
      if (between.length) notes.push(`${between.map(({ name, thing }) => name || thing.kit || thing.shape).join(', ')} stands before ${label}, use another side or height`)
    }
    const corners = cornersOf(boundsOf(shot.on, time)).map(point => screenOf(point, pose))
    const seen = corners.filter(({ deep, x, y }) => deep > 0 && x > -0.02 && x < 1.02 && y > -0.02 && y < 1.02).length
    if (!seen && (shot.zoom ?? 1) <= 1.5) notes.push(`${label} is out of the picture`)
    const share = seen && mains.some(({ thing }) => thing.shape === 'design') ? shareOf(corners) : 1
    if (share < (names.some(name => name.includes('/')) ? SMALL_SHARE.part : SMALL_SHARE.whole)) notes.push(`${label} fills only ${Math.round(share * 100)}% of the picture, aim at one part, go closer or turn its long side up`)
    for (const node of mains) {
      if (!node.name || overrides.has(node.path)) continue
      const [low, high] = boundsIn(node, time)
      if (look.floor && high[1] < 0.001) notes.push(`${node.name} is under the floor`)
      else if (look.floor && low[1] < -0.03 * (high[1] - low[1]) - 0.01) notes.push(`${node.name} goes ${(-low[1]).toFixed(2)} into the floor`)
    }
    const light = renderer.brightness(samples).map(value => value * gainOf(held))
    const part = test => light.filter(test).length / light.length
    if (part(value => value > 3) > 0.35) notes.push('large parts are burnt out, lower exposure')
    if (part(value => value < 0.012) > 0.8) notes.push('most of the picture is black, raise exposure or use another light')
    return notes
  }

  const labelsAt = time => {
    const pose = camera.poseAt(time)
    return listOf(world.labels).map(({ on, at, text, time: from = 0, until = 'end+1', side = 'right' }) => {
      const [start, end] = [timeOf(from, clock), timeOf(until, clock)]
      const spots = (on ? cornersOf(boundsOf(on, time)) : [at]).map(point => screenOf(point, pose))
      const [xs, ys] = [spots.map(({ x }) => x), spots.map(({ y }) => y)]
      const deep = Math.min(...spots.map(spot => spot.deep))
      const [left, right, up, low] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      const x = side === 'up' ? (left + right) / 2 : side === 'left' ? mix(left, right, 0.12) : mix(left, right, 0.88)
      const y = side === 'up' ? up : (up + low) / 2
      const shown = clamp(Math.min((time - start) / 0.4, (end - time) / 0.3))
      return { text, side, x, y, shown: deep > 0 && x > 0 && x < 1 && y > 0 && y < 1 ? shown : 0 }
    })
  }

  const set = (name, change) => {
    if (![...named.keys()].some(key => name === key || name.startsWith(`${key}/`))) throw new Error(`stage.set: there is no thing named "${name}"`)
    overrides.set(name, { ...overrides.get(name), ...change })
    filledAt = null
  }
  const names = Object.fromEntries(stands.filter(({ thing, name }) => name && thing.shape === 'design').map(node => [node.name, node.children.flatMap(child => [child.name, ...child.children.map(part => `${child.name}/${part.name}`)])]))
  return { draw, set, names, notesAt, labelsAt, pieces: copies, samples }
}
