import { axisOf } from './pick.js'

const FACE_AT = { front: [0, 2], back: [0, 2], left: [1, 2], right: [1, 2], top: [0, 1], bottom: [0, 1] }
const TINY = 26
const TICK = 5

const plus = (a, b, scale = 1) => a.map((value, k) => value + b[k] * scale)
const show = value => String(Math.round(value * 100) / 100)

export function caseDims({ bounds: [x0, y0, x1, y1], height, split }, back, { canSize, isOpen }) {
  const gap = Math.max(6, Math.max(x1 - x0, y1 - y0, height) * 0.09)
  const [x, sx] = back[0] < 0 ? [x0, -1] : [x1, 1]
  const [y, sy] = back[1] < 0 ? [y0, -1] : [y1, 1]
  const flat = [
    { a: [x0, y, 0], b: [x1, y, 0], out: [0, sy * gap, 0], value: x1 - x0, name: 'Width', key: canSize ? 'width' : null },
    { a: [x, y0, 0], b: [x, y1, 0], out: [sx * gap, 0, 0], value: y1 - y0, name: 'Depth', key: canSize ? 'depth' : null }
  ]
  if (isOpen) return flat
  return [
    ...flat,
    { a: [x, -sy > 0 ? y1 : y0, 0], b: [x, -sy > 0 ? y1 : y0, height], out: [sx * gap, 0, 0], value: height, name: 'Height', key: 'height' },
    { a: [-sx > 0 ? x1 : x0, y, 0], b: [-sx > 0 ? x1 : x0, y, split], out: [-sx * gap, 0, 0], value: split, name: 'Split', key: 'split', soft: true }
  ]
}

export function itemDims({ entry, frame, sizeKey, hasDepth }, facts) {
  const { matrix, size: [w, h], low, high, on } = frame
  const [x, y, z] = [0, 1, 2].map(k => axisOf(matrix, k))
  const origin = matrix.slice(12, 15)
  const at = (u, v, t) => plus(plus(plus(origin, x, u), y, v), z, t)
  const top = entry.op === 'cut' && on ? 0 : high
  const gap = Math.max(3, Math.min(w, h) * 0.25)
  const isRound = sizeKey === 'd'
  const list = [{ a: at(-w / 2, -h / 2, top), b: at(w / 2, -h / 2, top), out: y.map(value => -value * gap), value: w, name: isRound ? 'Diameter' : 'Width', prefix: isRound ? '⌀ ' : '', key: isRound ? 'd' : sizeKey === 'size' ? 'w' : null }]
  if (!isRound) list.push({ a: at(w / 2, -h / 2, top), b: at(w / 2, h / 2, top), out: x.map(value => value * gap), value: h, name: 'Height', key: sizeKey === 'size' ? 'h' : null })
  const deep = entry.op === 'cut' && on ? entry.depth ?? 0 : high - Math.max(0, low)
  if (deep > 0) {
    const [from, to] = entry.op === 'cut' && on ? [-deep, 0] : [Math.max(0, low), high]
    list.push({ a: at(-w / 2, h / 2, from), b: at(-w / 2, h / 2, to), out: x.map(value => -value * gap), value: deep, name: 'Depth', key: hasDepth ? 'deep' : null })
  }
  if (!on || !facts) return list
  const [x0, y0, x1, y1] = facts.bounds
  const spans = [[x0, x1], [y0, y1], [0, facts.height]]
  for (const slot of FACE_AT[on]) {
    spans[slot].forEach((edge, end) => {
      const [a, b] = [[...origin], [...origin]]
      b[slot] = edge
      const value = Math.abs(edge - origin[slot])
      if (value > 0.05) list.push({ a, b, out: [0, 0, 0], value, name: 'To the edge', key: `edge${FACE_AT[on].indexOf(slot)}${end}`, soft: true })
    })
  }
  return list
}

