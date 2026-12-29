import { EASES } from './math.js'
import { GRADES, LIGHTS, MATERIALS } from './looks.js'
import { KITS, PERSON_POSES, ROBOT_MOODS, ROBOT_POSES } from './kit.js'

export const SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'capsule', 'torus', 'rock', 'panel', 'text', 'extrude', 'tube', 'lathe', 'model', 'design']
export const ENTRANCES = ['pop', 'drop', 'rise', 'grow', 'fade', 'left', 'right', 'scan']
export const CAMERAS = ['still', 'orbit', '360', 'spiral', 'arc', 'macro', 'push', 'pull', 'slide', 'rise', 'reveal', 'hero', 'top', 'dolly', 'follow', 'fly']
export const PARTICLES = ['snow', 'rain', 'dust', 'sparks', 'confetti', 'bubbles']
export const EFFECTS = ['burst', 'shockwave', 'beam', 'smoke', 'fire', 'lightning', 'portal']
export const MASK_COLORS = ['green', 'black', 'blue', 'red', 'white', 'purple']
export const QUALITY = { draft: 10, good: 24, best: 64 }
const MOST = { things: 200, deep: 6, copies: 2000, all: 6000, shots: 24, lights: 4, labels: 16, effects: 12 }

const WORLD = ['light', 'floor', 'back', 'fog', 'grade', 'bloom', 'exposure', 'lights', 'things', 'define', 'camera', 'particles', 'labels', 'effects', 'room', 'quality', 'seed']
const THING = ['name', 'shape', 'kit', 'use', 'parts', 'size', 'at', 'turn', 'on', 'color', 'material', 'picture', 'glow', 'opacity', 'rough', 'text', 'font', 'path', 'profile', 'thick', 'top', 'round', 'corner', 'file', 'mask', 'trail', 'pose', 'mood', 'eyes', 'lit', 'skin', 'hair', 'legs', 'roof', 'repeat', 'ring', 'scatter', 'enter', 'exit', 'spin', 'float', 'move', 'hidden']
const SHOT = ['shot', 'on', 'time', 'side', 'height', 'zoom', 'turn', 'lens', 'blur', 'focus', 'shake', 'blend', 'path', 'tilt']
const STEP = ['time', 'for', 'at', 'turn', 'scale', 'glow', 'opacity', 'explode', 'ease']
const LIGHT = ['time', 'for', 'sweep', 'preset', 'side', 'height', 'power', 'color', 'soft', 'sky']
const LAMP = ['at', 'aim', 'color', 'power', 'size', 'cone', 'time', 'until', 'flicker']
const LABEL = ['on', 'at', 'text', 'time', 'until', 'side']
const EFFECT = ['do', 'on', 'at', 'time', 'for', 'size', 'color']
const HEX = /^#([\da-f]{3}|[\da-f]{6})$/i
const TIME = /^(?:line(\d+)|(\d+(?:\.\d+)?)%|(start|end))?\s*([+-]?\s*\d+(?:\.\d+)?)?$/

const isNumber = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 100000
const isPoint = value => Array.isArray(value) && value.length === 3 && value.every(isNumber)
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
export const floorOf = floor => typeof floor !== 'string' ? floor : floor.startsWith('#') ? { color: floor } : { material: floor }
export const listOf = value => value === undefined || value === null || value === false ? [] : Array.isArray(value) ? value : [value]

const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    row = row.reduce((next, _, j) => [...next, j ? Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) : i], [])
  }
  return row.at(-1)
}
const nearest = (word, options) => {
  const [best] = options.map(option => [distance(String(word).toLowerCase(), option.toLowerCase()), option]).sort((a, b) => a[0] - b[0])
  return best && best[0] <= Math.max(2, String(word).length / 3) ? `, did you mean "${best[1]}"` : `. Use ${options.slice(0, 45).join(', ')}`
}

export function timeOf(value, { seconds, cues = [] }) {
  if (typeof value === 'number') return value
  const [, line, percent, edge, more] = TIME.exec(String(value).trim()) || []
  const from = line ? cues[line - 1] ?? 0 : percent ? percent / 100 * seconds : edge === 'end' ? seconds : 0
  return Math.max(0, from + Number((more || '0').replace(/\s/g, '')))
}

export function splitEntrance(value) {
  if (isObject(value)) return { how: value.how, time: value.time ?? 0, length: value.for ?? 0.7 }
  const [how, ...time] = String(value).trim().split(/\s+/)
  const text = time.join('')
  return { how, time: text ? isNaN(text) ? text : Number(text) : 0, length: 0.7 }
}

