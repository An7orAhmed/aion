import { boardPads, defOf, pinsOf, pointToPadDistance, schematicNets, segmentDistance } from './core.js'
import { outlineProbe } from './geometry.js'
import { isPad } from './pads.js'
import { shapeBounds } from './edit.js'
import { isGround, isPower, netWidth } from './netclass.js'
import { normalizePours } from './pour.js'
import { supplyHints } from './supply.js'
import { localNets } from './wire.js'
import { copperQuality, qualityTotals } from './quality.js'

const CAP_REACH = 5
const MANY_VIAS = 6
const SECTION_SIZE = 12
const SHORT_LEG = 0.3
const LOOSE_SHARE = 0.4
const isIc = part => /^(U|IC)\d/i.test(part.ref)
const isCap = ref => /^C\d/i.test(ref)
const refOf = key => key.slice(0, key.indexOf('.'))
const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]
const grow = (box, by) => [box[0] - by, box[1] - by, box[2] + by, box[3] + by]
const boxOf = points => [Math.min(...points.map(point => point[0])), Math.min(...points.map(point => point[1])), Math.max(...points.map(point => point[0])), Math.max(...points.map(point => point[1]))]
const segmentsOf = line => line.points.slice(1).map((point, index) => ({ id: line.id, a: line.points[index], b: point }))

function textBox(x, y, value, size) {
  const half = String(value).length * size * 0.305
  return [x - half, y - size * 0.75, x + half, y + size * 0.1]
}

function partFrame(design, part, pins) {
  const [xs, ys] = [[], []]
  shapeBounds(part, defOf(design, part)?.draw, xs, ys)
  for (const pin of pins) {
    const [hx, hy] = design.kind === 'pcb' ? [pin.rw / 2, pin.rh / 2] : [0, 0]
    xs.push(pin.x - hx, pin.x + hx)
    ys.push(pin.y - hy, pin.y + hy)
  }
  return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : [part.x, part.y, part.x, part.y]
}

function labelBoxes(design, part, frame) {
  const shown = [Math.min(frame[0], part.x - 1), Math.min(frame[1], part.y - 1), Math.max(frame[2], part.x + 1), Math.max(frame[3], part.y + 1)]
  const span = Math.max(shown[2] - shown[0], shown[3] - shown[1])
  const isSheet = design.kind === 'sch'
  const size = isSheet ? Math.max(1.2, Math.min(1.75, span * 0.12)) : Math.max(0.55, Math.min(1.1, span * 0.22))
  const ref = part.refPos || [0, shown[1] - part.y - size * 0.65]
  const value = part.valPos || [0, shown[3] - part.y + size * 1.45]
  return [
    { owner: part.ref, text: part.ref, box: textBox(part.x + ref[0], part.y + ref[1], part.ref, size) },
    ...(isSheet && part.value ? [{ owner: part.ref, text: part.value, box: textBox(part.x + value[0], part.y + value[1], part.value, size) }] : [])
  ]
}

function bodyBox(design, part) {
  const shapes = (defOf(design, part)?.draw || []).filter(shape => !(shape.t === 'line' && shape.pts.length === 2))
  const [xs, ys] = [[], []]
  shapeBounds(part, shapes, xs, ys)
  return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : null
}

function similarNames(nets) {
  const groups = new Map()
  for (const name of Object.keys(nets)) {
    const key = name.toUpperCase().replace(/(\d)\.(\d)V/, '$1V$2').replace(/[\s_.-]/g, '')
    groups.set(key, [...(groups.get(key) || []), name])
  }
  return [...groups.values()].filter(names => names.length > 1).map(names => `net names look the same: ${names.join(', ')}`)
}

