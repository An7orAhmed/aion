import { DISPLAYS, PORTS } from './ports.js'

export const CASE_FILE = /\.ahcase$/
export const ITEM_CODE = 10000
export const FACES = ['front', 'back', 'left', 'right', 'top', 'bottom']
export const PRINT = { bed: [220, 220, 250], material: 'PLA' }
export const DENSITY = { PLA: 1.24, PETG: 1.27, ABS: 1.04, ASA: 1.07, TPU: 1.21 }

export const SCREWS = {
  M2: { d: 2, clear: 2.4, head: 4.4, headHeight: 2, tap: 1.7, insert: 3.2 },
  'M2.5': { d: 2.5, clear: 2.9, head: 5.2, headHeight: 2.5, tap: 2.1, insert: 3.6 },
  M3: { d: 3, clear: 3.4, head: 6.2, headHeight: 3, tap: 2.6, insert: 4.1 },
  M4: { d: 4, clear: 4.5, head: 8.2, headHeight: 4, tap: 3.5, insert: 5.7 }
}
export const SCREW_LENGTHS = [5, 6, 8, 10, 12, 14, 16, 18, 20, 25, 30, 35, 40, 45, 50, 60, 70, 80]

const number = (key, label, min, max, step, extra) => ({ key, label, type: 'number', min, max, step, ...extra })
const choice = (key, label, options, extra) => ({ key, label, type: 'choice', options, ...extra })
const pair = (key, label, min, max, step, extra) => ({ key, label, type: 'list', count: 2, min, max, step, ...extra })

export const SHELL_FIELDS = [
  choice('outline', 'Shape', ['rect', 'round', 'board', 'path'], { group: 'Form' }),
  { key: 'path', label: 'SVG path', type: 'text', group: 'Form', when: shell => shell.outline === 'path' },
  number('corner', 'Corner radius', 0, 200, 0.5, { group: 'Form', when: shell => shell.outline === 'rect' }),
  number('edge', 'Edge size', 0, 40, 0.5, { group: 'Form' }),
  choice('edgeStyle', 'Edge', ['round', 'chamfer'], { group: 'Form' }),
  number('taper', 'Taper °', 0, 20, 0.5, { group: 'Form' }),
  number('height', 'Height', 4, 500, 1, { group: 'Size', auto: true }),
  { key: 'inside', label: 'Inside', type: 'list', count: 3, min: 5, max: 500, step: 1, group: 'Size', names: ['W', 'D', 'H'], when: (shell, hasBoard) => !hasBoard },
  { key: 'room', label: 'Extra room', type: 'list', count: 4, min: 0, max: 300, step: 1, group: 'Size', names: ['←', '→', '↓', '↑'], when: (shell, hasBoard) => hasBoard },
  number('gap', 'Board gap', 0.2, 50, 0.2, { group: 'Size', when: (shell, hasBoard) => hasBoard }),
  number('lift', 'Under board', 0, 100, 0.5, { group: 'Size', auto: true, when: (shell, hasBoard) => hasBoard }),
  number('head', 'Over parts', 0, 200, 0.5, { group: 'Size', when: (shell, hasBoard) => hasBoard }),
  number('wall', 'Wall', 0.8, 20, 0.2, { group: 'Walls' }),
  number('floor', 'Floor', 0.6, 20, 0.2, { group: 'Walls' }),
  number('roof', 'Roof', 0.6, 20, 0.2, { group: 'Walls' }),
  number('split', 'Split at', 1, 500, 0.5, { group: 'Join', auto: true }),
  choice('join', 'Close with', ['auto', 'board', 'corner', 'snap', 'press'], { group: 'Join' }),
  choice('screw', 'Screw', ['auto', ...Object.keys(SCREWS)], { group: 'Join' }),
  choice('screwFrom', 'Screw from', ['bottom', 'top'], { group: 'Join' }),
  choice('thread', 'Thread', ['tap', 'insert'], { group: 'Join' }),
  number('lip', 'Lip', 0, 20, 0.5, { group: 'Join' }),
  number('fit', 'Fit gap', 0.05, 1, 0.05, { group: 'Join' }),
  number('pry', 'Pry slot', 0, 60, 1, { group: 'Join', when: shell => !['board', 'corner'].includes(shell.join) })
]