export const sizeOf = (size, fallback) => size === undefined ? fallback : Array.isArray(size) ? size : [size, size, size]

export function checkWorld(world, { lines = Infinity } = {}) {
  const problems = []
  const files = []
  const names = new Set()
  let count = 0
  const say = (where, text) => problems.length < 12 && problems.push(`${where}: ${text}`)
  const known = (where, item, fields) => {
    if (!isObject(item)) return say(where, 'must be an object'), false
    for (const key of Object.keys(item)) if (!fields.includes(key)) say(where, `"${key}" is not known${nearest(key, fields)}`)
    return true
  }
  const need = (where, item, key, test, text) => item[key] !== undefined && !test(item[key]) && say(where, `"${key}" ${text}`)
  const numbers = (where, item, keys, low = -100000, high = 100000) => keys.forEach(key => need(where, item, key, value => isNumber(value) && value >= low && value <= high, `must be a number from ${low} to ${high}`))
  const points = (where, item, keys) => keys.forEach(key => need(where, item, key, isPoint, 'must be [x, y, z]'))
  const colors = (where, item, keys) => keys.forEach(key => need(where, item, key, value => HEX.test(value), 'must be a color like #ff8800'))
  const oneOf = (where, item, key, options) => item[key] !== undefined && !options.includes(item[key]) && say(where, `${key} "${item[key]}" is not known${nearest(item[key], options)}`)
  const time = (where, value) => {
    if (value === undefined) return
    const found = typeof value === 'number' ? value >= 0 : typeof value === 'string' && value.trim() && TIME.exec(value.trim())
    if (!found) return say(where, `time "${value}" must be seconds, "line2", "line2+0.5", "50%" or "end-1"`)
    if (Number(found[1]) > lines || Number(found[1]) === 0) say(where, `there is no ${value}, this scene has ${lines} spoken lines`)
  }
  const entrance = (where, value) => {
    if (value === undefined) return
    const { how, time: at, length } = splitEntrance(value)
    if (!ENTRANCES.includes(how)) say(where, `"${how}" is not known${nearest(how, ENTRANCES)}`)
    if (!isNumber(length) || length <= 0) say(where, '"for" must be seconds')
    time(where, at)
  }

  const checkThing = (thing, where, deep, parent) => {
    if (!known(where, thing, THING)) return
    if (++count > MOST.things * 4 || deep > MOST.deep) return say(where, 'too many things or too deep')
    if (thing.name !== undefined) typeof thing.name === 'string' ? names.add(parent ? `${parent}/${thing.name}` : thing.name) : say(where, '"name" must be text')
    const kinds = ['shape', 'kit', 'use', 'parts'].filter(key => thing[key] !== undefined)
    if (kinds.length !== 1) say(where, 'needs exactly one of shape, kit, use or parts')
    oneOf(where, thing, 'shape', SHAPES)
    oneOf(where, thing, 'kit', Object.keys(KITS))
    oneOf(where, thing, 'use', Object.keys(isObject(world.define) ? world.define : {}))
    oneOf(where, thing, 'material', Object.keys(MATERIALS))
    need(where, thing, 'size', value => (Array.isArray(value) ? isPoint(value) && value.every(side => side > 0) : isNumber(value) && value > 0), 'must be a number or [wide, tall, deep] above 0')
    points(where, thing, ['at', 'turn'])
    colors(where, thing, ['color', 'skin', 'hair', 'legs', 'roof', 'eyes'])
    oneOf(where, thing, 'pose', thing.kit === 'robot' ? Object.keys(ROBOT_POSES) : PERSON_POSES)
    oneOf(where, thing, 'mood', ROBOT_MOODS)
    numbers(where, thing, ['spin', 'float', 'thick', 'round', 'corner'])
    numbers(where, thing, ['glow'], 0, 50)
    numbers(where, thing, ['opacity', 'rough', 'top'], 0, 1)
    if (thing.shape === 'text' && !(typeof thing.text === 'string' && thing.text.trim() && thing.text.length <= 80)) say(where, 'needs "text" up to 80 letters')
    if (thing.shape === 'extrude' && !(typeof thing.path === 'string' && /^\s*M[\d\s.,eMLHVCSQTAZmlhvcsqtaz-]+$/.test(thing.path))) say(where, 'needs "path", an SVG path that starts with M')
    if (thing.shape === 'tube' && !(Array.isArray(thing.path) && thing.path.length > 1 && thing.path.length <= 200 && thing.path.every(isPoint))) say(where, 'needs "path", a list of [x, y, z] points')
    if (thing.shape === 'lathe' && !(Array.isArray(thing.profile) && thing.profile.length > 1 && thing.profile.length <= 100 && thing.profile.every(point => Array.isArray(point) && point.length === 2 && point.every(isNumber) && point[0] >= 0))) say(where, 'needs "profile", a list of [radius, height] from bottom to top')
    if (thing.shape === 'model') typeof thing.file === 'string' ? files.push({ where, kind: 'model', file: thing.file }) : say(where, 'needs "file", a full path to .glb, .stl or .obj')
    if (thing.shape === 'design') typeof thing.file === 'string' && /\.ah(case|pcb)$/.test(thing.file) ? files.push({ where, kind: 'design', file: thing.file, mask: thing.mask }) : say(where, 'needs "file", a full path to an AION .ahcase or .ahpcb')
    oneOf(where, thing, 'mask', MASK_COLORS)
    if (thing.trail !== undefined && !HEX.test(thing.trail)) say(where, '"trail" must be a color like #ff8800')
    if (thing.picture !== undefined) typeof thing.picture === 'string' ? files.push({ where, kind: 'picture', file: thing.picture }) : say(where, '"picture" must be a full path')
    entrance(`${where} enter`, thing.enter)
    entrance(`${where} exit`, thing.exit)
    let copies = 1
    if (thing.repeat !== undefined && known(`${where} repeat`, thing.repeat, ['count', 'step', 'jitter'])) {
      if (!isPoint(thing.repeat.count) || !isPoint(thing.repeat.step) || thing.repeat.count.some(value => !Number.isInteger(value) || value < 1)) say(where, 'repeat needs count [x, y, z] of 1 or more and step [x, y, z]')
      else copies = thing.repeat.count.reduce((all, value) => all * value, 1)
      numbers(`${where} repeat`, thing.repeat, ['jitter'], 0, 10)
    }
    if (thing.ring !== undefined && known(`${where} ring`, thing.ring, ['count', 'radius'])) {
      if (!Number.isInteger(thing.ring.count) || thing.ring.count < 1 || !isNumber(thing.ring.radius)) say(where, 'ring needs count and radius')
      else copies = thing.ring.count
    }
    if (thing.scatter !== undefined && known(`${where} scatter`, thing.scatter, ['count', 'radius', 'gap', 'vary'])) {
      numbers(`${where} scatter`, thing.scatter, ['gap', 'vary'], 0, 100000)
      if (!Number.isInteger(thing.scatter.count) || thing.scatter.count < 1 || !isNumber(thing.scatter.radius)) say(where, 'scatter needs count and radius')
      else copies = thing.scatter.count
    }
    if (copies > MOST.copies) say(where, `has ${copies} copies, up to ${MOST.copies}`)
    if (thing.move !== undefined) {
      for (const [i, step] of listOf(thing.move).entries()) {
        const at = `${where} move ${i + 1}`
        if (!known(at, step, STEP)) continue
        time(at, step.time)
        points(at, step, ['at', 'turn'])
        numbers(at, step, ['for', 'scale', 'glow', 'opacity', 'explode'], 0, 100000)
        oneOf(at, step, 'ease', Object.keys(EASES))
      }
    }
    if (thing.parts !== undefined) checkThings(thing.parts, where, deep + 1, thing.name ?? parent)
  }
  const checkThings = (things, where, deep, parent) => {
    if (!Array.isArray(things) || !things.length || things.length > MOST.things) return say(where, `needs a list of 1 to ${MOST.things} things`)
    things.forEach((thing, i) => checkThing(thing, `${where}${where ? ' ' : ''}${thing?.name || thing?.shape || thing?.kit || 'thing'} ${i + 1}`, deep, parent))
  }

  if (!known('world', world, WORLD)) return { problems, files }
  if (world.define !== undefined) isObject(world.define) ? Object.entries(world.define).forEach(([name, parts]) => checkThings(parts, `define ${name}`, 1, name)) : say('define', 'must be an object of part lists')
  checkThings(world.things, '', 0)
  const tops = new Set(listOf(world.things).map(thing => thing?.name).filter(Boolean))
  const target = (where, name) => name !== undefined && !tops.has(String(name).split('/')[0]) && say(where, `there is no thing named "${name}"${tops.size ? nearest(name, [...tops]) : ', give it a "name"'}`)
  listOf(world.things).forEach((thing, i) => target(`thing ${i + 1}`, thing?.on))
  for (const given of listOf(world.light)) {
    const light = isObject(given) ? given : { preset: given }
    known('light', light, LIGHT)
    oneOf('light', light, 'preset', Object.keys(LIGHTS))
    numbers('light', light, ['side', 'height', 'power', 'soft', 'sky', 'sweep'], -720, 720)
    numbers('light', light, ['for'], 0, 600)
    time('light', light.time)
    colors('light', light, ['color'])
  }
  if (world.floor !== undefined && world.floor !== false) {
    const floor = floorOf(world.floor)
    known('floor', floor, ['material', 'color', 'rough'])
    oneOf('floor', floor, 'material', Object.keys(MATERIALS))
    colors('floor', floor, ['color'])
    numbers('floor', floor, ['rough'], 0, 1)
  }
  colors('world', world, ['back'])
  numbers('world', world, ['fog', 'bloom'], 0, 3)
  numbers('world', world, ['exposure'], -5, 5)
  numbers('world', world, ['seed'])
  oneOf('world', world, 'grade', Object.keys(GRADES))
  oneOf('world', world, 'quality', Object.keys(QUALITY))
  oneOf('world', world, 'room', ['left', 'right', 'top', 'none'])
  oneOf('world', world, 'particles', PARTICLES)
  const lamps = listOf(world.lights)
  if (lamps.length > MOST.lights) say('lights', `up to ${MOST.lights}`)
  lamps.forEach((lamp, i) => {
    if (!known(`lights ${i + 1}`, lamp, LAMP)) return
    if (!isPoint(lamp.at)) say(`lights ${i + 1}`, 'needs "at" [x, y, z]')
    if (typeof lamp.aim === 'string') target(`lights ${i + 1}`, lamp.aim)
    else points(`lights ${i + 1}`, lamp, ['aim'])
    colors(`lights ${i + 1}`, lamp, ['color'])
    numbers(`lights ${i + 1}`, lamp, ['power', 'size'], 0, 1000)
    numbers(`lights ${i + 1}`, lamp, ['cone'], 5, 150)
    numbers(`lights ${i + 1}`, lamp, ['flicker'], 0, 1)
    time(`lights ${i + 1}`, lamp.time)
  })
  const shots = listOf(world.camera)
  if (shots.length > MOST.shots) say('camera', `up to ${MOST.shots} shots`)
  shots.forEach((given, i) => {
    const where = `camera ${i + 1}`
    const shot = typeof given === 'string' ? { shot: given } : given
    if (!known(where, shot, SHOT)) return
    oneOf(where, shot, 'shot', CAMERAS)
    for (const name of [...listOf(shot.on), ...listOf(shot.focus)]) target(where, name)
    time(where, shot.time)
    numbers(where, shot, ['side', 'height', 'turn', 'tilt'], -720, 720)
    numbers(where, shot, ['zoom'], 0.05, 50)
    numbers(where, shot, ['lens'], 12, 200)
    numbers(where, shot, ['blur', 'shake'], 0, 3)
    numbers(where, shot, ['blend'], 0, 60)
    if (shot.shot === 'fly' && !(Array.isArray(shot.path) && shot.path.length > 1 && shot.path.every(isPoint))) say(where, 'fly needs "path", a list of [x, y, z] points')
  })
  if (listOf(world.effects).length > MOST.effects) say('effects', `up to ${MOST.effects}`)
  listOf(world.effects).forEach((effect, i) => {
    const where = `effects ${i + 1}`
    if (!known(where, effect, EFFECT)) return
    if (!effect.do) say(where, `needs "do", one of ${EFFECTS.join(', ')}`)
    oneOf(where, effect, 'do', EFFECTS)
    target(where, effect.on)
    points(where, effect, ['at'])
    numbers(where, effect, ['for', 'size'], 0, 100000)
    colors(where, effect, ['color'])
    time(where, effect.time)
  })
  if (listOf(world.labels).length > MOST.labels) say('labels', `up to ${MOST.labels}`)
  listOf(world.labels).forEach((label, i) => {
    const where = `labels ${i + 1}`
    if (!known(where, label, LABEL)) return
    if (typeof label.text !== 'string' || !label.text.trim() || label.text.length > 80) say(where, 'needs "text" up to 80 letters')
    if ((label.on === undefined) === (label.at === undefined)) say(where, 'needs "on" with a name or "at" [x, y, z]')
    target(where, label.on)
    points(where, label, ['at'])
    time(where, label.time)
    time(where, label.until)
    oneOf(where, label, 'side', ['left', 'right', 'up'])
  })
  return { problems, files }
}

