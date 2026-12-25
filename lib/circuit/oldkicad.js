import { round } from '../../public/circuit/core.js'

const MIL = 0.0254
const DECIMIL = 0.00254
const PIN_TYPES = { I: 'input', O: 'output', B: 'bidirectional', T: 'tri_state', P: 'passive', U: 'unspecified', W: 'power_in', w: 'power_out', C: 'open_collector', E: 'open_emitter', N: 'no_connect' }
const WAYS = { R: [1, 0], L: [-1, 0], U: [0, 1], D: [0, -1] }
const FRONT_SILK = 21
const UNIT_GAP = 5.08

const words = line => (line.match(/"(?:\\.|[^"\\])*"|\S+/g) || []).map(word => word.startsWith('"') ? word.slice(1, -1).replace(/\\(.)/g, '$1') : word)
const plain = text => text === '~' ? '' : text

function arcThrough([cx, cy], [sx, sy], degrees) {
  const turned = angle => {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
    return [round(cx + (sx - cx) * cos - (sy - cy) * sin), round(cy + (sx - cx) * sin + (sy - cy) * cos)]
  }
  const sweep = degrees * Math.PI / 180
  return { t: 'arc', pts: [[round(sx), round(sy)], turned(sweep / 2), turned(sweep)] }
}

function symbolItem(parts) {
  const at = (x, y) => [round(Number(x) * MIL), round(-Number(y) * MIL)]
  const [tag, ...rest] = parts
  if (tag === 'S') {
    const [a, b] = [at(rest[0], rest[1]), at(rest[2], rest[3])]
    return { unit: rest[4], style: rest[5], shapes: [{ t: 'rect', x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: round(Math.abs(a[0] - b[0])), h: round(Math.abs(a[1] - b[1])) }] }
  }
  if (tag === 'P') {
    const count = Number(rest[0])
    return { unit: rest[1], style: rest[2], shapes: [{ t: 'line', pts: Array.from({ length: count }, (_, index) => at(rest[4 + index * 2], rest[5 + index * 2])) }] }
  }
  if (tag === 'C') {
    const [x, y] = at(rest[0], rest[1])
    return { unit: rest[3], style: rest[4], shapes: [{ t: 'circle', x, y, r: round(Number(rest[2]) * MIL) }] }
  }
  if (tag === 'A') {
    const [cx, cy, , from, to, unit, style, , , sx, sy] = rest
    const sweep = ((Number(to) - Number(from)) / 10 + 540) % 360 - 180
    return { unit, style, shapes: [arcThrough(at(cx, cy), at(sx, sy), -sweep)] }
  }
  if (tag === 'X') {
    const [name, num, x, y, length, way, , , unit, style, type] = rest
    const [dx, dy] = WAYS[way] || WAYS.R
    const [px, py] = at(x, y)
    const lead = Number(length) ? [{ t: 'line', pts: [[px, py], at(Number(x) + dx * length, Number(y) + dy * length)] }] : []
    return { unit, style, shapes: lead, pin: { num, name: plain(name), x: px, y: py, type: PIN_TYPES[type] || 'passive' } }
  }
  return null
}

function stackUnits(items) {
  const units = [...new Set(items.map(item => Number(item.unit)))].filter(Boolean).sort((a, b) => a - b)
  const pins = []
  const draw = []
  let bottom = null
  for (const [index, unit] of (units.length ? units : [0]).entries()) {
    const members = items.filter(item => Number(item.unit) === unit || Number(item.unit) === 0 && !index)
    const heights = members.flatMap(({ shapes, pin }) => [...shapes.flatMap(shape => shape.pts?.map(point => point[1]) || [shape.y - (shape.r || 0), shape.y + (shape.h || shape.r || 0)]), ...(pin ? [pin.y] : [])])
    if (!heights.length) continue
    const move = bottom === null ? 0 : Math.ceil((bottom + UNIT_GAP - Math.min(...heights)) / 2.54) * 2.54
    const shift = ([x, y]) => [x, round(y + move)]
    for (const { shapes, pin } of members) {
      draw.push(...shapes.map(shape => shape.pts ? { ...shape, pts: shape.pts.map(shift) } : { ...shape, y: round(shape.y + move) }))
      if (pin) pins.push({ ...pin, y: round(pin.y + move) })
    }
    bottom = Math.max(...heights) + move
  }
  return { pins, draw }
}