export const SHELL = {
  outline: 'rect', corner: 5, edge: 1.5, edgeStyle: 'round', taper: 0, height: null, inside: [80, 50, 25], room: [0, 0, 0, 0], gap: 1, lift: null, head: 2,
  wall: 2.4, floor: 2.4, roof: 2.4, split: null, join: 'auto', screw: 'auto', screwFrom: 'bottom', thread: 'tap', lip: 2.5, fit: 0.2, pry: 0, colors: { base: '#3d4450', lid: '#e8eaee' }
}

export const LOOKS = {
  soft: { label: 'Soft', shell: { corner: 12, edge: 4, edgeStyle: 'round', taper: 0, wall: 2.4 } },
  sharp: { label: 'Sharp', shell: { corner: 3, edge: 1, edgeStyle: 'chamfer', taper: 0, wall: 2.4 } },
  slim: { label: 'Slim', shell: { corner: 8, edge: 2, edgeStyle: 'round', taper: 4, wall: 1.8, head: 1 } },
  tough: { label: 'Tough', shell: { corner: 8, edge: 3, edgeStyle: 'chamfer', taper: 0, wall: 3.4, floor: 3, roof: 3, head: 3 } }
}

const SIZE = pair('size', 'Size', 0.2, 600, 0.5, { names: ['W', 'H'] })
const ROUND = number('round', 'Round edge', 0, 100, 0.5)
const BEVEL = number('bevel', 'Bevel', 0, 50, 0.5)
const TAPER = number('taper', 'Taper °', 0, 60, 1)
const ENDS = choice('ends', 'Edges on', ['top', 'both'])
const INSIDE = number('length', 'Inside', 1, 200, 0.5, { auto: true })
const DIAMETER = number('d', 'Diameter', 0.2, 600, 0.5)

