import { defOf, transform } from './core.js'
import { BOARD_THICKNESS, VERTEX_SIZE, createBuilder, rectRing, stadiumRing } from './mesh3d.js'
import { fitModel, modelFor, modelOf, pushModel } from './models.js'

const MOLD = [0.13, 0.135, 0.145, 0, 0.62]
const DIMPLE = [0.24, 0.245, 0.255, 0, 0.35]
const TIN = [0.8, 0.81, 0.83, 1, 0.34]
const STEEL = [0.74, 0.76, 0.79, 1, 0.26]
const GOLD = [0.93, 0.74, 0.36, 1, 0.26]
const BRASS = [0.82, 0.66, 0.36, 1, 0.38]
const CERAMIC = [0.92, 0.91, 0.88, 0, 0.5]
const DARK = [0.03, 0.03, 0.035, 0, 0.8]
const PLASTIC = [0.09, 0.095, 0.105, 0, 0.48]
const WHITE = [0.9, 0.89, 0.85, 0, 0.45]
const LASER = '#c9ccd1'

const LIGHTS = [
  [/red/, [0.95, 0.16, 0.14]], [/blu/, [0.2, 0.42, 1]], [/gre?e?n/, [0.2, 0.9, 0.36]], [/yel/, [1, 0.85, 0.2]],
  [/whi|wht|rgb|ws28|sk68/, [0.96, 0.96, 0.9]], [/amb|ora/, [1, 0.55, 0.12]]
]
const BANDS = ['#111111', '#6b3a1e', '#c62020', '#e8751a', '#e8c71a', '#2b8a3e', '#2358b8', '#7a3fa8', '#8a8d92', '#f0f0f0'].map(hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255))
const INCHES = { '0201': [0.6, 0.3], '0402': [1, 0.5], '0603': [1.6, 0.8], '0805': [2, 1.25], 1206: [3.2, 1.6], 1210: [3.2, 2.5], 1812: [4.5, 3.2], 2010: [5, 2.5], 2512: [6.3, 3.2] }
const PACKAGES = [
  [/sot-?23-?_?[568]|tsot/, [1.6, 2.9, 1.1]], [/sot-?23/, [1.3, 2.9, 1.05]], [/sot-?223/, [3.5, 6.5, 1.65]], [/sot-?89/, [2.5, 4.5, 1.5]],
  [/sot-?3[26]3|sc-?70/, [1.25, 2, 0.95]], [/to-?252|dpak/, [6.1, 6.6, 2.3]], [/to-?263|d2pak/, [8.8, 10, 4.4]]
]

const near = (a, b) => Math.abs(a - b) < 0.05
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const number = (text, pattern) => Number(text.match(pattern)?.[1]) || 0
const distinct = values => values.reduce((list, value) => list.some(item => near(item, value)) ? list : [...list, value], []).length

function ohms(value) {
  const found = String(value).trim().match(/^(\d*\.?\d+)\s*([rkmΩ]?)(\d*)/i)
  if (!found) return null
  const scale = { k: 1e3, m: 1e6 }[found[2].toLowerCase()] || 1
  return Number(found[3] && !found[1].includes('.') ? `${found[1]}.${found[3]}` : found[1]) * scale
}

function digits(value) {
  const amount = ohms(value)
  if (!amount) return amount === 0 ? { zero: true } : null
  const power = Math.floor(Math.log10(amount) + 1e-9) - 1
  return { lead: Math.round(amount / 10 ** power), power }
}

function resistorCode(value) {
  const code = digits(value)
  if (!code) return ''
  if (code.zero) return '0'
  if (code.power >= 0) return `${code.lead}${code.power}`
  const text = String(code.lead).padStart(2, '0')
  return code.power === -1 ? `${text[0]}R${text[1]}` : `R${text}`
}

function boundsOf(points) {
  if (!points.length) return null
  const [xs, ys] = [points.map(point => point[0]), points.map(point => point[1])]
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  return { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0, x0, x1, y0, y1 }
}

function describe(part, def) {
  const pads = def?.pads || []
  const drawn = (def?.draw || []).flatMap(shape => shape.pts || (shape.t === 'circle'
    ? [[shape.x - shape.r, shape.y - shape.r], [shape.x + shape.r, shape.y + shape.r]]
    : [[shape.x, shape.y], [shape.x + shape.w, shape.y + shape.h]]))
  const padBox = boundsOf(pads.flatMap(pad => [[pad.x - pad.w / 2, pad.y - pad.h / 2], [pad.x + pad.w / 2, pad.y + pad.h / 2]])) || boundsOf([[-1, -1], [1, 1]])
  const silk = boundsOf(drawn)
  const area = silk && silk.w > 0.5 && silk.h > 0.5 ? silk : padBox
  return {
    pads, padBox, area,
    name: String(part.footprint || '').split(':').pop().toLowerCase(),
    library: String(part.footprint || '').toLowerCase(),
    value: String(part.value || ''),
    text: String(part.value || '').toLowerCase(),
    ref: String(part.ref || '').toUpperCase(),
    through: pads.some(pad => pad.drill && pad.num !== ''),
    round: (def?.draw || []).find(shape => shape.t === 'circle' && shape.r >= 1.8)
  }
}

const glow = text => [...(LIGHTS.find(([match]) => match.test(text))?.[1] || [1, 0.72, 0.2]), 0, 0.12]
const legs = (b, pads, top, material = TIN) => pads.forEach(pad => b.post(pad.x, pad.y, 0, Math.min(0.4, (pad.drill || 0.8) * 0.4), top, material, 0, { segs: 10 }))

function alongPads(b, { pads: [first, second] }) {
  const [dx, dy] = [second.x - first.x, second.y - first.y]
  const span = Math.hypot(dx, dy)
  const upright = Math.abs(dy) > Math.abs(dx)
  return { frame: b.turn((first.x + second.x) / 2, (first.y + second.y) / 2, Math.atan2(dy, dx)), span, padW: upright ? first.h : first.w, padH: upright ? first.w : first.h }
}

function chipSize(name, span, padH) {
  const metric = name.match(/(?:_|-)(\d{2})(\d{2})(?:-\d+)?_?metric/) || name.match(/eia-(\d{2})(\d{2})/)
  if (metric) return [metric[1] / 10, metric[2] / 10]
  const inch = name.match(/(?:^|[_-])(0201|0402|0603|0805|1206|1210|1812|2010|2512)/)
  return inch ? INCHES[inch[1]] : [span * 1.08, padH * 0.85]
}

