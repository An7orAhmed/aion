import { boardState, copperLayers, defOf, padDimensions, pinsOf, schematicNets, transform } from './core.js'
import { boardFrame } from './board3d.js'
import { silkRef } from './pads.js'
import { outlinePolygon, roundedRectPolygon, tessellateTrack, trackCornerRadius } from './geometry.js'
import { holeSize } from './edit.js'
import { JUNCTION_RADIUS, LABEL_SIZE, SILK_WIDTH, junctionsOf, noteSize, partLabels, pinLabels, showsPinNames } from './labels.js'
import { computeAllPours } from './pour.js'
import { PAPERS, sheetBox, sheetFrame, sheetSize, splitSheets } from './sheets.js'

export const AS_DRAWN = 'sheet'
export const PRINT_LAYERS = [
  ['F.Cu', 'Top copper', '#c8372d'],
  ...['#b8860b', '#3f9142', '#c2571a', '#5b6ee1', '#a8577e', '#5f7f86'].map((color, index) => [`In${index + 1}.Cu`, `Inner ${index + 1}`, color]),
  ['B.Cu', 'Bottom copper', '#2f6fd0'],
  ['F.Silk', 'Top silk', '#222222'],
  ['B.Silk', 'Bottom silk', '#7a4fb0'],
  ['F.Mask', 'Top mask', '#a63ea6'],
  ['B.Mask', 'Bottom mask', '#0f8b8d']
]
export const printLayers = pcb => PRINT_LAYERS.filter(([id]) => !id.endsWith('.Cu') || copperLayers(pcb).includes(id))
export const CHAR_WIDTH = 0.6

const OVERLAY_OPACITY = 0.35
const STACK = ['B.Silk', 'B.Mask', 'B.Cu', ...[6, 5, 4, 3, 2, 1].map(index => `In${index}.Cu`), 'F.Cu', 'F.Mask', 'F.Silk']
const PILOT_RADIUS = 0.2
const MARK_WIDTH = 0.1
const CROP_REACH = 3
const RULER_LENGTH = 50
const RULER_INSET = 8
const RULER_TOP = 5.5
const MASK_MARGIN = 0.05
const EDGE_WIDTH = 0.15
const CLIP_MARGIN = EDGE_WIDTH / 2
const CENTRAL_SHIFT = 0.28
const BAR_HEIGHT = 0.68
const BLACK = '#000000'
const WHITE = '#ffffff'
const OVERLAY_GRAY = '#9a9a9a'
const SHEET_COLORS = { line: '#1f2937', wire: '#15803d', net: '#1d4ed8', muted: '#6b7280', open: '#dc2626' }
const FIT_SLACK = 1e-9

export const PCB_DEFAULTS = {
  paper: 'A4', orientation: 'auto', size: 'actual', pages: 'stacked', layers: ['F.Cu', 'B.Cu'],
  mirror: 'off', overlay: true, outline: true, holes: 'full', mono: false, negative: false, scale: 100, margin: 8,
  cols: 1, rows: 1, gap: 5, crop: false, ruler: false, caption: true
}
export const SCH_DEFAULTS = { paper: AS_DRAWN, orientation: 'auto', margin: 0, frame: true, mono: false }

const ETCH = { size: 'actual', pages: 'layers', layers: ['F.Cu', 'B.Cu'], mirror: 'top', overlay: false, holes: 'pilot', mono: true, outline: true, crop: true, ruler: true, caption: true }
export const PCB_PRESETS = {
  review: { size: 'fit', pages: 'stacked', layers: ['F.Cu', 'B.Cu'], mirror: 'off', overlay: true, holes: 'full', mono: false, negative: false, outline: true, crop: false, ruler: false, caption: true, cols: 1, rows: 1 },
  toner: { ...ETCH, negative: false },
  film: { ...ETCH, negative: true },
  assembly: { size: 'fit', pages: 'stacked', layers: ['F.Silk', 'F.Mask'], mirror: 'off', overlay: false, holes: 'off', mono: true, negative: false, outline: true, crop: false, ruler: false, caption: true, cols: 1, rows: 1 },
  layers: { size: 'fit', pages: 'layers', layers: PRINT_LAYERS.map(([id]) => id), mirror: 'off', overlay: false, holes: 'full', mono: false, negative: false, outline: true, crop: false, ruler: false, caption: true, cols: 1, rows: 1 }
}