export const SHAPES = {
  box: { label: 'Box', icon: 'square', fields: [SIZE, number('radius', 'Corner radius', 0, 300, 0.5), BEVEL, ROUND, TAPER, ENDS], defaults: { size: [12, 6], radius: 1 } },
  cylinder: { label: 'Round', icon: 'circle', fields: [DIAMETER, BEVEL, ROUND, TAPER, ENDS], defaults: { d: 8 } },
  poly: { label: 'Polygon', icon: 'diamond', fields: [number('sides', 'Sides', 3, 24, 1), DIAMETER, BEVEL, ROUND, TAPER, ENDS], defaults: { sides: 6, d: 10 } },
  path: { label: 'Path or logo', icon: 'pencil', fields: [{ key: 'path', label: 'SVG path', type: 'text' }, { ...SIZE, auto: true }, BEVEL, ROUND, TAPER, ENDS], defaults: { path: 'M0 -5 L5 4 L-5 4 Z', size: [12, 12] } },
  text: { label: 'Text', icon: 'textNote', fields: [{ key: 'text', label: 'Text', type: 'text' }, number('height', 'Letter height', 1.5, 200, 0.5), number('weight', 'Stroke', 0.3, 30, 0.1, { auto: true })], defaults: { text: 'TEXT', height: 6, depth: 0.6 } },
  vent: { label: 'Vent', icon: 'rows', fields: [SIZE, choice('pattern', 'Pattern', ['slots', 'bars', 'holes', 'hex']), number('hole', 'Opening', 0.6, 30, 0.2), number('bar', 'Rib', 0.6, 30, 0.2)], defaults: { size: [30, 12], pattern: 'slots', hole: 2, bar: 2 } },
  port: { label: 'Port', icon: 'plug', fields: [choice('port', 'Port', Object.keys(PORTS)), number('spare', 'Extra gap', 0, 3, 0.1)], defaults: { port: 'usb-c' }, only: 'cut' },
  sphere: { label: 'Sphere', icon: 'globe', fields: [DIAMETER], defaults: { d: 12 } },
  revolve: { label: 'Turned', icon: 'rotateCw', fields: [{ key: 'points', label: 'r,z points', type: 'points' }], defaults: { points: [[0, 0], [8, 0], [8, 8], [6, 10], [0, 10]] } },
  tab: { label: 'Mount ear', icon: 'link', fields: [{ ...SIZE, names: ['W', 'L'] }, number('thick', 'Thickness', 1, 30, 0.5), number('hole', 'Hole', 0, 30, 0.1)], defaults: { size: [14, 14], thick: 3, hole: 4.5 }, only: 'add' },
  keyhole: { label: 'Keyhole', icon: 'lock', fields: [number('d', 'Head', 2, 40, 0.5), number('slot', 'Slot', 1, 30, 0.5), number('length', 'Length', 1, 100, 0.5)], defaults: { d: 8, slot: 4, length: 8 }, only: 'cut' },
  button: { label: 'Button', icon: 'button', control: true, loose: '#f08c3a', fields: [choice('form', 'Form', ['box', 'cross']), SIZE, number('radius', 'Corner radius', 0, 100, 0.5), number('rise', 'Stands out', -2, 30, 0.5), number('gap', 'Gap', 0.1, 2, 0.05), INSIDE], defaults: { form: 'box', size: [10, 10], radius: 5, rise: 1.5, gap: 0.3 }, only: 'cut' },
  knob: { label: 'Knob', icon: 'knob', control: true, loose: '#f08c3a', fields: [DIAMETER, number('tall', 'Height', 5, 100, 0.5), choice('grip', 'Grip', ['ribs', 'smooth']), number('hole', 'Panel hole', 1, 60, 0.1), number('shaft', 'Shaft', 1, 30, 0.1), choice('flat', 'Shaft form', ['d', 'round'])], defaults: { d: 20, tall: 14, grip: 'ribs', hole: 7.4, shaft: 6, flat: 'd' }, only: 'cut' },
  slider: { label: 'Slider', icon: 'slider', control: true, loose: '#f08c3a', fields: [number('travel', 'Travel', 1, 300, 1), { ...SIZE, label: 'Cap', names: ['W', 'H'] }, number('tall', 'Height', 3, 50, 0.5), pair('lever', 'Lever', 0.6, 30, 0.1, { names: ['↔', '↕'] })], defaults: { travel: 30, size: [10, 14], tall: 8, lever: [4, 1.2] }, only: 'cut' },
  joystick: { label: 'Joystick', icon: 'joystick', control: true, loose: '#2b2f36', fields: [{ ...DIAMETER, label: 'Opening' }, number('cap', 'Cap', 12, 60, 0.5), number('tall', 'Height', 6, 50, 0.5), pair('lever', 'Lever', 1, 6, 0.1, { names: ['↔', '↕'] })], defaults: { d: 26, cap: 18, tall: 10, lever: [4, 3] }, only: 'cut' },
  led: { label: 'Light pipe', icon: 'bulb', control: true, loose: '#dff3ff', fields: [DIAMETER, number('rise', 'Stands out', 0.2, 20, 0.2), INSIDE], defaults: { d: 5, rise: 0.8 }, only: 'cut' },
  display: { label: 'Display', icon: 'monitor', control: true, fields: [choice('model', 'Model', Object.keys(DISPLAYS)), { ...SIZE, label: 'Window', auto: true }, number('bezel', 'Bezel', 0, 10, 0.2), pair('module', 'Module', 1, 600, 0.5, { names: ['W', 'H'], auto: true }), pair('shift', 'Module shift', -100, 100, 0.5, { names: ['↔', '↕'] }), number('pocket', 'Pocket', 0, 20, 0.2), pair('screws', 'Screws', 1, 600, 0.5, { names: ['↔', '↕'], auto: true }), number('post', 'Posts', 0, 50, 0.5), number('drill', 'Post hole', 0.5, 6, 0.1)], defaults: { model: 'custom', bezel: 1.6, shift: [0, 0], pocket: 1, post: 4, drill: 1.7 }, only: 'cut' },
  hatch: { label: 'Hatch', icon: 'hatch', control: true, loose: '#e8eaee', fields: [SIZE, number('gap', 'Gap', 0.1, 2, 0.05)], defaults: { size: [40, 26], gap: 0.25 }, only: 'cut' },
  post: { label: 'Standoff', icon: 'post', control: true, fields: [DIAMETER, number('hole', 'Hole', 0, 30, 0.1), number('tall', 'Height', 1, 200, 0.5)], defaults: { d: 6, hole: 2.6, tall: 6 }, only: 'add' },
  handle: { label: 'Handle', icon: 'handle', control: true, fields: [number('length', 'Length', 20, 400, 1), number('tall', 'Height', 8, 120, 1), number('thick', 'Bar', 3, 40, 0.5), number('wide', 'Width', 3, 80, 0.5)], defaults: { length: 80, tall: 28, thick: 7, wide: 12 }, only: 'add' },
  mesh: { label: 'STL file', icon: 'box3d', fields: [{ key: 'file', label: 'File', type: 'text' }, number('scale', 'Scale', 0.001, 1000, 0.1)], defaults: { file: '', scale: 1 } }
}

