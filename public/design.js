import { icon } from './icons.js'
import { $, $$, esc, api, run, toast, loading, empty, debounce, modal, closeLayer } from './core.js'
import { pages, top, state, on } from './shared.js'
import { browseFolder } from './clone.js'
import { openNewRun, openRunDrawer } from './runs.js'
import { allRuns } from './live.js'
import { GRID, LAYERS, round, snap, transform, addPart, pinsOf, defOf, newId, nextRef, removeItems, boardState, schematicNets, segmentDistance } from './circuit/core.js'

const POLL_MS = 1500
const HISTORY = 100
const SPLIT_KEY = 'design-split-dir'
const splitDir = () => {
  const saved = localStorage.getItem(SPLIT_KEY)
  if (saved === 'rows' || saved === 'cols') return saved
  return innerWidth <= 1100 ? 'rows' : 'cols'
}
const GRIDS = { sch: [1.27, 2.54], pcb: [0.25, 0.5, 1, 1.27, 2.54] }
const TRACK_WIDTHS = [0.2, 0.25, 0.4, 0.6, 1]
const TOOLS = {
  sch: [['select', 'target', 'Select (V)'], ['part', 'plus', 'Add part (A)'], ['wire', 'branch', 'Wire (W)'], ['label', 'bookmark', 'Net label (L)'], ['text', 'pencil', 'Text note (N)'], ['measure', 'hud', 'Measure (D)']],
  pcb: [['select', 'target', 'Select (V)'], ['part', 'plus', 'Add footprint (A)'], ['track', 'branch', 'Track (T)'], ['via', 'coins', 'Via (X)'], ['text', 'pencil', 'Silkscreen text (N)'], ['measure', 'hud', 'Measure (D)']]
}
const KEYS = { v: 'select', a: 'part', w: 'wire', l: 'label', t: 'track', x: 'via', n: 'text', d: 'measure' }

let views = []
let active = null
let shared = []
let activeNet = ''
let poll = null
let uidSeq = 0

function setActiveNet(name) {
  activeNet = activeNet === name ? '' : (name || '')
  for (const v of views) v.render()
}

function closeCtx() {
  document.querySelectorAll('.cv-ctx').forEach(el => el.remove())
}