const line = (points, stroke, width) => ({ t: 'poly', rings: [points], stroke, width })
const area = (rings, fill) => ({ t: 'poly', rings, fill, closed: true })
const dot = (x, y, r, fill) => ({ t: 'circle', x, y, r, fill })

function arcPoints([start, middle, end]) {
  const [ax, ay] = start
  const [bx, by] = middle
  const [cx, cy] = end
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-6) return [start, middle, end]
  const square = (x, y) => x * x + y * y
  const ux = (square(ax, ay) * (by - cy) + square(bx, by) * (cy - ay) + square(cx, cy) * (ay - by)) / d
  const uy = (square(ax, ay) * (cx - bx) + square(bx, by) * (ax - cx) + square(cx, cy) * (bx - ax)) / d
  const radius = Math.hypot(ax - ux, ay - uy)
  const from = Math.atan2(ay - uy, ax - ux)
  const turn = (x, y) => (Math.atan2(y - uy, x - ux) - from + Math.PI * 4) % (Math.PI * 2)
  const sweep = turn(bx, by) < turn(cx, cy) ? turn(cx, cy) : turn(cx, cy) - Math.PI * 2
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / 0.15))
  return Array.from({ length: steps + 1 }, (_, step) => {
    const angle = from + sweep * step / steps
    return [ux + radius * Math.cos(angle), uy + radius * Math.sin(angle)]
  })
}