export const SIDES = { shell: 'Case', base: 'Base', lid: 'Lid' }
const OPS = ['cut', 'add']
const round = value => Math.round(value * 1000) / 1000

export const emptyCase = (board = null) => ({ version: 1, kind: 'case', board, shell: structuredClone(SHELL), parts: [], items: [], print: structuredClone(PRINT) })

export class CaseError extends Error {}

const fail = text => {
  throw new CaseError(text)
}

const readNumber = (value, { label, min = -Infinity, max = Infinity }, where) => {
  const amount = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof amount !== 'number' || !Number.isFinite(amount)) fail(`${where}: ${label} needs a number`)
  if (amount < min || amount > max) fail(`${where}: ${label} must be ${min} to ${max}`)
  return round(amount)
}

const readList = (value, field, where, count = field.count) => {
  const list = typeof value === 'string' ? value.split(',') : value
  if (!Array.isArray(list) || list.length !== count) fail(`${where}: ${field.label} needs ${count} numbers`)
  return list.map(entry => readNumber(entry, field, where))
}

export function readField(field, value, where = 'case') {
  if (field.auto && (value === null || value === 'auto' || value === '')) return null
  if (field.type === 'number') return readNumber(value, field, where)
  if (field.type === 'list') return readList(value, field, where)
  if (field.type === 'choice') {
    if (!field.options.includes(value)) fail(`${where}: ${field.label} is one of ${field.options.join(', ')}`)
    return value
  }
  if (field.type === 'points') {
    const points = typeof value === 'string' ? value.trim().split(/\s+/) : value
    if (!Array.isArray(points) || points.length < 3 || points.length > 2000) fail(`${where}: ${field.label} needs 3 or more points`)
    return points.map(point => readList(point, { label: field.label, min: -1000, max: 1000 }, where, 2))
  }
  const text = String(value ?? '')
  if (text.length > 20000) fail(`${where}: ${field.label} is too long`)
  return text
}

const COLOR = /^#[0-9a-f]{6}$/i
const NAME = /^[A-Za-z][\w-]{0,30}$/
const POINT = { label: 'Position', min: -2000, max: 2000 }
const REPEAT = { label: 'Repeat', min: 0, max: 200 }

const NO_DEPTH = ['sphere', 'revolve', 'tab', 'mesh', 'keyhole']
export const hasDepth = item => !SHAPES[item.type].control && !NO_DEPTH.includes(item.type)

export const COMMON_FIELDS = [
  number('turn', 'Turn °', -360, 360, 15),
  number('margin', 'Margin', 0, 50, 0.1, { when: item => Boolean(item.ref) && !SHAPES[item.type].control }),
  number('depth', 'Depth', 0.1, 500, 0.5, { auto: true, when: hasDepth })
]