export const MOST_COPIES = MOST.all

const EXAMPLE = {
  light: 'sunset',
  things: [
    { kit: 'house', name: 'home' },
    { kit: 'person', name: 'Rahim', at: [2.6, 0, 1.4], turn: [0, -40, 0], pose: 'wave', color: '#1f9d6b' },
    { kit: 'tree', scatter: { count: 14, radius: 16, gap: 5 } },
    { shape: 'sphere', size: 0.4, at: [-2.4, 0, 1.6], material: 'chrome', enter: 'drop line2' }
  ],
  camera: ['reveal', { shot: 'push', on: 'Rahim', time: 'line2', blur: 0.6 }],
  labels: [{ on: 'home', text: 'Solar roof', time: 'line2+0.5' }]
}

export const guide = () => `A world is one JSON object. The engine does soft shadows, sky light, reflections, glass, depth of field, motion blur, bloom, framing and floor contact by itself. Give only what matters, leave the rest out.
Units: meters, y is up, camera looks from +z, degrees. "at" is the bottom center of a thing, so y 0 stands on the floor. "size" is a number or [wide, tall, deep] of the finished thing. Colors are #hex.
Times: seconds, "line2" (start of spoken line 2 of the scene), "line2+0.5", "50%", "end-1".

world: light (${Object.keys(LIGHTS).join(' ')}) or {preset, side, height, power, color, soft, sky, sweep degrees it turns over the scene}, or a list with time and for to change it, like day to night; floor (a material, #hex, {material, color} or false); back #hex; fog 0..1; grade (${Object.keys(GRADES).join(' ')}); bloom; exposure in stops; particles (${PARTICLES.join(' ')}); room (left right top none, free space for words, automatic with title); quality (draft good best); lights [{at, aim name or point, color, power, size, cone, time it goes on, until, flicker 0..1}] up to 4; define {name: [parts]} for own parts, used with {"use": name}
thing: one of
  shape (${SHAPES.join(' ')}): text needs text; extrude needs an SVG path; tube needs path [[x,y,z]..] and thick; lathe needs profile [[radius,height]..]; model needs file (.glb .stl .obj); design needs file, a real AION .ahcase or .ahpcb with all its parts, mask is the board color; cone has top 0..1; round is the edge radius
  kit (${Object.keys(KITS).join(' ')}): size is its height. person has pose ${PERSON_POSES.join(' ')}, skin, hair, legs; robot has pose ${Object.keys(ROBOT_POSES).join(' ')}, mood ${ROBOT_MOODS.join(' ')}, eyes #hex; building has lit, part of the windows with light 0..1 or {share, until}; laptop and phone have picture for the screen; house has roof
  use, or parts [things] as a group
  with: name, at, turn [x,y,z], on (name of a thing to stand on top of), color, material, picture, glow, opacity, rough
  copies: repeat {count [x,y,z], step [x,y,z], jitter}, ring {count, radius}, scatter {count, radius, gap free middle, vary}
  motion: enter and exit "pop line2" (${ENTRANCES.join(' ')}), spin degrees per second, float meters, move [{time, for, at, turn, scale, glow, opacity, explode 0..1 pulls a design or group apart, ease ${Object.keys(EASES).join(' ')}}], trail #hex leaves a line of light
material: ${Object.keys(MATERIALS).join(' ')}
camera: a shot name, or a list of {shot, on name or list, time, side, height, zoom (2 is closer), turn, lens mm, blur 0..1, focus name, shake, blend seconds instead of a cut, tilt}. Shots: ${CAMERAS.join(' ')}. Framing is automatic, fly needs path [[x,y,z]..]
effects: [{do ${EFFECTS.join(' ')}, on name or at, time, for seconds, size, color}]
Parts inside a thing have a path like "watch/board/U1" for labels, camera on and focus. draw3d answers with the names of a design.
labels: [{on name or at, text, time, until, side left right up}]
Own code: a scene may have html next to world. In it aion.on(time => aion.stage.set('Rahim', {turn: [0, time * 40, 0]})) moves top level things, and html elements lie over the picture.

Looks good: 1 clear subject, 3 to 5 colors, a dark subject on a light floor or the other way, 2 to 4 shots per scene with another side, height and size each, blur 0.4 to 0.8 on close shots, small things around the subject for scale.
Check with studio.draw3d first, it answers with pictures and warnings.
Example: ${JSON.stringify(EXAMPLE)}`