function reviewSheet(sch) {
  const found = []
  const nets = schematicNets(sch)
  const segments = sch.wires.flatMap(segmentsOf)
  const texts = []
  const bodies = []
  for (const part of sch.parts) {
    const frame = partFrame(sch, part, pinsOf(sch, part))
    texts.push(...labelBoxes(sch, part, frame))
    const box = bodyBox(sch, part)
    if (box) bodies.push({ ref: part.ref, box })
  }
  for (const label of sch.labels) texts.push({ owner: label.id, text: label.name, box: textBox(label.x, label.y - 0.7, label.name, 1.4) })
  for (const note of sch.texts || []) texts.push({ owner: note.id, text: note.text, box: textBox(note.x, note.y, note.text, note.size || 1.8) })

  texts.forEach((one, index) => {
    const twin = texts.slice(index + 1).find(other => overlap(one.box, other.box))
    if (twin) found.push(`text "${one.text}" overlaps "${twin.text}"`)
    const body = bodies.find(item => item.ref !== one.owner && overlap(one.box, item.box))
    if (body) found.push(`text "${one.text}" sits on ${body.ref}`)
    const wire = segments.find(({ a, b }) => overlap(one.box, grow(boxOf([a, b]), 0.005)))
    if (wire) found.push(`text "${one.text}" sits on wire ${wire.id}`)
  })
  bodies.forEach((one, index) => {
    for (const other of bodies.slice(index + 1)) if (overlap(one.box, other.box)) found.push(`${one.ref} overlaps ${other.ref}`)
    for (const id of new Set(segments.filter(({ a, b }) => overlap(grow(one.box, -0.05), boxOf([a, b]))).map(segment => segment.id))) found.push(`wire ${id} runs through ${one.ref}`)
  })
  for (const id of new Set(segments.filter(({ a, b }) => Math.abs(a[0] - b[0]) > 1e-3 && Math.abs(a[1] - b[1]) > 1e-3).map(segment => segment.id))) found.push(`wire ${id} is slanted`)
  for (const label of sch.labels) {
    const through = segments.filter(({ a, b }) => segmentDistance([label.x, label.y], a, b) < 0.02 && [a, b].every(end => Math.hypot(end[0] - label.x, end[1] - label.y) > 0.02))
    if (through.length > 1) found.push(`label ${label.name} sits on a wire crossing`)
  }

  for (const [name, pins] of Object.entries(nets)) {
    if (pins.length === 1) found.push(`net ${name} has one pin: ${pins[0]}`)
    if (/(^|_)(sda|scl)\d*$/i.test(name) && !pins.some(pin => /^R\d/i.test(refOf(pin)))) found.push(`net ${name} has no pull up resistor`)
  }
  found.push(...similarNames(nets), ...supplyHints(sch, nets))
  const grounds = Object.entries(nets).filter(([name]) => isGround(name)).map(([, pins]) => new Set(pins.map(refOf)))
  for (const part of sch.parts.filter(isIc)) {
    const own = grounds.filter(refs => refs.has(part.ref))
    const grounded = new Set((own.length ? own : grounds).flatMap(refs => [...refs]))
    for (const [name, pins] of Object.entries(nets)) {
      if (!isPower(name) || isGround(name) || !pins.some(pin => refOf(pin) === part.ref)) continue
      if (!pins.some(pin => isCap(refOf(pin)) && grounded.has(refOf(pin)))) found.push(`${part.ref} has no capacitor from ${name} to ground`)
    }
  }
  const local = localNets(sch)
  const loose = local.filter(net => !net.wired)
  if (loose.length > 2 && loose.length > local.length * LOOSE_SHARE) found.unshift(`${loose.length} of ${local.length} local nets have labels but no wire, draw them with connect: ${loose.slice(0, 8).map(net => net.name).join(', ')}`)
  const sections = Math.ceil(sch.parts.length / SECTION_SIZE)
  if (sections > 1 && (sch.texts || []).length < sections) found.push(`${sch.parts.length} parts but ${(sch.texts || []).length} section titles, use about ${sections}`)
  return found
}