export function normalizeItem(source, parts = []) {
  const where = source?.id || source?.type || 'item'
  const shape = SHAPES[source?.type]
  if (!shape) fail(`${where}: type is one of ${Object.keys(SHAPES).join(', ')}`)
  const item = { id: String(source.id || ''), type: source.type }
  if (source.name) item.name = String(source.name).slice(0, 60)
  item.op = shape.only || (source.op ?? 'cut')
  if (!OPS.includes(item.op)) fail(`${where}: op is cut or add`)
  if (source.on) {
    if (!FACES.includes(source.on)) fail(`${where}: on is one of ${FACES.join(', ')}`)
    item.on = source.on
  }
  if (source.part) {
    if (!SIDES[source.part] && !parts.some(part => part.id === source.part)) fail(`${where}: no part ${source.part}`)
    item.part = source.part
  }
  if (source.ref) item.ref = String(source.ref).slice(0, 40)
  const flat = Boolean(item.on || item.ref)
  item.at = readList(source.at ?? (flat ? [0, 0] : [0, 0, 0]), POINT, where, flat ? 2 : 3)
  if (!flat && source.rot) item.rot = readList(source.rot, { label: 'Rotation', min: -360, max: 360 }, where, 3)
  for (const field of [...shape.fields, ...COMMON_FIELDS]) {
    const value = source[field.key] === undefined ? shape.defaults[field.key] : source[field.key]
    if (item.ref && !shape.control && source[field.key] === undefined && ['size', 'd'].includes(field.key)) continue
    if (value === undefined || (value === null && !field.auto)) continue
    const read = readField(field, value, where)
    if (read !== null) item[field.key] = read
  }
  if (shape.loose && COLOR.test(source.color || '')) item.color = source.color
  if (source.inside && !shape.control) item.inside = true
  if (source.off) item.off = true
  if (source.mirror) {
    if (!['x', 'y', 'xy'].includes(source.mirror)) fail(`${where}: mirror is x, y or xy`)
    item.mirror = source.mirror
  }
  if (source.repeat) {
    const [columns, rows, dx, dy] = readList(source.repeat, REPEAT, where, 4)
    item.repeat = [Math.max(1, Math.round(columns)), Math.max(1, Math.round(rows)), dx, dy]
    if (item.repeat[0] * item.repeat[1] > 400) fail(`${where}: repeat makes over 400 copies`)
  }
  return item
}

export function nextId(list, prefix) {
  const used = new Set(list.map(entry => entry.id))
  let index = 1
  while (used.has(`${prefix}${index}`)) index++
  return `${prefix}${index}`
}

function normalizeShell(source) {
  const shell = structuredClone(SHELL)
  for (const field of SHELL_FIELDS) if (source[field.key] !== undefined) shell[field.key] = readField(field, source[field.key], 'shell')
  for (const side of ['base', 'lid']) if (COLOR.test(source.colors?.[side] || '')) shell.colors[side] = source.colors[side]
  return shell
}

const normalizeBoard = board => {
  if (!board) return null
  if (typeof board === 'string') return { file: board }
  if (board.file) {
    if (!/^[^/\\]+\.ahpcb$/.test(board.file)) fail('board: file is a .ahpcb in the same folder')
    return { file: board.file }
  }
  const [w, h, t] = readList(board.size ?? [50, 40, 1.6], { label: 'Board size', min: 0.4, max: 600 }, 'board', 3)
  return { size: [w, h, t] }
}

export function normalizeCase(source) {
  if (!source || typeof source !== 'object' || source.kind !== 'case') fail('Not a case file')
  const parts = (source.parts || []).map((part, index) => {
    if (!NAME.test(part.id || '') || SIDES[part.id]) fail(`part ${index + 1}: id is a short word like knob`)
    return {
      id: part.id, name: String(part.name || part.id).slice(0, 60), color: COLOR.test(part.color || '') ? part.color : '#f08c3a',
      at: readList(part.at ?? [0, 0, 0], POINT, part.id, 3), ...(part.rot && { rot: readList(part.rot, { label: 'Rotation', min: -360, max: 360 }, part.id, 3) }), ...(part.off && { off: true })
    }
  })
  if (new Set(parts.map(part => part.id)).size !== parts.length) fail('Two parts share one id')
  const items = []
  for (const entry of source.items || []) {
    const item = normalizeItem(entry, parts)
    if (!item.id || items.some(other => other.id === item.id)) item.id = nextId([...items, ...source.items], item.type)
    items.push(item)
  }
  const bed = source.print?.bed ? readList(source.print.bed, { label: 'Bed', min: 50, max: 2000 }, 'print', 3) : [...PRINT.bed]
  return {
    version: 1, kind: 'case',
    ...(source.name && { name: String(source.name).slice(0, 80) }),
    board: normalizeBoard(source.board),
    shell: source.shell === null ? null : normalizeShell(source.shell || {}),
    parts, items,
    print: { bed, material: DENSITY[source.print?.material] ? source.print.material : PRINT.material }
  }
}

export const labelOf = item => item.name || (item.type === 'text' ? item.text : item.type === 'port' ? item.port : item.ref) || SHAPES[item.type].label
export const homeOf = item => item.part || (item.on === 'top' ? 'lid' : item.on === 'bottom' ? 'base' : 'shell')
