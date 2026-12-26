import { createHash } from 'node:crypto'
import { copperLayers, trackLayers, fabRules, defOf, pinsOf, schematicNets, boardState, segmentDistance, transform } from '../shared/core.js'
import { trackCornerRadius, tessellateTrack, trackPieces, roundedRectPolygon, outlinePolygon, solidPolygons } from '../shared/geometry.js'
import { computeAllPours, pourOrder } from '../shared/pour.js'
import { classOf } from '../shared/netclass.js'
import { supplyNets } from '../shared/supply.js'
import { partBox, holeSize } from '../shared/edit.js'
import { strokeText, strokeWidth } from '../shared/strokefont.js'
import { SILK_WIDTH, LABEL_SIZE, JUNCTION_RADIUS, junctionsOf, noteSize, partLabels, pinLabels, plainText, showsPinNames } from '../shared/labels.js'
import { groupParts } from '../shared/bom.js'
import { isPad, silkRef } from '../shared/pads.js'
import { moveOutline } from '../shared/outline.js'
import { FRAME_INSET, TITLE_CELLS, TITLE_HEIGHT, TITLE_TEXT, shifted, sheetSize, splitSheets } from '../shared/sheets.js'
import { fanoutZones } from '../shared/fanout.js'

const q = value => JSON.stringify(String(value ?? ''))
const n = value => Math.round(value * 10000) / 10000
const angleOf = rot => (360 - ((rot || 0) % 360)) % 360
const csv = rows => rows.map(row => row.map(cell => /[",\n]/.test(cell) ? `"${String(cell).replace(/"/g, '""')}"` : cell).join(',')).join('\n') + '\n'
const uuidOf = (...parts) => {
  const hex = createHash('sha1').update(parts.join('\0')).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}
const footprintName = id => String(id || '').replace(/^kicad:/, '')
const GLYPH = 0.72
const JOIN = 0.01
const SHEET_TEXT_DROP = 0.15
const CANVAS_ADVANCE = 0.602
const KICAD_ADVANCES = [762, 476, 762, 1000, 952, 1143, 1238, 476, 667, 667, 762, 1238, 476, 1238, 476, 1048, 952, 952, 952, 952, 952, 952, 952, 952, 952, 952, 476, 476, 1238, 1238, 1238, 857, 1286, 857, 1000, 1000, 1000, 905, 857, 1000, 1048, 476, 762, 1000, 810, 1143, 1048, 1048, 1000, 1048, 1000, 952, 762, 1048, 857, 1143, 952, 857, 952, 667, 667, 667, 571, 762, 381, 905, 905, 857, 905, 857, 571, 905, 905, 476, 476, 810, 524, 1333, 905, 905, 905, 905, 619, 810, 571, 905, 762, 1048, 810, 762, 810, 667, 952, 667, 714]
const PROJECT_LIB = 'aion'
const FANOUT_AREA = 'fanout'
const DRAWING_SHEET = `${PROJECT_LIB}.kicad_wks`
const MASK_MARGIN = 0.05
const PAPERS = [['A4', 297, 210], ['A3', 420, 297], ['A2', 594, 420], ['A1', 841, 594], ['A0', 1189, 841]]
const PAGE_MARGIN = 12
const TITLE_BLOCK = [120, 36]
function pageFor(width, height) {
  const [spaceX, spaceY] = [PAGE_MARGIN * 2, PAGE_MARGIN * 2 + TITLE_BLOCK[1]]
  const needed = [Math.ceil(Math.max(width, TITLE_BLOCK[0]) + spaceX), Math.ceil(height + spaceY)]
  const fit = PAPERS.find(([, w, h]) => needed[0] <= w && needed[1] <= h)
  const [w, h] = fit ? fit.slice(1) : needed
  return {
    paper: fit ? `(paper "${fit[0]}")` : `(paper "User" ${w} ${h})`,
    left: PAGE_MARGIN + Math.floor((w - spaceX - width) / 2),
    top: PAGE_MARGIN + Math.floor((h - spaceY - height) / 2)
  }
}
function movedBoard(pcb, dx, dy) {
  const at = item => ({ ...item, x: item.x + dx, y: item.y + dy })
  const line = points => points.map(([x, y]) => [x + dx, y + dy])
  const area = pour => ({
    ...pour,
    ...(pour.points && { points: line(pour.points) }),
    ...(pour.bounds && { bounds: at(pour.bounds) }),
    ...(pour.keepouts && { keepouts: pour.keepouts.map(at) })
  })
  return {
    ...pcb,
    outline: moveOutline(pcb.outline, dx, dy),
    parts: pcb.parts.map(at),
    tracks: pcb.tracks.map(track => ({ ...track, points: line(track.points) })),
    vias: pcb.vias.map(at),
    texts: (pcb.texts || []).map(at),
    ...(pcb.pours && { pours: pcb.pours.map(area) }),
    ...(pcb.pour && { pour: area(pcb.pour) })
  }
}
const canvasWidth = (text, size) => plainText(text).length * size * CANVAS_ADVANCE
const glyphFont = (text, size, thickness = '') => {
  const advance = [...plainText(text)].reduce((sum, char) => sum + (KICAD_ADVANCES[char.charCodeAt(0) - 32] || 1048) / 1000, 0)
  const width = advance ? canvasWidth(text, size) / advance : size * GLYPH
  return `(font (size ${n(size * GLYPH)} ${n(width)})${thickness && ` (thickness ${n(thickness)})`})`
}
const silkFont = (text, size) => glyphFont(text, size, size * GLYPH * 0.15)
const localNames = ids => {
  const names = new Map()
  const used = new Set()
  for (const [id, wanted] of ids) {
    if (names.has(id)) continue
    let name = wanted.replace(/[^A-Za-z0-9_.-]/g, '_')
    while (used.has(name)) name += '_'
    used.add(name)
    names.set(id, name)
  }
  return names
}
const footprintNames = (sch, pcb) => {
  const parts = [...(pcb?.parts || []), ...(sch?.parts || [])]
  const names = localNames(parts.filter(part => part.footprint).map(part => [part.footprint, footprintName(part.footprint).split(':').pop()]))
  return new Map([...names].map(([id, name]) => [id, pcb?.defs[id] ? `${PROJECT_LIB}:${name}` : footprintName(id)]))
}
const middleOf = (baseline, size) => n(baseline - size * GLYPH / 2)
const padShape = pad => pad.shape === 'rect' ? 'rect' : Math.abs(pad.w - pad.h) < 0.001 ? 'circle' : 'oval'
const turned = part => (part.rot || 0) % 180 === 90

function padsOf(pcb) {
  const byRef = new Map(pcb.parts.map(part => [part.ref, part]))
  return boardState(pcb).pads.map(pad => {
    const part = byRef.get(pad.ref)
    return { ...pad, w: turned(part) ? pad.h : pad.w, h: turned(part) ? pad.w : pad.h, part }
  })
}

function layerWriter(title) {
  const apertures = new Map()
  const body = []
  let current = null
  const select = def => {
    if (!apertures.has(def)) apertures.set(def, 10 + apertures.size)
    const code = apertures.get(def)
    if (current !== code) body.push(`D${code}*`)
    current = code
  }
  const point = ([x, y]) => `X${Math.round(x * 1e6)}Y${Math.round(-y * 1e6)}`
  return {
    flash(def, at) {
      select(def)
      body.push(`${point(at)}D03*`)
    },
    draw(def, points) {
      if (!points || points.length < 2) return
      select(def)
      body.push(`${point(points[0])}D02*`)
      for (const next of points.slice(1)) body.push(`${point(next)}D01*`)
    },
    region(points) {
      if (!points || points.length < 3) return
      body.push('G36*')
      body.push(`${point(points[0])}D02*`)
      for (const next of points.slice(1)) body.push(`${point(next)}D01*`)
      body.push(`${point(points[0])}D01*`)
      body.push('G37*')
    },
    text: () => ['G04 ' + title + '*', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', ...[...apertures].map(([def, code]) => `%ADD${code}${def}*%`), ...body, 'M02*'].join('\n') + '\n'
  }
}

const circle = size => `C,${n(size)}`
const rect = (w, h) => `R,${n(w)}X${n(h)}`
const oval = (w, h) => `O,${n(w)}X${n(h)}`

function padAperture(pad, grow = 0) {
  const [w, h] = [pad.w + grow, pad.h + grow]
  return { rect: () => rect(w, h), oval: () => oval(w, h), circle: () => circle(w) }[padShape(pad)]()
}

function shapeLines(part, shape) {
  const move = point => transform(part, ...point)
  if (shape.t === 'line' || shape.t === 'arc') return [shape.pts.map(move)]
  if (shape.t === 'circle') return [Array.from({ length: 25 }, (_, index) => move([shape.x + shape.r * Math.cos(index * Math.PI / 12), shape.y + shape.r * Math.sin(index * Math.PI / 12)]))]
  const corners = [[shape.x, shape.y], [shape.x + shape.w, shape.y], [shape.x + shape.w, shape.y + shape.h], [shape.x, shape.y + shape.h]].map(move)
  return [[...corners, corners[0]]]
}

function gerberFiles(pcb, name) {
  const files = {}
  const pads = padsOf(pcb)
  const pours = computeAllPours(pcb, pads, { step: 0.25 })
  for (const [layer, suffix] of trackLayers(pcb).map((layer, index) => [layer, layer === 'F.Cu' ? 'F_Cu.gtl' : layer === 'B.Cu' ? 'B_Cu.gbl' : `In${index}_Cu.g${index + 1}`])) {
    const out = layerWriter(`${name} ${layer}`)
    for (const p of pours.filter(item => item.pour.layer === layer)) {
      for (const polygon of solidPolygons(p.rings)) out.region(polygon)
    }
    for (const pad of pads) if (pad.layers.includes(layer)) out.flash(padAperture(pad), [pad.x, pad.y])
    for (const track of pcb.tracks) if (track.layer === layer) out.draw(circle(track.width), tessellateTrack(track.points, trackCornerRadius(track), 0.015))
    for (const via of pcb.vias) out.flash(circle(via.size), [via.x, via.y])
    files[`${name}-${suffix}`] = out.text()
  }
  for (const [side, suffix] of [['F', 'F_Mask.gts'], ['B', 'B_Mask.gbs']]) if (trackLayers(pcb).includes(`${side}.Cu`)) {
    const out = layerWriter(`${name} ${side} mask`)
    for (const pad of pads) if (pad.layers.includes(`${side}.Cu`)) out.flash(padAperture(pad, MASK_MARGIN * 2), [pad.x, pad.y])
    files[`${name}-${suffix}`] = out.text()
  }
  for (const [side, suffix] of [['F', 'F_Silkscreen.gto'], ['B', 'B_Silkscreen.gbo']]) {
    const out = layerWriter(`${name} ${side} silk`)
    for (const part of pcb.parts) if ((part.side === 'B' ? 'B' : 'F') === side) for (const shape of defOf(pcb, part)?.draw || []) for (const points of shapeLines(part, shape)) out.draw(circle(SILK_WIDTH), points)
    const write = (text, x, y, size) => strokeText(plainText(text), x, y, size, { flip: side === 'B' }).forEach(points => out.draw(circle(strokeWidth(size)), points))
    for (const part of pcb.parts) if ((part.side === 'B' ? 'B' : 'F') === side) {
      const { size, ref } = partLabels(pcb, part)
      write(silkRef(part), part.x + ref[0], part.y + ref[1], size)
    }
    for (const note of pcb.texts || []) if ((String(note.layer || '').startsWith('B') ? 'B' : 'F') === side) write(note.text, note.x, note.y, noteSize(pcb, note))
    files[`${name}-${suffix}`] = out.text()
  }
  const edge = layerWriter(`${name} outline`)
  const edgePts = outlinePolygon(pcb.outline)
  edge.draw(circle(0.1), [...edgePts, edgePts[0]])
  files[`${name}-Edge_Cuts.gm1`] = edge.text()
  const holes = new Map()
  const hole = (drill, ...ends) => holes.set(drill, [...(holes.get(drill) || []), ends])
  for (const pad of pads) if (pad.drill) {
    const [dx, dy] = holeSize(pad.part, pad).map(side => (side - pad.drill) / 2)
    if (pad.slot) hole(pad.drill, [pad.x - dx, pad.y - dy], [pad.x + dx, pad.y + dy])
    else hole(pad.drill, [pad.x, pad.y])
  }
  for (const via of pcb.vias) hole(via.drill, [via.x, via.y])
  const tools = [...holes.keys()]
  files[`${name}-PTH.drl`] = ['M48', 'FMAT,2', 'METRIC,TZ', ...tools.map((drill, index) => `T${index + 1}C${drill.toFixed(3)}`), '%', 'G90', 'G05', ...tools.flatMap((drill, index) => [`T${index + 1}`, ...holes.get(drill).map(ends => ends.map(([hx, hy]) => `X${hx.toFixed(4)}Y${(-hy).toFixed(4)}`).join('G85'))]), 'M30'].join('\n') + '\n'
  return files
}

function bomFiles(parts, name) {
  return {
    [`${name}-bom.csv`]: csv([['Refs', 'Qty', 'Value', 'Footprint', 'LCSC'], ...groupParts(parts.filter(part => !isPad(part))).map(group => [group.refs.join(' '), group.refs.length, group.value, group.footprint, group.lcsc])])
  }
}

function positionFile(pcb, name) {
  return { [`${name}-pos.csv`]: csv([['Ref', 'Value', 'Package', 'PosX', 'PosY', 'Rot', 'Side'], ...pcb.parts.filter(part => !isPad(part)).map(part => [part.ref, part.value, part.footprint, n(part.x), n(-part.y), part.rot || 0, part.side === 'B' ? 'bottom' : 'top'])]) }
}

function netlistFile(parts, nets, name, footprints) {
  const comps = parts.map(part => `    (comp (ref ${q(part.ref)})\n      (value ${q(part.value)})\n      (footprint ${q(footprints.get(part.footprint))}))`).join('\n')
  const list = Object.entries(nets).map(([net, pins], index) => `    (net (code ${q(index + 1)}) (name ${q(net)})\n${pins.map(pin => `      (node (ref ${q(pin.slice(0, pin.indexOf('.')))}) (pin ${q(pin.slice(pin.indexOf('.') + 1))}))`).join('\n')})`).join('\n')
  return { [`${name}.net`]: `(export (version "E")\n  (design (source ${q(name)}) (tool "AION"))\n  (components\n${comps})\n  (nets\n${list}))\n` }
}

const collinear = ([a, b, c]) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) < 1e-6
const xy = ([x, y]) => `(xy ${n(x)} ${n(y)})`
const place = ([x, y]) => `${n(x)} ${n(y)}`

function silkShapes(def, back) {
  const side = back ? 'B' : 'F'
  const tail = `(stroke (width ${SILK_WIDTH}) (type solid))`
  const layer = `(layer "${side}.SilkS")`
  const flip = ([x, y]) => [x, back ? -y : y]
  const lines = points => points.slice(1).map((point, index) => `    (fp_line (start ${place(points[index])}) (end ${place(point)}) ${tail} ${layer})`)
  return (def?.draw || []).flatMap(shape => {
    if (shape.t === 'circle') {
      const [x, y] = flip([shape.x, shape.y])
      return [`    (fp_circle (center ${place([x, y])}) (end ${place([x + shape.r, y])}) ${tail} (fill none) ${layer})`]
    }
    if (shape.t === 'arc' && !collinear(shape.pts)) {
      const [start, mid, end] = shape.pts.map(flip)
      return [`    (fp_arc (start ${place(start)}) (mid ${place(mid)}) (end ${place(end)}) ${tail} ${layer})`]
    }
    if (shape.pts) return lines(shape.pts.map(flip))
    const { x, y, w, h } = shape
    return lines([[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(flip))
  })
}

function insideFootprint(part, [dx, dy]) {
  for (let turn = 0; turn < ((part.rot || 0) / 90) % 4; turn++) [dx, dy] = [dy, -dx]
  return [dx, dy]
}

function footprintBody(def, back, angle, padNet = () => '') {
  const side = back ? 'B' : 'F'
  return [
    ...silkShapes(def, back),
    ...(def?.pads || []).map(pad => {
      const net = padNet(pad)
      const layers = pad.drill ? '"*.Cu" "*.Mask"' : `"${side}.Cu" "${side}.Paste" "${side}.Mask"`
      const bare = pad.drill && !net && pad.drill >= Math.min(pad.w, pad.h) - 0.001
      const hole = pad.slot ? ` (drill oval ${pad.slot.map(n).join(' ')})` : pad.drill ? ` (drill ${n(pad.drill)})` : ''
      return `    (pad ${q(bare ? '' : pad.num)} ${bare ? 'np_thru_hole' : pad.drill ? 'thru_hole' : 'smd'} ${padShape(pad)} (at ${n(pad.x)} ${n(back ? -pad.y : pad.y)} ${angle}) (size ${n(pad.w)} ${n(pad.h)})${hole} (layers ${layers})${net})`
    })
  ]
}

const footprintAttr = (def, id) => `    (attr ${def?.pads?.some(pad => pad.drill) ? 'through_hole' : 'smd'}${isPad({ footprint: id }) ? ' board_only exclude_from_pos_files exclude_from_bom' : ''})`

function footprintLibrary(pcb, footprints) {
  const files = {}
  for (const [id, libId] of footprints) {
    const def = pcb.defs[id]
    if (!def) continue
    const base = libId.slice(PROJECT_LIB.length + 1)
    const text = (kind, value, layer) => `    (fp_text ${kind} ${q(value)} (at 0 0 0) (layer "${layer}") (effects (font (size 0.8 0.8) (thickness 0.12))))`
    files[`${PROJECT_LIB}.pretty/${base}.kicad_mod`] = [`(footprint ${q(base)} (version 20221018) (generator "aion") (layer "F.Cu")`, footprintAttr(def, id), text('reference', 'REF**', 'F.SilkS'), text('value', base, 'F.Fab'), ...footprintBody(def, false, 0), ')'].join('\n') + '\n'
  }
  files['fp-lib-table'] = libTable('fp', `${PROJECT_LIB}.pretty`)
  return files
}

const libTable = (kind, file) => `(${kind}_lib_table\n  (version 7)\n  (lib (name "${PROJECT_LIB}") (type "KiCad") (uri "\${KIPRJMOD}/${file}") (options "") (descr "AION parts"))\n)\n`

function defaultNetNames(sch) {
  const pinsByRef = new Map(sch.parts.map(part => [part.ref, defOf(sch, part)?.pins || []]))
  const nameOf = (key, open) => {
    const dot = key.indexOf('.')
    const [ref, num] = [key.slice(0, dot), key.slice(dot + 1)]
    const pins = pinsByRef.get(ref) || []
    const pin = pins.find(item => String(item.num) === num)
    if (!pin) return ''
    const start = `${open ? 'unconnected' : 'Net'}-(${ref}-`
    if (!pin.name || pin.name === '~' || pin.name === num) return `${start}Pad${num})`
    const repeated = pins.some(other => other.name === pin.name && String(other.num) !== num)
    return `${start}${pin.name.replace(/\//g, '{slash}')}${open || repeated ? `-Pad${num}` : ''})`
  }
  const nameNet = keys => {
    const names = keys.map(key => nameOf(key, false)).filter(Boolean)
    const plain = names.filter(net => !net.includes('-Pad'))
    return (plain.length ? plain : names).sort((a, b) => a < b ? -1 : 1)[0]
  }
  return { nameNet, nameOpen: key => nameOf(key, true) }
}

function netTitles(pcb, sch, defaults) {
  const named = new Set((sch?.labels || []).map(label => label.name))
  return new Map(Object.entries(pcb.nets).map(([net, pins]) => [net, named.has(net) ? `${sch.sheets.length > 1 ? '' : '/'}${net}` : defaults?.nameNet(pins) || net]))
}

function kicadPcb(board, name, sch, footprints) {
  const { paper, left, top } = pageFor(board.outline.w, board.outline.h)
  const pcb = movedBoard(board, left - (board.outline.x || 0), top - (board.outline.y || 0))
  const defaults = sch && defaultNetNames(sch)
  const shared = sch?.sheets.length > 1
  const sheetPaths = new Map(shared ? splitSheets(sch).flatMap(({ sheet, parts }) => parts.map(part => [part.id, `/${sheetUuid(name, sheet)}`])) : [])
  const titles = netTitles(pcb, sch, defaults)
  const title = net => q(titles.get(net) ?? net)
  const { pads } = boardState(pcb)
  const openNets = defaults ? pads.filter(pad => !pad.net).map(pad => [pad.key, defaults.nameOpen(pad.key)]).filter(([, net]) => net) : []
  const netOf = new Map([...pads.map(pad => [pad.key, pad.net]), ...openNets])
  const codes = new Map([...Object.keys(pcb.nets), ...new Set(openNets.map(([, net]) => net))].map((net, index) => [net, index + 1]))
  const code = net => codes.get(net) || 0
  const symbols = new Map((sch?.parts || []).map(part => [part.ref, part]))
  const { x, y, w, h } = pcb.outline
  const out = [
    '(kicad_pcb (version 20221018) (generator "aion")',
    '  (general (thickness 1.6))',
    `  ${paper}`,
    `  (layers ${copperLayers(pcb).slice(0, -1).map((layer, index) => `(${index} "${layer}" signal)`).join(' ')} (31 "B.Cu" signal) (34 "B.Paste" user) (35 "F.Paste" user) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen") (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user) (46 "B.CrtYd" user "B.Courtyard") (47 "F.CrtYd" user "F.Courtyard") (48 "B.Fab" user) (49 "F.Fab" user))`,
    `  (setup (pad_to_mask_clearance ${MASK_MARGIN}) (aux_axis_origin ${n(x)} ${n(y)}) (grid_origin ${n(x)} ${n(y)}))`,
    '  (net 0 "")',
    ...[...codes].map(([net, index]) => `  (net ${index} ${title(net)})`)
  ]
  for (const part of pcb.parts) {
    const back = part.side === 'B'
    const side = back ? 'B' : 'F'
    const angle = (angleOf(part.rot) + (back ? 180 : 0)) % 360
    const def = defOf(pcb, part)
    const { size, ref } = partLabels(pcb, part)
    const refAt = insideFootprint(part, [ref[0], middleOf(ref[1], size)]).map(value => back ? -value : value)
    const mirror = back ? ' (justify mirror)' : ''
    out.push(`  (footprint ${q(footprints.get(part.footprint))} (layer "${side}.Cu") (tstamp ${uuidOf(name, 'footprint', part.id)}) (at ${n(part.x)} ${n(part.y)} ${angle})`)
    const lcsc = part.lcsc || symbols.get(part.ref)?.lcsc
    if (lcsc) out.push(`    (property "LCSC" ${q(lcsc)})`)
    if (symbols.has(part.ref)) out.push(`    (path "${sheetPaths.get(symbols.get(part.ref).id) || ''}/${uuidOf(name, 'symbol', symbols.get(part.ref).id)}")`)
    out.push(footprintAttr(def, part.footprint))
    out.push(`    (fp_text reference ${q(part.ref)} (at ${place(refAt)} 0) (layer "${side}.SilkS")${isPad(part) ? ' hide' : ''} (effects ${silkFont(part.ref, size)}${mirror}))`)
    out.push(`    (fp_text value ${q(part.value)} (at 0 0 0) (layer "${side}.Fab") hide (effects ${silkFont(part.value, size)}${mirror}))`)
    out.push(...footprintBody(def, back, angle, pad => {
      const net = netOf.get(`${part.ref}.${pad.num}`)
      return net ? ` (net ${code(net)} ${title(net)})` : ''
    }))
    out.push('  )')
  }
  for (const track of pcb.tracks) {
    const tail = `(width ${n(track.width)}) (layer ${q(track.layer)}) (net ${code(track.net)}))`
    for (const { start, mid, end } of trackPieces(track.points, trackCornerRadius(track))) {
      out.push(mid ? `  (arc (start ${place(start)}) (mid ${place(mid)}) (end ${place(end)}) ${tail}` : `  (segment (start ${place(start)}) (end ${place(end)}) ${tail}`)
    }
  }
  for (const via of pcb.vias) out.push(`  (via (at ${n(via.x)} ${n(via.y)}) (size ${n(via.size)}) (drill ${n(via.drill)}) (layers "F.Cu" "B.Cu") (net ${code(via.net)}))`)
  const filled = computeAllPours(pcb, pads, { step: 0.25 })
  const order = pourOrder(filled.map(({ pour }) => pour))
  filled.forEach(({ pour, rings }, index) => {
    const b = pour.bounds || { x, y, w, h }
    const inset = pour.edgeClearance
    const border = pour.points || roundedRectPolygon(b.x + inset, b.y + inset, Math.max(1, b.w - inset * 2), Math.max(1, b.h - inset * 2), pour.cornerRadius, 4)
    const islands = pour.removeIslands === 'all' ? '' : pour.removeIslands ? ` (island_removal_mode 2) (island_area_min ${n(pour.minIslandArea)})` : ' (island_removal_mode 1)'
    out.push(`  (zone (net ${code(pour.net)}) (net_name ${code(pour.net) ? title(pour.net) : '""'}) (layer ${q(pour.layer)}) (tstamp ${uuidOf(name, 'zone', pour.layer, pour.net, index)}) (hatch edge 0.5)${order.length > 1 ? ` (priority ${order.indexOf(pour)})` : ''}`)
    out.push(`    (connect_pads${pour.thermalRelief ? '' : ' yes'} (clearance ${n(pour.clearance)}))`)
    out.push(`    (min_thickness ${n(pour.minWidth || 0.2)}) (filled_areas_thickness no)`)
    out.push(`    (fill yes (thermal_gap ${n(pour.thermalGap)}) (thermal_bridge_width ${n(Math.max(pour.spokeWidth, pour.minWidth))})${islands})`)
    out.push(`    (polygon (pts ${border.map(xy).join(' ')}))`)
    for (const polygon of solidPolygons(rings)) out.push(`    (filled_polygon (layer ${q(pour.layer)}) (pts ${polygon.map(xy).join(' ')}))`)
    out.push('  )')
    for (const keepout of pour.keepouts) {
      const corners = roundedRectPolygon(keepout.x, keepout.y, keepout.w, keepout.h, keepout.radius ?? 0.5, 4)
      out.push(`  (zone (net 0) (net_name "") (layer ${q(pour.layer)}) (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.2) (keepout (tracks allowed) (vias allowed) (pads allowed) (copperpour not_allowed) (footprints allowed)) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon (pts ${corners.map(xy).join(' ')})))`)
    }
  })
  for (const [left, top, right, bottom] of fanoutZones(pcb, pads)) {
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]]
    out.push(`  (zone (net 0) (net_name "") (layers ${copperLayers(pcb).map(q).join(' ')}) (name ${q(FANOUT_AREA)}) (hatch edge 0.5) (connect_pads (clearance 0)) (min_thickness 0.2) (keepout (tracks allowed) (vias allowed) (pads allowed) (copperpour allowed) (footprints allowed)) (fill (thermal_gap 0.5) (thermal_bridge_width 0.5)) (polygon (pts ${corners.map(xy).join(' ')})))`)
  }
  for (const note of pcb.texts || []) {
    const size = noteSize(pcb, note)
    out.push(`  (gr_text ${q(note.text)} (at ${n(note.x)} ${middleOf(note.y, size)} 0) (layer "F.SilkS") (effects ${silkFont(note.text, size)}))`)
  }
  const edgePts = outlinePolygon(pcb.outline)
  edgePts.forEach((start, index) => {
    const end = edgePts[(index + 1) % edgePts.length]
    if (start[0] !== end[0] || start[1] !== end[1]) out.push(`  (gr_line (start ${place(start)}) (end ${place(end)}) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))`)
  })
  out.push(')')
  return { [`${name}.kicad_pcb`]: out.join('\n') + '\n' }
}

const SYMBOL_STROKE = '(stroke (width 0.18) (type default)) (fill (type none))'
const PIN_TYPES = ['input', 'output', 'bidirectional', 'passive', 'power_in', 'power_out', 'no_connect', 'unspecified']
const samePoint = (a, b) => Math.abs(a[0] - b[0]) < JOIN && Math.abs(a[1] - b[1]) < JOIN

function symbolShape(shape) {
  const at = ([x, y]) => place([x, -y])
  if (shape.t === 'arc' && !collinear(shape.pts)) return `(arc (start ${at(shape.pts[0])}) (mid ${at(shape.pts[1])}) (end ${at(shape.pts[2])}) ${SYMBOL_STROKE})`
  if (shape.pts) return `(polyline (pts ${shape.pts.map(([x, y]) => xy([x, -y])).join(' ')}) ${SYMBOL_STROKE})`
  if (shape.t === 'circle') return `(circle (center ${at([shape.x, shape.y])}) (radius ${n(shape.r)}) ${SYMBOL_STROKE})`
  return `(rectangle (start ${at([shape.x, shape.y])}) (end ${at([shape.x + shape.w, shape.y + shape.h])}) ${SYMBOL_STROKE})`
}

function libSymbol(libName, def, footprint) {
  const origin = { x: 0, y: 0 }
  const pins = def.pins || []
  const straight = shape => shape.t === 'line' && shape.pts.length === 2 && (shape.pts[0][0] === shape.pts[1][0] || shape.pts[0][1] === shape.pts[1][1])
  const leads = new Set()
  const drawn = pins.map(pin => {
    const tip = [pin.x, pin.y]
    const lead = (def.draw || []).find(shape => straight(shape) && !leads.has(shape) && shape.pts.some(point => samePoint(point, tip)))
    if (lead) leads.add(lead)
    const [first, last] = lead?.pts || [tip, tip]
    const other = samePoint(first, tip) ? last : first
    const { name, num, inset, side } = pinLabels(origin, pins, pin)
    const toward = { l: [1, 0], r: [-1, 0], t: [0, 1], b: [0, -1] }[side]
    const [dx, dy] = lead ? [other[0] - pin.x, other[1] - pin.y] : toward
    const angle = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 0 : 180) : dy > 0 ? 270 : 90
    const length = lead ? Math.hypot(dx, dy) : 0
    const type = PIN_TYPES.includes(pin.type) ? pin.type : 'passive'
    return { gap: inset - length, text: `(pin ${type} line (at ${n(pin.x)} ${n(-pin.y)} ${angle}) (length ${n(length)}) (name ${q(pin.name || '~')} (effects ${glyphFont(pin.name, name?.size || 1)})) (number ${q(pin.num)} (effects ${glyphFont(pin.num, num?.size || 0.75)})))` }
  })
  const offset = drawn.length ? Math.max(0.25, Math.min(...drawn.map(pin => pin.gap))) : 0.25
  const hidden = '(effects (font (size 1.27 1.27)) hide)'
  const base = libName.split(':').pop()
  const shapes = (def.draw || []).filter(shape => !leads.has(shape)).map(symbolShape)
  return `    (symbol ${q(libName)}${pins.length > 2 ? '' : ' (pin_numbers hide)'} (pin_names (offset ${n(offset)})${showsPinNames(pins) ? '' : ' hide'}) (in_bom yes) (on_board yes)
      (property "Reference" ${q(def.prefix || 'U')} (at 0 0 0) (effects (font (size 1.27 1.27))))
      (property "Value" ${q(def.name)} (at 0 2 0) (effects (font (size 1.27 1.27))))
      (property "Footprint" ${q(footprint)} (at 0 0 0) ${hidden})
      (symbol ${q(`${base}_0_1`)} ${shapes.join(' ')})
      (symbol ${q(`${base}_1_1`)} ${drawn.map(pin => pin.text).join(' ')}))`
}

function wireSegments(sch, pins) {
  const settle = point => {
    const pin = pins.find(item => samePoint([item.x, item.y], point))
    return pin ? [pin.x, pin.y] : point
  }
  const wires = sch.wires.map(wire => ({ ...wire, points: wire.points.map(settle) }))
  const nodes = [...pins.map(pin => [pin.x, pin.y]), ...wires.flatMap(wire => wire.points)]
  return wires.flatMap(wire => wire.points.slice(1).flatMap((end, index) => {
    const start = wire.points[index]
    const along = point => Math.hypot(point[0] - start[0], point[1] - start[1])
    const stops = nodes.filter(node => !samePoint(node, start) && !samePoint(node, end) && segmentDistance(node, start, end) < JOIN).sort((a, b) => along(a) - along(b))
    const path = [start, ...stops, end]
    return path.slice(1).map((point, step) => ({ id: `${wire.id}.${index}.${step}`, start: path[step], end: point })).filter(piece => !samePoint(piece.start, piece.end))
  }))
}

function labelFacesLeft(label, pins, parts, segments) {
  const at = [label.x, label.y]
  const pin = pins.find(item => samePoint([item.x, item.y], at))
  if (pin) {
    const [left, , right] = parts.get(pin.ref)
    if (pin.x - left < right - pin.x - JOIN) return true
    if (right - pin.x < pin.x - left - JOIN) return false
  }
  const reach = segments.filter(({ start, end }) => segmentDistance(at, start, end) < JOIN).flatMap(({ start, end }) => [start[0] - label.x, end[0] - label.x])
  return Math.min(0, ...reach) < -JOIN && Math.max(0, ...reach) < JOIN
}

function labelAnchor(label, pins, boxes, segments) {
  const row = segments.filter(({ start, end }) => Math.abs(start[1] - label.y) < JOIN && Math.abs(end[1] - label.y) < JOIN).map(({ start, end }) => [Math.min(start[0], end[0]), Math.max(start[0], end[0])])
  let [low, high] = [label.x, label.x]
  for (let previous = -1; previous !== high - low;) {
    previous = high - low
    for (const [from, to] of row) if (from <= high + JOIN && to >= low - JOIN) [low, high] = [Math.min(low, from), Math.max(high, to)]
  }
  if (high - low < JOIN) return { x: label.x, left: labelFacesLeft(label, pins, boxes, segments) }
  const half = canvasWidth(label.name, LABEL_SIZE) / 2
  const start = Math.max(low, label.x - half)
  const end = Math.min(high, label.x + half)
  const left = start - (label.x - half) > label.x + half - end + JOIN
  const crosses = x => segments.some(({ start: a, end: b }) => Math.abs(a[1] - b[1]) > JOIN && !samePoint(a, [x, label.y]) && !samePoint(b, [x, label.y]) && segmentDistance([x, label.y], a, b) < JOIN * 2)
  const clear = [0, 0.3, 0.6].map(step => left ? end - step : start + step).find(x => x >= low && x <= high && !crosses(x))
  return { x: clear ?? label.x, left }
}

const FLAG_GRID = 2.54
const FLAG_SHAPE = [[0, 0], [0, 1.27], [-1.016, 1.905], [0, 2.54], [1.016, 1.905], [0, 1.27]]

const flagSymbol = prefix => `    (symbol ${q(`${prefix}SUPPLY_FLAG`)} (power) (pin_numbers hide) (pin_names (offset 0) hide) (in_bom no) (on_board no)
      (property "Reference" "#FLG" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
      (property "Value" "PWR_FLAG" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
      (property "Footprint" "" (at 0 0 0) (effects (font (size 1.27 1.27)) hide))
      (symbol "SUPPLY_FLAG_0_1" (polyline (pts ${FLAG_SHAPE.map(xy).join(' ')}) ${SYMBOL_STROKE}))
      (symbol "SUPPLY_FLAG_1_1" (pin power_out line (at 0 0 90) (length 0) (name "pwr" (effects (font (size 1.27 1.27)))) (number "1" (effects (font (size 1.27 1.27)))))))`

function suppliedNets(source) {
  const named = new Set(source.labels.map(label => label.name))
  return supplyNets(source).filter(({ driven, feeder }) => !driven && feeder).map(({ name, feeder }, index) => ({ name, named: named.has(name), feeder, ref: `#FLG${String(index + 1).padStart(2, '0')}` }))
}

function flagSpots(flags, sch, sheet, segments, boxes) {
  const labelled = flags.filter(flag => flag.named)
  const pitch = Math.ceil((Math.max(0, ...labelled.map(flag => canvasWidth(flag.name, LABEL_SIZE))) + 5) / FLAG_GRID + 1) * FLAG_GRID
  const [width, height] = sheetSize(sheet)
  const [left, top] = [FRAME_INSET, FRAME_INSET].map(inset => Math.ceil((inset + 2) / FLAG_GRID) * FLAG_GRID)
  const [right, bottom] = [width - FRAME_INSET - 2, height - FRAME_INSET - 2]
  const title = [width - FRAME_INSET - TITLE_CELLS.reduce((sum, cell) => sum + cell, 0), height - FRAME_INSET - TITLE_HEIGHT, width, height]
  const around = (x, y, text, size) => [x - canvasWidth(text, size) / 2, y - size, x + canvasWidth(text, size) / 2, y + size]
  const taken = [
    title,
    ...boxes.values(),
    ...segments.map(({ start, end }) => [Math.min(start[0], end[0]), Math.min(start[1], end[1]), Math.max(start[0], end[0]), Math.max(start[1], end[1])]),
    ...sch.labels.map(label => around(label.x, label.y, label.name, LABEL_SIZE)),
    ...(sch.texts || []).map(note => around(note.x, note.y, note.text, noteSize(sch, note)))
  ]
  const isFree = (x, y) => !taken.some(box => box[0] < x + pitch && box[2] > x - 2 && box[1] < y + 2 && box[3] > y - 4)
  const spots = []
  for (let y = Math.floor(bottom / FLAG_GRID) * FLAG_GRID; y > top && spots.length < labelled.length; y -= FLAG_GRID * 3) {
    for (let x = left; x + pitch <= right && spots.length < labelled.length; x += pitch) if (isFree(x, y)) spots.push([x, y])
  }
  return flags.map(flag => {
    const spot = flag.named && spots[labelled.indexOf(flag)]
    return { ...flag, labelled: Boolean(spot), at: spot || [flag.feeder.pin.x, flag.feeder.pin.y] }
  })
}

const sheetUuid = (name, sheet) => uuidOf(name, 'sheet', sheet.id)
const paperOf = ({ paper, orientation }) => `(paper ${q({ Letter: 'USLetter', Legal: 'USLegal' }[paper] || paper)}${orientation === 'portrait' ? ' portrait' : ''})`

function sheetFiles(sheets, name) {
  const files = localNames(sheets.map(sheet => [sheet.id, `${name}-${sheet.name}`]))
  return new Map([...files].map(([id, file]) => [id, `${file}.kicad_sch`]))
}

function sheetContent(sch, sheet, name, { footprints, libs, symbols, path, shared, flags }) {
  const pins = sch.parts.flatMap(part => pinsOf(sch, part))
  const segments = wireSegments(sch, pins)
  const boxes = new Map(sch.parts.map(part => [part.ref, partBox(sch, part)]))
  const hidden = '(effects (font (size 1.27 1.27)) hide)'
  const used = new Set(sch.parts.map(part => part.part))
  const out = ['  (lib_symbols', ...[...symbols].filter(([id]) => used.has(id)).map(([, write]) => write(`${PROJECT_LIB}:`)), ...(flags.length ? [flagSymbol(`${PROJECT_LIB}:`)] : []), '  )']
  for (const part of sch.parts) {
    const { size, ref, value } = partLabels(sch, part)
    const upright = turned(part) ? 90 : 0
    const field = (key, text, [dx, dy], effects) => out.push(`    (property ${q(key)} ${q(text)} (at ${n(part.x + dx)} ${n(part.y + dy)} ${upright}) ${effects})`)
    const lift = size * GLYPH / 2
    out.push(`  (symbol (lib_id ${q(`${PROJECT_LIB}:${libs.get(part.part)}`)}) (at ${n(part.x)} ${n(part.y)} ${part.mirror ? (part.rot || 0) % 360 : angleOf(part.rot)})${part.mirror ? ' (mirror y)' : ''} (unit 1) (in_bom yes) (on_board ${part.footprint ? 'yes' : 'no'}) (uuid ${uuidOf(name, 'symbol', part.id)})`)
    field('Reference', part.ref, [ref[0], ref[1] - lift], `(effects ${glyphFont(part.ref, size)})`)
    field('Value', part.value, [value[0], value[1] - lift], `(effects ${glyphFont(part.value, size)})`)
    field('Footprint', footprints.get(part.footprint) || '', [0, 0], hidden)
    if (part.lcsc) field('LCSC', part.lcsc, [0, 0], hidden)
    for (const pin of defOf(sch, part)?.pins || []) out.push(`    (pin ${q(pin.num)} (uuid ${uuidOf(name, 'pin', part.id, pin.num)}))`)
    out.push(`    (instances (project ${q(name)} (path ${q(path)} (reference ${q(part.ref)}) (unit 1))))`)
    out.push('  )')
  }
  for (const [x, y] of junctionsOf(sch.wires)) out.push(`  (junction (at ${n(x)} ${n(y)}) (diameter ${JUNCTION_RADIUS * 2}) (color 0 0 0 0) (uuid ${uuidOf(name, 'junction', sheet.id, x, y)}))`)
  for (const { id, start, end } of segments) out.push(`  (wire (pts ${xy(start)} ${xy(end)}) (stroke (width 0.25) (type default)) (uuid ${uuidOf(name, 'wire', id)}))`)
  for (const label of sch.labels) {
    const { x, left } = labelAnchor(label, pins, boxes, segments)
    const [kind, sit] = shared ? ['global_label', ''] : ['label', ' bottom']
    out.push(`  (${kind} ${q(label.name)}${shared ? ' (shape passive)' : ''} (at ${n(x)} ${n(label.y)} ${left ? 180 : 0}) (effects ${glyphFont(label.name, LABEL_SIZE)} (justify ${left ? 'right' : 'left'}${sit})) (uuid ${uuidOf(name, 'label', label.id)}))`)
  }
  for (const { name: net, ref, labelled, at } of flagSpots(flags, sch, sheet, segments, boxes)) {
    out.push(`  (symbol (lib_id ${q(`${PROJECT_LIB}:SUPPLY_FLAG`)}) (at ${place(at)} 0) (unit 1) (in_bom no) (on_board no) (uuid ${uuidOf(name, 'flag', net)})`)
    for (const [key, text] of [['Reference', ref], ['Value', 'PWR_FLAG'], ['Footprint', '']]) out.push(`    (property ${q(key)} ${q(text)} (at ${place(at)} 0) ${hidden})`)
    out.push(`    (pin "1" (uuid ${uuidOf(name, 'flagpin', net)}))`, `    (instances (project ${q(name)} (path ${q(path)} (reference ${q(ref)}) (unit 1))))`, '  )')
    const tail = [at[0] + FLAG_GRID, at[1]]
    if (labelled) out.push(`  (wire (pts ${xy(at)} ${xy(tail)}) (stroke (width 0.25) (type default)) (uuid ${uuidOf(name, 'flagwire', net)}))`, `  (${shared ? 'global_label' : 'label'} ${q(net)}${shared ? ' (shape passive)' : ''} (at ${place(tail)} 0) (effects ${glyphFont(net, LABEL_SIZE)} (justify left${shared ? '' : ' bottom'})) (uuid ${uuidOf(name, 'flaglabel', net)}))`)
  }
  for (const note of sch.texts || []) {
    const size = noteSize(sch, note)
    out.push(`  (text ${q(note.text)} (at ${n(note.x)} ${n(middleOf(note.y, size) + size * SHEET_TEXT_DROP)} 0) (effects ${glyphFont(note.text, size)}) (uuid ${uuidOf(name, 'text', note.id)}))`)
  }
  return out
}

function rootSheet(sheets, files, name) {
  const rootId = uuidOf(name, 'root')
  const columns = 4
  const text = '(effects (font (size 1.27 1.27)) (justify left))'
  return sheets.flatMap((sheet, index) => {
    const [x, y] = [25.4 + index % columns * 63.5, 25.4 + Math.floor(index / columns) * 38.1]
    return [
      `  (sheet (at ${n(x)} ${n(y)}) (size 50.8 20.32) (stroke (width 0.18) (type solid)) (fill (color 0 0 0 0)) (uuid ${sheetUuid(name, sheet)})`,
      `    (property "Sheetname" ${q(sheet.name)} (at ${n(x)} ${n(y - 1.27)} 0) ${text})`,
      `    (property "Sheetfile" ${q(files.get(sheet.id))} (at ${n(x)} ${n(y + 22.86)} 0) ${text})`,
      `    (instances (project ${q(name)} (path "/${rootId}" (page ${q(index + 2)})))))`
    ]
  })
}

function kicadSch(source, name, footprints) {
  const rootId = uuidOf(name, 'root')
  const libs = localNames(source.parts.map(part => [part.part, String(defOf(source, part)?.name || part.part)]))
  const symbols = new Map([...libs].filter(([id]) => source.defs[id]).map(([id, base]) => [id, prefix => libSymbol(prefix + base, source.defs[id], footprints.get(source.defs[id].footprint) || footprintName(source.defs[id].footprint))]))
  const document = (id, paper, body) => ['(kicad_sch (version 20230121) (generator "aion")', `  (uuid ${id})`, `  ${paper}`, ...body, ')'].join('\n') + '\n'
  const pages = '  (sheet_instances (path "/" (page "1")))'
  const { sheets } = source
  const shared = sheets.length > 1
  const flags = suppliedNets(source)
  const contents = splitSheets(source).map(({ sheet, ...items }) => {
    const own = flags.filter(({ feeder }) => items.parts.some(part => part.id === feeder.part.id)).map(flag => ({ ...flag, feeder: { ...flag.feeder, pin: { ...flag.feeder.pin, x: flag.feeder.pin.x - sheet.x, y: flag.feeder.pin.y - sheet.y } } }))
    const local = Object.fromEntries(Object.entries(items).map(([key, list]) => [key, shifted(list, -sheet.x, -sheet.y)]))
    const path = shared ? `/${rootId}/${sheetUuid(name, sheet)}` : `/${rootId}`
    return { sheet, body: sheetContent({ ...source, ...local }, sheet, name, { footprints, libs, symbols, path, shared, flags: own }) }
  })
  const files = sheetFiles(sheets, name)
  const drawings = shared
    ? {
        [`${name}.kicad_sch`]: document(rootId, '(paper "A4")', ['  (lib_symbols)', ...rootSheet(sheets, files, name), pages]),
        ...Object.fromEntries(contents.map(({ sheet, body }) => [files.get(sheet.id), document(uuidOf(name, 'page', sheet.id), paperOf(sheet), body)]))
      }
    : { [`${name}.kicad_sch`]: document(rootId, paperOf(sheets[0]), [...contents[0].body, pages]) }
  return {
    ...drawings,
    [`${PROJECT_LIB}.kicad_sym`]: ['(kicad_symbol_lib (version 20220914) (generator "aion")', ...[...symbols.values()].map(write => write('')), ...(flags.length ? [flagSymbol('')] : []), ')'].join('\n') + '\n',
    'sym-lib-table': libTable('sym', `${PROJECT_LIB}.kicad_sym`)
  }
}

function drawingSheet(name) {
  const right = TITLE_CELLS.map((_, cell) => TITLE_CELLS.slice(cell).reduce((sum, width) => sum + width, 0))
  const cells = [name, '${SHEETNAME}', '${PAPER}', '${#} / ${##}']
  const glyph = n(TITLE_TEXT * GLYPH)
  return { [DRAWING_SHEET]: [
    '(kicad_wks (version 20220228) (generator "aion")',
    `  (setup (textsize ${glyph} ${glyph}) (linewidth 0.15) (textlinewidth 0.15) (left_margin ${FRAME_INSET}) (right_margin ${FRAME_INSET}) (top_margin ${FRAME_INSET}) (bottom_margin ${FRAME_INSET}))`,
    '  (rect (name "frame") (start 0 0 ltcorner) (end 0 0))',
    `  (line (name "title") (start ${right[0]} ${TITLE_HEIGHT}) (end 0 ${TITLE_HEIGHT}))`,
    ...right.map((x, cell) => `  (line (name "cell${cell}") (start ${x} ${TITLE_HEIGHT}) (end ${x} 0))`),
    ...cells.map((text, cell) => `  (tbtext ${q(text)} (name "text${cell}") (pos ${n(right[cell] - TITLE_CELLS[cell] / 2)} ${TITLE_HEIGHT / 2}) (font (size ${glyph} ${glyph})) (justify center) (maxlen ${TITLE_CELLS[cell] - 2}))`),
    ')'
  ].join('\n') + '\n' }
}

function kicadProject(sch, pcb, nets, name) {
  const fab = fabRules(pcb)
  const fanout = pcb?.fanout || {}
  const netClass = {
    name: 'Default', clearance: fab.clearance, track_width: fab.recommendedTrackWidth, via_diameter: pcb?.layers > 2 || pcb?.profile ? fab.viaSize : 0.8, via_drill: pcb?.layers > 2 || pcb?.profile ? fab.viaDrill : 0.4,
    microvia_diameter: 0.3, microvia_drill: 0.1, diff_pair_gap: 0.25, diff_pair_via_gap: 0.25, diff_pair_width: 0.2,
    bus_width: 12, wire_width: 6, line_style: 0, pcb_color: 'rgba(0, 0, 0, 0.000)', schematic_color: 'rgba(0, 0, 0, 0.000)'
  }
  const design = pcb || sch
  const assigned = Object.keys(nets).map(net => [net, classOf(design, net)]).filter(([, rule]) => rule)
  const classes = [...new Map(assigned.map(([, rule]) => [rule.name, rule])).values()].map(rule => ({
    ...netClass, name: rule.name, clearance: Number(rule.clearance) || netClass.clearance, track_width: Number(rule.width) || netClass.track_width
  }))
  const patterns = assigned.flatMap(([net, rule]) => [net, `/${net}`].map(pattern => ({ netclass: rule.name, pattern })))
  const rules = {
    min_clearance: Math.min(fab.minClearance, fanout.gap || Infinity), min_track_width: Math.min(fab.minTrackWidth, fanout.width || Infinity), min_via_diameter: fab.minViaSize, min_through_hole_diameter: fab.minViaDrill,
    min_via_annular_width: fab.minAnnularRing, min_hole_to_hole: fab.minHoleClearance, min_hole_clearance: fab.holeToCopper, min_copper_edge_clearance: fab.minEdgeClearance,
    min_text_height: 0.3, min_text_thickness: 0.05
  }
  const project = {
    board: { design_settings: { rules }, layer_presets: [], viewports: [] },
    boards: [],
    libraries: { pinned_footprint_libs: [], pinned_symbol_libs: [] },
    meta: { filename: `${name}.kicad_pro`, version: 1 },
    net_settings: { classes: [netClass, ...classes], meta: { version: 3 }, net_colors: null, netclass_assignments: null, netclass_patterns: patterns },
    pcbnew: { last_paths: {}, page_layout_descr_file: DRAWING_SHEET },
    schematic: { page_layout_descr_file: DRAWING_SHEET, legacy_lib_dir: '', legacy_lib_list: [] },
    sheets: sch ? [[uuidOf(name, 'root'), 'Root'], ...(sch.sheets.length > 1 ? sch.sheets.map(sheet => [sheetUuid(name, sheet), sheet.name]) : [])] : [],
    text_variables: {}
  }
  return { [`${name}.kicad_pro`]: JSON.stringify(project, null, 2) + '\n' }
}

function clearanceRules(pcb, titles, name) {
  const nets = Object.keys(pcb.nets)
  const isolated = nets.map(net => ({ net, rule: classOf(pcb, net) })).filter(({ rule }) => Number(rule?.isolation) > 0)
  const classes = [...new Map(isolated.map(({ rule }) => [rule.name, rule])).values()].sort((one, other) => one.isolation - other.isolation)
  const { reach, gap } = pcb.fanout || {}
  const fanoutRules = reach > 0 ? [`(rule ${q(FANOUT_AREA)}\n  (constraint clearance (min ${n(gap)}mm))\n  (condition "A.intersectsArea('${FANOUT_AREA}') && B.intersectsArea('${FANOUT_AREA}')"))`] : []
  if (!classes.length && !fanoutRules.length) return {}
  const among = (item, list) => `(${list.map(net => `${item}.NetName == '${titles.get(net) ?? net}'`).join(' || ')})`
  const rules = classes.map(({ name: label, isolation, side = '' }) => {
    const own = isolated.filter(({ rule }) => rule.name === label).map(({ net }) => net)
    const near = isolated.filter(({ rule }) => (rule.side || '') === side).map(({ net }) => net)
    return `(rule ${q(`isolation ${label}`)}\n  (constraint clearance (min ${n(Number(isolation))}mm))\n  (condition "${among('A', own)} && !${among('B', near)} && B.NetName != '' && B.NetName != '*unconnected-(*' && !(A.Type == 'Pad' && B.Type == 'Pad')"))`
  })
  return { [`${name}.kicad_dru`]: ['(version 1)', ...fanoutRules, ...rules].join('\n') + '\n' }
}

export const EXPORTS = {
  kicad: 'KiCad project, schematic, board, netlist',
  gerber: 'Gerber and drill',
  bom: 'BOM and pick and place'
}

export function exportDesigns({ sch, pcb, format, name }) {
  if (!EXPORTS[format]) throw new Error(`Format is ${Object.keys(EXPORTS).join(', ')}`)
  if (!sch && !pcb) throw new Error('No design to export')
  const parts = (sch || pcb).parts
  const nets = sch ? schematicNets(sch) : pcb.nets
  if (format === 'kicad') {
    const footprints = footprintNames(sch, pcb)
    return {
      ...kicadProject(sch, pcb, nets, name),
      ...drawingSheet(name),
      ...(sch && kicadSch(sch, name, footprints)),
      ...(pcb && { ...clearanceRules(pcb, netTitles(pcb, sch, sch && defaultNetNames(sch)), name), ...kicadPcb(pcb, name, sch, footprints), ...footprintLibrary(pcb, footprints) }),
      ...netlistFile(parts, nets, name, footprints)
    }
  }
  if (format === 'gerber') {
    if (!pcb) throw new Error('Gerber needs a PCB')
    return gerberFiles(pcb, name)
  }
  return { ...bomFiles(parts, name), ...(pcb ? positionFile(pcb, name) : {}) }
}