function chip(b, info, label) {
  const { frame, span, padH } = alongPads(b, info)
  const [length, width] = chipSize(info.name, span, padH)
  const kind = /led/.test(info.name) || /led/.test(info.text) ? 'led' : /^c/.test(info.name) || info.ref.startsWith('C') ? 'c' : /^(l|fb|ferrite|inductor)/.test(info.name) || /^(L|FB)/.test(info.ref) ? 'l' : 'r'
  const height = kind === 'r' ? clamp(width * 0.55, 0.22, 0.6) : kind === 'led' ? clamp(width * 0.75, 0.35, 1) : clamp(width * 0.92, 0.3, 2.2)
  const cap = kind === 'led' ? length * 0.16 : clamp(length * 0.21, 0.12, 0.7)
  const inner = length - cap * 2
  for (const sign of [-1, 1]) {
    const edge = sign * length / 2
    frame.block(edge - sign * cap / 2, 0, 0, cap, width, height, TIN, 0.03)
    const reach = clamp(span / 2 + 0.3 - length / 2, 0.08, 0.35)
    frame.loft([{ ring: rectRing(edge + sign * reach / 2, 0, reach, width * 0.94), z: 0.01 }, { ring: rectRing(edge, 0, 0.01, width * 0.86), z: height * 0.62 }], TIN)
  }
  if (kind === 'led') {
    frame.block(0, 0, 0, inner + 0.02, width * 0.98, height * 0.45, CERAMIC)
    frame.block(0, 0, height * 0.45, inner * 0.96, width * 0.92, height * 0.55, glow(`${info.text} ${info.name}`), height * 0.12)
  } else if (kind === 'c') frame.block(0, 0, 0.01, inner + 0.02, width * 0.96, height * 0.95, [0.71, 0.56, 0.4, 0, 0.42], 0.03)
  else if (kind === 'l') frame.block(0, 0, 0.01, inner + 0.02, width * 0.96, height * 0.95, [0.25, 0.26, 0.29, 0, 0.5], 0.03)
  else {
    frame.block(0, 0, 0.01, inner + 0.02, width * 0.98, height * 0.86, CERAMIC)
    frame.block(0, 0, height * 0.86, inner + 0.02, width * 0.92, height * 0.14, [0.07, 0.072, 0.08, 0, 0.3])
    label(frame, resistorCode(info.value), 0, 0, height + 0.012, inner * 0.9, width * 0.72, '#e8e8e4')
  }
}

function tantalum(b, info, label) {
  const { frame, span, padH } = alongPads(b, info)
  const [length, width] = chipSize(info.name, span, padH)
  const height = Math.max(1.4, width * 0.8)
  frame.block(0, 0, 0.1, length, width, height, [0.86, 0.6, 0.16, 0, 0.5], 0.12)
  frame.block(-length * 0.36, 0, height + 0.1, length * 0.12, width - 0.26, 0.012, [0.42, 0.24, 0.08, 0, 0.5])
  for (const sign of [-1, 1]) frame.strip([[sign * length * 0.5, height * 0.45], [sign * (length / 2 + 0.06), height * 0.4], [sign * (length / 2 + 0.06), 0.07], [sign * (length / 2 - 0.5), 0.07]], width * 0.7, 0.1, TIN)
  label(frame, info.value, length * 0.08, 0, height + 0.115, length * 0.6, width * 0.6, '#5a3510')
}

function diode(b, info, label) {
  const { frame, span, padH } = alongPads(b, info)
  const known = [[/sod-?123/, [2.7, 1.6, 1.1]], [/sod-?323/, [1.7, 1.25, 0.95]], [/sod-?523/, [1.2, 0.8, 0.6]], [/smb/, [4.4, 3.6, 2.2]], [/smc/, [6.9, 5.9, 2.3]], [/sma/, [4.3, 2.6, 2.1]]]
  const [length, width, height] = known.find(([match]) => match.test(info.name))?.[1] || [span * 0.82, padH * 1.1, 1.1]
  const cathode = info.library.startsWith('basic:') ? 1 : -1
  if (/melf/.test(info.name)) {
    frame.revolve([-length / 2, 0, width / 2], [1, 0, 0], [[0, 0], [width / 2, 0], [width / 2, length], [0, length]], [0.72, 0.36, 0.2, 0, 0.12])
    for (const sign of [-1, 1]) frame.revolve([sign * length / 2 - 0.25, 0, width / 2], [1, 0, 0], [[0, 0], [width / 2 + 0.03, 0], [width / 2 + 0.03, 0.5], [0, 0.5]], TIN)
    return
  }
  mold(frame, 0, 0, length, width, height)
  frame.block(cathode * length * 0.36, 0, height + 0.1, length * 0.11, width - 0.3, 0.012, [0.72, 0.73, 0.75, 0, 0.5])
  for (const sign of [-1, 1]) frame.strip([[sign * length * 0.49, height * 0.5], [sign * (length / 2 + 0.12), height * 0.45], [sign * (length / 2 + 0.2), 0.08], [sign * Math.max(length / 2 + 0.35, span / 2 + 0.25), 0.08]], Math.min(width * 0.6, padH * 0.85), 0.13, TIN)
  label(frame, info.value, -cathode * length * 0.08, 0, height + 0.112, length * 0.6, width * 0.45)
}

function mold(b, cx, cy, w, h, height, lift = 0.1) {
  const slope = Math.min(0.14, height * 0.12)
  b.loft([
    { ring: rectRing(cx, cy, w - slope * 2, h - slope * 2), z: lift },
    { ring: rectRing(cx, cy, w, h), z: lift + height * 0.48 },
    { ring: rectRing(cx, cy, w, h), z: lift + height * 0.54 },
    { ring: rectRing(cx, cy, w - slope * 2, h - slope * 2), z: lift + height }
  ], MOLD)
}

function pinOneDot(b, pad, half, top) {
  if (!pad) return
  const r = clamp(Math.min(...half) * 0.14, 0.12, 0.5)
  const seat = (value, limit) => clamp(value, -(limit - r * 2.2), limit - r * 2.2)
  b.post(seat(pad.x, half[0]), seat(pad.y, half[1]), top - 0.01, r, 0.018, DIMPLE, 0, { segs: 18 })
}

function packageSize(info) {
  const known = PACKAGES.find(([match]) => match.test(info.name))
  if (known) return known[1]
  const named = info.name.match(/(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:x(\d+(?:\.\d+)?))?mm/)
  const height = /qf[np]|bga|lga|dfn|son|tssop|msop/.test(info.name) ? 1 : 1.5
  return named ? [Number(named[1]), Number(named[2]), Number(named[3]) || height] : null
}