function showCtx(x, y, items) {
  closeCtx()
  const menu = document.createElement('div')
  menu.className = 'ctx-menu cv-ctx'
  menu.innerHTML = items.map(it => it === '-' ? '<div class="ctx-sep"></div>' : `<button type="button" class="ctx-item ${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span></button>`).join('')
  document.body.appendChild(menu)
  const rect = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(8, Math.min(x, innerWidth - rect.width - 8))}px`
  menu.style.top = `${Math.max(8, Math.min(y, innerHeight - rect.height - 8))}px`
  const btns = [...menu.querySelectorAll('.ctx-item')]
  let idx = 0
  for (const it of items) {
    if (it === '-') continue
    const fn = it.fn
    btns[idx++].onclick = () => { closeCtx(); fn() }
  }
  const dismiss = ev => {
    if (ev.type === 'keydown' && ev.key !== 'Escape') return
    if (ev.type === 'pointerdown' && ev.target.closest('.cv-ctx')) return
    closeCtx()
    removeEventListener('pointerdown', dismiss, true)
    removeEventListener('keydown', dismiss, true)
  }
  addEventListener('pointerdown', dismiss, true)
  addEventListener('keydown', dismiss, true)
}

function routeBend(from, to, kind, flip, free) {
  if (!from || free || from[0] === to[0] || from[1] === to[1]) return [to]
  if (kind === 'sch') return [flip ? [from[0], to[1]] : [to[0], from[1]], to]
  const dx = to[0] - from[0]
  const dy = to[1] - from[1]
  const d = Math.min(Math.abs(dx), Math.abs(dy))
  const sx = Math.sign(dx)
  const sy = Math.sign(dy)
  const mid = flip ? [round(to[0] - sx * d), round(to[1] - sy * d)] : [round(from[0] + sx * d), round(from[1] + sy * d)]
  return [mid, to]
}

function appendPoints(base, extra) {
  const out = [...base]
  for (const pt of extra) {
    const prev = out.at(-1)
    if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) out.push(pt)
  }
  return out
}

function junctionsOf(wires) {
  const counts = new Map()
  const key = ([x, y]) => `${round(x)},${round(y)}`
  const bump = pt => {
    const k = key(pt)
    const entry = counts.get(k) || { pt, n: 0 }
    entry.n++
    counts.set(k, entry)
  }
  const segs = wires.flatMap(w => w.points.slice(1).map((p, i) => [w.points[i], p]))
  for (const w of wires) {
    if (!w.points.length) continue
    bump(w.points[0])
    if (w.points.length > 1) bump(w.points.at(-1))
    for (let i = 1; i < w.points.length - 1; i++) {
      bump(w.points[i])
      bump(w.points[i])
    }
  }
  for (const { pt } of counts.values()) {
    for (const [a, b] of segs) {
      if ((Math.hypot(pt[0] - a[0], pt[1] - a[1]) < 0.02) || (Math.hypot(pt[0] - b[0], pt[1] - b[1]) < 0.02)) continue
      if (segmentDistance(pt, a, b) < 0.02) bump(pt), bump(pt)
    }
  }
  return [...counts.values()].filter(e => e.n >= 3).map(e => e.pt)
}

const query = (project, file, extra = '') => `/api/circuit/design?project=${encodeURIComponent(project)}&file=${encodeURIComponent(file)}${extra}`
const pathData = points => points.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ')

function arcData([start, middle, end]) {
  const [ax, ay] = start
  const [bx, by] = middle
  const [cx, cy] = end
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-6) return pathData([start, middle, end])
  const sq = (x, y) => x * x + y * y
  const ux = (sq(ax, ay) * (by - cy) + sq(bx, by) * (cy - ay) + sq(cx, cy) * (ay - by)) / d
  const uy = (sq(ax, ay) * (cx - bx) + sq(bx, by) * (ax - cx) + sq(cx, cy) * (bx - ax)) / d
  const radius = Math.hypot(ax - ux, ay - uy)
  const sweep = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0 ? 1 : 0
  const large = ((ax - ux) * (cy - uy) - (ay - uy) * (cx - ux) > 0 ? 0 : 1) === sweep ? 1 : 0
  return `M${ax} ${ay} A${radius} ${radius} 0 ${large} ${sweep} ${cx} ${cy}`
}

function shapeSvg(part, shape) {
  const move = point => transform(part, ...point)
  if (shape.t === 'line') return `<path d="${pathData(shape.pts.map(move))}"/>`
  if (shape.t === 'arc') return `<path d="${arcData(shape.pts.map(move))}"/>`
  if (shape.t === 'circle') {
    const [x, y] = move([shape.x, shape.y])
    return `<circle cx="${x}" cy="${y}" r="${shape.r}"/>`
  }
  const corners = [[shape.x, shape.y], [shape.x + shape.w, shape.y], [shape.x + shape.w, shape.y + shape.h], [shape.x, shape.y + shape.h]].map(move)
  return `<path d="${pathData(corners)}Z"/>`
}

const textSvg = (x, y, text, size, cls = 'cv-text') => `<text class="${cls}" x="${round(x)}" y="${round(y)}" font-size="${round(size)}">${esc(text)}</text>`

const fitFont = (text, maxW, maxH, minS = 0.08, maxS = 0.65) => {
  const len = Math.max(1, String(text ?? '').length)
  const byW = (maxW * 0.88) / (len * 0.62)
  const byH = maxH * 0.82
  return round(Math.max(minS, Math.min(maxS, byW, byH)))
}

function primaryPads(pads) {
  const best = new Map()
  for (const pad of pads) {
    const area = (pad.w || 0) * (pad.h || 0)
    const prev = best.get(pad.num)
    if (!prev || area > prev.area || (area === prev.area && !pad.drill && prev.pad.drill)) best.set(pad.num, { pad, area })
  }
  return new Set([...best.values()].map(item => item.pad))
}

function padSize(part, pad) {
  const turned = (part.rot || 0) % 180 === 90
  return [turned ? pad.h : pad.w, turned ? pad.w : pad.h]
}

function padShapeSvg(part, pad) {
  const [w, h] = padSize(part, pad)
  const cls = `cv-pad ${pad.drill ? 'thru' : part.side === 'B' ? 'back' : ''}`
  const radius = pad.shape === 'rect' ? 0 : Math.min(w, h) / 2
  const rect = `<rect class="${cls}" x="${round(pad.x - w / 2)}" y="${round(pad.y - h / 2)}" width="${round(w)}" height="${round(h)}" rx="${round(radius)}"/>`
  const drill = pad.drill ? `<circle class="cv-drill" cx="${round(pad.x)}" cy="${round(pad.y)}" r="${round(pad.drill / 2)}"/>` : ''
  return `${rect}${drill}`
}

function padLabelSvg(part, pad, { net = '', activeNet = '' } = {}) {
  const [w, h] = padSize(part, pad)
  if (net) {
    const numSize = fitFont(pad.num, w, h * 0.46, 0.07, 0.52)
    const netSize = fitFont(net, w, h * 0.44, 0.06, 0.42)
    const gap = Math.min(h * 0.22, (numSize + netSize) * 0.62)
    const netCls = `cv-padnet ${net === activeNet ? 'net-hl' : ''}`
    return `${textSvg(pad.x, pad.y - gap, pad.num, numSize, 'cv-num')}${textSvg(pad.x, pad.y + gap, net, netSize, netCls)}`
  }
  const numSize = fitFont(pad.num, w, h * 0.78, 0.08, 0.65)
  return textSvg(pad.x, pad.y, pad.num, numSize, 'cv-num')
}

function shapeBounds(part, shapes, xs, ys) {
  const move = point => transform(part, ...point)
  for (const s of shapes || []) {
    if (s.pts) for (const pt of s.pts) { const [x, y] = move(pt); xs.push(x); ys.push(y) }
    else if (s.t === 'circle') { const [x, y] = move([s.x, s.y]); xs.push(x - s.r, x + s.r); ys.push(y - s.r, y + s.r) }
    else if (s.t === 'rect') {
      for (const pt of [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]]) {
        const [x, y] = move(pt); xs.push(x); ys.push(y)
      }
    }
  }
}

function schPinLabel(part, pins, pin) {
  const xs = pins.map(p => p.x), ys = pins.map(p => p.y)
  const halfW = Math.max(2, (Math.max(...xs) - Math.min(...xs)) / 2)
  const halfH = Math.max(2, (Math.max(...ys) - Math.min(...ys)) / 2)
  const dx = pin.x - part.x, dy = pin.y - part.y
  const side = Math.abs(dx) / halfW >= Math.abs(dy) / halfH ? (dx <= 0 ? 'l' : 'r') : (dy <= 0 ? 't' : 'b')
  const peers = pins.filter(p => p !== pin && (side === 'l' || side === 'r' ? Math.abs(p.x - pin.x) < 0.5 : Math.abs(p.y - pin.y) < 0.5))
  const minPitch = peers.reduce((m, p) => Math.min(m, side === 'l' || side === 'r' ? Math.abs(p.y - pin.y) : Math.abs(p.x - pin.x)), 5.08)
  const inset = Math.min(2.9, Math.max(1.1, (side === 'l' || side === 'r' ? halfW : halfH) * 0.28))
  let out = ''
  if (pin.name) {
    if (side === 'l' || side === 'r') {
      const maxW = Math.max(2.2, halfW * 0.78)
      const size = fitFont(pin.name, maxW, Math.max(1.1, minPitch * 0.78), 0.55, 1.05)
      out += textSvg(pin.x + (side === 'l' ? inset : -inset), pin.y, pin.name, size, `cv-pname ${side === 'l' ? 'ta-start' : 'ta-end'}`)
    } else {
      const size = fitFont(pin.name, Math.max(1.8, minPitch * 0.9), 1.4, 0.5, 1.0)
      out += textSvg(pin.x, pin.y + (side === 't' ? inset : -inset), pin.name, size, 'cv-pname')
    }
  }
  if (pins.length > 2 && pin.num) {
    const nSize = round(Math.max(0.5, Math.min(0.75, minPitch * 0.28)))
    const nx = side === 'l' ? pin.x + 1.15 : side === 'r' ? pin.x - 1.15 : pin.x + 0.6
    const ny = side === 'l' || side === 'r' ? pin.y + Math.min(0.75, minPitch * 0.28) : pin.y + (side === 't' ? 1.1 : -1.1)
    out += textSvg(nx, ny, pin.num, nSize, 'cv-pnum')
  }
  return out
}

const partCache = new Map()
async function loadPartDef(id, kind) {
  const key = `${kind}:${id}`
  if (partCache.has(key)) return partCache.get(key)
  const def = await api(`/api/circuit/part?kind=${kind}&id=${encodeURIComponent(id)}`).catch(() => null)
  if (def) partCache.set(key, def)
  return def
}

function previewSvg(def, kind) {
  if (!def) return ''
  const origin = { x: 0, y: 0, rot: 0 }
  const shapes = (def.draw || []).map(shape => shapeSvg(origin, shape))
  const items = def.pins || def.pads || []
  const xs = [], ys = []
  const push = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y) } }
  for (const s of def.draw || []) {
    if (s.pts) for (const [x, y] of s.pts) push(x, y)
    else if (s.t === 'circle') { push(s.x - s.r, s.y - s.r); push(s.x + s.r, s.y + s.r) }
    else if (s.t === 'rect') { push(s.x, s.y); push(s.x + s.w, s.y + s.h) }
  }
  const mainPads = kind === 'pcb' ? primaryPads(items) : null
  const pinsSvg = items.map(p => {
    push(p.x - (p.w || 0) / 2, p.y - (p.h || 0) / 2)
    push(p.x + (p.w || 0) / 2, p.y + (p.h || 0) / 2)
    if (kind === 'pcb') return padShapeSvg(origin, p)
    const showName = items.length <= 24 && p.name && p.name !== p.num
    const lbl = showName ? schPinLabel(origin, items, p) : ''
    return `<circle class="cv-pin" cx="${p.x}" cy="${p.y}" r="0.35"/>${lbl}`
  })
  if (kind === 'pcb') for (const p of mainPads) pinsSvg.push(padLabelSvg(origin, p))
  if (!xs.length) { xs.push(-5, 5); ys.push(-5, 5) }
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const w = Math.max(maxX - minX, 4), h = Math.max(maxY - minY, 4)
  const pad = Math.max(w, h) * 0.16 + 1.2
  return `<svg class="cv-svg cv-prev-svg ${kind}" viewBox="${round(minX - pad)} ${round(minY - pad)} ${round(w + pad * 2)} ${round(h + pad * 2)}"><g class="cv-part">${shapes.join('')}${pinsSvg.join('')}</g></svg>`
}

function createView(host, project, file) {
  const kind = file.endsWith('.ahsch') ? 'sch' : 'pcb'
  const uid = ++uidSeq
  const view = {
    kind, file, design: null, stamp: '', tool: 'select', selected: new Set(),
    layer: 'F.Cu', trackWidth: 0.25, grid: GRID[kind], showRats: true,
    flipBend: false, freeAngle: false, snapPin: null, hoverInfo: '',
    draft: null, pending: null, marquee: null, ruler: null, cursor: [0, 0], box: null,
    undo: [], redo: [], issues: [], dirty: false, saving: false
  }

  host.innerHTML = `<div class="cv-pane">
    <div class="cv-bar">
      <span class="chip on">${kind === 'sch' ? 'SCH' : 'PCB'}</span>
      ${TOOLS[kind].map(([id, ic, title]) => `<button class="btn sm icon" data-tool="${id}" title="${title}">${icon(ic)}</button>`).join('')}
      ${kind === 'pcb' ? `<button class="btn sm" data-do="layer" title="Layer (F)"></button><button class="btn sm mono" data-do="width" title="Track width"></button><button class="btn sm icon" data-do="flip" title="Flip side (B)">${icon('swap')}</button><button class="btn sm" data-do="pour" title="Copper pour zone">Pour</button><button class="btn sm icon" data-do="rats" title="Toggle ratsnest">${icon('eye')}</button><button class="btn sm icon" data-do="outline" title="Board size">${icon('square')}</button>` : `<button class="btn sm icon" data-do="mirror" title="Mirror (M)">${icon('swap')}</button>`}
      <span class="cv-sep"></span>
      <button class="btn sm icon" data-do="rotate" title="Rotate (R)">${icon('refresh')}</button>
      <button class="btn sm icon" data-do="dup" title="Duplicate (⌘D)">${icon('copy')}</button>
      <button class="btn sm icon" data-do="mark" title="Highlight (H)">${icon('flame')}</button>
      <button class="btn sm icon" data-do="delete" title="Delete">${icon('trash')}</button>
      <button class="btn sm icon" data-do="undo" title="Undo (⌘Z)">${icon('restore')}</button>
      <button class="btn sm icon" data-do="redo" title="Redo (⌘⇧Z)" style="transform:scaleX(-1)">${icon('restore')}</button>
      <button class="btn sm icon" data-do="fit" title="Fit (0)">${icon('expand')}</button>
      <button class="btn sm mono" data-do="grid" title="Grid size"></button>
      <button class="btn sm" data-do="nets" title="Inspect & highlight nets">Nets</button>
      <button class="btn sm" data-do="bom" title="Bill of Materials">BOM</button>
      <span style="flex:1"></span>
      ${kind === 'sch' ? `<button class="btn sm" data-do="sync" title="Update PCB">${icon('swap')}PCB</button>` : ''}
      <button class="btn sm icon" data-do="export" title="Export">${icon('upload')}</button>
    </div>
    <svg class="cv-svg ${kind}" tabindex="0"></svg>
    <div class="cv-foot"><div class="chips" data-status></div><span style="flex:1"></span><span class="mono small muted cv-coords" data-coords></span></div>
  </div>`
  const svg = $('svg.cv-svg', host)
  const coordsEl = $('[data-coords]', host)

  const at = event => {
    const matrix = svg.getScreenCTM().inverse()
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix)
    return [point.x, point.y]
  }
  const snapped = point => point.map(value => snap(value, view.grid))

  const updateCoords = () => {
    if (!coordsEl) return
    const [x, y] = view.cursor
    const parts = [`${x.toFixed(2)}, ${y.toFixed(2)} mm`]
    if (view.hoverInfo) parts.unshift(view.hoverInfo)
    if (view.draft) parts.push('Space: flip bend')
    coordsEl.textContent = parts.join(' · ')
  }

  const panTo = (x, y) => {
    if (!view.box) return
    view.box = [x - view.box[2] / 2, y - view.box[3] / 2, view.box[2], view.box[3]]
    applyBox()
  }

  const fit = () => {
    const d = view.design
    const points = [...d.parts.flatMap(part => [[part.x - 8, part.y - 8], [part.x + 8, part.y + 8]]), ...(d.labels || []).map(label => [label.x, label.y]), ...(d.wires || []).flatMap(wire => wire.points), ...(d.outline ? [[d.outline.x - 4, d.outline.y - 4], [d.outline.x + d.outline.w + 4, d.outline.y + d.outline.h + 4]] : [])]
    const xs = points.length ? points.map(point => point[0]) : [0, 100]
    const ys = points.length ? points.map(point => point[1]) : [0, 70]
    view.box = [Math.min(...xs), Math.min(...ys), Math.max(Math.max(...xs) - Math.min(...xs), 40), Math.max(Math.max(...ys) - Math.min(...ys), 30)]
    applyBox()
  }
  const applyBox = () => svg.setAttribute('viewBox', view.box.join(' '))

  const marked = item => view.design.highlights.some(mark => mark.targets.includes(item.id) || mark.targets.includes(item.ref))
  const classes = (item, base) => `${base} ${view.selected.has(item.id) || (item.ref && shared.includes(item.ref)) ? 'sel' : ''} ${marked(item) ? 'mark' : ''}`

  function render() {
    const d = view.design
    if (!d) return
    const g = view.grid
    const dotR = kind === 'sch' ? 0.12 : Math.max(0.04, g * 0.08)
    const out = [`<defs><pattern id="cvg-${uid}" width="${g}" height="${g}" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="${dotR}" class="cv-dot"/></pattern></defs><rect class="cv-grid" x="-5000" y="-5000" width="10000" height="10000" fill="url(#cvg-${uid})"/>`]
    const bstate = kind === 'pcb' ? boardState(d) : null
    const snets = kind === 'sch' ? schematicNets(d) : null
    const connectedPins = snets ? new Set(Object.values(snets).flat()) : null
    const wireSegs = kind === 'sch' ? (d.wires || []).flatMap(w => w.points.slice(1).map((p, i) => [w.points[i], p])) : []
    const activePins = activeNet && snets ? new Set(snets[activeNet] || []) : null
    const activeRoots = activeNet && bstate ? new Set(bstate.pads.filter(p => p.net === activeNet).map(p => bstate.groups.find(`pad:${p.key}`))) : null
    const activeWireIds = new Set()
    if (activeNet && kind === 'sch') {
      const seeds = [
        ...d.parts.flatMap(p => pinsOf(d, p).filter(pin => activePins.has(pin.key)).map(pin => [pin.x, pin.y])),
        ...(d.labels || []).filter(l => l.name === activeNet).map(l => [l.x, l.y])
      ]
      let changed = true
      while (changed) {
        changed = false
        for (const w of d.wires || []) {
          if (activeWireIds.has(w.id)) continue
          const segs = w.points.slice(1).map((p, i) => [w.points[i], p])
          if (seeds.some(pt => segs.some(([a, b]) => segmentDistance(pt, a, b) < 0.05))) {
            activeWireIds.add(w.id)
            seeds.push(...w.points)
            changed = true
          }
        }
      }
    }
    if (kind === 'pcb') {
      if (d.pour?.layer) {
        const inset = 0.6
        const pdim = d.pour.layer !== view.layer ? 'dim' : ''
        out.push(`<rect class="cv-pour ${d.pour.layer === 'B.Cu' ? 'back' : ''} ${pdim}" x="${d.outline.x + inset}" y="${d.outline.y + inset}" width="${Math.max(0, d.outline.w - inset * 2)}" height="${Math.max(0, d.outline.h - inset * 2)}"/>`)
      }
      out.push(`<rect class="cv-outline" x="${d.outline.x}" y="${d.outline.y}" width="${d.outline.w}" height="${d.outline.h}"/>`)
      out.push(textSvg(d.outline.x + d.outline.w / 2, d.outline.y - 1.2, `${d.outline.w} × ${d.outline.h} mm${d.pour?.layer ? ` · Pour ${d.pour.layer} (${d.pour.net || 'GND'})` : ''}`, 1.2, 'cv-dim'))
    }
    const track = item => {
      const dim = item.layer !== view.layer ? 'dim' : ''
      const nh = activeNet && (item.net === activeNet || activeRoots?.has(bstate.groups.find(item.id))) ? 'net-hl' : ''
      return `<path data-id="${item.id}" class="${classes(item, `cv-track ${item.layer === 'B.Cu' ? 'back' : ''} ${dim} ${nh}`)}" stroke-width="${item.width}" d="${pathData(item.points)}"/>`
    }
    for (const item of [...(d.tracks || [])].sort((a, b) => (a.layer === view.layer) - (b.layer === view.layer))) out.push(track(item))
    for (const wire of d.wires || []) out.push(`<path data-id="${wire.id}" class="${classes(wire, `cv-wire ${activeWireIds.has(wire.id) ? 'net-hl' : ''}`)}" d="${pathData(wire.points)}"/>`)
    if (kind === 'sch') for (const [jx, jy] of junctionsOf(d.wires || [])) out.push(`<circle class="cv-junc" cx="${jx}" cy="${jy}" r="0.48"/>`)
    const padNets = bstate ? new Map(bstate.pads.map(p => [p.key, p.net])) : null
    for (const part of d.parts) {
      const def = defOf(d, part)
      const body = [...(def?.draw || []).map(shape => shapeSvg(part, shape))]
      const pins = pinsOf(d, part)
      const mainPads = kind === 'pcb' ? primaryPads(pins) : null
      const showPinNames = kind === 'sch' && (pins.length > 2 || pins.some(pin => pin.name && pin.name !== pin.num))
      body.push(...pins.map(pin => {
        if (kind === 'pcb') return padShapeSvg(part, pin)
        const label = showPinNames ? schPinLabel(part, pins, pin) : ''
        const isConn = connectedPins?.has(pin.key) || wireSegs.some(([a, b]) => segmentDistance([pin.x, pin.y], a, b) < 0.05) || (d.labels || []).some(l => Math.hypot(l.x - pin.x, l.y - pin.y) < 0.05)
        const hl = activePins?.has(pin.key)
        const dot = !isConn || hl ? `<circle class="cv-pin ${hl ? 'net-hl' : ''}" cx="${pin.x}" cy="${pin.y}" r="${hl ? 0.55 : 0.35}"/>` : ''
        return `${dot}${label}`
      }))
      if (kind === 'pcb') for (const pin of mainPads) body.push(padLabelSvg(part, pin, { net: padNets?.get(pin.key) || '', activeNet }))
      const xs = [part.x - 1, part.x + 1]
      const ys = [part.y - 1, part.y + 1]
      shapeBounds(part, def?.draw, xs, ys)
      for (const pin of pins) {
        const [pw, ph] = kind === 'pcb' ? padSize(part, pin) : [0, 0]
        xs.push(pin.x - pw / 2, pin.x + pw / 2)
        ys.push(pin.y - ph / 2, pin.y + ph / 2)
      }
      const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
      const hit = `<rect class="cv-hit" x="${round(minX)}" y="${round(minY)}" width="${round(maxX - minX)}" height="${round(maxY - minY)}"/>`
      const span = Math.max(maxX - minX, maxY - minY)
      const size = kind === 'sch' ? round(Math.max(1.2, Math.min(1.75, span * 0.12))) : round(Math.max(0.55, Math.min(1.1, span * 0.22)))
      const refOff = part.refPos || [0, round(minY - part.y - size * 0.65)]
      const valOff = part.valPos || [0, round(maxY - part.y + size * 1.45)]
      const refEl = `<text class="cv-text cv-plabel" data-part="${part.id}" data-label="ref" data-ox="${refOff[0]}" data-oy="${refOff[1]}" x="${round(part.x + refOff[0])}" y="${round(part.y + refOff[1])}" font-size="${size}">${esc(part.ref)}</text>`
      const valEl = kind === 'sch' && part.value ? `<text class="cv-value cv-plabel" data-part="${part.id}" data-label="val" data-ox="${valOff[0]}" data-oy="${valOff[1]}" x="${round(part.x + valOff[0])}" y="${round(part.y + valOff[1])}" font-size="${size}">${esc(part.value)}</text>` : ''
      const sideDim = kind === 'pcb' && !pins.some(p => p.drill) && ((part.side === 'B') !== (view.layer === 'B.Cu')) ? 'dim' : ''
      out.push(`<g data-id="${part.id}" class="${classes(part, `cv-part ${part.side === 'B' ? 'back' : ''} ${sideDim}`)}">${hit}${body.join('')}${refEl}${valEl}${def ? '' : textSvg(part.x, part.y, '?', 3)}</g>`)
      if (kind === 'pcb' && activeNet) for (const pin of mainPads) {
        if (padNets?.get(pin.key) === activeNet) {
          const [pw, ph] = padSize(part, pin)
          out.push(`<circle class="cv-netring" cx="${round(pin.x)}" cy="${round(pin.y)}" r="${round(Math.max(pw, ph) * 0.65)}"/>`)
        }
      }
    }
    for (const label of d.labels || []) out.push(`<g data-id="${label.id}" class="${classes(label, `cv-label ${activeNet && label.name === activeNet ? 'net-hl' : ''}`)}"><circle cx="${label.x}" cy="${label.y}" r="0.5"/>${textSvg(label.x, label.y - 0.7, label.name, 1.4, 'cv-net')}</g>`)
    for (const note of d.texts || []) out.push(`<text data-id="${note.id}" class="${classes(note, 'cv-note')}" x="${note.x}" y="${note.y}" font-size="${note.size || (kind === 'sch' ? 1.8 : 1.2)}">${esc(note.text)}</text>`)
    for (const via of d.vias || []) out.push(`<g data-id="${via.id}" class="${classes(via, 'cv-via')}"><circle cx="${via.x}" cy="${via.y}" r="${via.size / 2}"/><circle class="cv-drill" cx="${via.x}" cy="${via.y}" r="${via.drill / 2}"/></g>`)
    if (kind === 'pcb' && view.showRats) for (const line of bstate.ratsnest) out.push(`<path class="cv-rats ${activeNet && line.net === activeNet ? 'net-hl' : ''}" d="${pathData([[line.from.x, line.from.y], [line.to.x, line.to.y]])}"/>`)
    if (view.draft) {
      const preview = appendPoints(view.draft, routeBend(view.draft.at(-1), view.cursor, kind, view.flipBend, view.freeAngle))
      out.push(`<path class="cv-draft" stroke-width="${kind === 'pcb' ? view.trackWidth : 0.25}" d="${pathData(preview)}"/>`)
    }
    if (view.ruler) {
      const [[ax, ay], [bx, by]] = view.ruler
      const dist = Math.hypot(bx - ax, by - ay)
      const dx = Math.abs(bx - ax)
      const dy = Math.abs(by - ay)
      const txt = kind === 'pcb' ? `${dist.toFixed(2)}mm (${Math.round(dist / 0.0254)}mil) Δ${dx.toFixed(2)},${dy.toFixed(2)}` : `${dist.toFixed(2)}mm Δ${dx.toFixed(2)},${dy.toFixed(2)}`
      out.push(`<g class="cv-ruler"><path d="M${ax} ${ay} L${bx} ${by}"/><circle cx="${ax}" cy="${ay}" r="${kind === 'sch' ? 0.4 : 0.3}"/><circle cx="${bx}" cy="${by}" r="${kind === 'sch' ? 0.4 : 0.3}"/>${textSvg((ax + bx) / 2, (ay + by) / 2 - (kind === 'sch' ? 1.2 : 0.9), txt, kind === 'sch' ? 1.5 : 1.05, 'cv-rtext')}</g>`)
    }
    if (view.snapPin && (view.tool === 'wire' || view.tool === 'track' || view.tool === 'label' || view.tool === 'measure')) {
      out.push(`<circle class="cv-snap" cx="${view.snapPin.x}" cy="${view.snapPin.y}" r="${kind === 'sch' ? 0.9 : 0.7}"/>`)
    }
    if (view.pending) {
      const ghost = { x: view.cursor[0], y: view.cursor[1], rot: view.pending.rot, mirror: view.pending.mirror }
      const { def } = view.pending
      out.push(`<g class="cv-part ghost">${def.draw.map(shape => shapeSvg(ghost, shape)).join('')}${(def.pads || def.pins).map(pin => {
        const [x, y] = transform(ghost, pin.x, pin.y)
        return `<circle class="cv-pin" cx="${x}" cy="${y}" r="0.4"/>`
      }).join('')}</g>`)
    }
    if (view.marquee) {
      const [[x1, y1], [x2, y2]] = view.marquee
      out.push(`<rect class="cv-marquee" x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"/>`)
    }
    svg.innerHTML = out.join('')
    $$('[data-tool]', host).forEach(button => button.classList.toggle('primary', button.dataset.tool === view.tool))
    const layerButton = $('[data-do="layer"]', host)
    if (layerButton) {
      layerButton.textContent = view.layer
      layerButton.classList.toggle('back', view.layer === 'B.Cu')
    }
    const widthButton = $('[data-do="width"]', host)
    if (widthButton) widthButton.textContent = `${view.trackWidth}mm`
    const pourButton = $('[data-do="pour"]', host)
    if (pourButton) {
      pourButton.textContent = d.pour?.layer ? `Pour ${d.pour.layer[0]}` : 'Pour'
      pourButton.classList.toggle('primary', Boolean(d.pour?.layer))
    }
    const ratsButton = $('[data-do="rats"]', host)
    if (ratsButton) ratsButton.classList.toggle('primary', view.showRats)
    const gridButton = $('[data-do="grid"]', host)
    if (gridButton) gridButton.textContent = `${view.grid}mm`
    status(bstate)
    updateCoords()
  }

  function status(bstate) {
    const errors = view.issues.filter(issue => issue.level === 'error').length
    const picked = [...view.selected].map(id => view.design.parts.find(part => part.id === id)).filter(Boolean)
    const chips = [
      `<span class="chip ${errors ? 'bad' : view.issues.length ? 'warn' : 'ok'}" data-do="issues" style="cursor:pointer" title="Design checks">${icon(view.issues.length ? 'alert' : 'check')}${view.issues.length}</span>`,
      ...(kind === 'pcb' && bstate ? [`<span class="chip ${bstate.ratsnest.length ? 'warn' : 'ok'}" data-do="rats" style="cursor:pointer" title="Unrouted connections">${bstate.ratsnest.length ? `${bstate.ratsnest.length} unrouted` : 'Routed'}</span>`] : []),
      ...(activeNet ? [`<span class="chip on" data-clearnet style="cursor:pointer" title="Clear net highlight">Net: ${esc(activeNet)}${icon('x')}</span>`] : []),
      ...view.design.highlights.map(mark => `<span class="chip on" data-unmark="${mark.id}" style="cursor:pointer" title="Remove">${icon('flame')}${esc(mark.targets.join(' '))}${mark.note ? ` · ${esc(mark.note)}` : ''}${icon('x')}</span>`),
      ...(picked.length === 1 ? [`<span class="chip" data-do="edit" style="cursor:pointer">${icon('pencil')}${esc(picked[0].ref)} · ${esc(picked[0].value || picked[0].footprint)}</span>`] : picked.length > 1 ? [`<span class="chip">${picked.length} selected</span>`] : [])
    ]
    $('[data-status]', host).innerHTML = chips.join('')
  }

  const save = debounce(async () => {
    if (view.saving) return save()
    view.saving = true
    const sent = JSON.stringify(view.design)
    try {
      const saved = await api('/api/circuit/design', { method: 'PUT', body: { project, file, design: JSON.parse(sent), stamp: view.stamp } })
      view.stamp = saved.stamp
      view.issues = saved.issues
      view.dirty = JSON.stringify(view.design) !== sent
      if (view.dirty) save()
    } catch (error) {
      view.dirty = false
      view.stamp = ''
      toast(error.message === 'Changed on disk' ? 'Agent changed the file, reloaded' : error.message, 'bad')
      await load()
    }
    view.saving = false
    render()
  }, 500)

  const change = mutate => {
    view.undo.push(JSON.stringify(view.design))
    if (view.undo.length > HISTORY) view.undo.shift()
    view.redo = []
    mutate(view.design)
    view.dirty = true
    render()
    save()
  }

  const step = (from, to) => {
    if (!from.length) return
    to.push(JSON.stringify(view.design))
    view.design = JSON.parse(from.pop())
    view.dirty = true
    render()
    save()
  }

  async function load() {
    if (view.dirty || (view.design && drag)) return
    const data = await api(query(project, file, view.stamp ? `&stamp=${view.stamp}` : '')).catch(error => ({ error: error.message }))
    if (data.error) return ($('[data-status]', host).innerHTML = `<span class="chip bad">${esc(data.error)}</span>`)
    if (!data.design || view.dirty || drag) return
    const first = !view.design
    view.design = data.design
    view.stamp = data.stamp
    view.issues = data.issues
    if (first) fit()
    render()
  }

  const select = ids => {
    view.selected = new Set(ids)
    shared = view.design.parts.filter(part => view.selected.has(part.id)).map(part => part.ref)
    for (const other of views) if (other !== view) {
      other.selected.clear()
      other.render()
    }
    render()
  }

  const finishDraft = () => {
    const points = view.draft
    view.draft = null
    if (!points || points.length < 2) return render()
    change(design => {
      if (kind === 'sch') design.wires.push({ id: newId(design, 'w'), points })
      else {
        const pads = boardState(design).pads
        const hitNet = [points[0], points.at(-1)].map(([x, y]) => pads.find(p => Math.hypot(p.x - x, p.y - y) < 0.6 && p.net)?.net).find(Boolean) || ''
        design.tracks.push({ id: newId(design, 't'), net: hitNet, layer: view.layer, width: view.trackWidth, points })
      }
    })
  }

  const draw = point => {
    const last = view.draft?.at(-1)
    if (last && last[0] === point[0] && last[1] === point[1]) return finishDraft()
    const onPin = view.design.parts.some(part => pinsOf(view.design, part).some(pin => Math.hypot(pin.x - point[0], pin.y - point[1]) < 0.3))
    view.draft = last ? appendPoints(view.draft, routeBend(last, point, kind, view.flipBend, view.freeAngle)) : [point]
    if (onPin && view.draft.length > 1) return finishDraft()
    render()
  }

  const near = point => {
    const radius = kind === 'sch' ? 0.85 : 0.65
    for (const part of view.design.parts) for (const pin of pinsOf(view.design, part)) if (Math.hypot(pin.x - point[0], pin.y - point[1]) < radius) {
      view.snapPin = pin
      if (kind === 'pcb') {
        const net = Object.entries(view.design.nets || {}).find(([, pins]) => pins.includes(pin.key))?.[0]
        view.hoverInfo = net ? `${pin.key} · ${net}` : pin.key
      } else {
        view.hoverInfo = pin.name && pin.name !== pin.num ? `${pin.key} (${pin.name})` : pin.key
      }
      return [pin.x, pin.y]
    }
    view.snapPin = null
    view.hoverInfo = ''
    return snapped(point)
  }

  async function pickPart() {
    const m = modal(kind === 'sch' ? 'Component browser' : 'Footprint browser', `
      <div class="cv-browser">
        <div class="cv-btop">
          <div class="search" style="flex:1">${icon('search')}<input id="cvq" placeholder="Search ESP32, 555, MOSFET, relay, DIP8…" autocomplete="off" data-nodraft></div>
          <span class="small muted mono" id="cvcnt"></span>
        </div>
        <div class="chips cv-bcats" id="cvcats"></div>
        <div class="cv-bgrid">
          <div class="list cv-blist" id="cvlist"></div>
          <div class="cv-bprev" id="cvprev">${empty('sparkles', 'Select a component to preview')}</div>
        </div>
      </div>`, `
      <input type="file" id="cvfile" multiple hidden accept=".kicad_sym,.kicad_mod,.lbr,.json">
      <button class="btn" id="cvimp" title="KiCad, Eagle, Fusion, JSON">${icon('in')}Import</button>
      <button class="btn" id="cvlib">${icon('download')}KiCad libraries</button>
      <span style="flex:1"></span>
      <button class="btn primary" id="cvplace" disabled>${icon('plus')}Place</button>`)
    m.classList.add('cv-bmodal')
    const type = kind === 'sch' ? 'symbol' : 'footprint'
    let allItems = []
    let filtered = []
    let activeCat = 'All'
    let activeId = ''
    let activeDef = null

    const place = async (id = activeId, def = activeDef) => {
      if (!id) return
      const loaded = def || await run(loadPartDef(id, type)).catch(() => null)
      if (!loaded) return
      closeLayer()
      view.pending = { id, def: loaded, rot: 0 }
      view.tool = 'part'
      render()
      svg.focus()
    }

    const showPreview = async item => {
      activeId = item.id
      activeDef = null
      $('#cvplace', m).disabled = true
      $$('[data-part]', m).forEach(el => el.classList.toggle('on', el.dataset.part === item.id))
      $('#cvprev', m).innerHTML = `<div class="cv-prev-head"><b>${esc(item.id.split(':').slice(1).join(':'))}</b><span class="chip">${esc(item.category || item.id.split(':')[0])}</span></div>${loading()}`
      const def = await loadPartDef(item.id, type)
      if (activeId !== item.id || !m.isConnected) return
      activeDef = def
      $('#cvplace', m).disabled = !def
      if (!def) return ($('#cvprev', m).innerHTML = empty('alert', 'Failed to load part'))
      const fpDef = kind === 'sch' && def.footprint ? await loadPartDef(def.footprint, 'footprint') : null
      if (activeId !== item.id || !m.isConnected) return
      const pinsCount = (def.pins || def.pads || []).length
      $('#cvprev', m).innerHTML = `
        <div class="cv-prev-head">
          <b class="ellipsis">${esc(def.name || item.id)}</b>
          <span class="chip">${esc(item.id.split(':')[0])}</span>
        </div>
        <div class="small muted">${esc(def.desc || item.desc || item.id)}</div>
        <div class="cv-prev-box">
          <div class="cv-prev-tag">${kind === 'sch' ? 'Symbol' : 'Footprint'} · ${pinsCount} ${kind === 'sch' ? 'pins' : 'pads'}</div>
          ${previewSvg(def, kind)}
        </div>
        ${kind === 'sch' ? `<div class="cv-prev-box fp">
          <div class="cv-prev-tag">Footprint${def.footprint ? ` · ${esc(def.footprint.replace(/^(basic|kitsim):/, ''))}` : ' · none'}</div>
          ${fpDef ? previewSvg(fpDef, 'pcb') : `<div class="small muted" style="padding:18px;text-align:center">${def.footprint ? 'Footprint not installed' : 'Schematic-only symbol'}</div>`}
        </div>` : ''}
        <div class="chips">
          ${def.prefix ? `<span class="chip mono">Ref: ${esc(def.prefix)}</span>` : ''}
          ${item.category ? `<span class="chip">${esc(item.category)}</span>` : ''}
        </div>`
    }

    const renderList = () => {
      filtered = activeCat === 'All' ? allItems : allItems.filter(it => it.category === activeCat)
      $('#cvcnt', m).textContent = `${filtered.length} ${type}s`
      $('#cvlist', m).innerHTML = filtered.map(item => `
        <div class="item click ${item.id === activeId ? 'on' : ''}" data-part="${esc(item.id)}">
          <div class="col" style="flex:1;min-width:0;gap:1px">
            <span class="mono small ellipsis">${esc(item.id.replace(/^(basic|kitsim):/, ''))}</span>
            <span class="small muted ellipsis" style="font-size:11px">${esc(item.desc || item.id)}</span>
          </div>
          ${item.count ? `<span class="chip" style="font-size:10.5px">${item.count}p</span>` : ''}
        </div>`).join('') || empty('search', 'No parts')
      if (filtered.length && !filtered.some(it => it.id === activeId)) showPreview(filtered[0])
      else if (!filtered.length) {
        activeId = ''; activeDef = null; $('#cvplace', m).disabled = true
        $('#cvprev', m).innerHTML = empty('search', 'No matching parts')
      }
    }

    const search = async () => {
      allItems = await api(`/api/circuit/parts?kind=${type}&q=${encodeURIComponent($('#cvq', m).value)}`).catch(() => [])
      const cats = ['All', ...new Set(allItems.map(it => it.category).filter(Boolean))]
      if (!cats.includes(activeCat)) activeCat = 'All'
      $('#cvcats', m).innerHTML = cats.map(c => `<button type="button" class="chip ${c === activeCat ? 'on' : ''}" data-cat="${esc(c)}" style="cursor:pointer">${esc(c)}</button>`).join('')
      renderList()
    }

    $('#cvcats', m).addEventListener('click', event => {
      const chip = event.target.closest('[data-cat]')
      if (!chip) return
      activeCat = chip.dataset.cat
      $$('[data-cat]', m).forEach(el => el.classList.toggle('on', el === chip))
      renderList()
    })
    $('#cvq', m).addEventListener('input', debounce(search, 200))
    $('#cvq', m).addEventListener('keydown', event => {
      if (!filtered.length) return
      const idx = filtered.findIndex(it => it.id === activeId)
      if (event.key === 'ArrowDown') { event.preventDefault(); const next = filtered[(idx + 1) % filtered.length]; showPreview(next); $(`[data-part="${CSS.escape(next.id)}"]`, m)?.scrollIntoView({ block: 'nearest' }) }
      else if (event.key === 'ArrowUp') { event.preventDefault(); const prev = filtered[(idx - 1 + filtered.length) % filtered.length]; showPreview(prev); $(`[data-part="${CSS.escape(prev.id)}"]`, m)?.scrollIntoView({ block: 'nearest' }) }
      else if (event.key === 'Enter') { event.preventDefault(); place() }
    })
    $('#cvlist', m).addEventListener('click', event => {
      const row = event.target.closest('[data-part]')
      if (!row) return
      const item = filtered.find(it => it.id === row.dataset.part)
      if (item) showPreview(item)
    })
    $('#cvlist', m).addEventListener('dblclick', event => {
      const row = event.target.closest('[data-part]')
      if (row) place(row.dataset.part, activeId === row.dataset.part ? activeDef : null)
    })
    $('#cvplace', m).addEventListener('click', () => place())
    $('#cvimp', m).addEventListener('click', () => $('#cvfile', m).click())
    $('#cvfile', m).addEventListener('change', async event => {
      let count = 0
      for (const file of event.target.files) {
        const done = await run(api('/api/circuit/import', { method: 'POST', body: { name: file.name, text: await file.text() } })).catch(() => null)
        count += done?.parts.length || 0
      }
      if (count) toast(`${count} imported`)
      $('#cvq', m).value = ''
      search()
    })
    $('#cvlib', m).addEventListener('click', async () => {
      const job = await run(api('/api/circuit/libraries', { method: 'POST' }), 'Downloading').catch(() => null)
      while (job && m.isConnected) {
        const current = await api(`/api/jobs/${job.id}`).catch(() => null)
        if (!current) break
        $('#cvlist', m).innerHTML = `<pre class="joblog">${esc(current.log || '…')}</pre>`
        if (current.status !== 'running') return current.status === 'done' && search()
        await new Promise(resolve => setTimeout(resolve, 1500))
      }
    })
    search()
    $('#cvq', m).focus()
  }

  function editPart() {
    const part = view.design.parts.find(item => view.selected.has(item.id))
    if (!part) return
    const m = modal(part.ref, `
      <div class="field"><label>Ref</label><input class="input mono" id="cvref" value="${esc(part.ref)}" data-nodraft></div>
      <div class="field"><label>Value</label><input class="input mono" id="cvval" value="${esc(part.value)}" data-nodraft></div>
      <div class="field"><label>Footprint</label><input class="input mono" id="cvfp" value="${esc(part.footprint || '')}" list="cvfps" data-nodraft><datalist id="cvfps"></datalist></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    $('#cvfp', m).addEventListener('input', debounce(async () => {
      const list = await api(`/api/circuit/parts?kind=footprint&q=${encodeURIComponent($('#cvfp', m).value)}`).catch(() => [])
      $('#cvfps', m).innerHTML = list.map(item => `<option value="${esc(item.id)}">`).join('')
    }, 250))
    $('#ok', m).addEventListener('click', () => {
      change(() => Object.assign(part, { ref: $('#cvref', m).value.trim() || part.ref, value: $('#cvval', m).value, footprint: $('#cvfp', m).value.trim() }))
      if (kind === 'pcb') view.stamp = ''
      closeLayer()
    })
  }

  function askLabel(point) {
    const m = modal('Net label', `<input class="input mono" id="cvnet" placeholder="GND, VCC, SDA…" data-nodraft>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const add = () => {
      const name = $('#cvnet', m).value.trim()
      if (name) change(design => design.labels.push({ id: newId(design, 'l'), name, x: point[0], y: point[1] }))
      closeLayer()
    }
    $('#ok', m).addEventListener('click', add)
    $('#cvnet', m).addEventListener('keydown', event => event.key === 'Enter' && add())
    $('#cvnet', m).focus()
  }

  function askText(point, existing = null) {
    const m = modal(existing ? 'Edit text' : 'Add text', `
      <div class="field"><label>Text</label><input class="input" id="cvtxt" value="${esc(existing?.text || '')}" placeholder="v1.0, Power supply…" data-nodraft></div>
      <div class="field"><label>Size (mm)</label><input class="input mono" id="cvsz" type="number" step="0.2" min="0.6" max="10" value="${existing?.size || (kind === 'sch' ? 1.8 : 1.2)}" data-nodraft></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const saveText = () => {
      const text = $('#cvtxt', m).value.trim()
      const size = Math.max(0.6, Math.min(10, Number($('#cvsz', m).value) || (kind === 'sch' ? 1.8 : 1.2)))
      if (text) change(design => {
        if (existing) Object.assign(existing, { text, size })
        else (design.texts ||= []).push({ id: newId(design, 'tx'), text, x: point[0], y: point[1], size })
      })
      closeLayer()
    }
    $('#ok', m).addEventListener('click', saveText)
    $('#cvtxt', m).addEventListener('keydown', event => event.key === 'Enter' && saveText())
    $('#cvtxt', m).focus()
  }

  function highlight() {
    const targets = [...view.selected].map(id => view.design.parts.find(part => part.id === id)?.ref || id)
    if (!targets.length) return toast('Select something first')
    const m = modal('Highlight', `<input class="input" id="cvnote" placeholder="Tell AI what to change" data-nodraft>`, `<button class="btn primary" id="ok">${icon('flame')}</button>`)
    const add = () => {
      change(design => design.highlights.push({ id: newId(design, 'h'), targets, note: $('#cvnote', m).value.trim(), by: 'user' }))
      closeLayer()
    }
    $('#ok', m).addEventListener('click', add)
    $('#cvnote', m).addEventListener('keydown', event => event.key === 'Enter' && add())
    $('#cvnote', m).focus()
  }

  const rotate = () => {
    if (view.pending) {
      view.pending.rot = (view.pending.rot + 90) % 360
      return render()
    }
    if (!view.selected.size) return
    change(design => design.parts.filter(part => view.selected.has(part.id)).forEach(part => (part.rot = ((part.rot || 0) + 90) % 360)))
  }

  const mirror = () => {
    if (view.pending) {
      view.pending.mirror = !view.pending.mirror
      return render()
    }
    if (!view.selected.size) return
    change(design => design.parts.filter(part => view.selected.has(part.id)).forEach(part => (part.mirror = !part.mirror)))
  }

  const flip = () => {
    if (!view.selected.size) return
    change(design => design.parts.filter(part => view.selected.has(part.id)).forEach(part => (part.side = part.side === 'B' ? 'F' : 'B')))
  }

  const duplicate = () => {
    if (!view.selected.size) return
    const offset = round(view.grid * 2)
    const created = []
    change(design => {
      for (const part of design.parts.filter(item => view.selected.has(item.id))) {
        const prefix = part.ref.replace(/\d+$/, '') || 'U'
        const copy = { ...structuredClone(part), id: newId(design, 'p'), ref: nextRef(design, prefix), x: round(part.x + offset), y: round(part.y + offset) }
        delete copy.synced
        design.parts.push(copy)
        created.push(copy.id)
      }
      for (const label of (design.labels || []).filter(item => view.selected.has(item.id))) {
        const copy = { ...label, id: newId(design, 'l'), x: round(label.x + offset), y: round(label.y + offset) }
        design.labels.push(copy)
        created.push(copy.id)
      }
      for (const via of (design.vias || []).filter(item => view.selected.has(item.id))) {
        const copy = { ...via, id: newId(design, 'v'), x: round(via.x + offset), y: round(via.y + offset) }
        design.vias.push(copy)
        created.push(copy.id)
      }
      for (const note of (design.texts || []).filter(item => view.selected.has(item.id))) {
        const copy = { ...note, id: newId(design, 'tx'), x: round(note.x + offset), y: round(note.y + offset) }
        design.texts.push(copy)
        created.push(copy.id)
      }
    })
    if (created.length) select(created)
  }

  const nudge = (dx, dy) => {
    if (!view.selected.size) return
    const shift = ([x, y]) => [round(x + dx), round(y + dy)]
    change(design => {
      for (const item of [...design.parts, ...(design.labels || []), ...(design.vias || []), ...(design.texts || [])]) if (view.selected.has(item.id)) [item.x, item.y] = shift([item.x, item.y])
      for (const item of [...(design.wires || []), ...(design.tracks || [])]) if (view.selected.has(item.id)) item.points = item.points.map(shift)
    })
  }

  const actions = {
    rotate,
    mirror,
    flip,
    dup: duplicate,
    mark: highlight,
    edit: editPart,
    delete: () => view.selected.size && change(design => removeItems(design, [...view.selected])),
    undo: () => step(view.undo, view.redo),
    redo: () => step(view.redo, view.undo),
    fit: () => fit(),
    layer: () => {
      view.layer = LAYERS[1 - LAYERS.indexOf(view.layer)]
      render()
    },
    width: () => {
      view.trackWidth = TRACK_WIDTHS[(TRACK_WIDTHS.indexOf(view.trackWidth) + 1) % TRACK_WIDTHS.length]
      const selTracks = (view.design?.tracks || []).filter(t => view.selected.has(t.id))
      if (selTracks.length) change(design => design.tracks.filter(t => view.selected.has(t.id)).forEach(t => (t.width = view.trackWidth)))
      else render()
    },
    pour: () => {
      change(design => {
        const cur = design.pour?.layer
        if (!cur) design.pour = { layer: 'B.Cu', net: 'GND' }
        else if (cur === 'B.Cu') design.pour = { layer: 'F.Cu', net: 'GND' }
        else delete design.pour
      })
    },
    nets: () => {
      const d = view.design
      const nets = kind === 'sch' ? schematicNets(d) : (d.nets || {})
      const entries = Object.entries(nets).sort((a, b) => a[0].localeCompare(b[0]))
      const m = modal('Nets', entries.length ? `<div class="list" style="max-height:360px;overflow:auto">${entries.map(([name, pins]) => `<div class="item click ${activeNet === name ? 'on' : ''}" data-net="${esc(name)}"><span class="mono" style="flex:1">${esc(name)}</span><span class="chip">${pins.length} pins</span></div>`).join('')}</div>` : empty('branch', 'No nets yet'), activeNet ? `<button class="btn" id="clearnet">Clear</button>` : '')
      $('#clearnet', m)?.addEventListener('click', () => { setActiveNet(''); closeLayer() })
      $('.list', m)?.addEventListener('click', event => {
        const row = event.target.closest('[data-net]')
        if (!row) return
        setActiveNet(row.dataset.net)
        closeLayer()
      })
    },
    bom: () => {
      const rows = new Map()
      for (const p of view.design.parts) {
        if (!p.footprint && /^(PWR|GND|VCC)/i.test(p.ref)) continue
        const key = `${p.value || ''}\0${p.footprint || ''}`
        const r = rows.get(key) || { refs: [], value: p.value || '', footprint: p.footprint || '' }
        r.refs.push(p.ref)
        rows.set(key, r)
      }
      const list = [...rows.values()].sort((a, b) => a.refs[0].localeCompare(b.refs[0]))
      const csv = ['Qty,Refs,Value,Footprint', ...list.map(r => `${r.refs.length},"${r.refs.join(' ')}","${r.value.replace(/"/g, '""')}","${r.footprint.replace(/"/g, '""')}"`)].join('\n')
      const body = list.length ? `<div class="list" style="max-height:360px;overflow:auto">${list.map(r => `<div class="item"><span class="chip on">${r.refs.length}×</span><span class="mono small" style="flex:1">${esc(r.refs.join(', '))}</span><span class="mono small">${esc(r.value)}</span><span class="small muted mono">${esc(r.footprint.replace(/^basic:/, ''))}</span></div>`).join('')}</div>` : empty('check', 'No parts')
      const m = modal(`BOM (${view.design.parts.length} parts)`, body, list.length ? `<button class="btn" id="bomcopy">${icon('copy')}Copy CSV</button><button class="btn primary" id="bomdl">${icon('download')}CSV</button>` : '')
      $('#bomcopy', m)?.addEventListener('click', () => navigator.clipboard?.writeText(csv).then(() => toast('BOM copied')))
      $('#bomdl', m)?.addEventListener('click', () => {
        const a = document.createElement('a')
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
        a.download = `${project.split('/').pop() || 'board'}-bom.csv`
        a.click()
      })
    },
    rats: () => {
      view.showRats = !view.showRats
      render()
    },
    grid: () => {
      const list = GRIDS[kind]
      view.grid = list[(list.indexOf(view.grid) + 1) % list.length]
      render()
    },
    outline: () => {
      const m = modal('Board size (mm)', `<div class="row" style="gap:8px"><input class="input mono" id="cvw" type="number" value="${view.design.outline.w}" data-nodraft><input class="input mono" id="cvh" type="number" value="${view.design.outline.h}" data-nodraft></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
      $('#ok', m).addEventListener('click', () => {
        const w = Number($('#cvw', m).value)
        const h = Number($('#cvh', m).value)
        if (w > 0 && h > 0) change(design => Object.assign(design.outline, { w, h }))
        closeLayer()
      })
    },
    export: async () => {
      const formats = await api('/api/circuit/formats').catch(() => ({}))
      const m = modal('Export', `<div class="list">${Object.entries(formats).map(([id, label]) => `<div class="item" data-format="${id}"><span style="flex:1">${esc(label)}</span><span class="small muted mono">${id}</span></div>`).join('')}</div>`, '')
      $('.list', m).addEventListener('click', async event => {
        const item = event.target.closest('[data-format]')
        if (!item) return
        const out = await run(api('/api/circuit/export', { method: 'POST', body: { project, format: item.dataset.format } })).catch(() => null)
        if (!out) return
        $('.list', m).innerHTML = `<div class="item">${icon('folder')}<span class="mono small ellipsis">${esc(out.folder)}</span></div>${out.files.map(file => `<div class="item"><span class="mono small ellipsis">${esc(file)}</span></div>`).join('')}`
      })
    },
    issues: () => {
      const m = modal('Checks', view.issues.length ? `<div class="list" style="max-height:360px;overflow:auto">${view.issues.map((issue, idx) => `<div class="item ${issue.ids?.length ? 'click' : ''}" data-issue="${idx}"><span class="chip ${issue.level === 'error' ? 'bad' : 'warn'}">${issue.level}</span><span class="small">${esc(issue.text)}</span></div>`).join('')}</div>` : empty('check', 'Clean'), '')
      $('.list', m)?.addEventListener('click', event => {
        const row = event.target.closest('[data-issue]')
        if (!row) return
        const issue = view.issues[Number(row.dataset.issue)]
        if (!issue?.ids?.length) return
        const d = view.design
        const matched = [...d.parts, ...(d.tracks || []), ...(d.wires || []), ...(d.labels || []), ...(d.vias || [])].filter(item => issue.ids.includes(item.id) || issue.ids.includes(item.ref))
        if (!matched.length) return
        closeLayer()
        select(matched.map(item => item.id))
        const first = matched[0]
        if (typeof first.x === 'number') panTo(first.x, first.y)
        else if (first.points?.length) panTo(first.points[0][0], first.points[0][1])
      })
    },
    sync: async () => {
      const result = await run(api('/api/circuit/sync', { method: 'POST', body: { project, sch: file } })).catch(() => null)
      if (result) toast(result.missing.length ? `No footprint: ${result.missing.join(' ')}` : `PCB updated, ${result.added} added`)
      if (result && !views.some(other => other.kind === 'pcb')) location.hash = designHash(project, 'split')
    }
  }

  host.addEventListener('click', event => {
    active = view
    const tool = event.target.closest('[data-tool]')
    if (tool) {
      view.tool = tool.dataset.tool
      view.draft = view.pending = null
      if (view.tool === 'part') pickPart()
      return render()
    }
    const clearnet = event.target.closest('[data-clearnet]')
    if (clearnet) return setActiveNet('')
    const unmark = event.target.closest('[data-unmark]')
    if (unmark) return change(design => removeItems(design, [unmark.dataset.unmark]))
    const action = event.target.closest('[data-do]')
    if (action) actions[action.dataset.do]()
  })

  let drag = null
  svg.addEventListener('pointerdown', event => {
    if (!view.design) return
    active = view
    svg.focus()
    const point = at(event)
    view.freeAngle = event.shiftKey
    if (event.button === 0 && view.pending) {
      const [x, y] = snapped(point)
      return change(design => {
        const added = addPart(design, view.pending.def, view.pending.id, { x, y, rot: view.pending.rot })
        if (view.pending.mirror) added.mirror = true
      })
    }
    if (event.button === 0 && (view.tool === 'wire' || view.tool === 'track')) return draw(near(point))
    if (event.button === 0 && view.tool === 'label') return askLabel(near(point))
    if (event.button === 0 && view.tool === 'text') return askText(snapped(point))
    if (event.button === 0 && view.tool === 'measure') {
      const p = near(point)
      svg.setPointerCapture(event.pointerId)
      view.ruler = [p, p]
      drag = { ruler: true }
      return render()
    }
    if (event.button === 0 && view.tool === 'via') {
      const [x, y] = snapped(point)
      return change(design => design.vias.push({ id: newId(design, 'v'), x, y, size: 0.8, drill: 0.4 }))
    }
    svg.setPointerCapture(event.pointerId)
    const plabel = event.button === 0 && event.target.closest('.cv-plabel')
    if (plabel) {
      const partId = plabel.dataset.part
      if (!view.selected.has(partId)) select([partId])
      drag = {
        label: plabel.dataset.label === 'ref' ? 'refPos' : 'valPos',
        partId,
        start: point,
        origin: [Number(plabel.dataset.ox), Number(plabel.dataset.oy)],
        before: JSON.stringify(view.design),
        moved: false
      }
      return
    }
    const id = event.button === 0 && event.target.closest('[data-id]')?.dataset.id
    if (!id) {
      if (event.button === 0 && event.shiftKey) {
        drag = { marquee: true, start: point }
        view.marquee = [point, point]
        return render()
      }
      drag = { pan: true, x: event.clientX, y: event.clientY, box: [...view.box], moved: false }
      return
    }
    if (event.shiftKey) return select(view.selected.has(id) ? [...view.selected].filter(item => item !== id) : [...view.selected, id])
    if (!view.selected.has(id)) select([id])
    drag = { start: point, before: JSON.stringify(view.design), moved: false }
  })

  svg.addEventListener('pointermove', event => {
    if (!view.design) return
    const point = at(event)
    const prevSnap = view.snapPin?.key || ''
    view.freeAngle = event.shiftKey
    view.cursor = near(point)
    updateCoords()
    if (drag?.ruler && view.ruler) {
      view.ruler = [view.ruler[0], view.cursor]
      return render()
    }
    if (drag?.marquee) {
      view.marquee = [drag.start, point]
      return render()
    }
    if (drag?.pan) {
      const scale = 1 / svg.getScreenCTM().a
      view.box = [drag.box[0] - (event.clientX - drag.x) * scale, drag.box[1] - (event.clientY - drag.y) * scale, drag.box[2], drag.box[3]]
      drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 3
      return applyBox()
    }
    if (drag?.label) {
      const step = kind === 'sch' ? view.grid / 2 : view.grid
      const dx = snap(point[0] - drag.start[0], step)
      const dy = snap(point[1] - drag.start[1], step)
      if (!drag.moved && !dx && !dy) return
      drag.moved = true
      view.design = JSON.parse(drag.before)
      const part = view.design.parts.find(item => item.id === drag.partId)
      if (part) part[drag.label] = [round(drag.origin[0] + dx), round(drag.origin[1] + dy)]
      return render()
    }
    if (drag) {
      const [dx, dy] = snapped([point[0] - drag.start[0], point[1] - drag.start[1]])
      if (!drag.moved && !dx && !dy) return
      drag.moved = true
      view.design = JSON.parse(drag.before)
      const d = view.design
      const shift = ([x, y]) => [round(x + dx), round(y + dy)]
      for (const item of [...d.parts, ...(d.labels || []), ...(d.vias || []), ...(d.texts || [])]) if (view.selected.has(item.id)) [item.x, item.y] = shift([item.x, item.y])
      for (const item of [...(d.wires || []), ...(d.tracks || [])]) if (view.selected.has(item.id)) item.points = item.points.map(shift)
      return render()
    }
    if (view.draft || view.pending || prevSnap !== (view.snapPin?.key || '')) render()
  })

  svg.addEventListener('pointerup', () => {
    if (drag?.ruler) {
      drag = null
      return
    }
    if (drag?.marquee && view.marquee) {
      const [[x1, y1], [x2, y2]] = view.marquee
      const [lx, rx, ty, by] = [Math.min(x1, x2), Math.max(x1, x2), Math.min(y1, y2), Math.max(y1, y2)]
      const inside = (x, y) => x >= lx && x <= rx && y >= ty && y <= by
      const d = view.design
      const hits = [
        ...[...d.parts, ...(d.labels || []), ...(d.vias || []), ...(d.texts || [])].filter(item => inside(item.x, item.y)).map(item => item.id),
        ...[...(d.wires || []), ...(d.tracks || [])].filter(item => item.points.some(([x, y]) => inside(x, y))).map(item => item.id)
      ]
      view.marquee = null
      drag = null
      return select(hits)
    }
    if (drag?.pan && !drag.moved && view.selected.size) select([])
    if (drag && !drag.pan && drag.moved) {
      view.undo.push(drag.before)
      view.redo = []
      view.dirty = true
      save()
    }
    drag = null
  })

  svg.addEventListener('contextmenu', event => {
    event.preventDefault()
    if (view.pending || view.draft || view.ruler || view.tool !== 'select') {
      view.pending = view.draft = view.ruler = null
      view.tool = 'select'
      return render()
    }
    const id = event.target.closest('[data-id]')?.dataset.id
    const d = view.design
    if (id) {
      if (!view.selected.has(id)) select([id])
      const part = d.parts.find(p => p.id === id)
      const label = (d.labels || []).find(l => l.id === id)
      const track = (d.tracks || []).find(t => t.id === id)
      const note = (d.texts || []).find(t => t.id === id)
      const items = []
      if (part) {
        items.push({ icon: 'pencil', label: `Edit ${part.ref}`, fn: editPart })
        items.push({ icon: 'refresh', label: 'Rotate (R)', fn: rotate })
        items.push(kind === 'sch' ? { icon: 'swap', label: 'Mirror (M)', fn: mirror } : { icon: 'swap', label: 'Flip side (B)', fn: flip })
        items.push({ icon: 'copy', label: 'Duplicate (⌘D)', fn: duplicate })
        if (part.refPos || part.valPos) items.push({ icon: 'restore', label: 'Reset label positions', fn: () => change(() => { delete part.refPos; delete part.valPos }) })
        items.push({ icon: 'flame', label: 'Highlight for AI (H)', fn: highlight })
      } else if (note) {
        items.push({ icon: 'pencil', label: 'Edit text', fn: () => askText([note.x, note.y], note) })
        items.push({ icon: 'copy', label: 'Duplicate (⌘D)', fn: duplicate })
      } else if (label) {
        items.push({ icon: 'branch', label: `Highlight net ${label.name}`, fn: () => setActiveNet(label.name) })
        items.push({ icon: 'copy', label: 'Duplicate (⌘D)', fn: duplicate })
      } else if (track?.net) {
        items.push({ icon: 'branch', label: `Highlight net ${track.net}`, fn: () => setActiveNet(track.net) })
      }
      if (items.length) items.push('-')
      items.push({ icon: 'trash', label: 'Delete', danger: true, fn: actions.delete })
      return showCtx(event.clientX, event.clientY, items)
    }
    const pt = snapped(at(event))
    showCtx(event.clientX, event.clientY, [
      { icon: 'plus', label: kind === 'sch' ? 'Add part (A)' : 'Add footprint (A)', fn: pickPart },
      { icon: 'pencil', label: 'Add text (N)', fn: () => askText(pt) },
      '-',
      { icon: 'branch', label: 'Nets', fn: actions.nets },
      { icon: 'file', label: 'BOM', fn: actions.bom },
      { icon: 'expand', label: 'Fit view (0)', fn: fit }
    ])
  })

  svg.addEventListener('dblclick', event => {
    if (view.draft) return finishDraft()
    if (event.target.closest('.cv-part')) return editPart()
    const noteEl = event.target.closest('.cv-note')
    if (noteEl) {
      const note = (view.design.texts || []).find(t => t.id === noteEl.dataset.id)
      if (note) askText([note.x, note.y], note)
    }
  })

  svg.addEventListener('wheel', event => {
    event.preventDefault()
    const [x, y] = at(event)
    const factor = Math.exp(event.deltaY * 0.0015)
    const [bx, by, bw, bh] = view.box
    if (bw * factor < 5 || bw * factor > 3000) return
    view.box = [x - (x - bx) * factor, y - (y - by) * factor, bw * factor, bh * factor]
    applyBox()
  }, { passive: false })

  view.key = event => {
    const key = event.key.toLowerCase()
    if ((event.metaKey || event.ctrlKey) && key === 'z') return actions[event.shiftKey ? 'redo' : 'undo']()
    if ((event.metaKey || event.ctrlKey) && key === 'd') return actions.dup()
    if (event.metaKey || event.ctrlKey) return false
    if (key === ' ' && view.draft) {
      view.flipBend = !view.flipBend
      return render()
    }
    if (key === 'escape') {
      closeCtx()
      view.draft = view.pending = view.marquee = view.ruler = null
      view.tool = 'select'
      return select([])
    }
    const step = event.shiftKey ? view.grid / 2 : view.grid
    if (key === 'arrowleft') return nudge(-step, 0)
    if (key === 'arrowright') return nudge(step, 0)
    if (key === 'arrowup') return nudge(0, -step)
    if (key === 'arrowdown') return nudge(0, step)
    if (key === 'enter') return finishDraft()
    if (key === 'backspace' && view.draft) {
      view.draft.pop()
      if (!view.draft.length) view.draft = null
      return render()
    }
    if (key === 'delete' || key === 'backspace') return actions.delete()
    if (key === 'r') return rotate()
    if (key === 'm' && kind === 'sch') return mirror()
    if (key === 'b' && kind === 'pcb') return flip()
    if (key === 'h') return highlight()
    if (key === '0') return fit()
    if (key === 'f' && kind === 'pcb') return actions.layer()
    const tool = KEYS[key]
    if (!TOOLS[kind].some(([id]) => id === tool)) return false
    view.tool = tool
    view.draft = view.pending = null
    if (tool === 'part') pickPart()
    render()
  }
  view.load = load
  view.render = render
  return view
}