function shapeOp(part, shape, stroke, width) {
  const move = point => transform(part, ...point)
  if (shape.t === 'circle') {
    const [x, y] = move([shape.x, shape.y])
    return { t: 'circle', x, y, r: shape.r, stroke, width }
  }
  if (shape.t === 'arc') return line(arcPoints(shape.pts.map(move)), stroke, width)
  if (shape.pts) return line(shape.pts.map(move), stroke, width)
  const { x, y, w, h } = shape
  return { ...line([[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(move), stroke, width), closed: true }
}

function textOps(x, y, source, size, color, { anchor = 'middle', central = false, flip = false } = {}) {
  const runs = String(source ?? '').split(/~\{([^}]*)\}/).map((text, index) => ({ text, barred: index % 2 === 1 })).filter(run => run.text)
  const text = runs.map(run => run.text).join('')
  if (!text) return []
  const advance = size * CHAR_WIDTH
  const width = [...text].length * advance
  const way = flip ? -1 : 1
  const startX = x - way * (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0)
  const base = y + (central ? size * CENTRAL_SHIFT : 0)
  const ops = [{ t: 'text', x: startX, y: base, text, size, fill: color, flip }]
  let offset = 0
  for (const run of runs) {
    const next = offset + [...run.text].length * advance
    if (run.barred) ops.push(line([[startX + way * offset, base - size * BAR_HEIGHT], [startX + way * next, base - size * BAR_HEIGHT]], color, size * 0.07))
    offset = next
  }
  return ops
}

const sheetColors = mono => mono ? Object.fromEntries(Object.keys(SHEET_COLORS).map(key => [key, BLACK])) : SHEET_COLORS

function sheetOps(sch, wired, colors) {
  const ops = sch.wires.map(wire => line(wire.points, colors.wire, 0.25))
  for (const [x, y] of junctionsOf(sch.wires)) ops.push(dot(x, y, JUNCTION_RADIUS, colors.wire))
  for (const part of sch.parts) {
    const pins = pinsOf(sch, part)
    for (const shape of defOf(sch, part)?.draw || []) ops.push(shapeOp(part, shape, colors.line, 0.18))
    for (const pin of pins) {
      if (!wired.has(pin.key)) ops.push({ t: 'circle', x: pin.x, y: pin.y, r: 0.35, stroke: colors.open, width: 0.18 })
      if (!showsPinNames(pins)) continue
      const { side, name, num } = pinLabels(part, pins, pin)
      const anchor = { l: 'start', r: 'end' }[side] || 'middle'
      if (name) ops.push(...textOps(name.x, name.y, pin.name, name.size, colors.muted, { anchor, central: true }))
      if (num) ops.push(...textOps(num.x, num.y, pin.num, num.size, colors.muted, { central: true }))
    }
    const { size, ref, value } = partLabels(sch, part)
    ops.push(...textOps(part.x + ref[0], part.y + ref[1], part.ref, size, colors.line))
    ops.push(...textOps(part.x + value[0], part.y + value[1], part.value, size, colors.line))
  }
  for (const label of sch.labels) {
    ops.push({ t: 'circle', x: label.x, y: label.y, r: 0.5, stroke: colors.net, width: 0.18 })
    ops.push(...textOps(label.x, label.y - 0.7, label.name, LABEL_SIZE, colors.net))
  }
  for (const note of sch.texts || []) ops.push(...textOps(note.x, note.y, note.text, noteSize(sch, note), colors.line))
  return ops
}

const padArea = ({ x, y, w, h, shape }, grow, color) => area([roundedRectPolygon(x - w / 2 - grow, y - h / 2 - grow, w + grow * 2, h + grow * 2, shape === 'rect' ? 0 : Math.min(w, h) / 2 + grow, 10)], color)

export function boardArt(pcb) {
  const pads = pcb.parts.flatMap(part => pinsOf(pcb, part).map(pad => {
    const [w, h] = padDimensions(part, pad)
    return { ...pad, w, h, hole: pad.drill ? holeSize(part, pad) : null, sides: pad.drill ? 'FB' : part.side === 'B' ? 'B' : 'F' }
  }))
  return { pcb, pads, pours: computeAllPours(pcb, boardState(pcb).pads, { step: 0.25 }) }
}

function copperOps({ pcb, pads, pours }, layer, color) {
  const side = layer.split('.')[0]
  return [
    ...pours.filter(({ pour, rings }) => pour.layer === layer && rings.length).map(({ rings }) => area(rings, color)),
    ...pcb.tracks.filter(track => track.layer === layer).map(track => line(tessellateTrack(track.points, trackCornerRadius(track)), color, track.width)),
    ...pads.filter(pad => (pad.drill || pad.sides.includes(side)) && !(pad.drill && pad.num === '')).map(pad => padArea(pad, 0, color)),
    ...pcb.vias.map(via => dot(via.x, via.y, via.size / 2, color))
  ]
}

function silkOps({ pcb }, side, color) {
  const flip = side === 'B'
  const ops = []
  for (const part of pcb.parts) {
    if ((part.side === 'B') !== flip) continue
    for (const shape of defOf(pcb, part)?.draw || []) ops.push(shapeOp(part, shape, color, SILK_WIDTH))
    const { size, ref } = partLabels(pcb, part)
    ops.push(...textOps(part.x + ref[0], part.y + ref[1], silkRef(part), size, color, { flip }))
  }
  for (const note of pcb.texts || []) {
    if (String(note.layer || '').startsWith('B') === flip) ops.push(...textOps(note.x, note.y, note.text, noteSize(pcb, note), color, { flip }))
  }
  return ops
}

const recolor = (ops, color) => ops.map(op => ({ ...op, ...(op.fill && { fill: color }), ...(op.stroke && { stroke: color }) }))

function boardForms(art, { mono, negative }) {
  const { pcb, pads } = art
  const frame = boardFrame(pcb.outline)
  const colorOf = Object.fromEntries(PRINT_LAYERS.map(([id, , color]) => [id, mono ? BLACK : color]))
  const maskOps = side => pads.filter(pad => pad.sides.includes(side)).map(pad => padArea(pad, MASK_MARGIN, colorOf[`${side}.Mask`]))
  const holes = [
    ...pads.filter(pad => pad.hole).map(({ x, y, hole: [w, h] }) => padArea({ x, y, w, h }, 0, WHITE)),
    ...pcb.vias.map(via => dot(via.x, via.y, via.drill / 2, WHITE))
  ]
  const pilots = [...pads.filter(pad => pad.hole), ...pcb.vias].map(({ x, y, drill }) => dot(x, y, Math.min(PILOT_RADIUS, drill / 2), WHITE))
  const ops = {
    ...Object.fromEntries(copperLayers(pcb).map(layer => [layer, copperOps(art, layer, colorOf[layer])])),
    'F.Silk': silkOps(art, 'F', colorOf['F.Silk']),
    'B.Silk': silkOps(art, 'B', colorOf['B.Silk']),
    'F.Mask': maskOps('F'),
    'B.Mask': maskOps('B'),
    overlay: silkOps(art, 'F', mono ? OVERLAY_GRAY : BLACK),
    holes,
    pilots,
    outline: [{ ...line(outlinePolygon(frame), mono ? BLACK : '#555555', EDGE_WIDTH), closed: true }]
  }
  if (negative) {
    const board = area([outlinePolygon(frame)], BLACK)
    for (const [id] of printLayers(pcb)) ops[`negative-${id}`] = [board, ...recolor(ops[id], WHITE)]
    for (const id of ['holes', 'pilots']) ops[`negative-${id}`] = recolor(ops[id], BLACK)
  }
  const clip = { x: frame.x - CLIP_MARGIN, y: frame.y - CLIP_MARGIN, w: frame.w + CLIP_MARGIN * 2, h: frame.h + CLIP_MARGIN * 2 }
  return { frame, forms: Object.fromEntries(Object.entries(ops).map(([id, list]) => [id, { clip, ops: list }])) }
}

function sheetForms(sch, mono, title) {
  const colors = sheetColors(mono)
  const wired = new Set(Object.values(schematicNets(sch)).flat())
  const forms = {}
  splitSheets(sch).forEach(({ sheet, ...items }, index) => {
    const [x, y] = sheetBox(sheet)
    const [w, h] = sheetSize(sheet)
    const clip = { x, y, w, h }
    const { lines, texts } = sheetFrame(sheet, index, sch.sheets.length, title)
    forms[`sheet-${sheet.id}`] = { clip, ops: sheetOps({ ...sch, ...items }, wired, colors) }
    forms[`frame-${sheet.id}`] = { clip, ops: [...lines.map(points => line(points, colors.line, 0.2)), ...texts.flatMap(text => textOps(text.x, text.y, text.text, text.size, colors.line))] }
  })
  return { sheets: sch.sheets, forms }
}

export const printForms = (source, options, title = '') => source.pcb ? boardForms(source, options) : sheetForms(source, options.mono, title)

const papersFor = ({ paper, orientation }) => {
  const [short, long] = PAPERS[paper] || PAPERS.A4
  return { portrait: [[short, long]], landscape: [[long, short]] }[orientation] || [[short, long], [long, short]]
}

function layerGroups({ layers, pages }) {
  const picked = PRINT_LAYERS.map(([id]) => id).filter(id => layers.includes(id))
  return pages === 'stacked' ? [STACK.filter(id => picked.includes(id))].filter(group => group.length) : picked.map(id => [id])
}

const fixedScale = ({ size, scale }) => ({ actual: 1, custom: scale / 100 })[size] || 0

const cellsPerCopy = options => options.pages === 'sheet' ? Math.max(1, layerGroups(options).length) : 1

function bestGrid(frame, options, cells) {
  let best = null
  const fixed = fixedScale(options)
  const edge = options.margin * 2
  for (const paper of papersFor(options)) {
    for (let across = cells; across >= 1; across--) {
      const cols = options.cols * across
      const rows = options.rows * Math.ceil(cells / across)
      const room = Math.min((paper[0] - edge - (cols - 1) * options.gap) / (cols * frame.w), (paper[1] - edge - (rows - 1) * options.gap) / (rows * frame.h))
      const score = fixed ? Math.min(fixed, room + FIT_SLACK) : room
      if (!best || score > best.score) best = { paper, across, down: Math.ceil(cells / across), cols, rows, room, score }
    }
  }
  return best
}

export function fillCopies(frame, options) {
  const cells = cellsPerCopy(options)
  const scale = fixedScale(options) || 1
  let best = { cols: 1, rows: 1 }
  for (const [width, height] of papersFor(options)) {
    const fits = (space, size) => Math.floor((space - options.margin * 2 + options.gap) / (size + options.gap) + FIT_SLACK)
    for (let across = cells; across >= 1; across--) {
      const cols = Math.floor(fits(width, frame.w * scale) / across)
      const rows = Math.floor(fits(height, frame.h * scale) / Math.ceil(cells / across))
      if (cols * rows > best.cols * best.rows) best = { cols, rows }
    }
  }
  return best
}

function groupStack(group, options) {
  const copper = group.some(id => id.endsWith('.Cu'))
  const several = group.length > 1
  const alphaOf = id => {
    if (!several) return 1
    if (id.endsWith('.Mask')) return 0.4
    if (options.mono && id.startsWith('B')) return 0.45
    return id.endsWith('.Cu') && id !== group.find(other => other.endsWith('.Cu')) ? 0.75 : 1
  }
  const holeForm = { full: 'holes', pilot: 'pilots' }[options.holes]
  if (options.negative && !several) return [
    { form: `negative-${group[0]}`, alpha: 1 },
    ...(holeForm && copper ? [{ form: `negative-${holeForm}`, alpha: 1 }] : [])
  ]
  const isSilk = id => id.endsWith('.Silk')
  const layer = id => ({ form: id, alpha: alphaOf(id) })
  return [
    ...group.filter(id => id === 'B.Silk' || !isSilk(id)).map(layer),
    ...(holeForm && copper ? [{ form: holeForm, alpha: 1 }] : []),
    ...(options.overlay && copper && !group.includes('F.Silk') ? [{ form: 'overlay', alpha: OVERLAY_OPACITY }] : []),
    ...group.filter(id => id === 'F.Silk').map(layer),
    ...(options.outline ? [{ form: 'outline', alpha: 1 }] : [])
  ]
}

const isMirrored = (group, mirror) => mirror === 'all' || (mirror === 'top' && group.every(id => id.startsWith('F'))) || (mirror === 'bottom' && group.every(id => id.startsWith('B')))
const nameOf = id => PRINT_LAYERS.find(([layer]) => layer === id)[1]

function cropMarks(x, y, w, h, reach) {
  const start = Math.min(1, reach / 3)
  return [[x, -1], [x + w, 1]].flatMap(([cx, wayX]) => [[y, -1], [y + h, 1]].flatMap(([cy, wayY]) => [
    line([[cx + wayX * start, cy], [cx + wayX * reach, cy]], BLACK, MARK_WIDTH),
    line([[cx, cy + wayY * start], [cx, cy + wayY * reach]], BLACK, MARK_WIDTH)
  ]))
}

function rulerMarks([width]) {
  const left = width - RULER_INSET - RULER_LENGTH
  const base = RULER_TOP
  const ticks = Array.from({ length: RULER_LENGTH / 5 + 1 }, (_, index) => line([[left + index * 5, base], [left + index * 5, base - (index % 2 ? 1 : 2)]], BLACK, MARK_WIDTH))
  return [line([[left, base], [left + RULER_LENGTH, base]], BLACK, MARK_WIDTH), ...ticks, ...textOps(left - 1.5, base, `${RULER_LENGTH} mm`, 2.5, BLACK, { anchor: 'end' })]
}

export function layoutSheets(sheets, options, title) {
  const asDrawn = options.paper === AS_DRAWN
  const shown = sheets.filter(sheet => options.sheets.includes(sheet.id))
  const pages = shown.map(sheet => {
    const [w, h] = sheetSize(sheet)
    const [x, y] = sheetBox(sheet)
    const scaleOn = ([width, height]) => Math.min((width - options.margin * 2) / w, (height - options.margin * 2) / h)
    const paper = asDrawn ? [w, h] : papersFor(options).reduce((best, size) => scaleOn(size) > scaleOn(best) ? size : best)
    const scale = asDrawn ? 1 : scaleOn(paper)
    const place = form => ({ form: `${form}-${sheet.id}`, alpha: 1, scale, x: (paper[0] - w * scale) / 2, y: (paper[1] - h * scale) / 2, frame: { x, y, w, h } })
    return { title: `${title} · ${sheet.name}`, plain: options.frame, paper, scale, name: asDrawn ? sheet.paper : options.paper, items: [place('sheet'), ...(options.frame ? [place('frame')] : [])] }
  })
  return { pages, actual: asDrawn, boards: 1, overflow: false }
}

export function layoutBoard(frame, options, title) {
  const groups = layerGroups(options)
  const cells = cellsPerCopy(options)
  const { paper, across, down, cols, rows, room } = bestGrid(frame, options, cells)
  const fixed = fixedScale(options)
  const scale = fixed || Math.max(room, 0.01)
  const [stepX, stepY] = [frame.w * scale + options.gap, frame.h * scale + options.gap]
  const [left, top] = [(paper[0] - cols * stepX + options.gap) / 2, (paper[1] - rows * stepY + options.gap) / 2]
  const reach = options.cols * options.rows * cells > 1 ? Math.min(CROP_REACH, options.gap / 2) : CROP_REACH
  const spots = cell => Array.from({ length: options.rows * options.cols }, (_, copy) => ({
    x: left + (copy % options.cols * across + cell % across) * stepX,
    y: top + (Math.floor(copy / options.cols) * down + Math.floor(cell / across)) * stepY
  }))
  const place = (group, cell) => spots(cell).flatMap(spot => groupStack(group, options).map(entry => ({ ...entry, ...spot, scale, mirror: isMirrored(group, options.mirror) })))
  const crops = options.crop && reach >= 0.5 ? Array.from({ length: cells }, (_, cell) => spots(cell)).flat().flatMap(({ x, y }) => cropMarks(x, y, frame.w * scale, frame.h * scale, reach)) : []
  const ratio = scale === 1 ? '1:1' : `${Math.round(scale * 100)}%`
  const caption = list => [title, list.flat().map(nameOf).join(' + '), ratio, list.every(group => isMirrored(group, options.mirror)) && 'mirrored', options.negative && 'negative'].filter(Boolean).join(' · ')
  const sized = { paper, scale, name: options.paper, plain: !options.caption, marks: [...crops, ...(options.ruler ? rulerMarks(paper) : [])] }
  const pages = options.pages === 'layers'
    ? groups.map(group => ({ ...sized, title: caption([group]), items: place(group, 0) }))
    : groups.length ? [{ ...sized, title: caption(groups), items: groups.flatMap((group, index) => place(group, options.pages === 'sheet' ? index : 0)) }] : []
  return { frame, pages, actual: Boolean(fixed), boards: options.cols * options.rows, overflow: room < (fixed ? fixed - FIT_SLACK : 0.01) }
}