function integrated(b, info, label) {
  const outer = info.pads.filter(pad => pad.num !== '' && !pad.drill)
  const box = info.padBox
  const [cx, cy] = [box.cx, box.cy]
  const rim = outer.filter(pad => outer.length < 5 || Math.abs(pad.x - cx) > box.w * 0.3 || Math.abs(pad.y - cy) > box.h * 0.3)
  const quad = /qf[np]|plcc|bga|lga/.test(info.name) || (rim.length >= 12 && distinct(rim.map(pad => pad.x)) > 4 && distinct(rim.map(pad => pad.y)) > 4)
  const flip = !quad && distinct(rim.map(pad => pad.x)) > distinct(rim.map(pad => pad.y))
  const frame = b.turn(cx, cy, flip ? Math.PI / 2 : 0)
  const local = pad => flip ? { ...pad, x: pad.y - cy, y: cx - pad.x, w: pad.h, h: pad.w } : { ...pad, x: pad.x - cx, y: pad.y - cy }
  const pins = rim.map(local)
  const inner = Math.min(...pins.map(pad => Math.abs(pad.x) + pad.w / 2)) - 0.9
  const [areaW, areaH] = flip ? [info.area.h, info.area.w] : [info.area.w, info.area.h]
  const [w, h, height] = packageSize(info) || [clamp(areaW, 0.8, Math.max(0.8, inner * 2)), clamp(areaH, 0.8, Math.max(0.8, flip ? box.w : box.h)), Math.min(areaW, areaH) > 5 ? 2.2 : 1.45]
  const half = [w / 2, h / 2]
  const flat = /qfn|dfn|son|lga|bga|no-?lead/.test(info.name)
  const lift = /bga/.test(info.name) ? 0.35 : flat ? 0.02 : 0.1
  if (flat) frame.block(0, 0, lift, w, h, height, MOLD, 0.03)
  else mold(frame, 0, 0, w, h, height, lift)
  const top = lift + height
  pinOneDot(frame, pins.find(pad => String(pad.num) === '1') || pins[0], half, top)

  const widths = pins.map(pad => Math.min(pad.w, pad.h)).sort((p, q) => p - q)
  for (const pad of /bga/.test(info.name) ? [] : pins) {
    const sideways = !quad || Math.abs(pad.x) / half[0] >= Math.abs(pad.y) / half[1]
    const sign = Math.sign(sideways ? pad.x : pad.y) || 1
    const lead = frame.turn(0, 0, sideways ? (sign > 0 ? 0 : Math.PI) : sign * Math.PI / 2)
    const [out, reach, across, offset] = sideways ? [Math.abs(pad.x), pad.w, pad.h, pad.y * sign] : [Math.abs(pad.y), pad.h, pad.w, -pad.x * sign]
    const body = sideways ? half[0] : half[1]
    const width = across * (across > widths[0] * 2.5 ? 0.92 : 0.72)
    const toe = out + reach / 2 - Math.min(0.35, reach * 0.2)
    if (flat || toe - body < 0.35) {
      lead.block(body - 0.12, offset, 0, 0.27, width, Math.min(0.25, height * 0.3), TIN)
      continue
    }
    const thick = clamp(height * 0.12, 0.1, 0.5)
    const run = toe - body
    lead.strip([[body - 0.08, lift + height * 0.5], [body + run * 0.2, lift + height * 0.5], [body + run * 0.45, thick / 2 + 0.01], [toe, thick / 2 + 0.01]], width, thick, TIN, offset)
  }
  label(frame, info.value || info.ref, 0, 0, top + 0.012, w * 0.72, h * 0.66)
}

function dual(b, info, label) {
  const xs = info.pads.map(pad => pad.x)
  const span = Math.max(...xs) - Math.min(...xs)
  const { cx, cy } = info.padBox
  const pitch = Math.min(2.54, info.padBox.h)
  const width = span > 10 ? span - 1.5 : 6.35
  const length = Math.max(...info.pads.map(pad => pad.y)) - Math.min(...info.pads.map(pad => pad.y)) + pitch * 0.9
  const body = b.turn(cx, cy)
  const w = Math.min(width, span - 0.5)
  mold(body, 0, 0, w, length, 3.4, 0.5)
  body.post(0, -length / 2 + 0.9, 3.89, 0.8, 0.02, DIMPLE, 0, { segs: 18 })
  const first = info.pads.find(pad => String(pad.num) === '1')
  if (first) pinOneDot(body, { x: first.x - cx, y: first.y - cy }, [w / 2, length / 2], 3.9)
  for (const pad of info.pads) {
    const sign = Math.sign(pad.x - cx) || 1
    const lead = body.turn(0, pad.y - cy, sign > 0 ? 0 : Math.PI)
    const out = Math.abs(pad.x - cx)
    lead.strip([[w / 2 - 0.1, 2.2], [out - 0.1, 2.2], [out, 2], [out, 0.9]], 1.25, 0.26, TIN)
    lead.strip([[out, 0.95], [out, 0]], 0.5, 0.26, TIN)
  }
  label(body, info.value || info.ref, 0, 0, 3.912, w * 0.7, length * 0.7)
}

