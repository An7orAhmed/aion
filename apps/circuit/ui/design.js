import { icon } from '../../shell/ui/icons.js'
import { setTaskbarStatus } from '../../shell/ui/dockwin.js'
import { $, $$, esc, api, run, toast, loading, empty, debounce, modal, closeLayer, confirmBox } from '../../shell/ui/core.js'
import { pages, top, state, on } from '../../shell/ui/shared.js'
import { browseFolder } from '../../git/ui/clone.js'
import { openNewRun, openRunDrawer } from '../../ai-agents/ui/runs.js'
import { ACTIVE, allRuns } from '../../shell/ui/live.js'
import { LAYER_COUNTS, PROFILES, RULE_GROUPS, fabRules, isSingleSided, profileOf, setRules, trackLayers } from '../shared/profiles.js'
import { GRID, round, snap, transform, addPart, pinsOf, defOf, newId, normalize, removeItems, boardState, schematicNets, segmentDistance } from '../shared/core.js'
import { JUNCTION_RADIUS, LABEL_SIZE, fitFont, junctionsOf, noteSize, partLabels, pinLabels, showsPinNames } from '../shared/labels.js'
import { trackCornerRadius, trackPart, trackSvgPath, ringsSvgPath, outlinePolygon } from '../shared/geometry.js'
import { computeAllPours, normalizePours } from '../shared/pour.js'
import { ZONE_DEFAULTS, addZone, cleanCorners, plainPours, setBoardPours, updateZone, zoneById, zoneProblem, zonesOf } from '../shared/zones.js'
import { segKey, parseKey, baseIds, selectedSegs, nearestSeg, lineDistance, lineLength, padSize, holeSize, partBox, rectSelect, deleteKeys, copyKeys, pasteClip, moveKeys, rotateKeys, connectedLines, netLines, constrainSegDrag } from '../shared/edit.js'
import { canSlide, dragKeys } from '../shared/slide.js'
import { handCount, issueRank, markHand, newProblems, releaseHand } from '../shared/hand.js'
import { locateIssue } from '../shared/locate.js'
import { startTask } from './background.js'
import { createRun } from './simrun.js'
import { createPcb3DView } from './view3d.js'
import { createCaseView } from '../../enclosure/ui/view.js'
import { setPartDetails } from '../shared/bom.js'
import { PAD_DEFAULT, PAD_KINDS, PAD_PRESETS, PAD_SHAPES, bindPadNets, isPad, padDef, padId, padProblem, padSpec, silkRef } from '../shared/pads.js'
import { OUTLINE, cornersOf, dragCorner, isPlainOutline, moveOutline, outlineProblem, resizeOutline, shapeOutline } from '../shared/outline.js'
import { openBom } from './bom.js'
import { openPdfExport } from './pdfexport.js'
import { openExportDialog } from './exportdialog.js'
import { ORIENTATIONS, PAPERS, addSheet, moveSheet, nearestSheet, removeSheet, sheetBox, sheetFrame, sheetSize, splitSheets, updateSheet } from '../shared/sheets.js'
import { TRACK_STYLES, fitCorners, setTrackStyle } from '../shared/trackstyle.js'
import { classOf, cornerRadius, netStyle, netWidth } from '../shared/netclass.js'
import { GRIDS, TRACK_WIDTHS, UNITS, boardWidths, formatLength, nearest, otherUnit, parseLength, stepValue } from '../shared/units.js'
import { diffBoards } from '../shared/diff.js'
import { diffSheets } from '../shared/diffsheet.js'
import { landsOn } from '../shared/overlap.js'
import { netLengths } from '../shared/lengths.js'
import { classEditor } from './classeditor.js'
import { createPartPanel } from './partpanel.js'
import { createSim } from './sim.js'
import { CHECK_COUNT, openCheckDialog, savedChecks } from './checkdialog.js'
import { SILK, layerLabel, layerMiniIcon, openLayerMenu } from './layermenu.js'
import { askDelete, askDuplicate, askRename, defaultBase, diffHead, diffList, loadVersionDesign, loadVersions, switchVersion, versionButton } from './versions.js'

const POLL_MS = 1500
const layerClass = layer => layer === 'B.Cu' ? 'back' : layer?.startsWith('In') ? `inner ${layer.split('.')[0].toLowerCase()}` : ''
const nextLayer = (design, layer, hidden) => {
  const all = trackLayers(design)
  const shown = all.filter(name => !hidden.has(name))
  const layers = shown.length > 1 ? shown : all
  return layers[(layers.indexOf(layer) + 1) % layers.length]
}
const HISTORY = 100
const SPLIT_KEY = 'design-split-dir'
const PANES_KEY = 'design-split-panes'
const UNIT_KEY = 'design-unit'
const HOLD_MS = 450
const ROUTE_LIMIT_MS = 60000
const POLISH_LIMIT_MS = 20000
const CHECK_NAMES = { sch: ['ERC', 'Electrical rules check'], pcb: ['DRC', 'Rules, signals, noise, heat, vibration and humidity, hold to choose'] }
const LEVELS = { error: ['bad', 'x', 'Errors'], warn: ['warn', 'alert', 'Warnings'], info: ['', 'sparkles', 'Hints and open points'] }
const FOCUS_WIDTH = { sch: 90, pcb: 26 }
const MAX_MARKS = 150
const PART_MARGIN = 40
const FOLLOW_KEY = 'design-follow-width'
const PAD_KEY = 'design-pad'
const padIcon = ({ kind, shape }) => `pad${kind === 'tht' ? 'Tht' : 'Smd'}${shape[0].toUpperCase()}${shape.slice(1)}`
const TIDY_TASKS = ['clean', 'align', 'polish', 'wire']
const COARSE = { mm: 2, th: 0 }
let unit = UNITS.includes(localStorage.getItem(UNIT_KEY)) ? localStorage.getItem(UNIT_KEY) : 'mm'
const size = (mm, digits) => formatLength(mm, unit, digits)
const splitDir = () => {
  const saved = localStorage.getItem(SPLIT_KEY)
  if (saved === 'rows' || saved === 'cols') return saved
  return innerWidth <= 1100 ? 'rows' : 'cols'
}
const PANES = { sch: ['schMode', 'SCH'], pcb: ['pcbMode', 'PCB'], '3d': ['box', '3D'], case: ['box3d', 'Case'] }
let availablePanes = []
const splitPanes = () => {
  const saved = [...new Set((localStorage.getItem(PANES_KEY) || '').split(','))].filter(pane => availablePanes.includes(pane))
  return saved.length === 2 ? saved : availablePanes.slice(0, 2)
}
const paneTag = pane => {
  const [ic, label] = PANES[pane]
  return `<button type="button" class="chip on cv-tag" data-act="designPane" data-pane="${pane}" title="Change view" aria-haspopup="menu">${icon(ic)}${label}${icon('chevronDown')}</button>`
}
const STYLE_LABELS = { curved: ['trackCurved', 'Curved'], straight: ['trackStraight', '45°'], mixed: ['trackMixed', 'Mixed'] }
const TOOLS = {
  sch: [['select', 'pointer', 'Select (V)'], ['part', 'partAdd', 'Add part (A)'], ['wire', 'wire', 'Wire (W)'], ['label', 'netLabel', 'Net label (L)'], ['text', 'textNote', 'Text note (N)'], ['measure', 'ruler', 'Measure (D)']],
  pcb: [['select', 'pointer', 'Select (V)'], ['part', 'partAdd', 'Add footprint (A)'], ['track', 'pcbTrack', 'Track (T)'], ['via', 'pcbVia', 'Via (X)'], ['pad', 'pcbPad', 'Pad (P), hold to set the size'], ['zone', 'pcbZone', 'Copper zone (Z)'], ['text', 'textNote', 'Silkscreen text (N)'], ['measure', 'ruler', 'Measure (D)']]
}
const KEYS = { v: 'select', a: 'part', w: 'wire', l: 'label', t: 'track', x: 'via', p: 'pad', z: 'zone', n: 'text', d: 'measure' }

let views = []
let active = null
let shared = []
let activeNet = ''
let poll = null
let viewer3d = null
let caseView = null
let caseCli = ''
let currentFiles = []
let uidSeq = 0
let clip = null
let versionName = ''
let compareWith = ''
let compareProject = ''

const HELP = [
  ['Mouse', [['Drag on empty', 'Box select (→ inside, ← touching)'], ['Shift / ⌘ + drag', 'Add to / remove from selection'], ['Click wire/track', 'Select segment, also under a part'], ['Double-click wire', 'Select connected wire'], ['Double-click track', 'Start a track with its width'], ['Drag selection', 'Move, wires follow'], ['Drag track segment', 'Slides at 45°, Alt moves it free (PCB)'], ['Alt while dropping', 'Place on other copper (PCB)'], ['Middle drag · Space+drag', 'Pan'], ['Wheel · pinch', 'Zoom · Shift/Alt+wheel pans']]],
  ['Edit', [['M / G', 'Move / Drag with wires'], ['R', 'Rotate'], ['X / Y', 'Mirror (SCH)'], ['E', 'Properties'], ['U', 'Select connected (again: through pads)'], ['I', 'Select whole net'], ['`', 'Highlight net'], ['⌘C ⌘X ⌘V ⌘D', 'Copy, cut, paste, duplicate'], ['⌘A', 'Select all'], ['Arrows', 'Nudge (Shift: half grid)'], ['Del', 'Delete'], ['Esc', 'Cancel, then select tool, then clear']]],
  ['Tools', [['V A N D', 'Select, add part, text, measure'], ['W L', 'Wire, label (SCH)'], ['T X Z', 'Track, via, copper zone (PCB)'], ['P', 'Pad, hold the button for a custom size (PCB)'], ['Drag zone or board edge', 'Move, dots reshape, right click for settings'], ['Alt + drag board corner', 'Move one corner freely'], ['Space or /', 'Flip bend while routing'], ['Backspace', 'Undo last vertex'], ['V while routing', 'Drop via and switch layer (PCB)'], ['F · PgUp/PgDn', 'Switch layer (PCB)'], ['PgUp/PgDn', 'Previous, next sheet (SCH)'], ['W / Shift+W', 'Track width (PCB)'], ['Hold width or grid', 'Type a size: 40th, 1mm'], ['Q', 'mm or thou'], ['C', 'Curved, 45°, mixed tracks (PCB)'], ['B', 'Flip footprint (PCB)']]],
  ['Checks', [['K', 'Run ERC or DRC'], ['Shift+K · hold DRC', 'Choose the checks (PCB)'], ['[ ]', 'Previous, next issue'], ['S', 'Simulate (SCH)']]],
  ['View', [['0 · Home', 'Fit'], ['= / - · F1 / F2', 'Zoom in / out'], ['?', 'This help']]]
]

function showHelp() {
  modal('Shortcuts', `<div class="cv-help">${HELP.map(([title, rows]) => `<div><div class="cv-help-h">${title}</div>${rows.map(([k, v]) => `<div class="cv-help-r"><kbd>${esc(k)}</kbd><span>${esc(v)}</span></div>`).join('')}</div>`).join('')}</div>`, '')
}

function activate(view) {
  active = view
  for (const other of views) {
    other.statusEl.classList.toggle('on', other === view)
    other.paneEl?.classList.toggle('active', other === view)
  }
}

function setActiveNet(name) {
  activeNet = activeNet === name ? '' : (name || '')
  for (const v of views) {
    v.focus = null
    v.render()
  }
}

function toggleUnit() {
  unit = otherUnit(unit)
  localStorage.setItem(UNIT_KEY, unit)
  for (const view of views) {
    view.grid = nearest(GRIDS[view.kind][unit], view.grid)
    if (view.design) view.render()
  }
}

function askLength(title, value, [low, high], apply) {
  const m = modal(title, `
    <div class="row" style="gap:8px">
      <input class="input mono" id="cvlen" style="flex:1" value="${size(value)}" aria-label="${title}" placeholder="40th, 1mm" autocomplete="off" data-nodraft>
      <span class="chip mono" id="cvlenmatch"></span>
    </div>`, `<button class="btn primary" id="ok" aria-label="Apply">${icon('check')}</button>`)
  const input = $('#cvlen', m)
  const read = () => {
    const mm = parseLength(input.value, unit)
    return mm >= low && mm <= high ? mm : null
  }
  const show = () => {
    const mm = read()
    $('#cvlenmatch', m).textContent = mm === null ? `${size(low)} to ${size(high)}` : `${formatLength(mm, 'mm')} = ${formatLength(mm, 'th')}`
    $('#cvlenmatch', m).classList.toggle('bad', mm === null)
    $('#ok', m).disabled = mm === null
  }
  const submit = () => {
    const mm = read()
    if (mm === null) return
    closeLayer()
    apply(mm)
  }
  input.addEventListener('input', show)
  input.addEventListener('keydown', event => event.key === 'Enter' && submit())
  $('#ok', m).addEventListener('click', submit)
  show()
  input.focus()
  input.select()
}

function closeCtx() {
  document.querySelectorAll('.cv-ctx').forEach(el => el.remove())
}

function showCtx(x, y, items) {
  closeCtx()
  const menu = document.createElement('div')
  menu.className = 'ctx-menu cv-ctx'
  menu.innerHTML = items.map(it => it === '-' ? '<div class="ctx-sep"></div>' : `<button type="button" class="ctx-item ${it.danger ? 'danger' : ''} ${it.on ? 'on' : ''}">${it.icon ? icon(it.icon) : ''}<span>${esc(it.label)}</span>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}${it.note ? `<small class="note">${esc(it.note)}</small>` : ''}</button>`).join('')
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

const overbars = text => esc(text).replace(/~\{([^}]*)\}/g, '<tspan text-decoration="overline">$1</tspan>')
const textSvg = (x, y, text, size, cls = 'cv-text') => `<text class="${cls}" x="${round(x)}" y="${round(y)}" font-size="${round(size)}">${overbars(text)}</text>`

function primaryPads(pads) {
  const best = new Map()
  for (const pad of pads) {
    const area = (pad.w || 0) * (pad.h || 0)
    const prev = best.get(pad.num)
    if (!prev || area > prev.area || (area === prev.area && !pad.drill && prev.pad.drill)) best.set(pad.num, { pad, area })
  }
  return new Set([...best.values()].map(item => item.pad))
}