function reviewBoard(pcb) {
  const found = []
  const pads = boardPads(pcb)
  const padsByRef = new Map(pcb.parts.map(part => [part.ref, pads.filter(pad => pad.ref === part.ref)]))
  const frames = pcb.parts.map(part => ({ part, box: partFrame(pcb, part, padsByRef.get(part.ref)) }))
  const edgeDistance = outlineProbe(pcb.outline)
  frames.forEach(({ part, box }, index) => {
    for (const other of frames.slice(index + 1)) if ((part.side || 'F') === (other.part.side || 'F') && overlap(box, other.box)) found.push(`${part.ref} overlaps ${other.part.ref}`)
    if (padsByRef.get(part.ref).some(pad => edgeDistance(pad.x, pad.y) < 0)) found.push(`${part.ref} is off the board`)
    const label = labelBoxes(pcb, part, box)[0]
    const covered = !isPad(part) && pads.find(pad => pad.ref !== part.ref && overlap(label.box, [pad.x - pad.rw / 2, pad.y - pad.rh / 2, pad.x + pad.rw / 2, pad.y + pad.rh / 2]))
    if (covered) found.push(`name ${part.ref} prints on pad ${covered.key}`)
  })

  for (const part of pcb.parts.filter(isIc)) {
    const own = padsByRef.get(part.ref)
    const grounds = new Set(own.map(pad => pad.net).filter(isGround))
    const groundCaps = new Set(pads.filter(pad => isCap(pad.ref) && (grounds.size ? grounds.has(pad.net) : isGround(pad.net))).map(pad => pad.ref))
    for (const net of new Set(own.map(pad => pad.net).filter(name => isPower(name) && !isGround(name)))) {
      const caps = pads.filter(pad => pad.net === net && groundCaps.has(pad.ref))
      const distance = Math.min(...own.filter(pad => pad.net === net).flatMap(pin => caps.map(cap => pointToPadDistance([pin.x, pin.y], cap))))
      if (distance > CAP_REACH) found.push(caps.length ? `${part.ref} ${net}: nearest capacitor is ${distance.toFixed(1)}mm away, keep it under ${CAP_REACH}mm` : `${part.ref} ${net}: no capacitor to ground`)
    }
  }

  const flaws = qualityTotals(copperQuality(pcb, pads))
  const count = Object.values(flaws).reduce((sum, value) => sum + value, 0)
  if (count) found.push(`${count} copper flaws, run polish: ${Object.entries(flaws).filter(([, value]) => value).map(([kind, value]) => `${kind} ${value}`).join(', ')}`)

  const poured = new Set(normalizePours(pcb).map(pour => pour.net))
  for (const net of new Set(pcb.tracks.map(track => track.net).filter(Boolean))) {
    const own = pcb.tracks.filter(track => track.net === net)
    const vias = pcb.vias.filter(via => via.net === net).length
    if (vias > MANY_VIAS && !poured.has(net)) found.push(`${net} uses ${vias} vias`)
    const wanted = netWidth(pcb, net)
    const thin = own.filter(track => track.width < wanted - 1e-6)
    const thinLength = thin.flatMap(segmentsOf).reduce((sum, { a, b }) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)
    if (isPower(net) && !poured.has(net) && thinLength > CAP_REACH) found.push(`${net} runs ${thinLength.toFixed(1)}mm thinner than ${wanted}mm, down to ${Math.min(...thin.map(track => track.width))}mm`)
    const sharp = own.filter(track => track.points.some((point, index) => {
      const [before, after] = [track.points[index - 1], track.points[index + 1]]
      const legs = before && after && Math.min(Math.hypot(point[0] - before[0], point[1] - before[1]), Math.hypot(after[0] - point[0], after[1] - point[1]))
      return legs > SHORT_LEG && (point[0] - before[0]) * (after[0] - point[0]) + (point[1] - before[1]) * (after[1] - point[1]) < -1e-6
    }))
    if (sharp.length) found.push(`${net} turns back sharply on ${sharp.map(track => track.id).join(', ')}`)
  }
  return found
}

export const reviewDesign = design => [...new Set(design.kind === 'sch' ? reviewSheet(design) : reviewBoard(design))]