function radio(b, info, label) {
  const { area, pads } = info
  const raised = info.through
  const lift = raised ? 2.5 : 0
  const thick = raised ? 1.6 : 0.8
  const board = raised ? [0.06, 0.07, 0.09, 0, 0.35] : [0.05, 0.09, 0.2, 0, 0.35]
  const usable = pads.filter(pad => pad.num !== '')
  const box = raised ? { ...area, w: Math.max(area.w, info.padBox.w), x0: Math.min(area.x0, info.padBox.x0), x1: Math.max(area.x1, info.padBox.x1) } : area
  b.block(box.cx, box.cy, lift + 0.01, box.w, box.h, thick, board)
  const top = lift + thick + 0.01
  if (raised) {
    for (const pad of usable) {
      b.block(pad.x, pad.y, 0, 2.5, 2.5, 2.5, PLASTIC, 0.2)
      b.post(pad.x, pad.y, top - 0.01, 0.62, 0.04, GOLD, 0, { segs: 16 })
      b.post(pad.x, pad.y, top, 0.3, 0.5, TIN, 0.12, { segs: 10 })
    }
  } else {
    for (const pad of usable) {
      const x = clamp(pad.x, box.x0 + 0.42, box.x1 - 0.42)
      const y = clamp(pad.y, box.y0 + 0.42, box.y1 - 0.42)
      const upright = pad.h > pad.w
      const inside = near(x, pad.x) && near(y, pad.y)
      if (!inside) b.block(x, y, 0, upright ? pad.w * 0.8 : 0.9, upright ? 0.9 : pad.h * 0.8, thick + 0.03, GOLD)
    }
  }
  if (!/esp|nrf|rfm|wroom|wrover|wifi|ble|lora|rf_/.test(`${info.library} ${info.text}`)) {
    const size = Math.min(box.w, box.h) * 0.42
    b.block(box.cx, box.cy, top, size, size, 1.2, MOLD, 0.08)
    label(b, info.value || info.ref, box.cx, box.cy, top + 1.212, size * 0.8, size * 0.5)
    if (raised) b.block(box.cx, box.y0 + 2.6, top, 8, 6, 2.8, STEEL, 0.4)
    return
  }
  const upper = info.padBox.y0 - box.y0 > box.y1 - info.padBox.y1
  const gap = clamp(Math.max(info.padBox.y0 - box.y0, box.y1 - info.padBox.y1), box.h * 0.22, box.h * 0.36)
  const away = upper ? -1 : 1
  const end = upper ? box.y0 : box.y1
  const inset = raised ? 3.2 : 1.9
  const canW = box.w - inset * 2
  const canH = raised ? Math.min(box.h * 0.45, canW * 1.3) : box.h - gap - 1.7
  const canY = end - away * (gap + canH / 2)
  b.block(box.cx, canY, top, canW, canH, 2.2, STEEL, 0.18)
  label(b, info.value || info.ref, box.cx, canY, top + 2.212, canW * 0.76, canH * 0.5, '#4a4e55')
  const turns = 5
  const reach = gap - 1.6
  const step = (box.w - 3) / (turns * 2)
  for (let i = 0; i <= turns * 2; i++) {
    const x = box.x0 + 1.5 + i * step
    b.block(x, end - away * (0.8 + reach / 2), top, 0.4, reach, 0.03, GOLD)
    if (i < turns * 2) b.block(x + step / 2, end - away * (0.8 + (i % 2 ? reach - 0.2 : 0.2)), top, step, 0.4, 0.03, GOLD)
  }
  if (raised) b.block(box.cx, (upper ? box.y1 : box.y0) + away * 2.6, top, 8, 6, 2.8, STEEL, 0.4)
}

function electrolytic(b, info, label) {
  const size = info.name.match(/elec_(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)/)
  const { frame, span } = alongPads(b, info)
  if (size || !info.through) {
    const [d, tall] = size ? [Number(size[1]), Number(size[2])] : [Math.min(info.area.w, info.area.h), 5.4]
    frame.block(0, 0, 0.05, d + 0.3, d + 0.3, 0.9, PLASTIC, 0.1)
    for (const sign of [-1, 1]) frame.block(sign * (span / 2 + 0.2), 0, 0, 1.6, 0.8, 0.2, TIN)
    frame.revolve([0, 0, 0], [0, 0, 1], [[d * 0.46, 0.9], [d * 0.5, 1.2], [d * 0.5, tall - 0.3], [d * 0.47, tall], [0, tall]], [0.82, 0.83, 0.85, 1, 0.3], { segs: 36 })
    frame.revolve([0, 0, 0], [0, 0, 1], [[d * 0.471, tall + 0.01], [d * 0.2, tall + 0.01]], DARK, { segs: 14, start: Math.PI, sweep: Math.PI * 0.6 })
    label(frame, info.value, d * 0.06, 0, tall + 0.02, d * 0.55, d * 0.3, '#22252a')
    return
  }
  const d = number(info.name, /_d(\d+(?:\.\d+)?)mm/) || (info.round ? info.round.r * 2 : Math.min(info.area.w, info.area.h) * 0.94)
  const r = d / 2
  const tall = clamp(d * 1.4, 5, 25)
  const sleeve = [0.07, 0.1, 0.19, 0, 0.32]
  frame.revolve([0, 0, 0], [0, 0, 1], [[0, 0.3], [r * 0.94, 0.3], [r, 0.7], [r, 1.3], [r * 0.94, 1.7], [r, 2.1], [r, tall - 0.3], [r * 0.93, tall], [r * 0.86, tall]], sleeve, { segs: 40 })
  frame.post(0, 0, tall - 0.12, r * 0.87, 0.1, [0.82, 0.83, 0.85, 1, 0.32], 0, { segs: 40 })
  for (const angle of [0, Math.PI / 2]) frame.turn(0, 0, angle).block(0, 0, tall - 0.03, r * 1.3, 0.14, 0.02, [0.45, 0.46, 0.48, 1, 0.5])
  const negative = String(info.pads[1].num) === '2' || info.pads[1].num === '-' ? 1 : -1
  frame.turn(0, 0, negative > 0 ? 0 : Math.PI).revolve([0, 0, 0], [0, 0, 1], [[r + 0.012, 2.1], [r + 0.012, tall - 0.4]], [0.72, 0.75, 0.8, 0, 0.45], { segs: 8, start: Math.PI / 2 - 0.42, sweep: 0.84 })
  legs(frame, info.pads.slice(0, 2).map((pad, i) => ({ ...pad, x: (i ? 1 : -1) * span / 2, y: 0 })), 0.4)
}

function disc(b, info) {
  const { frame, span } = alongPads(b, info)
  const d = number(info.name, /_d(\d+(?:\.\d+)?)mm/) || Math.max(3.4, span * 0.95)
  const thick = number(info.name, /_w(\d+(?:\.\d+)?)mm/) || 2
  const [r, half] = [d / 2, thick / 2]
  frame.revolve([0, -half, r + 1.1], [0, 1, 0], [[0, 0], [r * 0.7, half * 0.12], [r * 0.94, half * 0.5], [r, half], [r * 0.94, half * 1.5], [r * 0.7, half * 1.88], [0, thick]], [0.83, 0.57, 0.2, 0, 0.36], { soft: true, segs: 32 })
  legs(frame, info.pads.slice(0, 2).map((pad, i) => ({ ...pad, x: (i ? 1 : -1) * span / 2, y: 0 })), 1.8)
}

const SAFETY = /(^|[^a-z0-9])[xy][12]([^a-z0-9]|$)/
const isFilm = info => two(info) && !/disc/.test(info.name) && (/c_rect|film|mk[pt]|box/.test(info.name) || info.through && info.ref.startsWith('C') && SAFETY.test(`${info.name} ${info.text}`))

function film(b, info, label) {
  const { frame, span } = alongPads(b, info)
  const drawn = info.area === info.padBox ? [] : [Math.max(info.area.w, info.area.h), Math.min(info.area.w, info.area.h)]
  const length = number(info.name, /_l(\d+(?:\.\d+)?)mm/) || (drawn[0] > span ? drawn[0] : span * 1.35)
  const width = number(info.name, /_w(\d+(?:\.\d+)?)mm/) || (drawn[0] > span ? drawn[1] : span * 0.5)
  const tall = Math.max(6, width * 1.7)
  const isSafety = SAFETY.test(`${info.library} ${info.text}`)
  frame.block(0, 0, 0.3, length, width, tall, isSafety ? [0.88, 0.7, 0.16, 0, 0.4] : [0.66, 0.17, 0.12, 0, 0.35], 0.25)
  label(frame, info.value, 0, 0, tall + 0.312, length * 0.8, width * 0.7, isSafety ? '#4a3a10' : '#f2dcd8')
  legs(frame, info.pads.slice(0, 2).map((pad, i) => ({ ...pad, x: (i ? 1 : -1) * span / 2, y: 0 })), 0.4)
}