export function oldSymbols(text) {
  const found = []
  let part = null
  for (const line of text.split(/\r?\n/)) {
    const parts = words(line)
    const [tag] = parts
    if (tag === 'DEF') part = { name: parts[1].replace(/^~/, ''), prefix: parts[2], aliases: [], footprint: '', items: [] }
    else if (!part) continue
    else if (tag === 'ALIAS') part.aliases.push(...parts.slice(1))
    else if (tag === 'F2') part.footprint = plain(parts[1])
    else if (tag === 'ENDDEF') {
      const { name, prefix, aliases, footprint, items } = part
      const def = { kind: 'symbol', prefix: prefix.replace(/[^A-Za-z]/g, '') || 'U', footprint: footprint.includes(':') ? `kicad:${footprint}` : '', desc: '', ...stackUnits(items) }
      if (def.pins.length) found.push(...[name, ...aliases].map(title => ({ ...def, name: title })))
      part = null
    } else {
      const item = symbolItem(parts)
      if (item && Number(item.style) < 2) part.items.push(item)
    }
  }
  return found
}

const PAD_SHAPES = { C: 'circle', O: 'oval' }

export function oldFootprints(text) {
  const mm = /^Units\s+mm/im.test(text) ? 1 : DECIMIL
  const found = []
  let part = null
  let pad = null
  const at = (x, y) => [round(Number(x) * mm), round(Number(y) * mm)]
  for (const line of text.split(/\r?\n/)) {
    const parts = words(line)
    const [tag, ...rest] = parts
    if (tag === '$MODULE') part = { kind: 'footprint', name: rest.join('_'), desc: '', pads: [], draw: [] }
    else if (!part) continue
    else if (tag === 'Cd') part.desc = line.slice(3).trim()
    else if (tag === '$PAD') pad = { turn: 0 }
    else if (tag === '$EndPAD') {
      const { turn, hole, ...rest } = pad
      const isSideways = Math.round(Math.abs(turn) / 900) % 2 === 1
      const turned = isSideways ? { w: rest.h, h: rest.w } : {}
      const slot = hole && hole[0] !== hole[1] && { slot: isSideways ? [hole[1], hole[0]] : hole }
      part.pads.push({ ...rest, ...turned, ...(hole && { drill: Math.min(...hole) }), ...slot })
      pad = null
    } else if (pad && tag === 'Sh') {
      const [num, shape, w, h, , , turn] = rest
      Object.assign(pad, { num, shape: PAD_SHAPES[shape] || 'rect', w: round(Number(w) * mm), h: round(Number(h) * mm), turn: Number(turn) || 0 })
    } else if (pad && tag === 'Dr' && Number(rest[0]) > 0) {
      const drill = round(Number(rest[0]) * mm)
      pad.hole = rest[3] === 'O' ? [round(Number(rest[4]) * mm), round(Number(rest[5]) * mm)] : [drill, drill]
    } else if (pad && tag === 'Po') [pad.x, pad.y] = at(rest[0], rest[1])
    else if (tag === 'DS' && Number(rest[5]) === FRONT_SILK) part.draw.push({ t: 'line', pts: [at(rest[0], rest[1]), at(rest[2], rest[3])] })
    else if (tag === 'DC' && Number(rest[5]) === FRONT_SILK) {
      const [[x, y], edge] = [at(rest[0], rest[1]), at(rest[2], rest[3])]
      part.draw.push({ t: 'circle', x, y, r: round(Math.hypot(edge[0] - x, edge[1] - y)) })
    } else if (tag === 'DA' && Number(rest[6]) === FRONT_SILK) part.draw.push(arcThrough(at(rest[0], rest[1]), at(rest[2], rest[3]), Number(rest[4]) / 10))
    else if (tag === '$EndMODULE') {
      if (part.pads.length) found.push(part)
      part = null
    }
  }
  return found
}
