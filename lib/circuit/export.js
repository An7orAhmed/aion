import { randomUUID } from 'node:crypto'
import { defOf, schematicNets, boardState, transform } from '../../public/circuit/core.js'
import { trackCornerRadius, tessellateTrack, roundedRectPolygon } from '../../public/circuit/geometry.js'
import { computeAllPours } from '../../public/circuit/pour.js'

const q = value => JSON.stringify(String(value ?? ''))
const n = value => Math.round(value * 10000) / 10000
const angleOf = rot => (360 - ((rot || 0) % 360)) % 360
const csv = rows => rows.map(row => row.map(cell => /[",\n]/.test(cell) ? `"${String(cell).replace(/"/g, '""')}"` : cell).join(',')).join('\n') + '\n'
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
  let polarity = 'D'
  const setPolarity = p => {
    if (polarity !== p) {
      body.push(`%LP${p}*%`)
      polarity = p
    }
  }
  return {
    flash(def, at) {
      setPolarity('D')
      select(def)
      body.push(`${point(at)}D03*`)
    },
    draw(def, points) {
      if (!points || points.length < 2) return
      setPolarity('D')
      select(def)
      body.push(`${point(points[0])}D02*`)
      for (const next of points.slice(1)) body.push(`${point(next)}D01*`)
    },
    region(points, clear = false) {
      if (!points || points.length < 3) return
      setPolarity(clear ? 'C' : 'D')
      body.push('G36*')
      body.push(`${point(points[0])}D02*`)
      for (const next of points.slice(1)) body.push(`${point(next)}D01*`)
      body.push(`${point(points[0])}D01*`)
      body.push('G37*')
    },
    text: () => ['G04 ' + title + '*', '%FSLAX46Y46*%', '%MOMM*%', '%LPD*%', ...[...apertures].map(([def, code]) => `%ADD${code}${def}*%`), ...body, 'M02*'].join('\n') + '\n'
  }
}

function ringSignedArea(ring) {
  let a = 0
  for (let i = 0; i < ring.length; i++) {
    const p0 = ring[i], p1 = ring[(i + 1) % ring.length]
    a += p0[0] * p1[1] - p1[0] * p0[1]
  }
  return a / 2
}

const circle = size => `C,${n(size)}`
const rect = (w, h) => `R,${n(w)}X${n(h)}`
const oval = (w, h) => `O,${n(w)}X${n(h)}`

function padAperture(pad, grow = 0) {
  const [w, h] = [pad.w + grow, pad.h + grow]
  if (pad.shape === 'rect') return rect(w, h)
  if (pad.shape === 'oval' && Math.abs(w - h) > 0.001) return oval(w, h)
  return circle(Math.min(w, h))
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
  for (const [layer, suffix] of [['F.Cu', 'F_Cu.gtl'], ['B.Cu', 'B_Cu.gbl']]) {
    const out = layerWriter(`${name} ${layer}`)
    for (const p of pours.filter(item => item.pour.layer === layer)) {
      const outers = [], holes = []
      for (const ring of p.rings) (ringSignedArea(ring) >= 0 ? outers : holes).push(ring)
      for (const ring of outers) out.region(ring, false)
      for (const ring of holes) out.region(ring, true)
    }
    for (const pad of pads) if (pad.layers.includes(layer)) out.flash(padAperture(pad), [pad.x, pad.y])
    for (const track of pcb.tracks) if (track.layer === layer) out.draw(circle(track.width), tessellateTrack(track.points, trackCornerRadius(track), 0.015))
    for (const via of pcb.vias) out.flash(circle(via.size), [via.x, via.y])
    files[`${name}-${suffix}`] = out.text()
  }
  for (const [side, suffix] of [['F', 'F_Mask.gts'], ['B', 'B_Mask.gbs']]) {
    const out = layerWriter(`${name} ${side} mask`)
    for (const pad of pads) if (pad.layers.includes(`${side}.Cu`)) out.flash(padAperture(pad, 0.1), [pad.x, pad.y])
    files[`${name}-${suffix}`] = out.text()
  }
  for (const [side, suffix] of [['F', 'F_Silkscreen.gto'], ['B', 'B_Silkscreen.gbo']]) {
    const out = layerWriter(`${name} ${side} silk`)
    for (const part of pcb.parts) if ((part.side === 'B' ? 'B' : 'F') === side) for (const shape of defOf(pcb, part)?.draw || []) for (const points of shapeLines(part, shape)) out.draw(circle(0.15), points)
    files[`${name}-${suffix}`] = out.text()
  }
  const edge = layerWriter(`${name} outline`)
  const { x, y, w, h, radius = 0.8 } = pcb.outline
  const edgePts = roundedRectPolygon(x, y, w, h, radius, 6)
  edge.draw(circle(0.1), [...edgePts, edgePts[0]])
  files[`${name}-Edge_Cuts.gm1`] = edge.text()
  const holes = new Map()
  const hole = (drill, at) => holes.set(drill, [...(holes.get(drill) || []), at])
  for (const pad of pads) if (pad.drill) hole(pad.drill, [pad.x, pad.y])
  for (const via of pcb.vias) hole(via.drill, [via.x, via.y])
  const tools = [...holes.keys()]
  files[`${name}-PTH.drl`] = ['M48', 'FMAT,2', 'METRIC,TZ', ...tools.map((drill, index) => `T${index + 1}C${drill.toFixed(3)}`), '%', 'G90', 'G05', ...tools.flatMap((drill, index) => [`T${index + 1}`, ...holes.get(drill).map(([hx, hy]) => `X${hx.toFixed(4)}Y${(-hy).toFixed(4)}`)]), 'M30'].join('\n') + '\n'
  return files
}

function bomFiles(parts, name) {
  const groups = new Map()
  for (const part of parts) {
    const key = `${part.value}|${part.footprint}`
    groups.set(key, [...(groups.get(key) || []), part])
  }
  const files = {
    [`${name}-bom.csv`]: csv([['Refs', 'Qty', 'Value', 'Footprint'], ...[...groups.values()].map(list => [list.map(part => part.ref).join(' '), list.length, list[0].value, list[0].footprint])])
  }
  return files
}

function positionFile(pcb, name) {
  return { [`${name}-pos.csv`]: csv([['Ref', 'Value', 'Package', 'PosX', 'PosY', 'Rot', 'Side'], ...pcb.parts.map(part => [part.ref, part.value, part.footprint, n(part.x), n(-part.y), part.rot || 0, part.side === 'B' ? 'bottom' : 'top'])]) }
}

function netlistFile(parts, nets, name) {
  const comps = parts.map(part => `    (comp (ref ${q(part.ref)})\n      (value ${q(part.value)})\n      (footprint ${q(part.footprint)}))`).join('\n')
  const list = Object.entries(nets).map(([net, pins], index) => `    (net (code ${q(index + 1)}) (name ${q(net)})\n${pins.map(pin => `      (node (ref ${q(pin.slice(0, pin.indexOf('.')))}) (pin ${q(pin.slice(pin.indexOf('.') + 1))}))`).join('\n')})`).join('\n')
  return { [`${name}.net`]: `(export (version "E")\n  (design (source ${q(name)}) (tool "Agent Hub"))\n  (components\n${comps})\n  (nets\n${list}))\n` }
}

function kicadPcb(pcb, name) {
  const names = Object.keys(pcb.nets)
  const code = net => net ? names.indexOf(net) + 1 : 0
  const netOf = new Map(boardState(pcb).pads.map(pad => [pad.key, pad.net]))
  const font = '(effects (font (size 1 1) (thickness 0.15)))'
  const out = [
    '(kicad_pcb (version 20221018) (generator "agent-hub")',
    '  (general (thickness 1.6))',
    '  (paper "A4")',
    '  (layers (0 "F.Cu" signal) (31 "B.Cu" signal) (36 "B.SilkS" user "B.Silkscreen") (37 "F.SilkS" user "F.Silkscreen") (38 "B.Mask" user) (39 "F.Mask" user) (44 "Edge.Cuts" user))',
    '  (setup (pad_to_mask_clearance 0))',
    '  (net 0 "")',
    ...names.map((net, index) => `  (net ${index + 1} ${q(net)})`)
  ]
  for (const part of pcb.parts) {
    const back = part.side === 'B'
    const side = back ? 'B' : 'F'
    const angle = angleOf(part.rot)
    out.push(`  (footprint ${q(part.footprint)} (layer "${side}.Cu") (at ${n(part.x)} ${n(part.y)} ${angle}) (uuid ${q(randomUUID())})`)
    out.push(`    (property "Reference" ${q(part.ref)} (at 0 -2 0) (layer "${side}.SilkS") ${font})`)
    out.push(`    (property "Value" ${q(part.value)} (at 0 2 0) (layer "${side}.Fab") ${font})`)
    for (const pad of defOf(pcb, part)?.pads || []) {
      const x = n(back ? -pad.x : pad.x)
      const net = netOf.get(`${part.ref}.${pad.num}`) || ''
      const shape = pad.shape === 'circle' ? 'circle' : pad.shape === 'oval' ? 'oval' : 'rect'
      const layers = pad.drill ? '"*.Cu" "*.Mask"' : `"${side}.Cu" "${side}.Paste" "${side}.Mask"`
      out.push(`    (pad ${q(pad.num)} ${pad.drill ? 'thru_hole' : 'smd'} ${shape} (at ${x} ${n(pad.y)} ${angle}) (size ${n(pad.w)} ${n(pad.h)})${pad.drill ? ` (drill ${n(pad.drill)})` : ''} (layers ${layers})${net ? ` (net ${code(net)} ${q(net)})` : ''})`)
    }
    out.push('  )')
  }
  for (const track of pcb.tracks) {
    const pts = tessellateTrack(track.points, trackCornerRadius(track), 0.015)
    for (let index = 1; index < pts.length; index++) {
      const [a, b] = [pts[index - 1], pts[index]]
      out.push(`  (segment (start ${n(a[0])} ${n(a[1])}) (end ${n(b[0])} ${n(b[1])}) (width ${n(track.width)}) (layer ${q(track.layer)}) (net ${code(track.net)}))`)
    }
  }
  for (const via of pcb.vias) out.push(`  (via (at ${n(via.x)} ${n(via.y)}) (size ${n(via.size)}) (drill ${n(via.drill)}) (layers "F.Cu" "B.Cu") (net ${code(via.net)}))`)
  const { x, y, w, h, radius = 0.8 } = pcb.outline
  const pours = computeAllPours(pcb, boardState(pcb).pads, { step: 0.25 })
  for (const p of pours) {
    const b = p.pour.bounds || { x, y, w, h }
    const poly = roundedRectPolygon(b.x + p.pour.edgeClearance, b.y + p.pour.edgeClearance, Math.max(1, b.w - p.pour.edgeClearance * 2), Math.max(1, b.h - p.pour.edgeClearance * 2), p.pour.cornerRadius, 4)
    const fmtPts = pts => pts.map(([px, py]) => `(xy ${n(px)} ${n(py)})`).join(' ')
    const fills = p.rings.filter(r => ringSignedArea(r) >= 0).map(r => `    (filled_polygon (layer ${q(p.pour.layer)}) (pts ${fmtPts(r)}))`).join('\n')
    out.push(`  (zone (net ${code(p.pour.net)}) (net_name ${q(p.pour.net)}) (layer ${q(p.pour.layer)}) (uuid ${q(randomUUID())})\n    (connect_pads (clearance ${n(p.pour.clearance)}))\n    (polygon (pts ${fmtPts(poly)}))\n${fills}\n  )`)
  }
  const edgePts = roundedRectPolygon(x, y, w, h, radius, 6)
  edgePts.forEach((a, index) => {
    const b = edgePts[(index + 1) % edgePts.length]
    out.push(`  (gr_line (start ${a[0]} ${a[1]}) (end ${b[0]} ${b[1]}) (stroke (width 0.1) (type default)) (layer "Edge.Cuts"))`)
  })
  out.push(')')
  return { [`${name}.kicad_pcb`]: out.join('\n') + '\n' }
}

function libSymbol(libName, def) {
  const stroke = '(stroke (width 0) (type default)) (fill (type none))'
  const pt = ([x, y]) => `(xy ${n(x)} ${n(-y)})`
  const shapes = (def.draw || []).map(shape => {
    if (shape.t === 'line') return `(polyline (pts ${shape.pts.map(pt).join(' ')}) ${stroke})`
    if (shape.t === 'arc') return `(arc (start ${n(shape.pts[0][0])} ${n(-shape.pts[0][1])}) (mid ${n(shape.pts[1][0])} ${n(-shape.pts[1][1])}) (end ${n(shape.pts[2][0])} ${n(-shape.pts[2][1])}) ${stroke})`
    if (shape.t === 'circle') return `(circle (center ${n(shape.x)} ${n(-shape.y)}) (radius ${n(shape.r)}) ${stroke})`
    return `(rectangle (start ${n(shape.x)} ${n(-shape.y)}) (end ${n(shape.x + shape.w)} ${n(-shape.y - shape.h)}) ${stroke})`
  })
  const leads = (def.draw || []).filter(shape => shape.t === 'line' && shape.pts.length === 2)
  const pins = (def.pins || []).map(pin => {
    const lead = leads.find(shape => shape.pts.some(point => Math.abs(point[0] - pin.x) < 0.01 && Math.abs(point[1] - pin.y) < 0.01))
    const other = lead && (Math.abs(lead.pts[0][0] - pin.x) < 0.01 && Math.abs(lead.pts[0][1] - pin.y) < 0.01 ? lead.pts[1] : lead.pts[0])
    const dx = other ? other[0] - pin.x : 0
    const dy = other ? -(other[1] - pin.y) : 0
    const angle = Math.round((Math.atan2(dy, dx) * 180 / Math.PI + 360) % 360 / 90) * 90 % 360
    const type = ['input', 'output', 'bidirectional', 'passive', 'power_in', 'power_out', 'no_connect', 'unspecified'].includes(pin.type) ? pin.type : 'passive'
    return `(pin ${type} line (at ${n(pin.x)} ${n(-pin.y)} ${angle}) (length ${n(Math.hypot(dx, dy))}) (name ${q(pin.name || '~')} (effects (font (size 1.27 1.27)))) (number ${q(pin.num)} (effects (font (size 1.27 1.27)))))`
  })
  const hidden = '(effects (font (size 1.27 1.27)) hide)'
  return `    (symbol ${q(libName)} (in_bom yes) (on_board yes)
      (property "Reference" ${q(def.prefix || 'U')} (at 0 0 0) (effects (font (size 1.27 1.27))))
      (property "Value" ${q(def.name)} (at 0 2 0) (effects (font (size 1.27 1.27))))
      (property "Footprint" ${q(def.footprint || '')} (at 0 0 0) ${hidden})
      (symbol ${q(`${libName.split(':').pop()}_0_1`)} ${shapes.join(' ')})
      (symbol ${q(`${libName.split(':').pop()}_1_1`)} ${pins.join(' ')}))`
}

function kicadSch(sch, name) {
  const libs = new Map()
  const used = new Set()
  for (const part of sch.parts) {
    if (libs.has(part.part)) continue
    let base = String(defOf(sch, part)?.name || part.part).replace(/[^A-Za-z0-9_.-]/g, '_')
    while (used.has(base)) base += '_'
    used.add(base)
    libs.set(part.part, `agenthub:${base}`)
  }
  const font = '(effects (font (size 1.27 1.27)))'
  const stroke = '(stroke (width 0) (type default))'
  const out = ['(kicad_sch (version 20230121) (generator "agent-hub")', `  (uuid ${q(randomUUID())})`, '  (paper "A3")', '  (lib_symbols']
  for (const [id, libName] of libs) {
    const def = sch.defs[id]
    if (def) out.push(libSymbol(libName, def))
  }
  out.push('  )')
  for (const part of sch.parts) {
    const libName = libs.get(part.part)
    out.push(`  (symbol (lib_id ${q(libName)}) (at ${n(part.x)} ${n(part.y)} ${angleOf(part.rot)}) (unit 1) (in_bom yes) (on_board yes) (uuid ${q(randomUUID())})`)
    out.push(`    (property "Reference" ${q(part.ref)} (at ${n(part.x)} ${n(part.y - 3)} 0) ${font})`)
    out.push(`    (property "Value" ${q(part.value)} (at ${n(part.x)} ${n(part.y + 3)} 0) ${font})`)
    out.push(`    (property "Footprint" ${q(part.footprint)} (at ${n(part.x)} ${n(part.y)} 0) (effects (font (size 1.27 1.27)) hide))`)
    for (const pin of defOf(sch, part)?.pins || []) out.push(`    (pin ${q(pin.num)} (uuid ${q(randomUUID())}))`)
    out.push('  )')
  }
  for (const wire of sch.wires) for (let index = 1; index < wire.points.length; index++) {
    const [a, b] = [wire.points[index - 1], wire.points[index]]
    out.push(`  (wire (pts (xy ${n(a[0])} ${n(a[1])}) (xy ${n(b[0])} ${n(b[1])})) ${stroke} (uuid ${q(randomUUID())}))`)
  }
  for (const label of sch.labels) out.push(`  (label ${q(label.name)} (at ${n(label.x)} ${n(label.y)} 0) ${font} (uuid ${q(randomUUID())}))`)
  out.push('  (sheet_instances (path "/" (page "1"))))')
  return { [`${name}.kicad_sch`]: out.join('\n') + '\n' }
}

export const EXPORTS = {
  kicad: 'KiCad schematic, board, netlist',
  gerber: 'Gerber and drill',
  bom: 'BOM and pick and place'
}

export function exportDesigns({ sch, pcb, format, name }) {
  if (!EXPORTS[format]) throw new Error(`Format is ${Object.keys(EXPORTS).join(', ')}`)
  if (!sch && !pcb) throw new Error('No design to export')
  const parts = (sch || pcb).parts
  const nets = sch ? schematicNets(sch) : pcb.nets
  if (format === 'kicad') return { ...(sch ? kicadSch(sch, name) : {}), ...(pcb ? kicadPcb(pcb, name) : {}), ...netlistFile(parts, nets, name) }
  if (format === 'gerber') {
    if (!pcb) throw new Error('Gerber needs a PCB')
    return gerberFiles(pcb, name)
  }
  return { ...bomFiles(parts, name), ...(pcb ? positionFile(pcb, name) : {}) }
}