export const partDims = ({ min, max }) => [
  { a: [min[0], min[1], min[2]], b: [max[0], min[1], min[2]], out: [0, -5, 0], value: max[0] - min[0], name: 'Width' },
  { a: [max[0], min[1], min[2]], b: [max[0], max[1], min[2]], out: [5, 0, 0], value: max[1] - min[1], name: 'Depth' },
  { a: [max[0], max[1], min[2]], b: [max[0], max[1], max[2]], out: [5, 0, 0], value: max[2] - min[2], name: 'Height' }
]

export function createDims(svg, host, { project, onEdit }) {
  let shown = []
  let editing = null

  const closeEdit = () => {
    const input = editing
    editing = null
    input?.remove()
  }

  const edit = (dim, at) => {
    closeEdit()
    const input = Object.assign(document.createElement('input'), { type: 'number', step: '0.1', className: 'cs-dim-input mono', value: show(dim.value) })
    input.setAttribute('aria-label', dim.name)
    input.style.transform = `translate(${at[0]}px, ${at[1]}px) translate(-50%, -50%)`
    const commit = () => {
      if (editing !== input) return
      const value = Number(input.value)
      const isNew = input.value !== '' && Number.isFinite(value) && value !== Number(show(dim.value))
      closeEdit()
      if (isNew) onEdit(dim, value)
    }
    input.addEventListener('blur', commit)
    input.addEventListener('keydown', event => {
      event.stopPropagation()
      if (event.key === 'Enter') commit()
      if (event.key === 'Escape') closeEdit()
    })
    editing = input
    host.append(input)
    input.focus()
    input.select()
  }

  host.addEventListener('click', event => {
    const label = event.target.closest('.cs-dim')
    const entry = label && shown[label.dataset.index]
    if (entry?.dim.key) edit(entry.dim, entry.at)
  })

  const draw = dims => {
    let lines = ''
    shown = []
    for (const dim of dims) {
      const [a, b, p, q] = [dim.a, dim.b, plus(dim.a, dim.out), plus(dim.b, dim.out)].map(project)
      if (!a || !b || !p || !q) continue
      const [dx, dy] = [q[0] - p[0], q[1] - p[1]]
      const size = Math.hypot(dx, dy)
      if (size < 3) continue
      const [nx, ny] = [-dy / size * TICK, dx / size * TICK]
      const path = [[a, p], [b, q]].filter(([from, to]) => Math.hypot(from[0] - to[0], from[1] - to[1]) > 1).map(([from, to]) => `M${from}L${to}`).join('')
      lines += `<path class="thin" d="${path || 'M0 0'}"/><path class="${dim.soft ? 'soft' : ''}" d="M${p}L${q}M${[p[0] - nx, p[1] - ny]}L${[p[0] + nx, p[1] + ny]}M${[q[0] - nx, q[1] - ny]}L${[q[0] + nx, q[1] + ny]}"/>`
      const along = dim.key?.startsWith('edge') ? 0.64 : 0.5
      const middle = [p[0] + dx * along, p[1] + dy * along]
      const at = size < TINY ? [q[0] + dx / size * 20, q[1] + dy / size * 16] : middle
      shown.push({ dim, at: at.map(Math.round) })
    }
    svg.innerHTML = lines
    const labels = [...host.querySelectorAll('.cs-dim')]
    while (labels.length < shown.length) {
      const label = Object.assign(document.createElement('button'), { type: 'button', className: 'cs-dim mono', tabIndex: -1 })
      host.append(label)
      labels.push(label)
    }
    labels.forEach((label, index) => {
      const entry = shown[index]
      label.hidden = !entry
      if (!entry) return
      const { dim, at } = entry
      const text = `${dim.prefix || ''}${show(dim.value)}`
      if (label.textContent !== text) label.textContent = text
      label.title = dim.key ? `${dim.name}, click to type` : dim.name
      label.disabled = !dim.key
      label.dataset.index = index
      label.classList.toggle('soft', Boolean(dim.soft))
      label.style.transform = `translate(${at[0]}px, ${at[1]}px) translate(-50%, -50%)`
    })
  }
  return { draw, closeEdit }
}