function axial(b, info) {
  const { frame, span } = alongPads(b, info)
  const isDiode = /^d_|do-?\d|diode/.test(info.name) || info.ref.startsWith('D')
  const glass = /do-?35|do-?34/.test(info.name)
  const wanted = number(info.name, /_l(\d+(?:\.\d+)?)mm/) || (isDiode ? (glass ? 4 : 5.2) : Math.max(3.2, Math.min(info.area.w, info.area.h) < span ? Math.max(info.area.w, info.area.h) * 0.98 : 6.3))
  const thick = number(info.name, /_d(\d+(?:\.\d+)?)mm/) || (isDiode ? (glass ? 1.9 : 2.6) : 2.4)
  const standing = span < wanted + 1
  const length = standing ? Math.min(wanted, 7) : Math.min(wanted, span - 2)
  const r = thick / 2
  const [from, axis] = standing ? [[-span / 2, 0, 0.8], [0, 0, 1]] : [[-length / 2, 0, r + 0.15], [1, 0, 0]]
  const height = standing ? length + 1.6 : r + 0.15
  const wire = { segs: 10 }
  const rod = (x, z, along, size) => frame.revolve([x, 0, z], along, [[0, 0], [0.3, 0], [0.3, size], [0, size]], TIN, wire)
  rod(-span / 2, 0, [0, 0, 1], height)
  rod(span / 2, 0, [0, 0, 1], height)
  rod(-span / 2 - 0.3, height, [1, 0, 0], span + 0.6)
  if (isDiode) {
    frame.revolve(from, axis, [[0, 0], [r * 0.92, 0], [r, 0.12], [r, length - 0.12], [r * 0.92, length], [0, length]], glass ? [0.78, 0.36, 0.14, 0, 0.1] : MOLD)
    frame.revolve(from, axis, [[r + 0.012, length * 0.1], [r + 0.012, length * 0.24]], glass ? DARK : [0.76, 0.77, 0.79, 0, 0.45])
    return
  }
  const waist = r * 0.82
  frame.revolve(from, axis, [[0, 0], [r * 0.8, 0], [r, length * 0.06], [r, length * 0.2], [waist, length * 0.27], [waist, length * 0.73], [r, length * 0.8], [r, length * 0.94], [r * 0.8, length], [0, length]], [0.83, 0.71, 0.52, 0, 0.42], { soft: true })
  const code = digits(info.value)
  const bands = code && !code.zero && code.power >= 0 ? [BANDS[Math.floor(code.lead / 10)], BANDS[code.lead % 10], BANDS[Math.min(9, code.power)]] : [BANDS[0]]
  const seats = [0.13, 0.36, 0.5]
  bands.forEach((color, i) => {
    const size = (i ? waist : r) + 0.015
    frame.revolve(from, axis, [[size, length * (seats[i] - 0.035)], [size, length * (seats[i] + 0.035)]], [...color, 0, 0.4])
  })
  frame.revolve(from, axis, [[r + 0.015, length * 0.84], [r + 0.015, length * 0.9]], GOLD)
}

function lamp(b, info) {
  const { cx, cy } = info.round ? { cx: info.round.x, cy: info.round.y } : info.padBox
  const r = (number(info.name, /_d(\d+(?:\.\d+)?)mm/) || 5) / 2
  const base = 1.2
  const straight = base + r * 1.9
  const dome = Array.from({ length: 9 }, (_, i) => [r * Math.cos(i / 8 * Math.PI / 2), straight + r * Math.sin(i / 8 * Math.PI / 2)])
  b.revolve([cx, cy, 0], [0, 0, 1], [[0, base], [r * 1.16, base], [r * 1.16, base + 1], [r, base + 1], ...dome], glow(`${info.text} ${info.name}`), { segs: 32, soft: false })
  legs(b, info.pads, base + 0.1)
}

function power(b, info, label) {
  const { area, pads } = info
  const middleY = info.padBox.cy
  const width = clamp(area.w, 8, 16)
  if (/horizontal/.test(info.name)) {
    b.block(area.cx, area.cy, 0.1, width, area.h, 1.3, STEEL)
    const front = Math.abs(area.y1 - middleY) < Math.abs(area.y0 - middleY) ? area.y1 : area.y0
    const inward = front === area.y1 ? -1 : 1
    b.block(area.cx, front + inward * area.h * 0.28, 0.12, width, area.h * 0.56, 4.4, MOLD, 0.2)
    legs(b, pads, 2.4)
    label(b, info.value, area.cx, front + inward * area.h * 0.28, 4.532, width * 0.75, area.h * 0.35)
    return
  }
  const upright = info.padBox.h > info.padBox.w
  const frame = b.turn(area.cx, area.cy, upright ? Math.PI / 2 : 0)
  const depth = clamp(upright ? area.w : area.h, 3.5, 5)
  const span = upright ? clamp(area.h, 8, 16) : width
  const lift = 3.6
  frame.block(0, 0.4, lift, span, depth - 0.9, span * 0.9, MOLD, 0.25)
  frame.block(0, -depth / 2 + 0.55, lift + 0.1, span, 1.1, span * 1.52, STEEL, 0.08)
  frame.revolve([0, -depth / 2 - 0.012, lift + span * 1.24], [0, 1, 0], [[0, 0], [span * 0.18, 0], [span * 0.18, 1.13], [0, 1.13]], DARK)
  for (const pad of pads) {
    b.block(pad.x, pad.y, 0, 0.75, 0.6, 2, TIN)
    b.block(pad.x, pad.y, 1.6, upright ? 0.6 : 1.3, upright ? 1.3 : 0.6, lift - 1.4, TIN)
  }
}

function small(b, info) {
  const { cx, cy } = info.padBox
  const upright = info.padBox.h > info.padBox.w * 1.4
  const frame = b.turn(cx, cy, upright ? Math.PI / 2 : 0)
  const start = 0.62
  const curve = Array.from({ length: 19 }, (_, i) => {
    const angle = start + i / 18 * (Math.PI * 2 - start * 2) + Math.PI / 2
    return [2.35 * Math.cos(angle), 2.35 * Math.sin(angle)]
  })
  frame.loft([{ ring: curve, z: 2 }, { ring: curve, z: 6.6 }], MOLD)
  legs(b, info.pads, 2.2)
}