const designHash = (project, mode) => `#/design/${encodeURIComponent(project)}/${mode}`

addEventListener('keydown', event => {
  if (!active || !location.hash.startsWith('#/design/') || event.target.closest('input, textarea, select, .modal, .drawer')) return
  if (active.key(event) !== false) event.preventDefault()
})

pages.design = async main => {
  clearInterval(poll)
  const [, , encoded, wanted] = location.hash.split('/')
  const project = decodeURIComponent(encoded || '')
  const name = project.split('/').pop()
  main.innerHTML = top(name || 'Design', { back: '#/' }) + loading()
  const info = await api(`/api/circuit/files?project=${encodeURIComponent(project)}`).catch(error => ({ error: error.message }))
  const sch = info.files?.find(file => file.endsWith('.ahsch'))
  const pcb = info.files?.find(file => file.endsWith('.ahpcb'))
  if (!sch && !pcb) return (main.innerHTML = top(name, { back: '#/' }) + empty('alert', info.error || 'No design files'))
  const modes = [sch && ['sch', 'SCH'], pcb && ['pcb', 'PCB'], sch && pcb && ['split', 'Split']].filter(Boolean)
  const mode = modes.some(([id]) => id === wanted) ? wanted : modes[0][0]
  const shown = [mode !== 'pcb' && sch, mode !== 'sch' && pcb].filter(Boolean)
  const dir = shown.length > 1 ? splitDir() : 'cols'
  const layoutToggle = shown.length > 1
    ? `<div class="tabs cv-layout" role="group" aria-label="Split layout"><button type="button" class="tab ${dir === 'cols' ? 'on' : ''}" data-act="designLayout" data-dir="cols" title="2 columns" aria-pressed="${dir === 'cols'}">${icon('columns')}</button><button type="button" class="tab ${dir === 'rows' ? 'on' : ''}" data-act="designLayout" data-dir="rows" title="2 rows" aria-pressed="${dir === 'rows'}">${icon('rows')}</button></div>`
    : ''
  main.innerHTML = top(name, { back: '#/', actions: `<button class="btn primary" data-act="designAi">${icon('sparkles')}AI</button>${layoutToggle}<div class="tabs">${modes.map(([id, label]) => `<a class="tab ${id === mode ? 'on' : ''}" href="${designHash(project, id)}">${label}</a>`).join('')}</div>` }) + `<div class="cv-wrap ${shown.length > 1 ? `split ${dir}` : ''}">${shown.map(() => '<div class="cv-host"></div>').join('')}</div>`
  shared = []
  views = $$('.cv-host', main).map((host, index) => createView(host, project, shown[index]))
  active = views[0]
  await Promise.all(views.map(view => view.load()))
  const current = views
  poll = setInterval(() => {
    if (current !== views || !current.length || !location.hash.startsWith('#/design/')) return clearInterval(poll)
    for (const view of current) view.load()
  }, POLL_MS)
}