function padShapeSvg(part, pad) {
  const [w, h] = padSize(part, pad)
  const cls = `cv-pad ${pad.drill ? 'thru' : part.side === 'B' ? 'back' : ''}`
  const radius = pad.shape === 'rect' ? 0 : Math.min(w, h) / 2
  const rect = `<rect class="${cls}" x="${round(pad.x - w / 2)}" y="${round(pad.y - h / 2)}" width="${round(w)}" height="${round(h)}" rx="${round(radius)}"/>`
  const [holeW, holeH] = holeSize(part, pad)
  const drill = pad.drill ? `<rect class="cv-drill" x="${round(pad.x - holeW / 2)}" y="${round(pad.y - holeH / 2)}" width="${round(holeW)}" height="${round(holeH)}" rx="${round(pad.drill / 2)}"/>` : ''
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

function schPinLabel(part, pins, pin) {
  const { side, name, num } = pinLabels(part, pins, pin)
  const anchor = side === 'l' ? ' ta-start' : side === 'r' ? ' ta-end' : ''
  return `${name ? textSvg(name.x, name.y, pin.name, name.size, `cv-pname${anchor}`) : ''}${num ? textSvg(num.x, num.y, pin.num, num.size, 'cv-pnum') : ''}`
}

const boardOutline = ({ x = 0, y = 0, w = 50, h = 40, ...rest }) => ringsSvgPath([outlinePolygon({ ...rest, x, y, w, h })])

function partArt(design, part, cls) {
  const shapes = (defOf(design, part)?.draw || []).map(shape => shapeSvg(part, shape)).join('')
  const isBoard = design.kind === 'pcb'
  const pads = isBoard ? pinsOf(design, part).map(pad => padShapeSvg(part, pad)).join('') : ''
  const { size, ref, value } = partLabels(design, part, partBox(design, part))
  const valueText = !isBoard && part.value ? textSvg(part.x + value[0], part.y + value[1], part.value, size) : ''
  return `<g class="cv-dt ${cls}">${shapes}${pads}${textSvg(part.x + ref[0], part.y + ref[1], part.ref, size)}${valueText}</g>`
}

function diffArt(row, before, after) {
  const { type, what } = row
  if (what === 'track' || what === 'wire') return `<path class="cv-dt ${type}" style="stroke-width:${row.piece.width}px" d="${row.piece.segs.map(({ a, b }) => pathData([a, b])).join('')}"/>`
  if (what === 'via') return `<circle class="cv-dt ${type} fill" cx="${row.via.x}" cy="${row.via.y}" r="${row.via.size / 2}"/>`
  if (what === 'net') return row.pads.map(pad => `<circle class="cv-dt changed" cx="${pad.x}" cy="${pad.y}" r="${round(Math.max(pad.rw, pad.rh) * 0.65)}"/>`).join('')
  if (what === 'outline') return `<path class="cv-dt removed" d="${boardOutline(row.old)}"/><path class="cv-dt changed" d="${boardOutline(row.outline)}"/>`
  if (what === 'sheet') return `<path class="cv-dt ${type}" d="${pathData([[row.box[0], row.box[1]], [row.box[2], row.box[1]], [row.box[2], row.box[3]], [row.box[0], row.box[3]]])}Z"/>`
  if (what === 'text' || what === 'label') {
    const note = (item, design, cls) => `<g class="cv-dt ${cls}">${what === 'label' ? textSvg(item.x, item.y - 0.7, item.name, LABEL_SIZE) : textSvg(item.x, item.y, item.text, noteSize(design, item))}</g>`
    return `${row.old ? note(row.old, before, 'removed') : ''}${note(row.note, type === 'removed' ? before : after, type)}`
  }
  if (what !== 'part') return ''
  if (type === 'removed') return partArt(before, row.part, type)
  const { old, part } = row
  const moved = old && Math.hypot(part.x - old.x, part.y - old.y) > 0.02
  return `${row.reshaped ? partArt(before, old, 'removed') : ''}${moved ? `<path class="cv-dt changed" d="${pathData([[old.x, old.y], [part.x, part.y]])}"/>` : ''}${partArt(after, part, type)}`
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
    layer: 'F.Cu', trackWidth: 0.25, grid: nearest(GRIDS[kind][unit], GRID[kind]), showRats: true,
    flipBend: false, freeAngle: false, snapPin: null, hoverInfo: '',
    draft: null, zoneDraft: null, zoneEdit: null, pending: null, marquee: null, ruler: null, cursor: [0, 0], raw: [0, 0], box: null,
    float: null, hoverId: '', inside: false, spacePan: false,
    undo: [], redo: [], issues: [], hints: [], checks: false, stale: false, focus: null, hiddenLevels: new Set(), hiddenLayers: new Set(), dirty: false, saving: false,
    base: null, versions: [], diffHidden: new Set(), diffOpen: true, diffFocus: null
  }

  host.innerHTML = `<div class="cv-pane">
    <div class="cv-bar" role="toolbar" aria-label="Edit">
      ${paneTag(kind)}
      <button class="btn sm icon" data-do="undo" title="Undo (⌘Z)">${icon('undo')}</button>
      <button class="btn sm icon" data-do="redo" title="Redo (⌘⇧Z)">${icon('redo')}</button>
      <span class="cv-sep"></span>
      <button class="btn sm icon" data-do="fit" title="Fit view (0)">${icon('expand')}</button>
      <button class="btn sm icon" data-do="rotate" title="Rotate 90° (R)">${icon('rotateCw')}</button>
      ${kind === 'pcb' ? `<button class="btn sm icon" data-do="flip" title="Flip footprint side (B)">${icon('flipSide')}</button>` : `<button class="btn sm icon" data-do="mirror" title="Mirror part (X)">${icon('flipSide')}</button>`}
      <button class="btn sm icon" data-do="dup" title="Duplicate (⌘D)">${icon('copy')}</button>
      <button class="btn sm icon" data-do="delete" title="Delete (Del)">${icon('trash')}</button>
      <span class="cv-sep"></span>
      ${kind === 'pcb' ? '<button class="btn sm" data-do="layer" title="Layers (F for the next one)" aria-haspopup="true"></button><button class="btn sm mono" data-do="width" title="Track width (W / Shift+W), hold to type"></button><label class="cv-follow" title="New tracks take the width of the track or pad they start on"><input type="checkbox" data-follow>Follow</label><button class="btn sm" data-do="trackStyle"></button>' : ''}
      <button class="btn sm mono" data-do="grid" title="Grid snap size, hold to type"></button>
      <span class="cv-sep"></span>
      ${kind === 'pcb' ? `<button class="btn sm" data-do="pour" title="Toggle full board pour">${icon('pcbPour')}<span class="cv-blbl">Pour</span></button><button class="btn sm" data-do="autoroute" title="Auto-route within the design rules (Shift: re-route all)">${icon('pcbAutoRoute')}<span class="cv-blbl">Route</span></button>` : ''}
      <button class="btn sm icon" data-do="clean" title="Tidy up" aria-haspopup="menu">${icon('broom')}</button>
      <button class="btn sm cv-check" data-do="check" title="${CHECK_NAMES[kind][1]} (K)"${kind === 'pcb' ? ' aria-haspopup="dialog"' : ''}>${icon('check')}${CHECK_NAMES[kind][0]}</button>
      ${kind === 'sch' ? `<button class="btn sm" data-do="simulate" title="Simulate (S)" aria-pressed="false">${icon('wave')}<span class="cv-blbl">Simulate</span></button>` : ''}
      <span class="cv-grow"></span>
      ${kind === 'sch' ? `<button class="btn sm" data-do="sync" title="Sync schematic to PCB">${icon('syncPcb')}<span class="cv-blbl">Update PCB</span></button>` : ''}
      <button class="btn sm" data-do="compare" title="Compare with a version">${icon('compare')}<span class="cv-blbl">Compare</span></button>
      <button class="btn sm" data-do="bom" title="Bill of Materials">${icon('bomList')}<span class="cv-blbl">BOM</span></button>
      <button class="btn sm icon" data-do="export" title="Export PDF / KiCad / Gerber / BOM">${icon('upload')}</button>
    </div>
    ${kind === 'sch' ? '<section class="cv-sim" aria-label="Simulation" hidden></section>' : ''}
    <div class="cv-diff" hidden><div class="cv-diff-head"></div><div class="cv-diff-list"></div></div>
    <div class="cv-body">
      <div class="cv-rail" role="toolbar" aria-label="Tools and view" aria-orientation="vertical">
        ${TOOLS[kind].map(([id, ic, title]) => `<button class="btn sm icon" data-tool="${id}" title="${title}">${icon(ic)}</button>`).join('')}
        <span class="cv-sep"></span>
        <button class="btn sm mono" data-do="unit" title="Unit: mm or thou (Q)"></button>
        <button class="btn sm icon" data-do="nets" title="Inspect & highlight nets">${icon('nets')}</button>
        ${kind === 'pcb' ? `<button class="btn sm icon" data-do="rats" title="Toggle ratsnest airwires">${icon('pcbRats')}</button><button class="btn sm icon" data-do="outline" title="Board outline size">${icon('pcbOutline')}</button><button class="btn sm icon" data-do="rules" title="Design rules">${icon('sliders')}</button>` : ''}
        <button class="btn sm icon" data-do="mark" title="Highlight for AI (H)">${icon('flame')}</button>
        <span class="cv-grow"></span>
        <button class="btn sm icon" data-do="help" title="Keyboard shortcuts (?)">${icon('helpCircle')}</button>
      </div>
      <svg class="cv-svg ${kind}" tabindex="0"></svg>
      <aside class="cv-side">
        ${kind === 'sch' ? '<section class="cv-part-panel" aria-label="Properties" hidden></section>' : ''}
        <section class="cv-checks" aria-label="${CHECK_NAMES[kind][1]}" hidden></section>
        ${kind === 'sch' ? '<section class="cv-log" aria-label="Simulation log" hidden></section>' : ''}
      </aside>
      ${kind === 'sch' ? '<div class="cv-faces" aria-label="Displays" hidden></div><div class="cv-wins" hidden></div>' : ''}
    </div>
    ${kind === 'sch' ? '<div class="cv-sheets" role="toolbar" aria-label="Sheets"></div>' : ''}
  </div>`
  const svg = $('svg.cv-svg', host)
  view.paneEl = $('.cv-pane', host)
  const statusEl = document.createElement('div')
  statusEl.className = 'cv-status'
  statusEl.setAttribute('role', 'group')
  statusEl.setAttribute('aria-label', `${PANES[kind][1]} status`)
  statusEl.innerHTML = `<span class="mono small muted cv-coords" data-coords></span><span class="cv-status-kind" title="${PANES[kind][1]}">${icon(PANES[kind][0])}</span><div class="chips" data-status></div>`
  view.statusEl = statusEl
  const coordsEl = $('[data-coords]', statusEl)
  const chipsEl = $('[data-status]', statusEl)

  const at = event => {
    const matrix = svg.getScreenCTM().inverse()
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix)
    return [point.x, point.y]
  }
  const snapped = point => point.map(value => snap(value, view.grid))

  const updateCoords = () => {
    const [x, y] = view.cursor
    const parts = [`${size(x, COARSE[unit])}, ${size(y, COARSE[unit])}`]
    if (view.hoverInfo) parts.unshift(view.hoverInfo)
    if (view.draft) parts.push('Space: flip bend')
    if (view.zoneDraft?.length > 2) parts.push('Enter: close zone')
    coordsEl.textContent = parts.join(' · ')
  }

  const panTo = (x, y) => {
    if (!view.box) return
    view.box = [x - view.box[2] / 2, y - view.box[3] / 2, view.box[2], view.box[3]]
    applyBox()
  }

  let cachedBstate = null
  let cachedBstateDesign = null
  let cachedSnets = null
  let cachedSnetsDesign = null
  let cachedDiff = null
  let cachedMarks = null
  let job = null
  const showJob = () => {
    for (const [action, tasks] of [['autoroute', ['route']], ['clean', TIDY_TASKS], ['check', ['check']]]) {
      const button = $(`[data-do="${action}"]`, host)
      const busy = tasks.includes(job?.task)
      if (!button || busy === button.classList.contains('busy')) continue
      button.classList.toggle('busy', busy)
      button.setAttribute('aria-busy', String(busy))
      const mark = $('svg.i, .spin', button)
      if (busy) mark.outerHTML = '<span class="spin"></span>'
      else mark.outerHTML = icon({ clean: 'broom', check: 'check', autoroute: 'pcbAutoRoute' }[action])
      const label = $('.cv-blbl', button)
      if (label) label.textContent = busy ? 'Stop' : 'Route'
    }
  }
  const stopJob = note => {
    if (!job) return
    job.cancel()
    if (note) toast(note, 'warn')
  }
  const inBackground = async (task, options) => {
    if (job) {
      stopJob(job.task === task ? 'Stopped' : 'Stopped, click again')
      return null
    }
    const before = JSON.stringify(view.design)
    job = startTask(task, view.design, options)
    showJob()
    const out = await job.done.catch(error => toast(error.message, 'bad'))
    job = null
    showJob()
    if (!out || !host.isConnected) return null
    if (!drag && !view.float && JSON.stringify(view.design) === before) return out
    toast('Board changed, run again', 'warn')
    return null
  }
  const invalidateState = () => {
    stopJob('Board changed, stopped')
    cachedBstate = null
    cachedSnets = null
    cachedDiff = null
    cachedMarks = null
    view.focus = null
    view.stale = true
    sim?.changed()
  }
  const getDiff = d => {
    const live = drag?.moved || view.float
    if (!live && cachedDiff?.design === d && cachedDiff.base === view.base) return cachedDiff.rows
    const rows = (kind === 'sch' ? diffSheets : diffBoards)(view.base, d)
    cachedDiff = live ? null : { design: d, base: view.base, rows }
    return rows
  }
  const isMoving = () => Boolean(drag?.moved || view.float)
  let shownPours = []
  const getBoardState = d => {
    if (!d) return null
    if (!isMoving() && cachedBstate && cachedBstateDesign === d) return cachedBstate
    if (isMoving()) {
      const poured = new Set(normalizePours(d).map(pour => pour.net))
      const state = boardState(d)
      return { ...state, ratsnest: state.ratsnest.filter(line => !poured.has(line.net)) }
    }
    cachedBstate = boardState(d, { pours: true })
    cachedBstateDesign = d
    return cachedBstate
  }
  const getSchNets = d => {
    if (!d) return null
    if (!drag?.moved && !view.float && cachedSnets && cachedSnetsDesign === d) return cachedSnets
    const res = schematicNets(d)
    if (!drag?.moved && !view.float) { cachedSnets = res; cachedSnetsDesign = d }
    return res
  }

  const sim = kind === 'sch' ? createSim({
    panel: $('.cv-sim', host),
    layer: $('.cv-wins', host),
    facesEl: $('.cv-faces', host),
    logEl: $('.cv-log', host),
    svg,
    project,
    getDesign: () => view.design,
    getNets: () => getSchNets(view.design),
    isFree: () => view.tool === 'select' && !view.pending && !view.float && !view.spacePan,
    onState: state => {
      const button = $('[data-do="simulate"]', host)
      button.classList.toggle('primary', state !== 'off')
      button.setAttribute('aria-pressed', String(state !== 'off'))
    },
    onIssue: ids => {
      const parts = view.design.parts.filter(({ id }) => ids.includes(id))
      if (!parts.length) return
      select(parts.map(({ id }) => id))
      panTo(parts[0].x, parts[0].y)
    },
    onFix: ids => {
      select(ids)
      partPanel.focus('#cvsim')
    }
  }) : null
  const partPanel = kind === 'sch' ? createPartPanel({
    host: $('.cv-part-panel', host),
    project,
    getDesign: () => view.design,
    onChange: mutate => change(mutate),
    onClose: () => {
      select([])
      svg.focus()
    }
  }) : null
  let isPressed = false
  const syncPart = () => {
    if (!partPanel || isPressed || drag || view.float || !view.design) return
    const panelEl = $('.cv-part-panel', host)
    const wasHidden = panelEl.hidden
    const before = svg.getBoundingClientRect()
    partPanel.sync(view.selected)
    if (panelEl.hidden === wasHidden || !view.box || !before.width) return
    const [x, y, w, h] = view.box
    const scale = Math.min(before.width / w, before.height / h)
    const after = svg.getBoundingClientRect()
    view.box = [x + w / 2 - before.width / scale / 2, y + h / 2 - before.height / scale / 2, after.width / scale, after.height / scale]
    const part = !panelEl.hidden && view.design.parts.find(({ id }) => view.selected.has(id))
    if (part) {
      const side = $('.cv-side', host).getBoundingClientRect()
      const isBelow = side.left < after.right - 1
      const room = [isBelow ? after.width : side.left - after.left, isBelow ? side.top - after.top : after.height]
      const over = [(part.x - view.box[0]) * scale - room[0] + PART_MARGIN, (part.y - view.box[1]) * scale - room[1] + PART_MARGIN]
      if (over[0] > 0) view.box[0] += over[0] / scale
      if (over[1] > 0 && isBelow) view.box[1] += over[1] / scale
    }
    applyBox()
  }

  const activeSheet = () => {
    const { sheets } = view.design
    return view.box ? nearestSheet(sheets, view.box[0] + view.box[2] / 2, view.box[1] + view.box[3] / 2) : sheets[0]
  }
  const fitBoxes = boxes => {
    const pad = 6
    const [left, top] = [0, 1].map(side => Math.min(...boxes.map(box => box[side])) - pad)
    const [right, bottom] = [2, 3].map(side => Math.max(...boxes.map(box => box[side])) + pad)
    view.box = [left, top, right - left, bottom - top]
    applyBox()
  }
  const goSheet = sheet => sheet && fitBoxes([sheetBox(sheet)])
  const stepSheet = by => {
    const { sheets } = view.design
    goSheet(sheets[sheets.indexOf(activeSheet()) + by])
  }

  const fit = () => {
    const d = view.design
    if (!d) return
    if (kind === 'sch') return goSheet(activeSheet())
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
    const addPt = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (y < minY) minY = y
      if (y > maxY) maxY = y
    }
    if (d.outline) {
      const ox = Number.isFinite(d.outline.x) ? d.outline.x : 0
      const oy = Number.isFinite(d.outline.y) ? d.outline.y : 0
      const ow = Number.isFinite(d.outline.w) ? d.outline.w : 50
      const oh = Number.isFinite(d.outline.h) ? d.outline.h : 40
      addPt(ox - 4, oy - 4)
      addPt(ox + ow + 4, oy + oh + 4)
    }
    for (const part of d.parts || []) {
      const pad = kind === 'pcb' ? 3 : 8
      addPt(part.x - pad, part.y - pad)
      addPt(part.x + pad, part.y + pad)
    }
    for (const label of d.labels || []) addPt(label.x, label.y)
    for (const wire of d.wires || []) for (const [x, y] of wire.points || []) addPt(x, y)
    for (const tr of d.tracks || []) for (const [x, y] of tr.points || []) addPt(x, y)
    for (const via of d.vias || []) addPt(via.x, via.y)
    if (!Number.isFinite(minX)) { minX = 0; minY = 0; maxX = 100; maxY = 70 }
    const minW = kind === 'pcb' ? 20 : 40
    const minH = kind === 'pcb' ? 15 : 30
    view.box = [minX, minY, Math.max(maxX - minX, minW), Math.max(maxY - minY, minH)]
    applyBox()
  }
  const sheetBar = $('.cv-sheets', host)
  let drawnSheets = ''
  const markSheet = () => {
    if (!sheetBar) return
    const current = activeSheet().id
    $$('[data-sheet]', sheetBar).forEach(tab => {
      const on = tab.dataset.sheet === current
      if (on === tab.classList.contains('on')) return
      tab.classList.toggle('on', on)
      tab.setAttribute('aria-pressed', String(on))
      if (on) tab.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }
  const renderSheets = () => {
    if (!sheetBar) return
    const { sheets } = view.design
    const html = `${sheets.length > 1 ? `<button type="button" class="btn sm icon" data-sheetdo="all" title="Show all sheets" aria-label="Show all sheets">${icon('grid')}</button>` : ''}${sheets.map((sheet, index) => `<button type="button" class="cv-sheet" data-sheet="${sheet.id}" title="${esc(sheet.name)} · ${sheet.paper} ${sheet.orientation}"><span class="muted mono">${index + 1}</span><span class="ellipsis">${esc(sheet.name)}</span></button>`).join('')}<button type="button" class="btn sm icon" data-sheetdo="add" title="Add sheet" aria-label="Add sheet">${icon('plus')}</button><button type="button" class="btn sm icon" data-sheetdo="edit" title="Sheet settings" aria-label="Sheet settings">${icon('settings')}</button>${sheets.length > 1 ? `<button type="button" class="btn sm icon" data-sheetdo="delete" title="Delete sheet" aria-label="Delete sheet">${icon('trash')}</button>` : ''}`
    if (html !== drawnSheets) sheetBar.innerHTML = drawnSheets = html
    markSheet()
  }
  const changeSheets = (mutate, target) => {
    const copy = structuredClone(view.design)
    let id = target
    try {
      id = mutate(copy)?.id || target
    } catch (error) {
      toast(error.message, 'warn')
      return false
    }
    change(design => Object.assign(design, copy))
    select([])
    goSheet(view.design.sheets.find(sheet => sheet.id === id) || view.design.sheets.at(-1))
    return true
  }
  const dropSheet = async sheet => {
    const { parts, wires, labels, texts } = splitSheets(view.design).find(group => group.sheet.id === sheet.id)
    const count = parts.length + wires.length + labels.length + texts.length
    const content = count ? ` with ${count} item${count > 1 ? 's' : ''}` : ''
    if (!await confirmBox('Delete sheet', `Delete ${sheet.name}${content}? Undo brings it back.`)) return
    if (!view.design.sheets.some(other => other.id === sheet.id)) return
    changeSheets(design => removeSheet(design, sheet.id))
  }
  const editSheet = sheet => {
    const option = (value, current) => `<option ${value === current ? 'selected' : ''}>${value}</option>`
    const m = modal('Sheet', `
      <div class="field"><label for="cvsname">Name</label><input class="input" id="cvsname" maxlength="40" value="${esc(sheet.name)}" data-nodraft></div>
      <div class="row" style="gap:8px">
        <div class="field" style="flex:1"><label for="cvspaper">Paper</label><select class="input" id="cvspaper">${Object.keys(PAPERS).map(paper => option(paper, sheet.paper)).join('')}</select></div>
        <div class="field" style="flex:1"><label for="cvsturn">Orientation</label><select class="input" id="cvsturn">${ORIENTATIONS.map(turn => option(turn, sheet.orientation)).join('')}</select></div>
      </div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const apply = () => {
      const values = { name: $('#cvsname', m).value.trim() || sheet.name, paper: $('#cvspaper', m).value, orientation: $('#cvsturn', m).value }
      if (changeSheets(design => updateSheet(design, sheet.id, values), sheet.id)) closeLayer()
    }
    $('#ok', m).addEventListener('click', apply)
    $('#cvsname', m).addEventListener('keydown', event => event.key === 'Enter' && apply())
    $('#cvsname', m).select()
  }
  sheetBar?.addEventListener('click', event => {
    if (!view.design || view.float) return
    const tab = event.target.closest('[data-sheet]')
    if (tab) return goSheet(view.design.sheets.find(sheet => sheet.id === tab.dataset.sheet))
    const action = event.target.closest('[data-sheetdo]')?.dataset.sheetdo
    if (action === 'all') fitBoxes(view.design.sheets.map(sheetBox))
    if (action === 'add') changeSheets(design => addSheet(design))
    if (action === 'edit') editSheet(activeSheet())
    if (action === 'delete') dropSheet(activeSheet())
  })
  sheetBar?.addEventListener('dblclick', event => {
    const tab = event.target.closest('[data-sheet]')
    if (tab && view.design) editSheet(view.design.sheets.find(sheet => sheet.id === tab.dataset.sheet))
  })
  sheetBar?.addEventListener('contextmenu', event => {
    const tab = event.target.closest('[data-sheet]')
    if (!tab || !view.design || view.float) return
    event.preventDefault()
    const { sheets } = view.design
    const index = sheets.findIndex(sheet => sheet.id === tab.dataset.sheet)
    const sheet = sheets[index]
    showCtx(event.clientX, event.clientY, [
      { icon: 'settings', label: 'Sheet settings', fn: () => editSheet(sheet) },
      ...(index ? [{ icon: 'swap', label: 'Move left', fn: () => changeSheets(design => moveSheet(design, sheet.id, -1), sheet.id) }] : []),
      ...(index < sheets.length - 1 ? [{ icon: 'swap', label: 'Move right', fn: () => changeSheets(design => moveSheet(design, sheet.id, 1), sheet.id) }] : []),
      ...(sheets.length > 1 ? ['-', { icon: 'trash', label: 'Delete sheet', danger: true, fn: () => dropSheet(sheet) }] : [])
    ])
  })

  const diffBar = $('.cv-diff', host)
  let drawnDiff = []
  const renderDiff = rows => {
    diffBar.hidden = !rows
    svg.classList.toggle('compare', Boolean(rows))
    $('[data-do="compare"]', host).classList.toggle('primary', Boolean(rows))
    if (!rows) return
    const drawn = [rows, view.diffFocus, view.diffOpen, [...view.diffHidden].join(), view.versions, compareWith, versionName]
    if (drawn.every((value, index) => value === drawnDiff[index])) return
    drawnDiff = drawn
    const head = diffHead({ versions: view.versions, baseName: compareWith, current: versionName, rows, hidden: view.diffHidden, open: view.diffOpen })
    const headEl = $('.cv-diff-head', diffBar)
    if (headEl.dataset.key !== head) {
      const focused = document.activeElement?.closest?.('.cv-diff-head') === headEl ? [...headEl.children].indexOf(document.activeElement) : -1
      headEl.innerHTML = headEl.dataset.key = head
      headEl.children[focused]?.focus()
    }
    const list = $('.cv-diff-list', diffBar)
    list.hidden = !view.diffOpen
    if (view.diffOpen) list.innerHTML = diffList(rows, view.diffHidden, view.diffFocus)
  }
  const setCompare = async name => {
    compareWith = name
    compareProject = project
    view.diffFocus = null
    if (!name) {
      view.base = null
      return render()
    }
    const loaded = await run(Promise.all([loadVersions(project), loadVersionDesign(project, name, file)])).catch(() => null)
    if (compareWith !== name || !views.includes(view)) return
    if (loaded) {
      view.versions = loaded[0].list
      view.base = normalize(loaded[1].design)
      return render()
    }
    compareAll('')
  }
  diffBar.addEventListener('change', event => {
    if (event.target.matches('[data-diffbase]')) compareAll(event.target.value)
  })
  diffBar.addEventListener('click', event => {
    if (event.target.closest('[data-diffclose]')) return compareAll('')
    if (event.target.closest('[data-difflist]')) view.diffOpen = !view.diffOpen
    const type = event.target.closest('[data-difftype]')?.dataset.difftype
    if (type && !view.diffHidden.delete(type)) view.diffHidden.add(type)
    const row = event.target.closest('[data-diffrow]')
    if (row) {
      const { rows } = cachedDiff || { rows: getDiff(view.design) }
      view.diffFocus = rows[Number(row.dataset.diffrow)] || null
      if (view.diffFocus) panTo(...view.diffFocus.at)
    }
    const index = row?.dataset.diffrow
    const scroll = $('.cv-diff-list', diffBar).scrollTop
    render()
    if (!index) return
    $('.cv-diff-list', diffBar).scrollTop = scroll
    $(`[data-diffrow="${index}"]`, diffBar)?.focus({ preventScroll: true })
  })

  const plainIssue = ({ text }) => text.replace(/ \[[^\]]*\]$/, '')
  const issueList = () => [...view.issues, ...view.hints].map((issue, index) => ({ issue, index })).sort((a, b) => issueRank(a.issue) - issueRank(b.issue) || a.index - b.index).map(({ issue }) => issue)
  const shownIssues = () => issueList().filter(({ level }) => !view.hiddenLevels.has(level))
  const issueMarks = () => cachedMarks ||= view.issues.slice().sort((a, b) => issueRank(a) - issueRank(b)).slice(0, MAX_MARKS).flatMap(issue => {
    const place = locateIssue(view.design, issue)
    return place ? [{ level: issue.level, spots: place.spots }] : []
  })

  const focusIssue = issue => {
    const place = locateIssue(view.design, issue)
    if (!place) {
      view.focus = null
      render()
      return toast('No single spot for this one')
    }
    const { box, layers } = place
    if (layers.length && !layers.includes(view.layer)) [view.layer] = layers
    const ratio = svg.clientHeight / (svg.clientWidth || 1) || 1
    const width = Math.max(FOCUS_WIDTH[kind], (box[2] - box[0]) * 1.6, (box[3] - box[1]) * 1.6 / ratio)
    const [x, y] = [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]
    view.box = [x - width / 2, y - width * ratio / 2, width, width * ratio]
    view.selected = new Set()
    shared = []
    view.focus = { text: issue.text, level: issue.level, ids: new Set(place.ids), other: place.other, spots: place.spots, fresh: true }
    applyBox()
    render()
    view.focus.fresh = false
  }
  const stepIssue = by => {
    const list = shownIssues()
    if (!list.length) return
    const now = list.findIndex(issue => issue.text === view.focus?.text)
    focusIssue(list[now < 0 ? by > 0 ? 0 : list.length - 1 : (now + by + list.length) % list.length])
  }

  const checksEl = $('.cv-checks', host)
  let drawnChecks = ''
  const renderChecks = () => {
    checksEl.hidden = !view.checks
    if (!view.checks) return
    const all = issueList()
    const list = shownIssues()
    const levelChips = Object.entries(LEVELS).map(([level, [tone, ic, title]]) => {
      const count = all.filter(issue => issue.level === level).length
      return count ? `<button type="button" class="chip ${tone} ${view.hiddenLevels.has(level) ? 'off' : ''}" data-level="${level}" title="${title}" aria-pressed="${!view.hiddenLevels.has(level)}">${icon(ic)}${count}</button>` : ''
    }).join('')
    const html = `<div class="cv-checks-head"><b>${CHECK_NAMES[kind][0]}</b>${levelChips}<span class="cv-grow"></span>
      ${kind === 'pcb' ? `<button type="button" class="btn sm mono" data-do="checks" title="Choose the checks (Shift+K)">${view.picked}/${CHECK_COUNT}</button>` : ''}
      <button type="button" class="btn sm icon" data-issuestep="-1" title="Previous ([)" aria-label="Previous">${icon('chevronUp')}</button>
      <button type="button" class="btn sm icon" data-issuestep="1" title="Next (])" aria-label="Next">${icon('chevronDown')}</button>
      <button type="button" class="btn sm icon ${view.stale ? 'primary' : ''}" data-do="check" title="Check again (K)" aria-label="Check again">${icon('refresh')}</button>
      <button type="button" class="btn sm icon" data-do="issues" title="Close" aria-label="Close">${icon('x')}</button></div>
      <div class="cv-checks-list">${list.map((issue, index) => `<button type="button" class="cv-issue ${LEVELS[issue.level][0]} ${view.focus?.text === issue.text ? 'on' : ''}" data-issue="${index}">${icon(LEVELS[issue.level][1])}<span>${esc(plainIssue(issue))}</span></button>`).join('') || empty('check', 'Clean')}</div>`
    if (html === drawnChecks) return
    const scroll = $('.cv-checks-list', checksEl)?.scrollTop || 0
    const held = checksEl.contains(document.activeElement) ? document.activeElement.dataset : null
    checksEl.innerHTML = drawnChecks = html
    $('.cv-checks-list', checksEl).scrollTop = scroll
    $('.cv-issue.on', checksEl)?.scrollIntoView({ block: 'nearest' })
    const again = held?.issue ? `[data-issue="${held.issue}"]` : held?.issuestep ? `[data-issuestep="${held.issuestep}"]` : held?.level ? `[data-level="${held.level}"]` : ''
    if (again) $(again, checksEl)?.focus({ preventScroll: true })
  }
  checksEl.addEventListener('click', event => {
    const row = event.target.closest('[data-issue]')
    if (row) return focusIssue(shownIssues()[Number(row.dataset.issue)])
    const step = event.target.closest('[data-issuestep]')
    if (step) return stepIssue(Number(step.dataset.issuestep))
    const level = event.target.closest('[data-level]')?.dataset.level
    if (!level) return
    if (!view.hiddenLevels.delete(level)) view.hiddenLevels.add(level)
    render()
  })

  const applyBox = () => {
    svg.setAttribute('viewBox', view.box.join(' '))
    markSheet()
  }
  const zoom = (factor, center = null) => {
    if (!view.box) return
    const [bx, by, bw, bh] = view.box
    const widest = kind === 'sch' ? Math.max(3000, view.design.sheets.length * 1600) : 3000
    if (bw * factor < 5 || bw * factor > widest) return
    const [x, y] = center || [bx + bw / 2, by + bh / 2]
    view.box = [x - (x - bx) * factor, y - (y - by) * factor, bw * factor, bh * factor]
    applyBox()
  }

  const marked = item => view.design.highlights.some(mark => mark.targets.includes(item.id) || mark.targets.includes(item.ref))
  const focusClass = ({ id }) => !view.focus?.ids.has(id) ? '' : id === view.focus.other ? 'focus other' : 'focus'
  const classes = (item, base) => `${base} ${view.selected.has(item.id) || (item.ref && shared.includes(item.ref)) ? 'sel' : ''} ${marked(item) ? 'mark' : ''} ${focusClass(item)}`

  function render() {
    const d = view.design
    if (kind === 'pcb' && !trackLayers(d).includes(view.layer)) view.layer = trackLayers(d)[0]
    if (!d) return
    view.hiddenLayers.delete(view.layer)
    const isShown = layer => !view.hiddenLayers.has(layer)
    const hasSilk = kind === 'sch' || isShown(SILK)
    const g = view.grid
    const dotR = kind === 'sch' ? 0.12 : Math.max(0.04, g * 0.08)
    const out = [`<defs><pattern id="cvg-${uid}" width="${g}" height="${g}" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="${dotR}" class="cv-dot"/></pattern></defs>`]
    if (kind === 'sch') d.sheets.forEach((sheet, index) => {
      const [width, height] = sheetSize(sheet)
      const { lines, texts } = sheetFrame(sheet, index, d.sheets.length, file.replace(/\.ahsch$/, ''))
      out.push(`<path class="cv-paper" d="M${sheet.x} ${sheet.y}h${width}v${height}h${-width}Z"/><rect class="cv-grid" x="${sheet.x}" y="${sheet.y}" width="${width}" height="${height}" fill="url(#cvg-${uid})"/>`)
      out.push(`<path class="cv-frame" d="${lines.map(pathData).join('')}"/>${texts.map(text => textSvg(text.x, text.y, text.text, text.size, 'cv-title')).join('')}`)
    })
    const bstate = kind === 'pcb' ? getBoardState(d) : null
    const snets = kind === 'sch' ? getSchNets(d) : null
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
      const outline = view.zoneEdit?.outline || d.outline
      const { x: ox, y: oy, w: ow, h: oh } = outline
      const boardPath = boardOutline(outline)
      out.push(`<path class="cv-substrate" d="${boardPath}"/><rect class="cv-grid" x="-5000" y="-5000" width="10000" height="10000" fill="url(#cvg-${uid})"/>`)
      if (!isMoving()) shownPours = computeAllPours(d, bstate.pads, { step: 0.25 })
      for (const p of [...shownPours].sort((a, b) => (a.pour.layer === view.layer) - (b.pour.layer === view.layer))) {
        if (!p.rings.length || !isShown(p.pour.layer)) continue
        const pdim = p.pour.layer !== view.layer ? 'dim' : ''
        const nh = activeNet && p.pour.net === activeNet ? 'net-hl' : ''
        out.push(`<path class="cv-pour-fill ${layerClass(p.pour.layer)} ${pdim} ${nh}" fill-rule="evenodd" d="${ringsSvgPath(p.rings)}"/>`)
      }
      out.push(`<g data-id="${OUTLINE}" class="${classes({ id: OUTLINE }, 'cv-edge')}"><path class="cv-outline" d="${boardPath}"/><path class="cv-hitline" style="stroke-width:1.2px" d="${boardPath}"/></g>`)
      const pourList = normalizePours(d)
      const pourLabel = pourList.length ? ` · Pour ${pourList.map(p => `${layerLabel(p.layer)} (${p.net})`).join(' + ')}` : ''
      out.push(textSvg(ox + ow / 2, oy - 1.2, `${ow} × ${oh} mm${pourLabel}`, 1.2, 'cv-dim'))
    }
    const lineSvg = (item, base, width, hitW, smooth = false) => {
      const segs = selectedSegs(view.selected, item)
      const dAttr = smooth ? trackSvgPath(item.points, trackCornerRadius(item)) : pathData(item.points)
      const overlay = (segs ?? []).map(index => `<path class="cv-segsel" style="stroke-width:${width}px" d="${pathData(smooth ? trackPart(item.points, trackCornerRadius(item), index) : [item.points[index], item.points[index + 1]])}"/>`).join('')
      return `<g data-id="${item.id}" class="${classes(item, 'cv-line')}"><path class="${base}"${kind === 'pcb' ? ` style="stroke-width:${width}px"` : ''} d="${dAttr}"/>${overlay}<path class="cv-hitline" stroke-width="${hitW}" d="${dAttr}"/></g>`
    }
    const track = item => {
      const dim = item.layer !== view.layer ? 'dim' : ''
      const nh = activeNet && (item.net === activeNet || activeRoots?.has(bstate.groups.find(item.id))) ? 'net-hl' : ''
      return lineSvg(item, `cv-track ${layerClass(item.layer)} ${dim} ${nh}`, item.width, Math.max(item.width + 0.5, 0.9), true)
    }
    for (const item of (d.tracks || []).filter(({ layer }) => isShown(layer)).sort((a, b) => (a.layer === view.layer) - (b.layer === view.layer))) out.push(track(item))
    for (const wire of d.wires || []) out.push(lineSvg(wire, `cv-wire ${activeWireIds.has(wire.id) ? 'net-hl' : ''}`, 0.25, 1.1))
    if (kind === 'sch') for (const [jx, jy] of junctionsOf(d.wires || [])) out.push(`<circle class="cv-junc" cx="${jx}" cy="${jy}" r="${JUNCTION_RADIUS}"/>`)
    const padNets = bstate ? new Map(bstate.pads.map(p => [p.key, p.net])) : null
    for (const part of d.parts) {
      const def = defOf(d, part)
      const body = hasSilk ? (def?.draw || []).map(shape => shapeSvg(part, shape)) : []
      const sideShown = kind === 'sch' || isShown(part.side === 'B' ? 'B.Cu' : 'F.Cu')
      const pins = pinsOf(d, part).filter(pin => sideShown || pin.drill)
      if (kind === 'pcb' && !pins.length && !(hasSilk && sideShown)) continue
      const mainPads = kind === 'pcb' ? primaryPads(pins) : null
      const showPinNames = kind === 'sch' && showsPinNames(pins)
      body.push(...pins.map(pin => {
        if (kind === 'pcb') return padShapeSvg(part, pin)
        const label = showPinNames ? schPinLabel(part, pins, pin) : ''
        const isConn = connectedPins?.has(pin.key) || wireSegs.some(([a, b]) => segmentDistance([pin.x, pin.y], a, b) < 0.05) || (d.labels || []).some(l => Math.hypot(l.x - pin.x, l.y - pin.y) < 0.05)
        const hl = activePins?.has(pin.key)
        const dot = !isConn || hl ? `<circle class="cv-pin ${hl ? 'net-hl' : ''}" cx="${pin.x}" cy="${pin.y}" r="${hl ? 0.55 : 0.35}"/>` : ''
        return `${dot}${label}`
      }))
      if (kind === 'pcb') for (const pin of mainPads) body.push(padLabelSvg(part, pin, { net: padNets?.get(pin.key) || '', activeNet }))
      const box = partBox(d, part, pins)
      const [minX, minY, maxX, maxY] = box
      const hit = `<rect class="cv-hit" x="${round(minX)}" y="${round(minY)}" width="${round(maxX - minX)}" height="${round(maxY - minY)}"/>`
      const { size, ref: refOff, value: valOff } = partLabels(d, part, box)
      const refEl = !hasSilk ? '' : `<text class="cv-text cv-plabel" data-part="${part.id}" data-label="ref" data-ox="${refOff[0]}" data-oy="${refOff[1]}" x="${round(part.x + refOff[0])}" y="${round(part.y + refOff[1])}" font-size="${size}">${esc(kind === 'pcb' ? silkRef(part) : part.ref)}</text>`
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
    for (const label of d.labels || []) out.push(`<g data-id="${label.id}" class="${classes(label, `cv-label ${activeNet && label.name === activeNet ? 'net-hl' : ''}`)}"><circle cx="${label.x}" cy="${label.y}" r="0.5"/>${textSvg(label.x, label.y - 0.7, label.name, LABEL_SIZE, 'cv-net')}</g>`)
    if (hasSilk) for (const note of d.texts || []) out.push(`<text data-id="${note.id}" class="${classes(note, 'cv-note')}" x="${note.x}" y="${note.y}" font-size="${noteSize(d, note)}">${esc(note.text)}</text>`)
    for (const via of d.vias || []) out.push(`<g data-id="${via.id}" class="${classes(via, 'cv-via')}"><circle cx="${via.x}" cy="${via.y}" r="${via.size / 2}"/><circle class="cv-drill" cx="${via.x}" cy="${via.y}" r="${via.drill / 2}"/></g>`)
    if (kind === 'pcb' && view.showRats) for (const line of bstate.ratsnest) out.push(`<path class="cv-rats ${activeNet && line.net === activeNet ? 'net-hl' : ''}" d="${pathData([[line.from.x, line.from.y], [line.to.x, line.to.y]])}"/>`)
    const diff = view.base ? getDiff(d) : null
    if (diff) {
      out.push(`<g class="cv-diff-art">${diff.map(row => view.diffHidden.has(row.type) ? '' : diffArt(row, view.base, d)).join('')}</g>`)
      if (diff.includes(view.diffFocus)) out.push(`<circle class="cv-diff-focus" cx="${view.diffFocus.at[0]}" cy="${view.diffFocus.at[1]}" r="3"/>`)
    }
    const cornerHandles = points => points.map((corner, index) => {
      const next = points[(index + 1) % points.length]
      return `<circle class="cv-zmid" data-zedge="${index}" cx="${round((corner[0] + next[0]) / 2)}" cy="${round((corner[1] + next[1]) / 2)}" r="0.6"/><circle class="cv-zcorner" data-zcorner="${index}" cx="${corner[0]}" cy="${corner[1]}" r="0.8"/>`
    }).join('')
    for (const zone of kind === 'pcb' ? zonesOf(d).filter(({ layer }) => isShown(layer)) : []) {
      const points = view.zoneEdit?.id === zone.id ? view.zoneEdit.points : zone.points
      const path = `${pathData(points)}Z`
      const handles = isOnly(zone.id) && view.tool === 'select' ? cornerHandles(points) : ''
      out.push(`<g data-id="${zone.id}" class="${classes(zone, 'cv-zone')} ${layerClass(zone.layer)} ${zone.layer !== view.layer && !view.selected.has(zone.id) ? 'dim' : ''}"><path d="${path}"/><path class="cv-hitline" style="stroke-width:1.2px" d="${path}"/>${handles}</g>`)
    }
    if (kind === 'pcb' && isOnly(OUTLINE) && view.tool === 'select') out.push(`<g data-id="${OUTLINE}" class="cv-edge sel">${cornerHandles(view.zoneEdit?.corners || cornersOf(view.zoneEdit?.outline || d.outline))}</g>`)
    if (view.zoneDraft) {
      const points = [...view.zoneDraft, view.raw]
      out.push(`<path class="cv-zdraft" d="${pathData(points)}Z"/><circle class="cv-zcorner" cx="${points[0][0]}" cy="${points[0][1]}" r="0.8"/>`)
    }
    if (view.draft) {
      const preview = appendPoints(view.draft, routeBend(view.draft.at(-1), view.cursor, kind, view.flipBend, view.freeAngle))
      const dAttr = kind === 'pcb' ? trackSvgPath(preview, cornerRadius(d, netAt(d, view.draft[0], view.layer), view.trackWidth, Math.max(0.45, view.trackWidth * 1.4))) : pathData(preview)
      out.push(`<path class="cv-draft" style="stroke-width:${kind === 'pcb' ? view.trackWidth : 0.25}px" d="${dAttr}"/>`)
    }
    if (view.ruler) {
      const [[ax, ay], [bx, by]] = view.ruler
      const dist = Math.hypot(bx - ax, by - ay)
      const dx = Math.abs(bx - ax)
      const dy = Math.abs(by - ay)
      const txt = `${size(dist, COARSE[unit])}${kind === 'pcb' ? ` (${formatLength(dist, otherUnit(unit), COARSE[otherUnit(unit)])})` : ''} Δ${size(dx, COARSE[unit])},${size(dy, COARSE[unit])}`
      out.push(`<g class="cv-ruler"><path d="M${ax} ${ay} L${bx} ${by}"/><circle cx="${ax}" cy="${ay}" r="${kind === 'sch' ? 0.4 : 0.3}"/><circle cx="${bx}" cy="${by}" r="${kind === 'sch' ? 0.4 : 0.3}"/>${textSvg((ax + bx) / 2, (ay + by) / 2 - (kind === 'sch' ? 1.2 : 0.9), txt, kind === 'sch' ? 1.5 : 1.05, 'cv-rtext')}</g>`)
    }
    if (view.inside && view.snapPin && (view.tool === 'wire' || view.tool === 'track' || view.tool === 'label' || view.tool === 'measure')) {
      out.push(`<circle class="cv-snap" cx="${view.snapPin.x}" cy="${view.snapPin.y}" r="${kind === 'sch' ? 0.9 : 0.7}"/>`)
    }
    if (view.pending && view.inside) {
      const ghost = { x: view.raw[0], y: view.raw[1], rot: view.pending.rot, mirror: view.pending.mirror, side: view.pending.isPad && view.layer === 'B.Cu' ? 'B' : 'F' }
      const { def } = view.pending
      out.push(`<g class="cv-part ghost">${def.draw.map(shape => shapeSvg(ghost, shape)).join('')}${(def.pads || def.pins).map(pin => {
        const [x, y] = transform(ghost, pin.x, pin.y)
        if (view.pending.isPad) return padShapeSvg(ghost, { ...pin, x, y })
        return `<circle class="cv-pin" cx="${x}" cy="${y}" r="0.4"/>`
      }).join('')}</g>`)
    }
    if (view.marquee) {
      const [[x1, y1], [x2, y2]] = view.marquee
      out.push(`<rect class="cv-marquee ${x2 < x1 ? 'cross' : ''}" x="${Math.min(x1, x2)}" y="${Math.min(y1, y2)}" width="${Math.abs(x2 - x1)}" height="${Math.abs(y2 - y1)}"/>`)
    }
    if (view.checks && !view.focus && !isMoving()) for (const { level, spots } of issueMarks()) for (const [x, y] of spots) out.push(`<circle class="cv-spot ${level}" cx="${round(x)}" cy="${round(y)}" r="${kind === 'sch' ? 1.2 : 0.7}"/>`)
    if (view.focus) for (const [x, y, r] of view.focus.spots) out.push(`<circle class="cv-ring ${view.focus.level} ${view.focus.fresh ? 'pulse' : ''}" cx="${round(x)}" cy="${round(y)}" r="${round(r)}"/>`)
    svg.innerHTML = out.join('')
    sim?.repaint()
    svg.classList.toggle('focusing', Boolean(view.focus))
    svg.classList.toggle('netting', Boolean(activeNet) && !view.focus)
    svg.classList.toggle('t-select', view.tool === 'select' && !view.pending && !view.float)
    svg.classList.toggle('panning', view.spacePan || Boolean(drag?.pan))
    $$('[data-tool]', host).forEach(button => button.classList.toggle('primary', button.dataset.tool === view.tool))
    const layerButton = $('[data-do="layer"]', host)
    if (layerButton) {
      layerButton.innerHTML = `${layerMiniIcon(view.layer)}<span>${esc(layerLabel(view.layer))}</span>${view.hiddenLayers.size ? `<small>−${view.hiddenLayers.size}</small>` : ''}${icon('chevronDown')}`
      layerButton.className = `btn sm ${layerClass(view.layer)}`
    }
    const widthButton = $('[data-do="width"]', host)
    if (widthButton) widthButton.innerHTML = `${icon('pcbTrack')}<span>${esc(size(view.trackWidth))}</span>`
    const styleButton = $('[data-do="trackStyle"]', host)
    if (styleButton) {
      const nets = selectedNets()
      const [styleIcon, label] = STYLE_LABELS[nets.length ? selectedStyle() : d.trackStyle || 'curved']
      styleButton.innerHTML = `${icon(styleIcon)}<span class="cv-blbl">${label}</span>`
      styleButton.title = `${nets.length ? nets.join(', ') : 'Board'} tracks: ${label} (C)`
    }
    const pourButton = $('[data-do="pour"]', host)
    if (pourButton) {
      const pours = plainPours(d)
      const detail = pours.length ? pours.map(pour => layerLabel(pour.layer)).join(' + ') : 'off'
      const label = pours.length > 1 ? `Pour (${pours.length})` : pours.length === 1 ? `Pour ${layerLabel(pours[0].layer).split(' ')[0]}` : 'Pour'
      const lbl = $('.cv-blbl', pourButton)
      if (lbl) lbl.textContent = label
      pourButton.title = `Copper pour: ${detail}`
      pourButton.classList.toggle('primary', pours.length > 0)
    }
    const ratsButton = $('[data-do="rats"]', host)
    if (ratsButton) ratsButton.classList.toggle('primary', view.showRats)
    const gridButton = $('[data-do="grid"]', host)
    if (gridButton) gridButton.innerHTML = `${icon('grid')}<span>${esc(size(view.grid))}</span>`
    $('[data-do="unit"]', host).textContent = unit
    renderSheets()
    renderDiff(diff)
    renderChecks()
    syncPart()
    status(bstate)
    updateCoords()
  }

  function status(bstate) {
    const errors = view.issues.filter(issue => issue.level === 'error').length
    const picked = baseIds(view.selected).map(id => view.design.parts.find(part => part.id === id)).filter(Boolean)
    const lines = [...(view.design.wires || []), ...(view.design.tracks || [])]
    let segCount = 0
    let length = 0
    for (const line of lines) {
      const segs = view.selected.has(line.id) ? line.points.slice(1).map((_, i) => i) : selectedSegs(view.selected, line)
      if (!segs.length) continue
      segCount += segs.length
      length += lineLength(line.points, new Set(segs))
    }
    const others = baseIds(view.selected).length - picked.length - lines.filter(line => view.selected.has(line.id) || selectedSegs(view.selected, line).length).length
    const chips = [
      `<span class="chip ${errors ? 'bad' : view.issues.length ? 'warn' : 'ok'}" data-do="issues" style="cursor:pointer" title="${CHECK_NAMES[kind][1]}">${icon(view.issues.length ? 'alert' : 'check')}${view.issues.length}</span>`,
      ...(kind === 'pcb' && bstate ? [`<span class="chip ${bstate.ratsnest.length ? 'warn' : 'ok'}" data-do="rats" style="cursor:pointer" title="Unrouted connections">${bstate.ratsnest.length ? `${bstate.ratsnest.length} unrouted` : 'Routed'}</span>`] : []),
      ...(kind === 'pcb' && handCount(view.design) ? [`<span class="chip" data-do="mine" style="cursor:pointer" title="Your own copper, clean and route keep it">${icon('lock')}${handCount(view.design)}</span>`] : []),
      ...(activeNet ? [`<span class="chip on" data-clearnet style="cursor:pointer" title="Clear net highlight">Net: ${esc(activeNet)}${icon('x')}</span>`] : []),
      ...view.design.highlights.map(mark => `<span class="chip on" data-unmark="${mark.id}" style="cursor:pointer" title="Remove">${icon('flame')}${esc(mark.targets.join(' '))}${mark.note ? ` · ${esc(mark.note)}` : ''}${icon('x')}</span>`),
      ...(picked.length === 1 ? [`<span class="chip" data-do="edit" style="cursor:pointer">${icon('pencil')}${esc(picked[0].ref)} · ${esc(picked[0].value || picked[0].footprint)}</span>`] : picked.length > 1 ? [`<span class="chip">${picked.length} parts</span>`] : []),
      ...(segCount ? [`<span class="chip" title="Selected ${kind === 'sch' ? 'wire' : 'track'} length">${segCount} seg · ${size(length, COARSE[unit])}</span>`] : []),
      ...(others > 0 ? [`<span class="chip">+${others}</span>`] : []),
      ...(view.float ? ['<span class="chip on">Click to place · Esc cancel</span>'] : [])
    ]
    chipsEl.innerHTML = chips.join('')
  }

  const saveNow = async () => {
    if (!view.dirty) return
    if (view.saving) return save()
    view.saving = true
    const sent = JSON.stringify(view.design)
    try {
      const saved = await api('/api/circuit/design', { method: 'PUT', body: { project, file, design: JSON.parse(sent), stamp: view.stamp } })
      view.stamp = saved.stamp
      const broken = newProblems(view.issues, saved.issues)
      view.issues = saved.issues
      cachedMarks = null
      view.dirty = JSON.stringify(view.design) !== sent
      if (view.touched && !view.dirty && broken.length) warnBroken(broken)
      if (!view.dirty) view.touched = false
      if (view.dirty) save()
    } catch (error) {
      view.dirty = false
      view.stamp = ''
      toast(error.message === 'Changed on disk' ? 'Agent changed the file, reloaded' : error.message, 'bad')
      await load()
    }
    view.saving = false
    render()
  }
  const save = debounce(saveNow, 500)

  const warnBroken = broken => toast(`${plainIssue(broken[0])}${broken.length > 1 ? ` · +${broken.length - 1} more` : ''}`, 'bad', {
    label: 'Show',
    fn: () => {
      view.checks = true
      focusIssue(broken[0])
    }
  })

  const isOnly = id => view.selected.size === 1 && view.selected.has(id)
  const inGroup = id => view.selected.size > 1 && view.selected.has(id)
  const touchesCopper = keys => baseIds(keys).some(id => [...(view.design.tracks || []), ...(view.design.vias || [])].some(item => item.id === id))
  const keepMine = (before, isMine) => {
    if (kind === 'pcb' && isMine) markHand(JSON.parse(before), view.design)
    view.touched = true
  }

  const change = (mutate, { mine = true } = {}) => {
    const before = JSON.stringify(view.design)
    view.undo.push(before)
    if (view.undo.length > HISTORY) view.undo.shift()
    view.redo = []
    mutate(view.design)
    if (kind === 'pcb') bindPadNets(view.design)
    keepMine(before, mine)
    invalidateState()
    view.dirty = true
    render()
    save()
  }

  const step = (from, to) => {
    if (!from.length) return
    to.push(JSON.stringify(view.design))
    view.design = JSON.parse(from.pop())
    invalidateState()
    view.dirty = true
    render()
    save()
  }

  async function load() {
    if (view.dirty || (view.design && (drag || view.float))) return
    const data = await api(query(project, file, view.stamp ? `&stamp=${view.stamp}` : '')).catch(error => ({ error: error.message }))
    if (data.error) return (chipsEl.innerHTML = `<span class="chip bad">${esc(data.error)}</span>`)
    if (views.includes(view)) showVersion(data.version)
    if (!data.design || view.dirty || drag || view.float) return
    const first = !view.design
    view.design = normalize(data.design)
    view.stamp = data.stamp
    view.issues = data.issues
    view.hints = []
    invalidateState()
    if (kind === 'pcb') fitTools()
    if (first) fit()
    render()
  }

  const select = ids => {
    view.selected = new Set(ids)
    view.focus = null
    shared = view.design.parts.filter(part => view.selected.has(part.id)).map(part => part.ref)
    for (const other of views) if (other !== view) {
      other.selected.clear()
      other.render()
    }
    render()
  }

  const shareClasses = async (before = {}, after) => {
    const sch = currentFiles.find(name => name.endsWith('.ahsch'))
    if (!sch) return
    const merged = (known = {}) => ({ ...Object.fromEntries(Object.entries(known).filter(([name]) => name in after || !(name in before))), ...after })
    const isNew = known => JSON.stringify(known || {}) !== JSON.stringify(merged(known))
    const open = views.find(other => other.file === sch)
    if (open) return isNew(open.design.classes) && open.change(design => { design.classes = merged(design.classes) })
    const { design, stamp } = await api(query(project, sch))
    if (isNew(design.classes)) await api('/api/circuit/design', { method: 'PUT', body: { project, file: sch, design: { ...design, classes: merged(design.classes) }, stamp } })
  }

  const viaShape = design => {
    const { viaSize, viaDrill } = fabRules(design)
    return { size: Math.max(0.8, viaSize), drill: Math.max(0.4, viaDrill) }
  }
  const fitTools = () => {
    const { minTrackWidth, recommendedTrackWidth } = fabRules(view.design)
    if (view.trackWidth < minTrackWidth) view.trackWidth = recommendedTrackWidth
    if (!trackLayers(view.design).includes(view.layer)) view.layer = 'B.Cu'
  }

  const netAt = (design, [x, y], layer) => {
    const pad = getBoardState(design).pads.find(p => p.net && Math.hypot(p.x - x, p.y - y) < 0.6)
    if (pad) return pad.net
    return (design.tracks || []).find(t => t.net && t.layer === layer && t.points.slice(1).some((p, i) => segmentDistance([x, y], t.points[i], p) < 0.05))?.net || ''
  }

  const followBox = $('[data-follow]', host)
  if (followBox) followBox.checked = localStorage.getItem(FOLLOW_KEY) !== 'off'
  followBox?.addEventListener('change', () => {
    localStorage.setItem(FOLLOW_KEY, followBox.checked ? 'on' : 'off')
    svg.focus()
  })
  const onTrackLine = (points, point) => {
    const index = nearestSeg(points, point)
    const [[ax, ay], [bx, by]] = [points[index], points[index + 1]]
    const [dx, dy] = [bx - ax, by - ay]
    const [x, y] = snapped(point)
    const ratio = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    return [round(ax + dx * ratio), round(ay + dy * ratio)]
  }
  const trackAt = point => view.design.tracks.find(track => track.layer === view.layer && lineDistance(track.points, point) <= track.width / 2 + 0.01)
  const followWidth = point => {
    const { tracks } = view.design
    const track = trackAt(point)
    if (track) return track.width
    const pad = getBoardState(view.design).pads.find(item => Math.hypot(item.x - point[0], item.y - point[1]) < 0.6)
    if (!pad?.net) return view.trackWidth
    const joined = tracks.filter(item => item.net === pad.net && lineDistance(item.points, [pad.x, pad.y]) < Math.min(pad.rw, pad.rh) / 2)
    return joined.length ? Math.max(...joined.map(item => item.width)) : Math.max(netWidth(view.design, pad.net), fabRules(view.design).minTrackWidth)
  }
  const startFrom = (track, point) => {
    select([])
    view.tool = 'track'
    view.layer = track.layer
    view.trackWidth = track.width
    const start = near(point)
    view.draft = [view.snapPin ? start : onTrackLine(track.points, point)]
    view.cursor = view.draft[0]
    render()
  }

  const finishDraft = ({ via = false } = {}) => {
    const points = view.draft
    view.draft = null
    if (!points || points.length < 2) return render()
    const layer = view.layer
    change(design => {
      if (kind === 'sch') design.wires.push({ id: newId(design, 'w'), points })
      else {
        const net = netAt(design, points[0], layer) || netAt(design, points.at(-1), layer)
        const track = { id: newId(design, 't'), net, layer, width: view.trackWidth, points }
        design.tracks.push(track)
        fitCorners(design, [track])
        if (via) design.vias.push({ id: newId(design, 'v'), net, x: points.at(-1)[0], y: points.at(-1)[1], ...viaShape(design) })
      }
    })
  }

  const askZone = (points, zone = null) => {
    const d = view.design
    const nets = Object.keys(d.nets || {})
    const now = { ...ZONE_DEFAULTS, net: nets.includes('GND') ? 'GND' : nets[0] || '', layer: view.layer, ...zone }
    const number = (id, label, value) => `<div class="field" style="flex:1"><label for="${id}">${label}</label><input class="input mono" id="${id}" type="number" step="0.05" value="${value}" data-nodraft></div>`
    const m = modal('Copper zone', `
      <div class="row" style="gap:8px">
        <div class="field" style="flex:1"><label for="cvzn">Net</label><select class="input" id="cvzn">${nets.map(net => `<option ${net === now.net ? 'selected' : ''}>${esc(net)}</option>`).join('')}</select></div>
        <div class="field" style="flex:1"><label for="cvzl">Layer</label><select class="input" id="cvzl">${trackLayers(view.design).map(layer => `<option value="${esc(layer)}" ${layer === now.layer ? 'selected' : ''}>${esc(layerLabel(layer))}</option>`).join('')}</select></div>
        <div class="field" style="flex:1"><label for="cvzt">Pads</label><select class="input" id="cvzt"><option value="thermal">Thermal</option><option value="solid" ${now.thermalRelief ? '' : 'selected'}>Solid</option></select></div>
      </div>
      <div class="row" style="gap:8px">${number('cvzc', 'Clearance (mm)', now.clearance)}${number('cvzw', 'Min width (mm)', now.minWidth)}</div>`, `<button class="btn primary" id="ok" aria-label="Save zone">${icon('check')}</button>`)
    $('#ok', m).addEventListener('click', () => {
      const values = { net: $('#cvzn', m).value, layer: $('#cvzl', m).value, thermalRelief: $('#cvzt', m).value === 'thermal', clearance: $('#cvzc', m).value, minWidth: $('#cvzw', m).value }
      const trial = structuredClone(d)
      let id = zone?.id
      try {
        if (zone) updateZone(trial, id, values)
        else ({ id } = addZone(trial, points, values))
      } catch (error) {
        return toast(error.message, 'warn')
      }
      change(design => zone ? updateZone(design, id, values) : addZone(design, points, values))
      closeLayer()
      view.tool = 'select'
      view.layer = values.layer
      select([id])
    })
  }

  const closeZone = () => {
    const points = cleanCorners(view.zoneDraft || [])
    const problem = zoneProblem(points)
    if (problem) return toast(problem, 'warn')
    view.zoneDraft = null
    render()
    askZone(points)
  }

  const drawZone = point => {
    const [first] = view.zoneDraft || []
    if (first && view.zoneDraft.length > 2 && Math.hypot(point[0] - first[0], point[1] - first[1]) < 0.9) return closeZone()
    view.zoneDraft = [...(view.zoneDraft || []), snapped(point)]
    render()
  }

  const reshapeZone = (id, points) => {
    const corners = cleanCorners(points)
    const problem = zoneProblem(corners)
    if (problem) {
      toast(problem, 'warn')
      return render()
    }
    change(design => updateZone(design, id, { points: corners }))
  }

  const reshapeOutline = corners => {
    const problem = outlineProblem(cleanCorners(corners))
    if (problem) {
      toast(problem, 'warn')
      return render()
    }
    change(design => { design.outline = shapeOutline(design.outline, corners) })
  }

  const dragOutline = (dx, dy, isFree) => {
    const { outline, corners, corner } = drag
    if (corner === null) return { outline: moveOutline(outline, dx, dy) }
    const moved = dragCorner(corners, corner, view.raw, isPlainOutline(outline) && corners.length === 4 && !isFree)
    const { notches, ...rest } = outline
    const xs = moved.map(([x]) => x)
    const ys = moved.map(([, y]) => y)
    const [x, y] = [Math.min(...xs), Math.min(...ys)]
    return { corners: moved, outline: { ...rest, x, y, w: round(Math.max(...xs) - x), h: round(Math.max(...ys) - y), points: moved } }
  }

  const askOutline = () => {
    const { outline } = view.design
    const field = (id, label, value) => `<div class="field" style="flex:1"><label for="${id}">${label}</label><input class="input mono" id="${id}" value="${size(value)}" autocomplete="off" data-nodraft></div>`
    const m = modal('Board outline', `<div class="row" style="gap:8px">${field('cvw', 'Width', outline.w)}${field('cvh', 'Height', outline.h)}${field('cvr', 'Corner radius', outline.radius ?? 0.8)}</div>`, `<button class="btn primary" id="ok" aria-label="Save outline">${icon('check')}</button>`)
    const read = id => parseLength($(id, m).value, unit) ?? NaN
    $('#ok', m).addEventListener('click', () => {
      const same = (id, value) => $(id, m).value === size(value) ? value : read(id)
      const radius = same('#cvr', outline.radius ?? 0.8)
      try {
        const next = resizeOutline(outline, same('#cvw', outline.w), same('#cvh', outline.h), radius === 0.8 && outline.radius === undefined ? undefined : radius)
        change(design => { design.outline = next })
        closeLayer()
        view.tool = 'select'
        select([OUTLINE])
      } catch (error) {
        toast(error.message, 'warn')
      }
    })
  }

  const savedPad = () => {
    try {
      const spec = JSON.parse(localStorage.getItem(PAD_KEY))
      return padSpec(padId(spec)) ? spec : PAD_DEFAULT
    } catch {
      return PAD_DEFAULT
    }
  }
  const padLabel = ({ shape, w, h, drill }) => `${shape === 'circle' ? `Ø${size(w)}` : `${size(w)} × ${size(h)}`}${drill ? ` · ${size(drill)} hole` : ''}`
  const usePad = (spec = savedPad(), net = spec.net || '') => {
    localStorage.setItem(PAD_KEY, JSON.stringify({ ...spec, net: '' }))
    const id = padId(spec)
    view.draft = view.zoneDraft = null
    view.tool = 'pad'
    view.pending = { id, def: padDef(id), rot: view.pending?.isPad ? view.pending.rot : 0, isPad: true, net }
    render()
    svg.focus()
  }
  const pickPad = anchor => {
    usePad()
    const current = padId(savedPad())
    const { right, top } = anchor.getBoundingClientRect()
    const rows = kindName => PAD_PRESETS.filter(spec => spec.kind === kindName).map(spec => ({ icon: padIcon(spec), label: padLabel(spec), on: padId(spec) === current, fn: () => usePad(spec) }))
    showCtx(right + 6, top, [...rows('tht'), '-', ...rows('smd'), '-', { icon: 'pencil', label: 'Custom size', hint: 'hold', fn: () => askPad() }])
  }
  const askPad = (part = null) => {
    const spec = { ...PAD_DEFAULT, ...(part ? padSpec(part.footprint) : savedPad()) }
    const net = part ? part.net || '' : view.pending?.net || ''
    const options = (names, value) => Object.entries(names).map(([id, label]) => `<option value="${id}" ${id === value ? 'selected' : ''}>${label}</option>`).join('')
    const length = (id, value) => `<div class="field" style="flex:1" data-row="${id}"><label for="cvp${id}"></label><input class="input mono" id="cvp${id}" value="${size(value)}" placeholder="1.8mm, 70th" autocomplete="off" data-nodraft></div>`
    const m = modal(part ? part.ref : 'Pad', `
      <div class="cv-prev-box cv-pad-preview"></div>
      <div class="row" style="gap:8px">
        <div class="field" style="flex:1"><label for="cvpk">Type</label><select class="input" id="cvpk">${options(PAD_KINDS, spec.kind)}</select></div>
        <div class="field" style="flex:1"><label for="cvps">Shape</label><select class="input" id="cvps">${options(PAD_SHAPES, spec.shape)}</select></div>
        <div class="field" style="flex:1"><label for="cvpn">Net</label><input class="input mono" id="cvpn" value="${esc(net)}" placeholder="${part ? 'None' : 'Auto'}" list="cvpns" autocomplete="off" data-nodraft><datalist id="cvpns">${Object.keys(view.design.nets || {}).map(name => `<option value="${esc(name)}">`).join('')}</datalist></div>
      </div>
      <div class="row" style="gap:8px">${length('w', spec.w)}${length('h', spec.h)}${length('d', spec.drill)}</div>
      <div class="small" style="color:var(--bad)" data-problem></div>`, `<button class="btn primary" id="ok" aria-label="${part ? 'Save pad' : 'Place pad'}">${icon('check')}</button>`)
    const exact = { w: spec.w, h: spec.h, d: spec.drill }
    const typed = id => $(`#cvp${id}`, m).value === size(exact[id]) ? exact[id] : parseLength($(`#cvp${id}`, m).value, unit) ?? NaN
    const read = () => {
      const [kindName, shape, w] = [$('#cvpk', m).value, $('#cvps', m).value, typed('w')]
      return { kind: kindName, shape, w, h: shape === 'circle' ? w : typed('h'), ...(kindName === 'tht' && { drill: typed('d') }) }
    }
    const show = () => {
      const now = read()
      const problem = padProblem(now)
      const isRound = now.shape === 'circle'
      const label = (id, text) => { $(`[data-row="${id}"] label`, m).textContent = text }
      label('w', isRound ? 'Outer Ø' : 'Width')
      label('h', 'Height')
      label('d', 'Hole Ø')
      $('[data-row="h"]', m).hidden = isRound
      $('[data-row="d"]', m).hidden = now.kind === 'smd'
      $('[data-problem]', m).textContent = problem
      $('#ok', m).disabled = Boolean(problem)
      if (!problem) $('.cv-pad-preview', m).innerHTML = previewSvg(padDef(padId(now)), 'pcb')
    }
    const submit = () => {
      const now = read()
      if (padProblem(now)) return
      const name = $('#cvpn', m).value.trim()
      closeLayer()
      if (!part) return usePad(now, name)
      const id = padId(now)
      change(design => {
        design.defs[id] = padDef(id)
        for (const item of design.parts) if (isPad(item) && (item.id === part.id || view.selected.has(item.id))) {
          item.footprint = id
          if (name !== net) item.net = name
        }
      })
    }
    m.addEventListener('input', show)
    m.addEventListener('keydown', event => event.key === 'Enter' && event.target.matches('input') && submit())
    $('#ok', m).addEventListener('click', submit)
    show()
    $('#cvpw', m).focus()
    $('#cvpw', m).select()
  }

  const lineHit = point => {
    const lines = kind === 'sch' ? view.design.wires || [] : (view.design.tracks || []).filter(t => t.layer === view.layer)
    return lines.some(line => line.points.slice(1).some((p, i) => segmentDistance(point, line.points[i], p) < 0.05)) || (kind === 'pcb' && (view.design.vias || []).some(v => Math.hypot(v.x - point[0], v.y - point[1]) < v.size / 2))
  }

  const draw = point => {
    const last = view.draft?.at(-1)
    if (last && last[0] === point[0] && last[1] === point[1]) return finishDraft()
    const onPin = view.design.parts.some(part => pinsOf(view.design, part).some(pin => Math.hypot(pin.x - point[0], pin.y - point[1]) < 0.3))
    if (!last && followBox?.checked) view.trackWidth = followWidth(point)
    view.draft = last ? appendPoints(view.draft, routeBend(last, point, kind, view.flipBend, view.freeAngle)) : [point]
    if ((onPin || (last && lineHit(point))) && view.draft.length > 1) return finishDraft()
    render()
  }

  const dropVia = () => {
    const last = view.draft?.at(-1)
    if (!last) return
    const pts = appendPoints(view.draft, routeBend(last, view.cursor, kind, view.flipBend, view.freeAngle))
    const end = pts.at(-1)
    view.draft = pts
    if (pts.length > 1) finishDraft({ via: true })
    view.layer = nextLayer(view.design, view.layer, view.hiddenLayers)
    view.draft = [end]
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
    if (view.tool === 'wire' || view.tool === 'track' || view.tool === 'label') {
      for (const via of kind === 'pcb' ? view.design.vias || [] : []) if (Math.hypot(via.x - point[0], via.y - point[1]) < radius) {
        view.snapPin = { x: via.x, y: via.y, key: via.id }
        return [via.x, via.y]
      }
      const lines = kind === 'sch' ? view.design.wires || [] : (view.design.tracks || []).filter(t => t.layer === view.layer)
      for (const line of lines) for (const pt of line.points) if (Math.hypot(pt[0] - point[0], pt[1] - point[1]) < radius) {
        view.snapPin = { x: pt[0], y: pt[1], key: `${line.id}@${pt}` }
        return pt
      }
      if (kind === 'sch') {
        const g = snapped(point)
        for (const line of lines) for (let i = 1; i < line.points.length; i++) {
          const [a, b] = [line.points[i - 1], line.points[i]]
          if (segmentDistance(point, a, b) > radius * 0.6) continue
          const pt = a[1] === b[1] ? [g[0], a[1]] : a[0] === b[0] ? [a[0], g[1]] : null
          if (pt && segmentDistance(pt, a, b) < 0.01) {
            view.snapPin = { x: pt[0], y: pt[1], key: `${line.id}~${pt}` }
            return pt
          }
        }
      }
    }
    const track = view.tool === 'track' && !view.draft && trackAt(point)
    return track ? onTrackLine(track.points, point) : snapped(point)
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
      <input type="file" id="cvfile" multiple hidden accept=".kicad_sym,.kicad_mod,.lib,.mod,.lbr,.json,.wrl">
      <button class="btn" id="cvimp" title="KiCad, Eagle, Fusion, EasyEDA, JSON, WRL model">${icon('in')}Import</button>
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
        count += done?.model ? 1 : done?.parts.length || 0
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
    const picked = view.design.parts.filter(item => view.selected.has(item.id))
    const [part] = picked
    if (!part) return
    if (partPanel) {
      if (picked.some(item => item.part !== part.part)) select([part.id])
      return partPanel.focus('#cvval')
    }
    if (isPad(part)) return askPad(part)
    const m = modal(part.ref, `
      <div class="field"><label>Ref</label><input class="input mono" id="cvref" value="${esc(part.ref)}" data-nodraft></div>
      <div class="field"><label>Value</label><input class="input mono" id="cvval" value="${esc(part.value)}" data-nodraft></div>
      <div class="field"><label>Footprint</label><input class="input mono" id="cvfp" value="${esc(part.footprint || '')}" list="cvfps" data-nodraft><datalist id="cvfps"></datalist></div>
      <div class="field"><label for="cvmodel">3D model</label><div class="row" style="gap:6px"><select class="input mono" id="cvmodel" style="flex:1"><option value="">Auto</option></select><input type="file" id="cvwrl" accept=".wrl" hidden><button type="button" class="btn" id="cvwrlpick">${icon('in')}WRL</button></div></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const modelPick = $('#cvmodel', m)
    const listModels = async picked => {
      const names = await api('/api/circuit/models').catch(() => [])
      const known = picked && !names.includes(picked) ? [picked, ...names] : names
      modelPick.innerHTML = `<option value="">Auto</option>${known.map(name => `<option value="${esc(name)}" ${name === picked ? 'selected' : ''}>${esc(name.replace(/^my-/, ''))}</option>`).join('')}`
    }
    listModels(part.model)
    $('#cvwrlpick', m).addEventListener('click', () => $('#cvwrl', m).click())
    $('#cvwrl', m).addEventListener('change', async event => {
      const [source] = event.target.files
      const done = source && await run(api('/api/circuit/import', { method: 'POST', body: { name: source.name, text: await source.text() } }), 'Model added').catch(() => null)
      if (done?.model) await listModels(done.model)
    })
    $('#cvfp', m).addEventListener('input', debounce(async () => {
      const list = await api(`/api/circuit/parts?kind=footprint&q=${encodeURIComponent($('#cvfp', m).value)}`).catch(() => [])
      $('#cvfps', m).innerHTML = list.map(item => `<option value="${esc(item.id)}">`).join('')
    }, 250))
    $('#ok', m).addEventListener('click', () => {
      const values = { ref: $('#cvref', m).value.trim() || part.ref, value: $('#cvval', m).value, footprint: $('#cvfp', m).value.trim() }
      change(() => {
        setPartDetails(part, values)
        if (modelPick.value) part.model = modelPick.value
        else delete part.model
      })
      view.stamp = ''
      closeLayer()
    })
  }

  function askLabel(point, existing = null) {
    const m = modal(existing ? 'Rename net label' : 'Net label', `<input class="input mono" id="cvnet" placeholder="GND, VCC, SDA…" value="${esc(existing?.name || '')}" data-nodraft>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const add = () => {
      const name = $('#cvnet', m).value.trim()
      if (name && existing) change(() => (existing.name = name))
      else if (name) change(design => design.labels.push({ id: newId(design, 'l'), name, x: point[0], y: point[1] }))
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

  const selParts = () => new Set(baseIds(view.selected))

  const rotate = () => {
    if (view.pending) {
      view.pending.rot = (view.pending.rot + 90) % 360
      return render()
    }
    if (!view.selected.size) return
    const ids = selParts()
    const onlyParts = [...ids].every(id => view.design.parts.some(part => part.id === id))
    if (view.float) {
      const keys = view.float.keys
      const base = JSON.parse(view.float.base)
      rotateKeys(base, keys, view.grid)
      view.float.base = JSON.stringify(base)
      return floatMove()
    }
    if (onlyParts && ids.size === 1) return change(design => design.parts.filter(part => ids.has(part.id)).forEach(part => (part.rot = ((part.rot || 0) + 90) % 360)))
    change(design => rotateKeys(design, view.selected, view.grid))
  }

  const mirror = (vertical = false) => {
    const apply = part => {
      part.mirror = !part.mirror
      if (vertical) part.rot = ((part.rot || 0) + 180) % 360
    }
    if (view.pending) {
      apply(view.pending)
      return render()
    }
    if (!view.selected.size) return
    const ids = selParts()
    change(design => design.parts.filter(part => ids.has(part.id)).forEach(apply))
  }

  const flip = () => {
    if (!view.selected.size) return
    const ids = selParts()
    change(design => design.parts.filter(part => ids.has(part.id)).forEach(part => (part.side = part.side === 'B' ? 'F' : 'B')))
  }

  const startFloat = (keys, { before = JSON.stringify(view.design), rubber = false } = {}) => {
    view.float = { before, base: JSON.stringify(view.design), keys: new Set(keys), start: [...view.raw], rubber, prevSel: [...view.selected] }
    view.selected = new Set(keys)
    render()
  }

  const floatMove = () => {
    const f = view.float
    if (!f) return
    const dx = round(view.raw[0] - f.start[0])
    const dy = round(view.raw[1] - f.start[1])
    view.design = JSON.parse(f.base)
    view.selected = dragKeys(view.design, f.keys, dx, dy, { rubber: Boolean(f.rubber), grid: view.grid })
    render()
  }

  const isBlocked = (before, keys) => {
    if (kind !== 'pcb') return false
    const names = landsOn(before, view.design, new Set(baseIds(keys)))
    if (names.length) toast(`On top of ${names.slice(0, 2).join(', ')} · Alt to force`, 'warn')
    return names.length > 0
  }

  const endFloat = (commit, force = false) => {
    const f = view.float
    if (!f || commit && !force && isBlocked(JSON.parse(f.before), f.keys)) return
    view.float = null
    if (!commit) {
      view.design = JSON.parse(f.before)
      return select(f.prevSel)
    }
    if (f.rubber) fitMoved(view.design, f.base, f.keys)
    if (kind === 'pcb') bindPadNets(view.design)
    keepMine(f.before, touchesCopper(f.keys))
    invalidateState()
    view.undo.push(f.before)
    if (view.undo.length > HISTORY) view.undo.shift()
    view.redo = []
    view.dirty = true
    save()
    select([...view.selected])
  }

  const copy = () => {
    const data = view.selected.size ? copyKeys(view.design, view.selected) : null
    if (data) clip = data
    return data
  }

  const paste = (data = clip, at = view.raw) => {
    if (!data) return toast('Clipboard empty')
    if (data.kind !== kind) return toast(`Clipboard has ${data.kind.toUpperCase()} items`)
    const before = JSON.stringify(view.design)
    const dx = snap(at[0] - data.center[0], view.grid)
    const dy = snap(at[1] - data.center[1], view.grid)
    const created = pasteClip(view.design, data, dx, dy)
    startFloat(created, { before })
  }

  const duplicate = () => {
    const data = copyKeys(view.design, view.selected)
    if (!data) return
    const offset = view.grid * 2
    paste(data, [data.center[0] + offset, data.center[1] + offset])
  }

  const moveSel = rubber => {
    if (!view.selected.size || view.float) return
    startFloat([...view.selected], { rubber })
  }

  const fitMoved = (design, before, keys) => {
    if (kind !== 'pcb') return
    const old = new Map(JSON.parse(before).tracks.map(track => [track.id, JSON.stringify(track.points)]))
    const carried = new Set(canSlide(JSON.parse(before), keys) ? [] : keys)
    fitCorners(design, design.tracks.filter(track => !carried.has(track.id) && old.get(track.id) !== JSON.stringify(track.points)))
  }

  const nudge = (dx, dy) => {
    if (!view.selected.size) return
    let keys = view.selected
    const [picked, before] = [keys, JSON.stringify(view.design)]
    change(design => {
      keys = dragKeys(design, view.selected, round(dx), round(dy), { grid: view.grid })
      fitMoved(design, before, picked)
    }, { mine: touchesCopper(picked) })
    view.selected = keys
    render()
  }

  const lineAt = id => [...(view.design.wires || []), ...(view.design.tracks || [])].find(line => line.id === id)

  const selectConnected = (id = baseIds(view.selected).find(lineAt)) => {
    if (!id || !lineAt(id)) return toast(`Select a ${kind === 'sch' ? 'wire' : 'track'} first`)
    const ids = connectedLines(view.design, id)
    const already = ids.every(item => view.selected.has(item)) && view.selected.size >= ids.length
    select(already ? connectedLines(view.design, id, { throughPins: true }) : ids)
  }

  const selectNet = (id = baseIds(view.selected).find(lineAt)) => {
    if (!id || !lineAt(id)) return toast(`Select a ${kind === 'sch' ? 'wire' : 'track'} first`)
    select(netLines(view.design, id))
  }

  const netOfItem = id => {
    const d = view.design
    const line = lineAt(id)
    if (kind === 'pcb') return line?.net || ''
    const label = (d.labels || []).find(l => l.id === id)
    if (label) return label.name
    if (!line) return ''
    const labels = netLines(d, id).map(item => (d.labels || []).find(l => l.id === item)).filter(Boolean)
    if (labels.length) return labels[0].name
    const nets = schematicNets(d)
    const pin = d.parts.flatMap(p => pinsOf(d, p)).find(p => line.points.some(pt => Math.hypot(pt[0] - p.x, pt[1] - p.y) < 0.02))
    return pin ? Object.keys(nets).find(name => nets[name].includes(pin.key)) || '' : ''
  }

  const highlightNetAt = () => {
    const id = view.hoverId || baseIds(view.selected)[0]
    const pinNet = view.snapPin?.key && (kind === 'pcb' ? Object.entries(view.design.nets || {}) : Object.entries(schematicNets(view.design))).find(([, pins]) => pins.includes(view.snapPin.key))?.[0]
    const net = pinNet || (id ? netOfItem(id) : '')
    if (!net) return activeNet ? setActiveNet('') : toast('No net here')
    setActiveNet(net)
  }

  function properties(id = baseIds(view.selected)[0]) {
    const d = view.design
    if (!id) return
    if (d.parts.some(p => p.id === id)) return editPart()
    const note = (d.texts || []).find(t => t.id === id)
    if (note) return askText([note.x, note.y], note)
    const label = (d.labels || []).find(l => l.id === id)
    if (label) return askLabel([label.x, label.y], label)
    const via = (d.vias || []).find(v => v.id === id)
    if (via) {
      const m = modal('Via', `<div class="row" style="gap:8px"><div class="field" style="flex:1"><label>Size (mm)</label><input class="input mono" id="cvvs" type="number" step="0.05" value="${via.size}" data-nodraft></div><div class="field" style="flex:1"><label>Drill (mm)</label><input class="input mono" id="cvvd" type="number" step="0.05" value="${via.drill}" data-nodraft></div></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
      $('#ok', m).addEventListener('click', () => {
        const size = Number($('#cvvs', m).value)
        const drill = Number($('#cvvd', m).value)
        if (size > 0 && drill > 0 && drill < size) change(() => Object.assign(via, { size, drill }))
        closeLayer()
      })
      return
    }
    const zone = zoneById(d, id)
    if (zone) return askZone(zone.points, zone)
    if (id === OUTLINE) return askOutline()
    const line = lineAt(id)
    if (!line || kind !== 'pcb') return
    const tracks = d.tracks.filter(t => view.selected.has(t.id) || selectedSegs(view.selected, t).length)
    const m = modal(tracks.length > 1 ? `${tracks.length} tracks` : 'Track', `
      <div class="row" style="gap:8px">
        <div class="field" style="flex:1"><label>Width (mm)</label><input class="input mono" id="cvtw" type="number" step="0.05" min="0.1" value="${line.width}" list="cvtws" data-nodraft><datalist id="cvtws">${TRACK_WIDTHS[unit].map(w => `<option value="${w}">`).join('')}</datalist></div>
        <div class="field" style="flex:1"><label>Corner radius (mm)</label><input class="input mono" id="cvtr" type="number" step="0.1" min="0" max="5" value="${trackCornerRadius(line)}" data-nodraft></div>
        <div class="field" style="flex:1"><label>Layer</label><select class="input" id="cvtl">${trackLayers(view.design).map(l => `<option value="${esc(l)}" ${l === line.layer ? 'selected' : ''}>${esc(layerLabel(l))}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>Net</label><input class="input mono" id="cvtn" value="${esc(line.net || '')}" list="cvtns" data-nodraft><datalist id="cvtns">${Object.keys(d.nets || {}).map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
      <div class="small muted">Length ${tracks.reduce((s, t) => s + lineLength(t.points), 0).toFixed(2)} mm</div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    $('#ok', m).addEventListener('click', () => {
      const width = Number($('#cvtw', m).value)
      const radius = Math.max(0, Number($('#cvtr', m).value) || 0)
      const layer = $('#cvtl', m).value
      const net = $('#cvtn', m).value.trim()
      const ids = new Set((tracks.length ? tracks : [line]).map(t => t.id))
      change(design => design.tracks.filter(t => ids.has(t.id)).forEach(t => Object.assign(t, { hand: true, layer, net, radius, ...(width > 0 ? { width } : {}) })))
      closeLayer()
    })
  }

  const selectedTracks = () => (view.design?.tracks || []).filter(track => view.selected.has(track.id) || selectedSegs(view.selected, track).length)
  const selectedNets = () => [...new Set(selectedTracks().map(track => track.net).filter(Boolean))]
  const selectedStyle = () => {
    const styles = new Set(selectedTracks().filter(track => track.net).map(track => netStyle(view.design, track.net, track.width)))
    return styles.size > 1 ? 'mixed' : [...styles][0]
  }

  const setWidth = width => {
    view.trackWidth = width
    const ids = new Set(selectedTracks().map(track => track.id))
    if (ids.size) change(design => design.tracks.filter(track => ids.has(track.id)).forEach(track => (track.width = width)))
    else render()
  }
  const typeWidth = () => askLength('Track width', selectedTracks()[0]?.width ?? view.trackWidth, [0.1, 25], setWidth)
  const typeGrid = () => askLength('Grid', view.grid, [0.05, 25], value => {
    view.grid = value
    render()
  })
  const holds = { width: typeWidth, grid: typeGrid, pad: () => askPad(), ...(kind === 'pcb' && { check: () => askChecks() }) }

  const cycleStyle = () => {
    const nets = selectedNets()
    if (!nets.length && selectedTracks().length) return toast('No net on this track', 'warn')
    const now = view.design.trackStyle || 'curved'
    const style = nets.length ? selectedStyle() === 'curved' ? 'straight' : 'curved' : TRACK_STYLES[(TRACK_STYLES.indexOf(now) + 1) % TRACK_STYLES.length]
    const copy = structuredClone(view.design)
    try {
      const { limited } = setTrackStyle(copy, style, nets.length ? { nets } : {})
      change(() => { view.design = copy })
      toast(`${nets.length ? nets.join(', ') : 'Board'}: ${STYLE_LABELS[style][1]}${limited.length ? ` · ${limited.length} too tight` : ''}`)
    } catch (error) {
      toast(error.message, 'warn')
    }
  }

  const reportBroken = broken => {
    toast(`${broken.length} rule errors in your tracks, kept as they are`, 'bad')
    runCheck()
  }
  const cleanUp = async ({ all = false } = {}) => {
    const out = await inBackground('clean', { all })
    if (!out) return
    const { steps, kept = 0, broken = [] } = out.result
    const count = steps.reduce((sum, item) => sum + item.count, 0)
    if (count || all) change(design => Object.assign(design, out.design), { mine: false })
    toast(`${count ? `${count} cleaned` : 'Already clean'}${kept ? ` · ${kept} of yours kept` : ''}`)
    if (broken.length) reportBroken(broken)
  }
  const cleanAll = async () => {
    if (await confirmBox('Clean my edits too', `Redraw ${handCount(view.design)} tracks and vias you placed by hand? Undo brings them back.`)) cleanUp({ all: true })
  }
  const wireUp = async () => {
    const out = await inBackground('wire')
    if (!out) return
    const { wired, left } = out.result
    if (!wired.length) return toast(left.length ? `No room for ${left.length} nets` : 'Already wired')
    change(design => Object.assign(design, out.design), { mine: false })
    toast(`${wired.length} nets wired${left.length ? ` · ${left.length} kept as labels` : ''}`)
  }
  const alignUp = async () => {
    const out = await inBackground('align')
    if (!out) return
    const { moved, kept, problems } = out.result
    if (!kept) return toast(`Not aligned, issues would go ${problems.join(' → ')}`, 'warn')
    if (!moved) return toast('Already aligned')
    change(design => Object.assign(design, out.design), { mine: false })
    toast(`${moved} parts aligned`)
  }
  const polishUp = async () => {
    const out = await inBackground('polish', { timeMs: ROUTE_LIMIT_MS })
    if (!out) return
    const { flaws, kept, problems } = out.result
    if (!kept) return toast(`Not polished, issues would go ${problems.join(' → ')}`, 'warn')
    change(design => Object.assign(design, out.design), { mine: false })
    toast(`Copper flaws ${flaws.join(' → ')}`)
  }

  const runCheck = async () => {
    const checks = kind === 'pcb' ? savedChecks() : undefined
    const out = await inBackground('check', { checks })
    if (!out) return
    const states = out.result.states && Object.fromEntries(Object.entries(out.result.states).filter(([, state]) => state !== 'skipped'))
    const picked = Object.values(states || {})
    Object.assign(view, { ...out.result, states: { ...(!view.stale && view.states), ...states }, picked: picked.length, checks: true, stale: false })
    cachedMarks = null
    render()
    const errors = issueList().filter(issue => issue.level === 'error').length
    const open = picked.filter(state => state === 'not checked').length
    if (!view.issues.length && !errors) toast(open ? `${CHECK_NAMES[kind][0]}: ${open} need numbers` : `${CHECK_NAMES[kind][0]} passed${kind === 'pcb' && picked.length < CHECK_COUNT ? `, ${picked.length} of ${CHECK_COUNT} checks` : ''}`, open ? 'warn' : undefined)
    else if (errors) toast(`${CHECK_NAMES[kind][0]}: ${errors} error${errors > 1 ? 's' : ''}`, 'bad')
  }

  const askChecks = () => openCheckDialog({
    states: view.stale ? {} : view.states || {},
    environment: view.design.environment,
    onRun: environment => {
      if (environment && JSON.stringify(environment) !== JSON.stringify(view.design.environment)) change(design => { design.environment = environment })
      stopJob()
      setTimeout(runCheck)
    }
  })

  const setKept = (ids, on) => change(design => {
    if (!on) return releaseHand(design, ids)
    for (const item of [...design.tracks, ...design.vias]) if (ids.has(item.id)) item.hand = true
  }, { mine: false })

  const actions = {
    simulate: () => sim.open(),
    trackStyle: cycleStyle,
    rotate,
    mirror,
    flip,
    dup: duplicate,
    mark: highlight,
    edit: editPart,
    delete: () => {
      if (!view.selected.size) return
      change(design => deleteKeys(design, view.selected), { mine: false })
      select([])
    },
    all: () => {
      const d = kind === 'sch' ? splitSheets(view.design).find(group => group.sheet === activeSheet()) : view.design
      select(visibleOnly([...d.parts, ...(d.labels || []), ...(d.wires || []), ...(d.tracks || []), ...(d.vias || []), ...(d.texts || []), ...zonesOf(d)].map(item => item.id).concat(kind === 'pcb' ? OUTLINE : [])))
    },
    help: showHelp,
    undo: () => step(view.undo, view.redo),
    redo: () => step(view.redo, view.undo),
    fit: () => fit(),
    layer: event => openLayerMenu(event.target.closest('button'), {
      layers: trackLayers(view.design),
      tone: layerClass,
      state: () => ({ active: view.layer, hidden: view.hiddenLayers }),
      onPick: layer => {
        view.layer = layer
        render()
      },
      onToggle: layer => {
        if (!view.hiddenLayers.delete(layer)) view.hiddenLayers.add(layer)
        const gone = visibleOnly([...view.selected])
        if (gone.length !== view.selected.size) select(gone)
        render()
      },
      onAll: () => {
        view.hiddenLayers.clear()
        render()
      }
    }),
    nextLayer: () => {
      view.layer = nextLayer(view.design, view.layer, view.hiddenLayers)
      render()
    },
    width: event => {
      const row = (width, note = '') => ({ label: size(width), hint: formatLength(width, otherUnit(unit)), note, on: Math.abs(width - current) < 1e-3, fn: () => setWidth(width) })
      const current = selectedTracks()[0]?.width ?? view.trackWidth
      const used = boardWidths(view.design, selectedNets(), classOf).map(({ width, note }) => row(width, note))
      const box = event.target.closest('button').getBoundingClientRect()
      showCtx(box.left, box.bottom + 4, [...used, ...(used.length ? ['-'] : []), ...TRACK_WIDTHS[unit].map(width => row(width)), '-', { icon: 'pencil', label: 'Custom', fn: typeWidth }])
    },
    unit: toggleUnit,
    pour: () => {
      change(design => {
        const isInner = pour => pour.layer.startsWith('In')
        const inner = plainPours(design).filter(isInner)
        const cur = plainPours(design).filter(pour => !isInner(pour))
        const layers = !cur.length ? ['B.Cu'] : cur.length > 1 || isSingleSided(design) ? [] : cur[0].layer === 'B.Cu' ? ['F.Cu'] : ['F.Cu', 'B.Cu']
        setBoardPours(design, layers, { net: 'GND', clearance: 0.3, cornerRadius: 0.9 })
        if (inner.length) design.pours = [...inner, ...(design.pours || [])]
      })
    },
    autoroute: async event => {
      const reroute = Boolean(event?.shiftKey) || !getBoardState(view.design).ratsnest.length
      const out = await inBackground('route', { reroute, verifyPasses: 2, timeMs: ROUTE_LIMIT_MS, polishMs: POLISH_LIMIT_MS })
      if (!out) return
      const { result: res, design: { tracks, vias } } = out
      change(design => Object.assign(design, { tracks, vias }), { mine: false })
      const v = res.verification
      const vNote = v ? ` · ${v.shorts} shorts (${v.passes}× verified)` : ''
      toast(res.failed.length ? `Routed ${res.routed}, ${res.failed.length} failed${vNote}` : `Routed ${res.routed} tracks${vNote}`, res.failed.length || v?.errors ? 'warn' : 'ok')
    },
    nets: () => {
      const d = view.design
      const nets = kind === 'sch' ? schematicNets(d) : (d.nets || {})
      const entries = Object.entries(nets).sort((a, b) => a[0].localeCompare(b[0]))
      const lengths = kind === 'pcb' ? netLengths(d) : new Map()
      const m = modal('Nets', entries.length ? `<div class="list" style="max-height:360px;overflow:auto">${entries.map(([name, pins]) => `<div class="item click ${activeNet === name ? 'on' : ''}" data-net="${esc(name)}"><span class="mono" style="flex:1">${esc(name)}</span>${lengths.has(name) ? `<span class="mono small muted" title="Track length">${size(lengths.get(name), COARSE[unit])}</span>` : ''}<span class="chip">${pins.length} pins</span></div>`).join('')}</div>` : empty('branch', 'No nets yet'), activeNet ? `<button class="btn" id="clearnet">Clear</button>` : '')
      $('#clearnet', m)?.addEventListener('click', () => { setActiveNet(''); closeLayer() })
      $('.list', m)?.addEventListener('click', event => {
        const row = event.target.closest('[data-net]')
        if (!row) return
        setActiveNet(row.dataset.net)
        closeLayer()
      })
    },
    clean: event => {
      if (TIDY_TASKS.includes(job?.task)) return stopJob('Stopped')
      const { left, bottom } = event.target.closest('button').getBoundingClientRect()
      showCtx(left, bottom + 4, kind === 'sch'
        ? [{ icon: 'broom', label: 'Clean wires', fn: () => cleanUp() }, { icon: 'wire', label: 'Labels to wires', fn: wireUp }]
        : [{ icon: 'broom', label: 'Clean tracks', fn: () => cleanUp() }, { icon: 'rows', label: 'Align parts', fn: alignUp }, { icon: 'sparkles', label: 'Polish tracks', fn: polishUp }, ...(handCount(view.design) ? ['-', { icon: 'alert', label: 'Clean my edits too', danger: true, fn: cleanAll }] : [])])
      $('.cv-ctx .ctx-item')?.focus()
    },
    compare: async () => {
      if (compareWith) return compareAll('')
      const versions = await run(loadVersions(project)).catch(() => null)
      if (!versions) return
      const base = defaultBase(versions)
      if (base) return compareAll(base)
      toast('Duplicate to a new version first')
    },
    bom: () => openBom({ project, getParts: () => view.design.parts, change }),
    rats: () => {
      view.showRats = !view.showRats
      render()
    },
    grid: () => {
      view.grid = stepValue(GRIDS[kind][unit], view.grid, 1)
      render()
    },
    rules: () => {
      const d = view.design
      let profile = profileOf(d)
      const number = ([key, label]) => `<div class="field"><label for="cvr-${key}">${label}</label><input class="input mono" id="cvr-${key}" data-rule="${key}" type="number" min="0" step="0.01" data-nodraft></div>`
      const m = modal('Design rules', `
        <div class="chips cv-rule-sets" role="group" aria-label="Profile">${Object.entries(PROFILES).map(([id, { label }]) => `<button type="button" class="chip" data-profile="${id}">${label}</button>`).join('')}<span class="chip warn" data-custom hidden>${icon('pencil')}Custom</span></div>
        <div class="cv-rules">
          ${RULE_GROUPS.map(([title, fields], index) => `<div role="group" aria-label="${title}"><h3>${title}</h3>${index === 2 ? '<div class="field"><label for="cvr-layers">Copper layers</label><select class="input" id="cvr-layers"></select></div>' : ''}${fields.map(number).join('')}</div>`).join('')}
        </div>
        <div class="cv-classes"></div>
        <div class="row small" style="gap:8px"><span class="muted">mm</span><span class="bad" role="alert" data-problem></span></div>`, `<button class="btn primary" id="ok" aria-label="Apply rules">${icon('check')}</button>`)
      m.classList.add('cv-rules-modal')
      const inputs = $$('[data-rule]', m)
      const readClasses = classEditor($('.cv-classes', m), d.classes)
      const layerPick = $('#cvr-layers', m)
      const read = () => Object.fromEntries(inputs.map(input => [input.dataset.rule, Number(input.value)]))
      const mark = () => {
        const values = read()
        $$('[data-profile]', m).forEach(chip => {
          chip.classList.toggle('on', chip.dataset.profile === profile)
          chip.setAttribute('aria-pressed', String(chip.dataset.profile === profile))
        })
        const { rules } = PROFILES[profile]
        $('[data-custom]', m).hidden = !inputs.some(({ dataset: { rule } }) => rule in rules && values[rule] !== rules[rule])
        $('[data-problem]', m).textContent = ''
      }
      const fill = (rules, layers) => {
        const allowed = PROFILES[profile].layers
        layerPick.innerHTML = LAYER_COUNTS.filter(count => allowed.includes(count)).map(count => `<option ${count === layers ? 'selected' : ''}>${count}</option>`).join('')
        for (const input of inputs) if (input.dataset.rule in rules) input.value = rules[input.dataset.rule]
        mark()
      }
      fill({ ...fabRules(d), trackGap: d.trackGap || 0 }, Number(d.layers) || 2)
      m.addEventListener('input', mark)
      $('.cv-rule-sets', m).addEventListener('click', event => {
        const chip = event.target.closest('[data-profile]')
        if (!chip) return
        profile = chip.dataset.profile
        fill(PROFILES[profile].rules, Number(d.layers) || 2)
      })
      $('#ok', m).addEventListener('click', () => {
        const { trackGap, ...values } = read()
        const next = { profile, layers: Number(layerPick.value), values, trackGap }
        const known = structuredClone(d.classes)
        let classes
        try {
          classes = readClasses()
          setRules(structuredClone(d), next)
        } catch (error) {
          $('[data-problem]', m).textContent = error.message
          return
        }
        change(design => {
          setRules(design, next)
          design.classes = classes
          fitTools()
        })
        run(shareClasses(known, classes)).catch(() => {})
        closeLayer()
        toast(`${PROFILES[profile].label} rules on`)
      })
    },
    outline: () => askOutline(),
    export: async () => {
      await Promise.all(views.map(other => other.flush()))
      openExportDialog({
        project,
        hasBoard: currentFiles.some(name => name.endsWith('.ahpcb')),
        pdfLabel: kind === 'sch' ? 'Schematic PDF' : 'PCB PDF',
        openPdf: () => openPdfExport(view.design, file.split('/').pop().replace(/\.ah(sch|pcb)$/, ''), { project, currentSheet: kind === 'sch' ? activeSheet().id : '', version: versionName })
      })
    },
    issues: () => {
      view.checks = !view.checks
      if (!view.checks) view.focus = null
      render()
    },
    check: () => runCheck(),
    checks: () => askChecks(),
    mine: () => select([...view.design.tracks, ...view.design.vias].filter(item => item.hand).map(item => item.id)),
    sync: async () => {
      const result = await run(api('/api/circuit/sync', { method: 'POST', body: { project, sch: file } })).catch(() => null)
      if (result) toast(result.missing.length ? `No footprint: ${result.missing.join(' ')}` : `PCB updated, ${result.added} added`)
      if (!result || views.some(other => other.kind === 'pcb')) return
      localStorage.setItem(PANES_KEY, 'sch,pcb')
      showPane(project, 'split')
    }
  }

  const onAction = event => {
    activate(view)
    const tool = event.target.closest('[data-tool]')
    if (tool) {
      if (view.float) endFloat(false)
      view.tool = tool.dataset.tool
      view.draft = view.zoneDraft = view.pending = null
      if (view.tool === 'part') pickPart()
      if (view.tool === 'pad') return pickPad(tool)
      return render()
    }
    const clearnet = event.target.closest('[data-clearnet]')
    if (clearnet) return setActiveNet('')
    const unmark = event.target.closest('[data-unmark]')
    if (unmark) return change(design => removeItems(design, [unmark.dataset.unmark]))
    const action = event.target.closest('[data-do]')
    if (!action) return
    const act = actions[action.dataset.do]
    if (view.design) return act(event)
    load().then(() => view.design && act(event))
  }
  host.addEventListener('click', onAction)
  statusEl.addEventListener('click', onAction)

  let holdTimer = 0
  let held = false
  const release = () => clearTimeout(holdTimer)
  host.addEventListener('pointerdown', event => {
    release()
    held = false
    const button = event.target.closest('[data-do], [data-tool]')
    const type = holds[button?.dataset.do || button?.dataset.tool]
    if (!type || event.button !== 0 || !view.design) return
    holdTimer = setTimeout(() => {
      held = true
      addEventListener('pointerup', () => setTimeout(() => { held = false }), { once: true })
      activate(view)
      type()
    }, HOLD_MS)
  })
  for (const name of ['pointerup', 'pointercancel', 'pointerleave']) host.addEventListener(name, release)
  host.addEventListener('click', event => {
    if (!held) return
    held = false
    event.stopImmediatePropagation()
  }, true)

  let drag = null
  const visibleOnly = keys => {
    if (kind !== 'pcb' || !view.hiddenLayers.size) return keys
    const { tracks, parts, texts } = view.design
    const isHidden = layer => view.hiddenLayers.has(layer)
    const hidden = new Set([
      ...[...tracks, ...zonesOf(view.design)].filter(({ layer }) => isHidden(layer)),
      ...parts.filter(part => isHidden(part.side === 'B' ? 'B.Cu' : 'F.Cu') && !pinsOf(view.design, part).some(pin => pin.drill)),
      ...(isHidden(SILK) ? texts : [])
    ].map(({ id }) => id))
    return keys.filter(key => !hidden.has(parseKey(key).id))
  }
  const trackUnder = point => {
    const hits = (view.design.tracks || []).filter(({ layer }) => !view.hiddenLayers.has(layer)).map(track => ({ track, away: lineDistance(track.points, point) })).filter(({ track, away }) => away <= track.width / 2 + 0.1)
    hits.sort((a, b) => (b.track.layer === view.layer) - (a.track.layer === view.layer) || a.away - b.away)
    return hits[0]?.track.id
  }
  const idAt = (event, point) => {
    const body = kind === 'pcb' && event.target.closest('.cv-hit')
    return body && trackUnder(point) || event.target.closest('[data-id]')?.dataset.id || ''
  }
  const keyAt = (event, point) => {
    const id = idAt(event, point)
    if (!id) return ''
    const line = lineAt(id)
    return line && line.points.length > 2 ? segKey(id, nearestSeg(line.points, point)) : id
  }
  const isSelected = key => view.selected.has(key) || view.selected.has(parseKey(key).id)

  svg.addEventListener('pointerdown', event => {
    if (!view.design) return
    activate(view)
    svg.focus()
    closeCtx()
    const point = at(event)
    view.freeAngle = event.shiftKey
    if (event.button === 1 || (event.button === 0 && view.spacePan)) {
      event.preventDefault()
      svg.setPointerCapture(event.pointerId)
      drag = { pan: true, x: event.clientX, y: event.clientY, box: [...view.box], moved: false }
      svg.classList.add('panning')
      return
    }
    if (event.button !== 0) return
    if (view.float) return endFloat(true, event.altKey)
    if (view.pending) {
      const [x, y] = snapped(point)
      const before = view.design
      view.design = structuredClone(before)
      const added = addPart(view.design, view.pending.def, view.pending.id, { x, y, rot: view.pending.rot })
      if (view.pending.mirror) added.mirror = true
      if (view.pending.isPad) {
        const isThrough = view.pending.def.pads[0].drill
        const layers = isThrough ? [view.layer, ...trackLayers(before)] : [view.layer === 'B.Cu' ? 'B.Cu' : 'F.Cu']
        Object.assign(added, { x, y, side: view.layer === 'B.Cu' ? 'B' : 'F', net: view.pending.net || layers.map(layer => netAt(before, [x, y], layer)).find(Boolean) || '' })
        bindPadNets(view.design)
      }
      const placed = view.design
      const refused = !event.altKey && isBlocked(before, [added.id])
      view.design = before
      return refused || change(() => { view.design = placed })
    }
    if (view.tool === 'wire' || view.tool === 'track') return draw(near(point))
    if (view.tool === 'label') return askLabel(near(point))
    if (view.tool === 'text') return askText(snapped(point))
    if (view.tool === 'measure') {
      const p = near(point)
      svg.setPointerCapture(event.pointerId)
      view.ruler = [p, p]
      drag = { ruler: true }
      return render()
    }
    if (view.tool === 'via') {
      const [x, y] = snapped(point)
      return change(design => {
        const net = netAt(design, [x, y], view.layer) || trackLayers(design).map(layer => netAt(design, [x, y], layer)).find(Boolean)
        design.vias.push({ id: newId(design, 'v'), net, x, y, ...viaShape(design) })
      })
    }
    if (view.tool === 'zone') return drawZone(point)
    svg.setPointerCapture(event.pointerId)
    const zone = zoneById(view.design, event.target.closest('.cv-zone')?.dataset.id)
    if (zone && !inGroup(zone.id) && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      const { zcorner, zedge } = event.target.dataset
      if (!view.selected.has(zone.id)) select([zone.id])
      const points = zone.points.map(corner => [...corner])
      if (zedge !== undefined) points.splice(Number(zedge) + 1, 0, snapped(point))
      const corner = zcorner !== undefined ? Number(zcorner) : zedge !== undefined ? Number(zedge) + 1 : null
      drag = { zone: zone.id, start: snapped(point), corner, points }
      return
    }
    if (event.target.closest('.cv-edge') && !inGroup(OUTLINE) && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
      const { zcorner, zedge } = event.target.dataset
      const { outline } = view.design
      if (!view.selected.has(OUTLINE)) select([OUTLINE])
      const corners = cornersOf(outline)
      if (zedge !== undefined) corners.splice(Number(zedge) + 1, 0, [...snapped(point), outline.radius ?? 0.8])
      const corner = zcorner !== undefined ? Number(zcorner) : zedge !== undefined ? Number(zedge) + 1 : null
      drag = { edge: true, start: snapped(point), corner, corners, outline }
      return
    }
    const plabel = event.target.closest('.cv-plabel')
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
    const key = keyAt(event, point)
    if (!key) {
      drag = { marquee: true, start: point, sx: event.clientX, sy: event.clientY, mode: event.shiftKey ? 'add' : event.metaKey || event.ctrlKey ? 'sub' : 'set' }
      return
    }
    if (event.metaKey || event.ctrlKey) return select([...view.selected].filter(item => item !== key && parseKey(item).id !== parseKey(key).id))
    if (event.shiftKey) return select(isSelected(key) ? [...view.selected].filter(item => item !== key) : [...view.selected, key])
    const owner = event.target.closest('[data-id]')?.dataset.id
    if (!isSelected(key) && !view.selected.has(owner)) select([key])
    drag = { start: snapped(point), pick: key, keys: new Set(view.selected), before: JSON.stringify(view.design), moved: false }
  })

  svg.addEventListener('pointermove', event => {
    if (!view.design) return
    const point = at(event)
    const prevSnap = view.snapPin?.key || ''
    view.inside = true
    view.freeAngle = event.shiftKey
    view.raw = snapped(point)
    view.cursor = near(point)
    const hover = !drag && idAt(event, point) || ''
    if (hover !== view.hoverId) view.hoverId = hover
    if (!view.snapPin && hover) {
      const line = lineAt(hover)
      if (line) view.hoverInfo = kind === 'pcb' ? `${line.net || 'no net'} · ${size(line.width)} · ${layerLabel(line.layer)} · ${size(lineLength(line.points), COARSE[unit])}` : `Wire · ${size(lineLength(line.points), COARSE[unit])}`
    }
    updateCoords()
    if (view.float) return floatMove()
    if (drag?.edge) {
      const [dx, dy] = [round(view.raw[0] - drag.start[0]), round(view.raw[1] - drag.start[1])]
      if (!view.zoneEdit && !dx && !dy) return
      view.zoneEdit = dragOutline(dx, dy, event.altKey)
      return render()
    }
    if (drag?.zone) {
      const [dx, dy] = [round(view.raw[0] - drag.start[0]), round(view.raw[1] - drag.start[1])]
      if (!view.zoneEdit && !dx && !dy) return
      const points = drag.points.map((corner, index) => drag.corner === null ? [round(corner[0] + dx), round(corner[1] + dy)] : index === drag.corner ? view.raw : corner)
      view.zoneEdit = { id: drag.zone, points }
      return render()
    }
    if (drag?.ruler && view.ruler) {
      view.ruler = [view.ruler[0], view.cursor]
      return render()
    }
    if (drag?.marquee) {
      if (!view.marquee && Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4) return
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
      let dx = round(view.raw[0] - drag.start[0])
      let dy = round(view.raw[1] - drag.start[1])
      if (!drag.moved && !dx && !dy) return
      drag.moved = true
      view.design = JSON.parse(drag.before)
      drag.follows = !event.altKey
      if (drag.follows && !canSlide(view.design, drag.keys)) [dx, dy] = constrainSegDrag(view.design, drag.keys, dx, dy, view.grid)
      view.selected = dragKeys(view.design, drag.keys, dx, dy, { rubber: !event.altKey, grid: view.grid, grab: drag.start })
      return render()
    }
    if (view.draft || view.zoneDraft || view.pending || prevSnap !== (view.snapPin?.key || '')) render()
  })

  svg.addEventListener('pointerleave', () => {
    if (drag || !view.inside) return
    view.inside = false
    if (view.pending || view.snapPin) render()
  })

  svg.addEventListener('pointerup', event => {
    if (drag?.edge) {
      const edited = view.zoneEdit
      drag = view.zoneEdit = null
      if (edited?.corners) reshapeOutline(edited.corners)
      else if (edited) change(design => { design.outline = edited.outline })
      return
    }
    if (drag?.zone) {
      const edited = view.zoneEdit
      drag = view.zoneEdit = null
      if (edited) reshapeZone(edited.id, edited.points)
      return
    }
    if (drag?.ruler) {
      drag = null
      return
    }
    if (drag?.marquee) {
      const mode = drag.mode
      drag = null
      if (!view.marquee) return mode === 'set' && view.selected.size ? select([]) : render()
      const [[x1, y1], [x2, y2]] = view.marquee
      view.marquee = null
      const hits = visibleOnly(rectSelect(view.design, [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)], x2 < x1))
      if (mode === 'add') return select([...view.selected, ...hits])
      if (mode === 'sub') {
        const drop = new Set(hits)
        return select([...view.selected].filter(key => !drop.has(key) && !drop.has(parseKey(key).id)))
      }
      return select(hits)
    }
    if (drag?.pan) {
      drag = null
      svg.classList.toggle('panning', view.spacePan)
      return
    }
    if (drag && drag.moved) {
      const before = JSON.parse(drag.before)
      if (!event.altKey && isBlocked(before, drag.keys || [])) {
        const { keys } = drag
        view.design = before
        drag = null
        return select([...keys])
      }
      if (drag.follows) fitMoved(view.design, drag.before, drag.keys)
      keepMine(drag.before, touchesCopper(drag.keys || []))
      view.undo.push(drag.before)
      if (view.undo.length > HISTORY) view.undo.shift()
      view.redo = []
      view.dirty = true
      save()
      drag = null
      invalidateState()
      return select([...view.selected])
    }
    const pick = drag?.pick
    drag = null
    if (pick && (view.selected.size > 1 || !view.selected.has(pick))) select([pick])
  })

  svg.addEventListener('pointerdown', () => { isPressed = true }, true)
  for (const type of ['pointerup', 'pointercancel']) svg.addEventListener(type, () => {
    isPressed = false
    syncPart()
  })

  svg.addEventListener('contextmenu', event => {
    event.preventDefault()
    if (view.float) return endFloat(false)
    if (view.pending || view.draft || view.zoneDraft || view.ruler || view.tool !== 'select') {
      view.pending = view.draft = view.zoneDraft = view.ruler = null
      view.tool = 'select'
      return render()
    }
    const point = at(event)
    const key = keyAt(event, point)
    const d = view.design
    if (key) {
      if (!isSelected(key)) select([key])
      const id = parseKey(key).id
      const part = d.parts.find(p => p.id === id)
      const label = (d.labels || []).find(l => l.id === id)
      const line = lineAt(id)
      const note = (d.texts || []).find(t => t.id === id)
      const zone = zoneById(d, id)
      const corner = event.target.dataset.zcorner
      const items = []
      if (part) {
        items.push({ icon: 'pencil', label: `Properties ${part.ref} (E)`, fn: editPart })
        items.push({ icon: 'refresh', label: 'Rotate (R)', fn: rotate })
        items.push(kind === 'sch' ? { icon: 'swap', label: 'Mirror (X)', fn: () => mirror() } : { icon: 'swap', label: 'Flip side (B)', fn: flip })
        if (part.refPos || part.valPos) items.push({ icon: 'restore', label: 'Reset label positions', fn: () => change(() => { delete part.refPos; delete part.valPos }) })
        items.push({ icon: 'flame', label: 'Highlight for AI (H)', fn: highlight })
      } else if (zone) {
        items.push({ icon: 'pencil', label: 'Zone settings (E)', fn: () => askZone(zone.points, zone) })
        if (corner !== undefined && zone.points.length > 3) items.push({ icon: 'trash', label: 'Remove corner', fn: () => reshapeZone(id, zone.points.filter((_, index) => index !== Number(corner))) })
        items.push({ icon: 'branch', label: `Highlight net ${zone.net}`, fn: () => setActiveNet(zone.net) })
      } else if (id === OUTLINE) {
        const corners = cornersOf(d.outline)
        items.push({ icon: 'pencil', label: 'Board size (E)', fn: askOutline })
        if (corner !== undefined && corners.length > 3) items.push({ icon: 'trash', label: 'Remove corner', fn: () => reshapeOutline(corners.filter((_, index) => index !== Number(corner))) })
        if (!isPlainOutline(d.outline)) items.push({ icon: 'pcbOutline', label: 'Make rectangle', fn: () => change(design => { const { points, notches, ...rest } = design.outline; design.outline = rest }) })
        items.push({ icon: 'swap', label: 'Move (M)', fn: () => moveSel(false) })
        return showCtx(event.clientX, event.clientY, items)
      } else if (note) {
        items.push({ icon: 'pencil', label: 'Edit text (E)', fn: () => askText([note.x, note.y], note) })
      } else if (label) {
        items.push({ icon: 'pencil', label: 'Rename (E)', fn: () => askLabel([label.x, label.y], label) })
        items.push({ icon: 'branch', label: `Highlight net ${label.name}`, fn: () => setActiveNet(label.name) })
      } else if (line) {
        items.push({ icon: 'branch', label: 'Select connected (U)', fn: () => selectConnected(id) })
        items.push({ icon: 'branch', label: 'Select net (I)', fn: () => selectNet(id) })
        if (kind === 'pcb') {
          const ids = new Set([id, ...selectedTracks().map(track => track.id)])
          items.push({ icon: 'pencil', label: 'Track properties (E)', fn: () => properties(id) })
          items.push(line.hand ? { icon: 'broom', label: 'Let clean change it', fn: () => setKept(ids, false) } : { icon: 'lock', label: 'Keep as it is', fn: () => setKept(ids, true) })
        }
        const net = netOfItem(id)
        if (net) items.push({ icon: 'eye', label: `Highlight net ${net}`, fn: () => setActiveNet(net) })
      }
      if (items.length) items.push('-')
      items.push({ icon: 'swap', label: 'Move (M)', fn: () => moveSel(false) })
      items.push({ icon: 'swap', label: 'Drag with wires (G)', fn: () => moveSel(true) })
      items.push({ icon: 'copy', label: 'Copy (⌘C)', fn: copy })
      items.push({ icon: 'copy', label: 'Duplicate (⌘D)', fn: duplicate })
      items.push('-')
      items.push({ icon: 'trash', label: 'Delete', danger: true, fn: actions.delete })
      return showCtx(event.clientX, event.clientY, items)
    }
    const pt = snapped(point)
    showCtx(event.clientX, event.clientY, [
      ...(clip?.kind === kind ? [{ icon: 'copy', label: 'Paste (⌘V)', fn: () => paste(clip, pt) }, '-'] : []),
      { icon: 'plus', label: kind === 'sch' ? 'Add part (A)' : 'Add footprint (A)', fn: pickPart },
      { icon: 'pencil', label: 'Add text (N)', fn: () => askText(pt) },
      { icon: 'target', label: 'Select all (⌘A)', fn: actions.all },
      '-',
      { icon: 'branch', label: 'Nets', fn: actions.nets },
      { icon: 'file', label: 'BOM', fn: actions.bom },
      { icon: 'expand', label: 'Fit view (0)', fn: fit },
      { icon: 'hud', label: 'Shortcuts (?)', fn: showHelp }
    ])
  })

  svg.addEventListener('dblclick', event => {
    if (view.draft) return finishDraft()
    if (view.zoneDraft?.length > 2) return closeZone()
    if (view.tool !== 'select' || view.pending || view.float) return
    const target = document.elementFromPoint(event.clientX, event.clientY) || event.target
    const plabel = target.closest('.cv-plabel')
    if (plabel) {
      select([plabel.dataset.part])
      return editPart()
    }
    const id = idAt({ target }, at(event))
    if (!id) return
    const track = kind === 'pcb' && view.design.tracks.find(item => item.id === id)
    if (track) return startFrom(track, at(event))
    if (lineAt(id)) return selectConnected(id)
    select([id])
    properties(id)
  })

  svg.addEventListener('wheel', event => {
    event.preventDefault()
    if (event.shiftKey || event.altKey) {
      const scale = 1 / svg.getScreenCTM().a
      const delta = (event.deltaY || event.deltaX) * scale
      const [bx, by, bw, bh] = view.box
      view.box = event.shiftKey ? [bx + delta, by, bw, bh] : [bx, by + delta, bw, bh]
      return applyBox()
    }
    zoom(Math.exp(event.deltaY * (event.ctrlKey ? 0.01 : 0.0015)), at(event))
  }, { passive: false })

  view.keyUp = event => {
    if (event.key === ' ' && view.spacePan) {
      view.spacePan = false
      svg.classList.remove('panning')
    }
  }

  view.key = event => {
    const key = event.key.toLowerCase()
    const mod = event.metaKey || event.ctrlKey
    if (mod && key === 'z') return actions[event.shiftKey ? 'redo' : 'undo']()
    if (mod && key === 'y') return actions.redo()
    if (mod && key === 'd') return actions.dup()
    if (mod && key === 'c') return copy() ? toast('Copied') : false
    if (mod && key === 'x') return copy() && actions.delete()
    if (mod && key === 'v') return paste()
    if (mod && key === 'a') return actions.all()
    if (mod) return false
    if (key === ' ') {
      if (view.draft) {
        view.flipBend = !view.flipBend
        return render()
      }
      if (!event.repeat) {
        view.spacePan = true
        svg.classList.add('panning')
      }
      return
    }
    if (key === '/' && view.draft) {
      view.flipBend = !view.flipBend
      return render()
    }
    if (key === '?' || (key === '/' && event.shiftKey)) return showHelp()
    if (key === 'escape') {
      closeCtx()
      if (view.float) return endFloat(false)
      if (view.draft || view.zoneDraft || view.ruler || view.marquee) {
        view.draft = view.zoneDraft = view.ruler = view.marquee = null
        return render()
      }
      if (view.pending || view.tool !== 'select') {
        view.pending = null
        view.tool = 'select'
        return render()
      }
      return select([])
    }
    if (view.float && key === 'enter') return endFloat(true, event.altKey)
    if (view.float && key === 'r') return rotate()
    if (view.float) return
    const step = event.shiftKey ? view.grid / 2 : view.grid
    if (key === 'arrowleft') return nudge(-step, 0)
    if (key === 'arrowright') return nudge(step, 0)
    if (key === 'arrowup') return nudge(0, -step)
    if (key === 'arrowdown') return nudge(0, step)
    if (key === 'enter') return view.zoneDraft ? closeZone() : finishDraft()
    if (key === 'backspace' && view.zoneDraft) {
      view.zoneDraft = view.zoneDraft.length > 1 ? view.zoneDraft.slice(0, -1) : null
      return render()
    }
    if (key === 'backspace' && view.draft) {
      view.draft.pop()
      if (!view.draft.length) view.draft = null
      return render()
    }
    if (key === 'v' && view.draft && kind === 'pcb') return dropVia()
    if (key === 'delete' || key === 'backspace') return actions.delete()
    if (key === 'home' || key === '0') return fit()
    if (key === '=' || key === '+' || key === 'f1') return zoom(1 / 1.3)
    if (key === '-' || key === 'f2') return zoom(1.3)
    if (key === 'r') return rotate()
    if (key === 'x' && kind === 'sch') return mirror()
    if (key === 'y' && kind === 'sch') return mirror(true)
    if (key === 'm') return moveSel(false)
    if (key === 'g') return moveSel(true)
    if (key === 'e') return properties()
    if (key === 'u') return selectConnected()
    if (key === 'i') return selectNet()
    if (key === '`') return highlightNetAt()
    if (key === 'b' && kind === 'pcb') return flip()
    if (key === 'h') return highlight()
    if (key === 'c' && kind === 'pcb' && !view.draft) return actions.trackStyle()
    if ((key === 'f' || key === 'pageup' || key === 'pagedown') && kind === 'pcb') return actions.nextLayer()
    if (key === 'pageup' || key === 'pagedown') return stepSheet(key === 'pageup' ? -1 : 1)
    if (key === 'w' && kind === 'pcb') return setWidth(stepValue(TRACK_WIDTHS[unit], view.trackWidth, event.shiftKey ? -1 : 1))
    if (key === 'q') return toggleUnit()
    if (key === 's' && sim) return actions.simulate()
    if (key === 'k') return event.shiftKey && kind === 'pcb' ? askChecks() : runCheck()
    if (key === '[' || key === ']') return view.checks ? stepIssue(key === ']' ? 1 : -1) : false
    const tool = KEYS[key]
    if (!TOOLS[kind].some(([id]) => id === tool)) return false
    view.tool = tool
    view.draft = view.zoneDraft = view.pending = null
    if (tool === 'part') pickPart()
    if (tool === 'pad') return usePad()
    render()
  }
  view.load = load
  view.setCompare = setCompare
  view.flush = async () => {
    if (view.float) endFloat(false)
    while (view.saving || view.dirty) await (view.saving ? new Promise(resolve => setTimeout(resolve, 30)) : saveNow())
  }
  view.render = render
  view.change = change
  view.stopJob = stopJob
  view.closeSim = () => sim?.close()
  view.sim = sim
  return view
}

const compareAll = name => Promise.all(views.map(view => view.setCompare(name)))

function showName(name) {
  versionName = name
  const label = $('.cv-version span')
  if (label) label.textContent = name
}

function showVersion(name) {
  if (!name || name === versionName) return
  showName(name)
  for (const view of views) {
    view.undo = []
    view.redo = []
  }
  if (compareWith === name) compareAll('')
}

const designHash = (project, mode) => `#/design/${encodeURIComponent(project)}/${mode}`

addEventListener('keydown', event => {
  const target = active || caseView
  if (!target || !location.hash.startsWith('#/design/') || event.target.closest('input, textarea, select, .modal, .drawer')) return
  if (target.key(event) !== false) event.preventDefault()
})

addEventListener('keyup', event => active?.keyUp?.(event))

function closeCase() {
  caseView?.destroy()
  caseView = null
}

const flushAll = () => Promise.all([...views, ...(caseView ? [caseView] : [])].map(view => view.flush()))

addEventListener('hashchange', () => {
  if (location.hash.startsWith('#/design/')) return
  setTaskbarStatus([])
  closeCase()
  views.forEach(view => view.closeSim())
  viewer3d?.closeSim()
})

function boardRuns(project, file, sheet) {
  let design = null
  const run = sheet?.run || createRun({ project, getDesign: () => design })
  return {
    isOwn: () => !sheet,
    async run() {
      if (sheet) {
        if (!sheet.isOpen()) sheet.open()
      } else design = normalize((await api(query(project, file))).design)
      return run
    }
  }
}

pages.design = async main => {
  clearInterval(poll)
  views.forEach(view => {
    view.stopJob()
    view.closeSim()
  })
  setTaskbarStatus([])
  if (viewer3d) { viewer3d.destroy(); viewer3d = null }
  closeCase()
  const [, , encoded, wanted] = location.hash.split('/')
  const project = decodeURIComponent(encoded || '')
  const name = project.split('/').pop()
  main.innerHTML = top(name || 'Design', { back: '#/' }) + loading()
  const info = await api(`/api/circuit/files?project=${encodeURIComponent(project)}`).catch(error => ({ error: error.message }))
  const sch = info.files?.find(file => file.endsWith('.ahsch'))
  const pcb = info.files?.find(file => file.endsWith('.ahpcb'))
  const { enclosure } = info
  caseCli = info.caseCli || ''
  currentFiles = [sch, pcb, enclosure].filter(Boolean)
  versionName = info.version || ''
  if (compareProject !== project || compareWith === versionName) compareWith = ''
  if (!currentFiles.length) return (main.innerHTML = top(name, { back: '#/' }) + empty('alert', info.error || 'No design files'))
  availablePanes = [sch && 'sch', pcb && 'pcb', pcb && '3d', (pcb || enclosure) && 'case'].filter(Boolean)
  const modes = [...availablePanes, ...(availablePanes.length > 1 ? ['split'] : [])]
  const mode = modes.includes(wanted) ? wanted : modes[0]
  const split = mode === 'split'
  const panes = split ? splitPanes() : [mode]
  const dir = splitDir()
  const modeTabs = `<div class="tabs">${modes.map(id => {
    const [ic, label] = PANES[id] || ['columns', 'Split']
    return `<a class="tab ${id === mode ? 'on' : ''}" href="${designHash(project, id)}">${icon(ic)}<span>${label}</span></a>`
  }).join('')}</div>`
  const layoutToggle = split
    ? `<div class="tabs cv-layout" role="group" aria-label="Split layout"><button type="button" class="tab ${dir === 'cols' ? 'on' : ''}" data-act="designLayout" data-dir="cols" title="2 columns" aria-pressed="${dir === 'cols'}">${icon('columns')}</button><button type="button" class="tab ${dir === 'rows' ? 'on' : ''}" data-act="designLayout" data-dir="rows" title="2 rows" aria-pressed="${dir === 'rows'}">${icon('rows')}</button></div>`
    : ''
  main.innerHTML = top(name, { back: '#/', lead: versionButton(versionName), actions: `<button class="btn primary" data-act="designAi">${icon('sparkles')}AI</button>${layoutToggle}${modeTabs}` }) + `<div class="cv-wrap ${split ? `split ${dir}` : ''}">${panes.map(() => '<div class="cv-host"></div>').join('')}</div>`
  const hosts = $$('.cv-host', main)
  const files = { sch, pcb }
  shared = []
  views = panes.flatMap((pane, index) => files[pane] ? [createView(hosts[index], project, files[pane])] : [])
  activate(views[0] || null)
  const caseHost = hosts[panes.indexOf('case')]
  if (caseHost && enclosure && location.hash.startsWith('#/design/')) caseView = createCaseView(caseHost, { project, file: enclosure, lead: paneTag('case'), onSelect: picks => (shared = picks) })
  else if (caseHost) caseHost.innerHTML = `<div class="cv-pane"><div class="cv-bar">${paneTag('case')}</div><div class="cs-start">${icon('box3d')}<div class="row"><button class="btn primary" data-act="caseCreate" data-board="${esc(pcb)}">${icon('plus')}Case for ${esc(pcb.replace(/\.ahpcb$/, ''))}</button></div></div></div>`
  const shownCase = caseView
  if (location.hash.startsWith('#/design/')) setTaskbarStatus([...views, ...(caseView ? [caseView] : [])].map(view => view.statusEl))
  const current = views
  const sheetSim = views.find(view => view.sim)?.sim
  const board3d = panes.includes('3d') ? createPcb3DView(hosts[panes.indexOf('3d')], { lead: paneTag('3d'), board: `${project}/${pcb}`, runs: sch ? boardRuns(project, sch, sheetSim) : null }) : null
  viewer3d = board3d
  if (board3d) sheetSim?.run.on({ state: state => state === 'starting' && board3d.follow(sheetSim.run) })
  const isOpen = () => current === views && location.hash.startsWith('#/design/')
  let stamp = ''
  const load3d = async () => {
    const data = await api(query(project, pcb, stamp ? `&stamp=${stamp}` : '')).catch(() => null)
    if (!isOpen()) return
    showVersion(data?.version)
    if (!data?.design) return
    stamp = data.stamp
    board3d.update(data.design)
  }
  const loadAll = () => Promise.all([...current.map(view => view.load()), ...(board3d ? [load3d()] : []), ...(shownCase ? [shownCase.load()] : [])])
  await loadAll()
  if (!isOpen()) return
  if (compareWith) compareAll(compareWith)
  poll = setInterval(() => {
    if (isOpen()) return loadAll()
    current.forEach(view => view.stopJob())
    clearInterval(poll)
  }, POLL_MS)
}

export function addCircuitTab(modalEl, parent) {
  const body = $('#addbody', modalEl)
  const kinds = [['sch', 'schMode', 'Schematic'], ['pcb', 'pcbMode', 'PCB'], ['both', 'swap', 'Both'], ['case', 'box3d', 'Enclosure']]
  body.innerHTML = `
    <div class="chips" style="margin-bottom:12px">${kinds.map(([id, ic, label]) => `<button type="button" class="chip ${id === 'both' ? 'on' : ''}" data-kind="${id}" style="cursor:pointer">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="field"><label>Name</label><input class="input mono" id="cname" placeholder="my-board" autocomplete="off"></div>
    <div class="field"><label>${icon('folder')} Create in</label><div class="row" style="gap:6px"><input class="input mono" id="cparent" value="${esc(parent)}" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" id="cbrowse">${icon('folder')}Browse</button></div></div>`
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
    location.hash = designHash(out.path, kind === 'both' ? 'sch' : kind)
  }
}

on('ppDesign', el => (location.hash = designHash(el.dataset.path, 'sch')))

on('caseCreate', async el => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  el.disabled = true
  el.innerHTML = '<span class="spin sm"></span>Building'
  await run(api('/api/case', { method: 'POST', body: { project, board: el.dataset.board } })).catch(() => null)
  if (location.hash.startsWith(designHash(project, ''))) pages.design($('#main'))
})

async function showPane(project, mode) {
  await flushAll()
  const target = designHash(project, mode)
  if (location.hash === target) return pages.design($('#main'))
  location.hash = target
}

on('designPane', el => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  const { pane } = el.dataset
  const isSplit = Boolean(el.closest('.cv-wrap.split'))
  const choose = next => {
    if (next === pane) return
    if (!isSplit) return showPane(project, next)
    const swapped = splitPanes().map(id => id === pane ? next : id === next ? pane : id)
    localStorage.setItem(PANES_KEY, swapped.join())
    showPane(project, 'split')
  }
  const { left, bottom } = el.getBoundingClientRect()
  showCtx(left, bottom + 4, availablePanes.map(id => ({ icon: PANES[id][0], label: PANES[id][1], on: id === pane, fn: () => choose(id) })))
  $('.cv-ctx .ctx-item')?.focus()
})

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

async function useVersion(project, name) {
  const working = allRuns().some(item => item.project === project && ACTIVE.has(item.status))
  if (working && !await confirmBox('Agent is working', `It would carry on in ${name}.`, 'Switch')) return
  await flushAll()
  const saved = await run(switchVersion(project, name), `Now on ${name}`).catch(() => null)
  if (saved && location.hash.startsWith(designHash(project, ''))) pages.design($('#main'))
}

function compareVersion(project, base) {
  if (views.length) return compareAll(base)
  compareWith = base
  compareProject = project
  location.hash = designHash(project, 'pcb')
}

on('designVersion', async el => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  const versions = await run(loadVersions(project)).catch(() => null)
  if (!versions || !el.isConnected) return
  showVersion(versions.current)
  const base = defaultBase(versions)
  const { left, bottom } = el.getBoundingClientRect()
  showCtx(left, bottom + 4, [
    ...versions.list.map(({ name, note }) => ({
      icon: name === versions.current ? 'check' : 'history',
      label: [name, note].filter(Boolean).join(' · '),
      fn: () => name !== versions.current && useVersion(project, name)
    })).reverse(),
    '-',
    { icon: 'copy', label: 'Duplicate to new version', fn: () => askDuplicate({
      project, versions,
      beforeSave: flushAll,
      onDone: ({ current, list }) => {
        showName(current)
        for (const view of views) {
          view.versions = list
          view.render()
        }
      }
    }) },
    { icon: 'pencil', label: 'Rename a version', fn: () => askRename({
      project, versions,
      onDone: ({ current, list }, from, to) => {
        showName(current)
        for (const view of views) {
          view.versions = list
          view.render()
        }
        if (compareWith === from) compareAll(to)
      }
    }) },
    ...(base ? [{ icon: 'compare', label: 'Compare', fn: () => compareVersion(project, base) }] : []),
    ...(versions.list.length > 1 ? [{ icon: 'trash', label: 'Delete a version', fn: () => askDelete({
      project, versions,
      onDone: ({ list }, removed) => {
        for (const view of views) {
          view.versions = list
          view.render()
        }
        if (compareWith === removed) compareAll('')
      }
    }) }] : [])
  ])
  $('.cv-ctx .ctx-item')?.focus()
})

const casePrompt = () => ({
  preset: [`Work on the enclosure ${caseView.file}. CLI: node "${caseCli}"`, shared.length ? `Selected: ${shared.join(' ')}` : ''].filter(Boolean).join('\n'),
  postset: [
    'Enclosure requirements:',
    '- Run the CLI `rules` command first and follow it: look, build, print, finish and all fields.',
    '- Read `show` and `board` before a change. Keep what I made by hand unless I ask.',
    '- `render` after every step, open the image and compare it with my request.',
    '- Finish with `check` at 0 errors. Report outer size, screws and supports.'
  ].join('\n')
})

on('designAi', () => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  const isCase = caseView && !views.length
  const last = allRuns().find(item => item.project === project && (!isCase || item.source?.kind === 'enclosure'))
  if (last) return openRunDrawer(last.id)
  if (isCase) return openNewRun({ project, prompt: '', ...casePrompt(), source: { kind: 'enclosure', label: caseView.file }, placeholder: 'How should it look? Shape, size, colors, ports, logo, how it mounts. Add a photo or sketch.' })
  const marks = views.flatMap(view => view.design?.highlights || []).map(mark => `- ${mark.targets.join(' ')}: ${mark.note}`).join('\n')
  const files = (views.length ? views.map(view => view.file) : currentFiles).join(' and ')
  const preset = [
    `Work on ${files}. Follow AGENTS.md.`,
    shared.length ? `Selected: ${shared.join(' ')}` : '',
    marks ? `Highlights:\n${marks}` : ''
  ].filter(Boolean).join('\n')
  const postset = [
    'Design & manufacturing requirements:',
    '- Run the CLI `rules` command first and follow it, it has the current schematic, placement, routing and mains safety rules.',
    '- Schematic: real wires between parts of a block, parts in signal order. Labels only for supplies, buses and links between blocks.',
    '- Over 25 parts: plan blocks, power tree and net names before drawing, then build and check one block at a time.',
    '- `render` each sheet and the board (`--3d` too) after every block, open the image, fix what looks crowded or crooked. `models` shows parts that need a better 3D shape.',
    '- Tracks and vias marked `hand` or `locked` are my own work. Keep them, warn me if one breaks a rule or makes a short, never use `--all`.',
    '- Finish with `clean`, `check --passes 3` and `review`. Report 0 errors and 0 unrouted only when `check` shows it.'
  ].join('\n')
  openNewRun({ project, prompt: '', preset, postset, placeholder: 'Describe what you want to build or change in this schematic / PCB...' })
})