function header(b, info) {
  const pitch = number(info.name, /_p(\d+(?:\.\d+)?)mm/) || 2.54
  const pin = pitch * 0.125
  const socket = /socket|female/.test(info.name)
  const lying = /horizontal/.test(info.name)
  for (const pad of info.pads.filter(item => item.num !== '')) {
    if (socket) {
      b.block(pad.x, pad.y, 0.02, pitch * 0.995, pitch * 0.995, pitch * 3.3, PLASTIC)
      b.block(pad.x, pad.y, pitch * 3.3 + 0.022, pitch * 0.42, pitch * 0.42, 0.01, DARK)
      b.block(pad.x, pad.y, pitch * 3.3 + 0.03, pitch * 0.2, pitch * 0.06, 0.01, GOLD)
    } else if (lying) {
      b.block(pad.x + pitch * 1.1, pad.y, 0.02, pitch, pitch * 0.98, pitch, PLASTIC, pitch * 0.08)
      b.strip([[pad.x, 0], [pad.x, pitch / 2], [pad.x + pitch * 4, pitch / 2]], pin * 2, pin * 2, GOLD, pad.y)
    } else {
      b.block(pad.x, pad.y, 0.02, pitch * 0.98, pitch * 0.98, pitch, PLASTIC, pitch * 0.1)
      b.block(pad.x, pad.y, 0, pin * 2, pin * 2, pitch * 3.35, GOLD, pin * 0.5)
    }
  }
}

function shroud(b, info, material, height) {
  const { cx, cy, w, h } = info.area
  const wall = clamp(Math.min(w, h) * 0.12, 0.4, 1.1)
  b.block(cx, cy, 0.05, w, h, 1.4, material)
  b.block(cx, cy - h / 2 + wall / 2, 1.4, w, wall, height - 1.4, material, 0.1)
  b.block(cx, cy + h / 2 - wall / 2, 1.4, w, wall, height - 1.4, material, 0.1)
  b.block(cx - w / 2 + wall / 2, cy, 1.4, wall, h - wall * 2, height - 1.4, material)
  b.block(cx + w / 2 - wall / 2, cy, 1.4, wall, h - wall * 2, height - 1.4, material)
  for (const pad of info.pads.filter(item => item.num !== '')) b.block(pad.x, pad.y, 0, 0.6, 0.6, height * 0.82, info.through ? GOLD : TIN, 0.12)
}

function terminal(b, info) {
  const { area, padBox, pads } = info
  const upright = padBox.h > padBox.w
  const frame = b.turn(area.cx, area.cy, upright ? Math.PI / 2 : 0)
  const [length, depth] = upright ? [area.h, area.w] : [area.w, area.h]
  const seat = pad => upright ? [pad.y - area.cy, area.cx - pad.x] : [pad.x - area.cx, pad.y - area.cy]
  const wires = pads.filter(pad => pad.num !== '')
  const lean = seat(wires[0] || { x: area.cx, y: area.cy })[1]
  const front = lean > 0.6 ? -1 : 1
  const pitch = length / Math.max(1, wires.length)
  const tall = clamp(pitch * 2, 7, 11)
  const color = [0.13, 0.46, 0.24, 0, 0.42]
  frame.block(0, 0, 0.02, length, depth, tall * 0.62, color)
  frame.loft([{ ring: rectRing(0, 0, length, depth), z: tall * 0.62 }, { ring: rectRing(0, -front * depth * 0.06, length, depth * 0.72), z: tall }], color)
  const r = Math.min(pitch, depth) * 0.29
  for (const pad of wires) {
    const [x] = seat(pad)
    const y = -front * depth * 0.06
    frame.post(x, y, tall, r * 1.2, 0.02, DARK)
    frame.post(x, y, tall, r, 0.12, TIN, 0.05)
    frame.block(x, y, tall + 0.121, r * 1.7, r * 0.3, 0.01, DARK)
    frame.block(x, front * (depth / 2 + 0.004), tall * 0.12, pitch * 0.62, 0.02, tall * 0.4, DARK)
    frame.block(x, front * (depth / 2 + 0.01), tall * 0.12, pitch * 0.5, 0.02, 0.5, BRASS)
  }
}

function button(b, info) {
  const { cx, cy, w, h } = info.area
  const size = Math.min(w, h)
  if (/spdt|slide|dip/.test(info.name)) {
    b.block(cx, cy, 0.05, w, h, 3.4, STEEL, 0.15)
    b.block(cx - w * 0.14, cy, 3.4, w * 0.2, h * 0.45, 3, PLASTIC, 0.15)
    return
  }
  const tall = clamp(size * 0.55, 1.2, 3.6)
  b.block(cx, cy, 0.05, w * 0.96, h * 0.96, tall * 0.82, PLASTIC, 0.08)
  b.block(cx, cy, tall * 0.82 + 0.05, w * 0.92, h * 0.92, tall * 0.16, STEEL, 0.05)
  b.post(cx, cy, tall, size * 0.29, tall * 0.42, [0.16, 0.165, 0.18, 0, 0.4], 0.12, { segs: 32 })
  if (!info.through) for (const pad of info.pads.filter(item => item.num !== '')) b.block(pad.x, pad.y, 0, pad.w * 0.8, pad.h * 0.8, 0.18, TIN)
}

function crystal(b, info, label) {
  if (!info.through) {
    const named = packageSize(info)
    const [w, h] = named || [info.padBox.w * 0.92, info.padBox.h * 0.92]
    const { cx, cy } = info.padBox
    b.block(cx, cy, 0.02, w, h, 0.5, [0.2, 0.19, 0.18, 0, 0.5])
    b.block(cx, cy, 0.5, w * 0.9, h * 0.88, 0.35, STEEL, 0.06)
    label(b, info.value, cx, cy, 0.862, w * 0.7, h * 0.5, '#50545a')
    return
  }
  const { cx, cy, w, h } = info.area
  const tall = /smd|-?s\b|us/.test(info.name) ? 4 : 9
  b.loft([{ ring: stadiumRing(cx, cy, w, h), z: 0.3 }, { ring: stadiumRing(cx, cy, w, h), z: 0.8 }], STEEL)
  b.loft([{ ring: stadiumRing(cx, cy, w * 0.91, h * 0.82), z: 0.8 }, { ring: stadiumRing(cx, cy, w * 0.91, h * 0.82), z: tall - 0.4 }, { ring: stadiumRing(cx, cy, w * 0.86, h * 0.7), z: tall }], STEEL)
  legs(b, info.pads, 0.4)
  label(b, info.value, cx, cy, tall + 0.012, w * 0.66, h * 0.45, '#50545a')
}