export function addCircuitTab(modalEl) {
  const body = $('#addbody', modalEl)
  const kinds = [['sch', 'branch', 'Schematic'], ['pcb', 'layers', 'PCB'], ['both', 'swap', 'Both']]
  body.innerHTML = `
    <div class="chips" style="margin-bottom:12px">${kinds.map(([id, ic, label]) => `<button type="button" class="chip ${id === 'both' ? 'on' : ''}" data-kind="${id}" style="cursor:pointer">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="field"><label>Name</label><input class="input mono" id="cname" placeholder="my-board" autocomplete="off"></div>
    <div class="field"><label>${icon('folder')} Create in</label><div class="row" style="gap:6px"><input class="input mono" id="cparent" value="${esc(state.ui.tplParent || '~/MyWork')}" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" id="cbrowse">${icon('folder')}Browse</button></div></div>`
  const form = body
  $('#cbrowse', form).onclick = () => browseFolder($('#cbrowse', form), $('#cparent', form))
  let kind = 'both'
  $$('[data-kind]', form).forEach(chip => chip.addEventListener('click', () => {
    kind = chip.dataset.kind
    $$('[data-kind]', form).forEach(other => other.classList.toggle('on', other === chip))
  }))
  $('#addok', modalEl).innerHTML = `${icon('sparkles')}Create`
  $('#cname', form).focus()
  return async () => {
    const out = await run(api('/api/circuit/projects', { method: 'POST', body: { kind, name: $('#cname', form).value.trim(), parent: $('#cparent', form).value.trim() } }), 'Created').catch(() => null)
    if (!out) return
    closeLayer()
    location.hash = designHash(out.path, kind === 'both' ? 'split' : kind)
  }
}