const isCurrentTransformer = info => /zmct|current_?transformer|(^|[_:-])ct[_-]?\d/.test(info.library) || /^CT\d/.test(info.ref) || /zmct|current transformer/.test(info.text)

function currentTransformer(b, info, label) {
  const { cx, cy, w, h } = info.area
  const [long, deep] = [Math.max(w, h), Math.min(w, h)]
  const frame = b.turn(cx, cy, w >= h ? 0 : Math.PI / 2)
  const r = long * 0.48
  const thick = clamp(deep * 0.6, 3, 12)
  const [body, hole] = [[0.1, 0.2, 0.5, 0, 0.4], r * 0.42]
  const middle = r + 1
  frame.block(0, 0, 0.05, long * 0.9, thick, r * 0.6, body, 0.2)
  frame.revolve([0, -thick / 2, middle], [0, 1, 0], [[hole, 0], [r, 0], [r, thick], [hole, thick], [hole, 0]], body, { segs: 40 })
  label(frame, info.value || info.ref, 0, 0, middle + r + 0.012, long * 0.3, thick * 0.6)
  legs(b, info.pads, 0.4)
}

function fuse(b, info) {
  const { frame, span } = alongPads(b, info)
  const width = clamp(Math.min(info.area.w, info.area.h), 3, 10)
  const r = Math.min(2.6, width * 0.42)
  frame.block(0, 0, 0.05, span + 1.5, width, 1.6, PLASTIC, 0.1)
  frame.revolve([-span / 2 + 1, 0, r + 1.8], [1, 0, 0], [[0, 0], [r * 0.94, 0], [r * 0.94, span - 2], [0, span - 2]], [0.72, 0.8, 0.82, 0, 0.06])
  for (const sign of [-1, 1]) {
    frame.revolve([sign * (span / 2 - 2.4) - 2.4, 0, r + 1.8], [1, 0, 0], [[0, 0], [r, 0], [r, 4.8], [0, 4.8]], STEEL)
    frame.block(sign * (span / 2 - 2.4), 0, 1.6, 3.2, width * 0.94, r, STEEL)
  }
}

function buzzer(b, info) {
  const { cx, cy, w } = info.area
  b.post(cx, cy, 0.1, w / 2, 8, PLASTIC, 0.4, { segs: 40 })
  b.post(cx, cy, 8.08, w * 0.09, 0.03, DARK)
}

function knob(b, info) {
  const { cx, cy, w, h } = info.area
  const trimmer = /trim|3296|3362/.test(info.name)
  b.block(cx, cy, 0.05, w, h, trimmer ? 5 : 6.5, trimmer ? [0.12, 0.32, 0.68, 0, 0.4] : STEEL, 0.2)
  if (trimmer) {
    b.post(cx, cy, 5, Math.min(w, h) * 0.26, 0.2, BRASS)
    b.block(cx, cy, 5.2, Math.min(w, h) * 0.42, 0.5, 0.02, DARK)
    return
  }
  b.post(cx, cy, 6.5, 3.4, 1.8, STEEL)
  b.post(cx, cy, 8.3, 3, 8, PLASTIC, 0.4, { segs: 32 })
}

const boxed = (material, scale, limits, color) => (b, info, label) => {
  const { cx, cy, w, h } = info.area
  const tall = clamp(Math.min(w, h) * scale, ...limits)
  b.block(cx, cy, 0.05, w * 0.98, h * 0.98, tall, material, Math.min(0.3, tall * 0.1))
  if (!info.through) for (const pad of info.pads) b.block(pad.x, pad.y, 0, pad.w * 0.85, pad.h * 0.85, 0.15, TIN)
  label(b, info.value || info.ref, cx, cy, tall + 0.062, w * 0.76, h * 0.5, color)
}

function coin(b, info) {
  const r = clamp(Math.min(info.area.w, info.area.h) / 2, 3, 13)
  b.block(info.area.cx, info.area.cy, 0.05, r * 1.7, r * 2.05, 2.4, PLASTIC, 0.2)
  b.post(info.area.cx, info.area.cy, 1.4, r * 0.97, 3.2, STEEL, 0.3, { segs: 48 })
}

function heatsink(b, info) {
  const { cx, cy, w, h } = info.area
  const isWide = w >= h
  const [long, deep] = isWide ? [w, h] : [h, w]
  const tall = clamp(deep * 1.1, 10, 30)
  const metal = [0.62, 0.64, 0.67, 0.75, 0.4]
  const slab = (along, across, length, thick) => isWide
    ? b.block(cx + along, cy + across, 0.05, length, thick, tall, metal, 0.1)
    : b.block(cx + across, cy + along, 0.05, thick, length, tall, metal, 0.1)
  slab(0, 0, long * 0.98, Math.max(1.6, deep * 0.14))
  const fins = clamp(Math.round(long / 6), 3, 24)
  for (let index = 0; index < fins; index++) slab((index / (fins - 1) - 0.5) * (long * 0.98 - 1.2), 0, 1.2, deep * 0.98)
}

function wireLink(b, info) {
  const { frame, span } = alongPads(b, info)
  frame.revolve([-span / 2, 0, 0.9], [1, 0, 0], [[0, 0], [0.35, 0], [0.35, span], [0, span]], TIN)
  for (const sign of [-1, 1]) frame.post(sign * span / 2, 0, 0, 0.35, 1.2, TIN)
}

const isLink = info => two(info) && (/wire_?link|(^|[_:-])link|jumper_?wire/.test(info.library) || /^W\d/.test(info.ref))
const isMount = info => info.pads.length === 1 && /^(H|MH|MK|TP)\d/.test(info.ref)

const two = info => info.pads.length === 2
const RECIPES = [
  [isMount, null],
  [isLink, wireLink],
  [info => /^HS\d/.test(info.ref) || /heat_?sink/.test(info.name) && !/to-?\d/.test(info.name) && !/^[UQD]\d/.test(info.ref), heatsink],
  [info => !info.pads.length || /^pad:|mounting_?hole|test_?point|fiducial|jumper|logo|symbol/.test(info.library), null],
  [info => /esp-?\d|esp32|esp8266|wroom|wrover|devkit|pill|rf_module|module|rfm\d|nrf24/.test(`${info.library} ${info.text}`) && info.pads.length >= 8, radio],
  [isCurrentTransformer, currentTransformer],
  [info => /battery|cr20\d\d|coin/.test(info.library), coin],
  [info => /buzzer|speaker/.test(info.library), buzzer],
  [info => /relay/.test(info.library), boxed([0.1, 0.3, 0.62, 0, 0.36], 1, [10, 16], '#dce6f5')],
  [info => /pot_|potentiometer|encoder|trimmer/.test(info.library), knob],
  [info => /crystal|oscillator|hc-?49|resonator/.test(info.library) || /^[XY]\d/.test(info.ref), crystal],
  [info => /terminal|screw|mkds|kf\d{3}/.test(info.library), terminal],
  [info => /pinheader|pin_header|pinsocket|pin_socket|header_1x|header_2x|pin_array/.test(info.library), header],
  [info => /jst|molex|jst_|ph_|xh_/.test(info.library), (b, info) => shroud(b, info, WHITE, info.through ? 7 : 4)],
  [info => /idc|box_?header/.test(info.library), (b, info) => shroud(b, info, PLASTIC, 9)],
  [info => /button|switch|sw_|tact/.test(info.library), button],
  [info => /fuse/.test(info.library) && info.through && two(info), fuse],
  [info => /to-?126|to-?220|to-?247|to-?218|to-?3p/.test(info.name), power],
  [info => /to-?92/.test(info.name), small],
  [info => /led/.test(info.library) && info.through, lamp],
  [info => /^(cp_eia|cp_tantalum)|tantalum/.test(info.name) && two(info), tantalum],
  [info => two(info) && (/cp_|elec|radial/.test(info.name) || (info.ref.startsWith('C') && info.through && info.round)), electrolytic],
  [info => two(info) && /c_disc/.test(info.name), disc],
  [isFilm, film],
  [info => two(info) && info.through && (/axial|do-?\d|_din/.test(info.library) || /^[RD]/.test(info.ref)), axial],
  [info => two(info) && info.through && info.ref.startsWith('C'), disc],
  [info => two(info) && !info.through && (/^d_|sod|sma|smb|smc|melf/.test(info.name) || info.ref.startsWith('D')) && !/led/.test(info.library + info.text), diode],
  [info => two(info) && !info.through && /^(l_|ind)/.test(info.name) && !/metric/.test(info.name), boxed([0.2, 0.21, 0.23, 0, 0.6], 0.5, [1.2, 6])],
  [info => two(info) && !info.through, chip],
  [info => info.through && (/dip|bridge/.test(info.name) || (info.ref.startsWith('U') && distinct(info.pads.map(pad => pad.x)) === 2)), dual],
  [info => info.through && /^(J|P|CN|H)\d/.test(info.ref), header],
  [info => !info.through && !/^(J|P|CN)\d/.test(info.ref), integrated],
  [info => /^(J|P|CN)\d/.test(info.ref), boxed(PLASTIC, 0.5, [2, 8])]
]
const FALLBACK = boxed([0.18, 0.19, 0.21, 0, 0.5], 0.6, [1.2, 9])

function tails(b, pads) {
  for (const pad of pads) {
    if (!pad.drill || pad.num === '') continue
    const [slotW, slotH] = pad.slot || [pad.drill, pad.drill]
    const under = -BOARD_THICKNESS
    b.block(pad.x, pad.y, under - 1.3, slotW * 0.72, slotH * 0.72, BOARD_THICKNESS + 1.32, TIN, Math.min(slotW, slotH) * 0.15)
    if (pad.slot) continue
    const wide = Math.min(pad.w, pad.h) * 0.46
    b.revolve([pad.x, pad.y, 0], [0, 0, 1], [[wide, under - 0.01], [wide * 0.72, under - 0.28], [pad.drill * 0.42, under - 0.85], [0, under - 0.9]], TIN, { segs: 14, soft: true })
  }
}

export const modelNames = design => (design.parts || []).map(part => modelFor(defOf(design, part), part.footprint, part.model)?.name).filter(Boolean)

const recipeOf = info => (RECIPES.find(([match]) => match(info)) || [null, FALLBACK])[1]

export const partShapes = design => (design.parts || []).map(part => {
  const def = defOf(design, part)
  const fit = def && modelFor(def, part.footprint, part.model)
  if (fit) return { part, shape: modelOf(fit.name) ? `model ${fit.name}` : `model ${fit.name} not found`, isPlain: !modelOf(fit.name) }
  const recipe = def ? recipeOf(describe(part, def)) : null
  return { part, shape: recipe ? recipe.name || 'plain box' : 'nothing', isPlain: recipe === FALLBACK }
})

export function buildParts(design, toBoard) {
  const vertices = []
  const labels = []
  const boxes = []
  ;(design.parts || []).forEach((part, index) => {
    const def = defOf(design, part)
    if (!def) return
    const side = part.side === 'B' ? -1 : 1
    const at = { ...part, x: 0, y: 0 }
    const axis = (x, y) => {
      const [ax, ay] = transform(at, x, y)
      return [ax, -ay]
    }
    const builder = createBuilder(vertices, { origin: toBoard([part.x, part.y]), ax: axis(1, 0), ay: axis(0, 1), side }, index)
    const first = vertices.length
    const info = describe(part, def)
    const fit = modelFor(def, part.footprint, part.model)
    const mesh = fit && modelOf(fit.name)
    if (mesh) pushModel(fitModel(builder, info.pads, fit.row), mesh)
    else {
      const recipe = recipeOf(info)
      const label = (frame, text, x, y, z, w, h, color = LASER) => {
        if (!text || w <= 0 || h <= 0) return
        const upright = h > w * 1.3
        const target = frame.turn(x, y, upright ? -Math.PI / 2 : 0)
        labels.push({ index, text, color, w: upright ? h : w, h: upright ? w : h, point: (px, py) => target.point(px, py, z) })
      }
      if (recipe) {
        recipe(builder, info, label)
        tails(builder, info.pads)
      }
    }
    if (vertices.length === first) return
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let i = first; i < vertices.length; i += VERTEX_SIZE) {
      for (let k = 0; k < 3; k++) {
        const value = vertices[i + k]
        if (value < min[k]) min[k] = value
        if (value > max[k]) max[k] = value
      }
    }
    boxes.push({ index, part, min, max, first, end: vertices.length })
  })
  return { vertices, labels, boxes }
}

export const partKey = part => part.id ?? part.ref

export function visibleParts({ vertices, labels, boxes }, hidden) {
  const shown = boxes.filter(box => !hidden.has(partKey(box.part)))
  if (shown.length === boxes.length) return { vertices, labels, boxes }
  const kept = new Float32Array(shown.reduce((sum, { first, end }) => sum + end - first, 0))
  let offset = 0
  for (const { first, end } of shown) {
    kept.set(vertices.slice(first, end), offset)
    offset += end - first
  }
  const indexes = new Set(shown.map(box => box.index))
  return { vertices: kept, labels: labels.filter(label => indexes.has(label.index)), boxes: shown }
}