on('ppDesign', el => (location.hash = designHash(el.dataset.path, 'split')))

on('designLayout', el => {
  const dir = el.dataset.dir === 'rows' ? 'rows' : 'cols'
  localStorage.setItem(SPLIT_KEY, dir)
  const wrap = $('.cv-wrap.split')
  if (wrap) {
    wrap.classList.toggle('rows', dir === 'rows')
    wrap.classList.toggle('cols', dir === 'cols')
  }
  $$('[data-act="designLayout"]').forEach(btn => {
    const active = btn.dataset.dir === dir
    btn.classList.toggle('on', active)
    btn.setAttribute('aria-pressed', String(active))
  })
})

on('designAi', () => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  const last = allRuns().find(item => item.project === project)
  if (last) return openRunDrawer(last.id)
  const marks = views.flatMap(view => view.design?.highlights || []).map(mark => `- ${mark.targets.join(' ')}: ${mark.note}`).join('\n')
  const files = views.map(view => view.file).join(' and ')
  openNewRun({ project, prompt: `Work on ${files}. Follow AGENTS.md. Keep schematic and PCB clean: group schematic into spaced, titled sections (e.g. Power Supply, Sensing, MCU, Output) connected with real orthogonal wires (not floating net-label-only parts); keep PCB spacing generous with orthogonal/45° tracks aligned to exact pad coordinates from show, GND pour on B.Cu when appropriate, no overlapping labels, and zero check errors.${shared.length ? `\nSelected: ${shared.join(' ')}` : ''}${marks ? `\nHighlights:\n${marks}` : ''}\n\n` })
})
