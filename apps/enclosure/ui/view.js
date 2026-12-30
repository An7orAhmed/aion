import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, esc, run, toast } from '../../shell/ui/core.js'
import { boardPads, normalize, round } from '../../circuit/shared/core.js'
import { computeAllPours } from '../../circuit/shared/pour.js'
import { outlinePolygon } from '../../circuit/shared/geometry.js'
import { loadModels } from '../../circuit/shared/models.js'
import { BOARD_THICKNESS } from '../../circuit/shared/mesh3d.js'
import { boardFrame, buildBoard, drawFace, faceColors, surfaceColors } from '../../circuit/shared/board3d.js'
import { buildParts, modelNames } from '../../circuit/shared/parts3d.js'
import { createRenderer, packLabels } from '../../circuit/ui/gl3d.js'
import { addOpenings, boardCenter, boardContext, openingFor, plainBoard } from '../shared/board.js'
import { freeAxes } from '../shared/tools.js'
import { LOOKS, SHAPES, SHELL, SIDES, hasDepth, homeOf, labelOf, nextId, normalizeCase, normalizeItem } from '../shared/model.js'
import { PRESETS, axesOf, createOrbit } from './orbit.js'
import { createPanel } from './panel.js'
import { angleAround, eulerOf, gizmoSvg, spinAxes } from './gizmo.js'
import { createTriad } from './triad.js'
import { caseDims, createDims, itemDims, partDims } from './dims.js'
import { LIBRARY, libraryHtml } from './library.js'
import { alongAxis, axisOf, onPlane, pickBoard, pickMesh, pointIn } from './pick.js'
import { openCaseExport } from './exportcase.js'
import { openCaseHelp } from './help.js'
import { feetFor, fitControl } from '../shared/extras.js'
import { inkFor, paletteOf } from './palette.js'

const SAVE_MS = 500
const HISTORY = 100
const MERGE_MS = 900
const SNAP = 0.5
const FINE = 0.1
const PULL = 0.8
const TURN = 15
const FINE_TURN = 1
const DIMS_KEY = 'aion-case-dims'
const UNIT = [[1, 0, 0], [0, 1, 0], [0, 0, 1]]
const SIDES_OUT = { left: [-1, 0, 0], right: [1, 0, 0], front: [0, -1, 0], back: [0, 1, 0], top: [0, 0, 1] }
const ROOM_AT = { left: 0, right: 1, front: 2, back: 3 }
const CORNER_PX = 12
const RETRY_MS = 4000
const CUT_SIGN = [1, -1, 1]
const CUT_POSE = [{ yaw: Math.PI / 2 - 0.35, pitch: 0.35 }, { yaw: -0.35, pitch: 0.35 }, { yaw: -0.35, pitch: 1 }]
const FACE_AT = { front: [0, 2], back: [0, 2], left: [1, 2], right: [1, 2], top: [0, 1], bottom: [0, 1] }
const CAP = [0.93, 0.45, 0.24]
const PRESET_KEYS = { 1: 'iso', 2: 'front', 3: 'right', 4: 'back', 5: 'top', 6: 'under' }
const TOOLS = [
  ['select', 'pointer', 'Select (V)', 'v'], null,
  ['hole', 'square', 'Cut a rectangle (R)', 'r', { type: 'box', op: 'cut' }],
  ['round', 'circle', 'Cut a round hole (C)', 'c', { type: 'cylinder', op: 'cut' }],
  ['vent', 'rows', 'Vent (B)', 'b', { type: 'vent', op: 'cut' }],
  ['port', 'plug', 'Port cutout (U)', 'u', { type: 'port' }],
  ['keyhole', 'lock', 'Wall hook (K)', 'k', { type: 'keyhole' }], null,
  ['text', 'textNote', 'Text (T)', 't', { type: 'text', op: 'cut', depth: 0.6 }],
  ['logo', 'pencil', 'Logo or SVG path (L)', 'l', { type: 'path', op: 'cut', depth: 0.8 }], null,
  ['block', 'box', 'Add a block (A)', 'a', { type: 'box', op: 'add', depth: 3 }],
  ['peg', 'target', 'Add a peg (P)', 'p', { type: 'cylinder', op: 'add', depth: 3 }],
  ['tab', 'link', 'Mount ear (E)', 'e', { type: 'tab' }],
  ['dome', 'globe', 'Add a dome (O)', 'o', { type: 'sphere', op: 'add' }], null,
  ['measure', 'ruler', 'Measure (M)', 'm']
]
const PRESET_OF = { ...LIBRARY, ...Object.fromEntries(TOOLS.filter(tool => tool?.[4]).map(tool => [tool[0], tool[4]])) }
const TOOL_KEYS = Object.fromEntries(TOOLS.filter(Boolean).map(tool => [tool[3], tool[0]]))
const snapTo = (value, step) => round(Math.round(value / step) * step)
const query = (project, file, stamp) => `project=${encodeURIComponent(project)}&file=${encodeURIComponent(file)}${stamp ? `&stamp=${stamp}` : ''}`

export function createCaseView(host, { project, file, lead = '', onSelect = () => {} }) {
  const view = { kind: 'case', file, doc: null, board: null, selected: null, issues: null, stats: [], hardware: [], facts: null }
  const ui = { tool: 'select', preset: 'iso', explode: 0, section: null, axis: 1, flip: false, xray: false, board: true, hidden: new Set(), hover: -1, mode: 'move', dims: localStorage.getItem(DIMS_KEY) === '1' }
  let stamp = ''
  let boardStamp = ''
  let pcb = null
  let result = null
  let undo = []
  let redo = []
  let lastEdit = { key: '', at: 0 }
  let pivot = null
  let saving = null
  let saveTimer = 0
  let dirty = false
  const waiting = []
  let drag = null
  let clipboard = null
  let marks = []
  let ghost = null
  let probe = null
  let hoverEvent = null
  let closed = false

  host.innerHTML = `<div class="cv-pane cs-pane">
    <div class="cv-bar" role="toolbar" aria-label="Case view">
      ${lead}
      <button class="btn sm icon" data-do="undo" title="Undo (⌘Z)" aria-label="Undo">${icon('undo')}</button>
      <button class="btn sm icon" data-do="redo" title="Redo (⌘⇧Z)" aria-label="Redo">${icon('redo')}</button>
      <span class="cv-sep"></span>
      <div class="cv-seg" role="group" aria-label="Camera views">${Object.entries(PRESETS).map(([key, { label }], index) => `<button class="btn sm ${key === ui.preset ? 'on' : ''}" data-cam="${key}" title="${label} (${index + 1})" aria-pressed="${key === ui.preset}">${label}</button>`).join('')}</div>
      <button class="btn sm icon" data-do="fit" title="Fit (F)" aria-label="Fit">${icon('expand')}</button>
      <span class="cv-sep"></span>
      <label class="cs-slide" title="Open up (X)">${icon('layers')}<input type="range" min="0" max="1" step="0.01" value="0" data-explode aria-label="Open up"><small class="mono" data-explode-val hidden></small></label>
      <button class="btn sm icon" data-do="section" title="Section (S)" aria-label="Section" aria-pressed="false">${icon('scissors')}</button>
      <input type="range" class="cs-range" min="0" max="1" step="0.005" value="0.5" data-section hidden aria-label="Section position">
      <button class="btn sm icon" data-do="sectionAxis" title="Section axis" aria-label="Section axis" hidden>Y</button>
      <button class="btn sm icon" data-do="sectionFlip" title="Flip the section" aria-label="Flip the section" hidden>${icon('swap')}</button>
      <button class="btn sm icon" data-do="xray" title="See through (Z)" aria-label="See through" aria-pressed="false">${icon('eye')}</button>
      <button class="btn sm icon primary" data-do="board" title="Show the board (G)" aria-label="Show the board" aria-pressed="true">${icon('pcbMode')}</button>
      <button class="btn sm icon" data-do="dims" title="Dimensions (D)" aria-label="Dimensions" aria-pressed="false">${icon('dims')}</button>
      <button class="btn sm" data-hide="lid" title="Lid" aria-pressed="true">Lid</button>
      <button class="btn sm" data-hide="base" title="Base" aria-pressed="true">Base</button>
      <span class="cv-grow"></span>
      <button class="btn sm cs-print" data-do="export" title="Export for printing">${icon('printer')}<span class="cv-blbl">Print</span></button>
    </div>
    <div class="cv-body">
      <div class="cv-rail" role="toolbar" aria-label="Case tools" aria-orientation="vertical">
        <button class="btn sm icon" data-do="library" title="Controls, screens and more (I)" aria-label="Parts library" aria-expanded="false">${icon('plus')}</button>
        ${TOOLS.map(tool => tool ? `<button class="btn sm icon" data-tool="${tool[0]}" title="${tool[2]}" aria-label="${tool[2]}">${icon(tool[1])}</button>` : '<span class="cv-sep"></span>').join('')}
        <button class="btn sm icon" data-do="stl" title="Place an STL file" aria-label="Place an STL file">${icon('box3d')}</button>
        <span class="cv-sep"></span>
        <button class="btn sm icon" data-do="openings" title="Open every port" aria-label="Open every port">${icon('magnet')}</button>
        <button class="btn sm icon" data-do="feet" title="Rubber feet" aria-label="Rubber feet">${icon('grid')}</button>
        <span class="cv-grow"></span>
        <button class="btn sm icon" data-do="help" title="Shortcuts (?)" aria-label="Shortcuts">${icon('helpCircle')}</button>
      </div>
      <div class="cv-3d-stage cs-stage"><canvas class="cv-3d-canvas" tabindex="0" role="img" aria-label="3D case"></canvas><svg class="cs-over" aria-hidden="true"><g class="cs-dims"></g><g class="cs-gizmo"></g><g class="cs-marks"><line/><circle r="4"/><circle r="4"/></g></svg><div class="cs-handles" data-dims></div><div class="cs-handles" data-handles></div><div class="cs-triad" role="group" aria-label="Look along an axis"></div>
        <div class="cs-modes" role="group" aria-label="Drag mode" hidden><button class="btn sm icon" data-mode="move" title="Move (W)" aria-label="Move">${icon('move')}</button><button class="btn sm icon" data-mode="turn" title="Turn (Q)" aria-label="Turn">${icon('rotateCw')}</button></div>
        <div class="cs-lib" role="menu" aria-label="Parts library" hidden>${libraryHtml()}</div><div class="cs-tip mono" role="status" hidden></div><div class="cs-busy" hidden><span class="spin sm"></span></div></div>
      <aside class="cs-panel" aria-label="Properties"></aside>
    </div>
    <input type="file" accept=".stl" hidden data-stl>
  </div>`

  const canvas = $('.cv-3d-canvas', host)
  const stage = $('.cs-stage', host)
  const handles = $('[data-handles]', host)
  const gizmo = $('.cs-gizmo', host)
  const modes = $('.cs-modes', host)
  const library = $('.cs-lib', host)
  const busy = $('.cs-busy', host)
  const over = $('.cs-marks', host)
  const tip = $('.cs-tip', host)
  const statusEl = document.createElement('div')
  statusEl.className = 'cv-status cs-status on'
  view.statusEl = statusEl
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false })
  let renderer = gl && createRenderer(gl)
  if (!gl) stage.insertAdjacentHTML('beforeend', `<div class="empty">${icon('alert')}<div>WebGL is off in this browser</div></div>`)
  let palette = paletteOf(host)

  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
  let sent = 0
  let running = false
  let queued = null

  const shift = () => pivot ? pivot.map(value => -value) : [0, 0, 0]
  const lifts = () => {
    const tall = view.facts?.height || 0
    return { lid: tall * 1.5 * ui.explode, board: tall * 0.65 * ui.explode }
  }
  const isInCase = ({ custom, loose, home, min, max }) => {
    if (loose) return home === 'lid'
    if (!custom || !view.facts) return false
    const [x0, y0, x1, y1] = view.facts.bounds
    const [x, y] = [0, 1].map(k => (min[k] + max[k]) / 2)
    return x > x0 && x < x1 && y > y0 && y < y1 && min[2] > view.facts.boardZ
  }
  const liftOf = part => part.id === 'lid' || (part.loose && part.home === 'lid') ? lifts().lid : isInCase(part) ? lifts().lid * 0.8 : 0
  const offsetOf = part => shift().map((value, k) => value + (k === 2 ? liftOf(part) : 0))
  const boardOffset = () => shift().map((value, k) => value + (k === 2 ? (view.facts?.boardZ || 0) + BOARD_THICKNESS / 2 + lifts().board : 0))
  const visibleParts = () => (result?.parts || []).filter(part => !ui.hidden.has(part.id) && !ui.hidden.has(part.home) && !part.off)
  const showsBoard = () => Boolean(ui.board && pcb && view.facts)
  const clipPlane = () => {
    if (ui.section === null || !view.facts) return null
    const { bounds: [x0, y0, x1, y1], height } = view.facts
    const [low, high] = [[x0, x1], [y0, y1], [0, height]][ui.axis]
    const sign = CUT_SIGN[ui.axis] * (ui.flip ? -1 : 1)
    return [...[0, 1, 2].map(k => k === ui.axis ? sign : 0), sign * (low + (high - low) * ui.section + shift()[ui.axis])]
  }

  const bounds = () => {
    const boxes = visibleParts().map(part => ({ min: part.min.map((value, k) => value + offsetOf(part)[k]), max: part.max.map((value, k) => value + offsetOf(part)[k]) }))
    if (!boxes.length) return { min: [-40, -40, -20], max: [40, 40, 20] }
    return { min: [0, 1, 2].map(k => Math.min(...boxes.map(box => box.min[k]))), max: [0, 1, 2].map(k => Math.max(...boxes.map(box => box.max[k]))) }
  }

  const codeOf = selected => {
    if (selected?.kind === 'item') return result?.codes[selected.id] ?? -1
    if (selected?.kind === 'board') return view.board?.parts.find(part => part.ref === selected.id)?.index ?? -1
    return -1
  }

  const draw = () => {
    if (closed || !renderer || gl.isContextLost()) return
    const { min, max } = bounds()
    const radius = Math.hypot(...min.map((value, k) => Math.max(Math.abs(value), Math.abs(max[k])))) + 2
    orbit.setLimit(radius * 1.5)
    const floorAt = visibleParts().filter(part => part.id !== 'lid' || ui.hidden.has('base'))
    const ground = floorAt.length ? Math.min(...floorAt.map(part => part.min[2] + offsetOf(part)[2])) : min[2]
    renderer.render({
      camera: orbit.camera(), radius, showParts: true, hover: ui.hover, picked: codeOf(view.selected), accent: palette.accent, fill: 0.4,
      floor: { center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, ground - 0.05], half: [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2], reach: radius * 1.05, soft: Math.max(6, radius * 0.16), ink: palette.ink },
      showBoard: showsBoard(), boardOffset: boardOffset(), clip: clipPlane() || [0, 0, 0, 1], cap: CAP,
      bodies: visibleParts().map(part => ({ name: `body-${part.id}`, offset: offsetOf(part), alpha: ui.xray && !part.custom ? 0.22 : 1, ink: inkFor(part.color) }))
    })
    placeHandles()
    placeDims()
    placeMarks()
    triad.draw()
  }
  const orbit = createOrbit(canvas, draw)
  const triad = createTriad($('.cs-triad', host), orbit, pose => orbit.fit(bounds(), pose))
  const dims = createDims($('.cs-dims', host), $('[data-dims]', host), { project: point => orbit.project(point), onEdit: (dim, value) => editDim(dim, value) })

  const frameOf = () => view.selected?.kind === 'item' ? result?.frames[view.selected.id] : null
  const itemOf = () => view.selected?.kind === 'item' ? view.doc?.items.find(item => item.id === view.selected.id) : null
  const frameShift = item => offsetOf(result?.parts.find(part => part.id === homeOf(item)) || { id: homeOf(item) })
  const grip = () => {
    const { kind, id } = view.selected || {}
    if (kind === 'item') {
      const [entry, frame] = [itemOf(), frameOf()]
      if (!entry || !frame) return null
      const move = frameShift(entry)
      const world = result.parts.find(part => part.id === entry.part)?.matrix
      const on = frame.on || entry.on
      const top = pointIn(frame.matrix, [0, 0, entry.op === 'cut' && on ? 0 : frame.high])
      const dirs = world ? [0, 1, 2].map(k => axisOf(world, k)) : UNIT
      const normal = axisOf(frame.matrix, 2)
      const facing = normal.reduce((most, value, k) => Math.abs(value) > Math.abs(normal[most]) ? k : most, 0)
      const lifted = point => point.map((value, k) => value + move[k])
      return {
        entry, frame, list: 'items', shift: move, origin: lifted(top), pivot: lifted(frame.matrix.slice(12, 15)),
        axes: (on ? FACE_AT[on] : [0, 1, 2]).map((slot, index) => ({ index, color: slot, dir: dirs[slot] })),
        rings: on ? [{ index: 0, color: facing, dir: normal }] : dirs.map((dir, index) => ({ index, color: index, dir }))
      }
    }
    const solid = kind === 'part' && visibleParts().find(part => part.id === id)
    const entry = solid && view.doc.parts.find(part => part.id === id)
    if (!entry) return null
    const [x, y] = [0, 1].map(k => (solid.min[k] + solid.max[k]) / 2)
    const move = offsetOf(solid)
    const axes = UNIT.map((dir, index) => ({ index, color: index, dir }))
    return {
      entry, frame: { matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, 0, 1], size: [0, 0], low: solid.min[2], high: solid.max[2] }, list: 'parts', shift: move, solid,
      origin: [x, y, solid.max[2]].map((value, k) => value + move[k]), pivot: entry.at.map((value, k) => value + move[k]), axes, rings: axes
    }
  }
  const sizeSlot = item => item.type === 'port' ? null : item.size || item.ref || item.type === 'display' ? (['box', 'path', 'vent', 'tab', 'button', 'display', 'hatch', 'slider'].includes(item.type) ? 'size' : 'd') : 'd' in item ? 'd' : item.type === 'text' ? 'height' : null

  const handleSpots = held => {
    if (ui.tool !== 'select') return []
    if (!held) return shellSpots()
    const { entry: item, frame } = held
    const { matrix, size: [w, h], low, high } = frame
    const top = item.op === 'cut' && item.on ? 0 : high
    const spots = [{ id: 'move', at: [0, 0, top] }]
    if (held.list === 'parts') return spots.map(spot => ({ ...spot, point: pointIn(matrix, spot.at) }))
    const slot = sizeSlot(item)
    if (slot === 'size' && !['tab', 'slider'].includes(item.type)) spots.push({ id: 'w', at: [w / 2, 0, top] }, { id: 'w', at: [-w / 2, 0, top] }, { id: 'h', at: [0, h / 2, top] }, { id: 'h', at: [0, -h / 2, top] })
    else if (slot === 'd') spots.push({ id: 'd', at: [w / 2, 0, top] }, { id: 'd', at: [-w / 2, 0, top] })
    else if (slot === 'height') spots.push({ id: 'height', at: [0, h / 2, top] })
    const isPocket = item.op === 'cut' && frame.on
    if (hasDepth(item)) spots.push({ id: 'depth', at: [0, 0, isPocket ? 0 : top], out: true, back: Boolean(isPocket), far: frame.on ? 44 : 104 })
    return spots.map(spot => ({ ...spot, point: pointIn(matrix, spot.at) }))
  }

  const canSize = () => ['rect', 'round'].includes(view.doc?.shell?.outline)
  const shellSpots = () => {
    if (view.selected || !view.doc?.shell || !view.facts || ui.section !== null || ui.explode || ui.hidden.size) return []
    const { bounds: [x0, y0, x1, y1], height } = view.facts
    const { back } = axesOf(orbit.pose)
    const middle = [(x0 + x1) / 2, (y0 + y1) / 2, height / 2]
    const far = { left: [x0, middle[1], middle[2]], right: [x1, middle[1], middle[2]], front: [middle[0], y0, middle[2]], back: [middle[0], y1, middle[2]], top: [middle[0], middle[1], height] }
    return Object.entries(SIDES_OUT).filter(([face, dir]) => (face === 'top' || canSize()) && dir.reduce((sum, value, k) => sum + value * back[k], 0) > 0.12)
      .map(([face, dir]) => ({ id: `shell-${face}`, out: true, far: 22, dir, point: far[face] }))
  }

  const placeDims = () => {
    if (!ui.dims || !result || ui.tool === 'measure') return dims.draw([])
    const held = grip()
    const move = held?.shift || shift()
    const list = held?.list === 'items' ? itemDims({ ...held, sizeKey: held.entry.type === 'slider' ? null : sizeSlot(held.entry), hasDepth: hasDepth(held.entry) }, view.facts)
      : held ? partDims(held.solid) : view.facts && !view.selected ? caseDims(view.facts, axesOf(orbit.pose).back, { canSize: canSize(), isOpen: ui.explode > 0 }) : []
    dims.draw(list.map(dim => ({ ...dim, a: dim.a.map((value, k) => value + move[k]), b: dim.b.map((value, k) => value + move[k]) })))
  }

  const placeHandles = () => {
    const held = drag?.kind === 'orbit' && drag.moved ? null : grip()
    const isHeld = Boolean(held) && ui.tool === 'select'
    modes.hidden = !isHeld || !library.hidden
    gizmo.innerHTML = isHeld ? gizmoSvg(orbit, canvas, held, ui.mode) : ''
    const spots = drag?.kind === 'orbit' && drag.moved ? [] : handleSpots(held)
    if (handles.children.length !== spots.length) handles.innerHTML = spots.map(() => '<button type="button" class="cs-handle" tabindex="-1"></button>').join('')
    if (!spots.length) return
    const move = held?.shift || shift()
    const normal = held && axisOf(held.frame.matrix, 2)
    spots.forEach((spot, index) => {
      const axis = spot.dir || normal
      const el = handles.children[index]
      const at = orbit.project(spot.point.map((value, k) => value + move[k]))
      if (el.dataset.handle !== spot.id) {
        el.dataset.handle = spot.id
        el.innerHTML = spot.dir ? icon('move') : { move: icon('hand'), depth: icon('pocket') }[spot.id] || ''
        el.title = spot.dir ? 'Resize the case' : { move: 'Move', w: 'Width', h: 'Height', d: 'Diameter', height: 'Letter height', depth: 'Depth' }[spot.id]
        el.setAttribute('aria-label', el.title)
      }
      if (!at) return (el.hidden = true)
      let [x, y] = at
      if (spot.out) {
        const tip = orbit.project(spot.point.map((value, k) => value + move[k] + axis[k] * (spot.back ? -1 : 1)))
        const [dx, dy] = tip ? [tip[0] - at[0], tip[1] - at[1]] : [0, 0]
        const size = Math.hypot(dx, dy)
        x += size > 0.05 ? dx / size * spot.far : 0
        y += size > 0.05 ? dy / size * spot.far : -spot.far
      }
      el.hidden = false
      el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
    })
  }

  const markSpot = ({ point, home }) => {
    const move = home === 'board' ? boardOffset().map((value, k) => k === 2 ? value - (view.facts?.boardZ || 0) - BOARD_THICKNESS / 2 : value) : offsetOf(result.parts.find(part => part.id === home) || { id: home })
    return orbit.project(point.map((value, k) => value + move[k]))
  }
  const showTip = (text, x, y) => {
    tip.hidden = !text
    if (!text) return
    tip.textContent = text
    tip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, calc(-100% - 14px))`
  }
  const placeMarks = () => {
    const seen = marks.length === 1 && ghost ? [...marks, ghost] : marks
    const spots = seen.map(markSpot)
    const [line, ...dots] = over.children
    dots.forEach((dot, index) => {
      const at = spots[index]
      dot.style.display = at ? '' : 'none'
      if (at) dot.style.transform = `translate(${at[0]}px, ${at[1]}px)`
    })
    const [a, b] = spots
    line.style.display = a && b ? '' : 'none'
    if (!a || !b) {
      if (ui.tool === 'measure') showTip(probe?.text || '', probe?.x, probe?.y)
      return
    }
    for (const [name, value] of [['x1', a[0]], ['y1', a[1]], ['x2', b[0]], ['y2', b[1]]]) line.setAttribute(name, value)
    const spans = seen[1].point.map((value, k) => Math.abs(value - seen[0].point[k]))
    showTip(`${Math.hypot(...spans).toFixed(2)} mm  x ${spans[0].toFixed(1)}  y ${spans[1].toFixed(1)}  z ${spans[2].toFixed(1)}`, (a[0] + b[0]) / 2, Math.min(a[1], b[1]))
  }
  const clearMarks = () => {
    marks = []
    ghost = null
    probe = null
    showTip('')
  }

  const showStatus = () => {
    const errors = (view.issues || []).filter(issue => issue.level === 'error').length
    const warns = (view.issues || []).filter(issue => issue.level === 'warn').length
    const size = view.facts && [view.facts.bounds[2] - view.facts.bounds[0], view.facts.bounds[3] - view.facts.bounds[1], view.facts.height].map(value => value.toFixed(1)).join(' × ')
    const grams = view.stats.reduce((sum, stat) => sum + stat.grams, 0)
    statusEl.innerHTML = `<span class="mono small muted cv-coords">${size ? `${size} mm` : ''}</span><div class="chips">
      <span class="chip ${errors ? 'bad' : warns ? 'warn' : 'ok'}">${icon(errors || warns ? 'alert' : 'check')}${errors || warns || 'Ready'}</span>
      ${grams ? `<span class="chip" title="Solid weight, less with infill">${icon('box3d')}≤ ${Math.round(grams)} g</span>` : ''}
      ${view.hardware.map(({ count, name }) => `<span class="chip" title="Screws to buy">${icon('wrench')}${count}× ${esc(name)}</span>`).join('')}</div>`
  }

  const refreshButtons = () => {
    for (const button of $$('[data-tool]', host)) {
      const on = button.dataset.tool === ui.tool
      button.classList.toggle('primary', on)
      button.setAttribute('aria-pressed', String(on))
    }
    for (const [name, on] of [['section', ui.section !== null], ['xray', ui.xray], ['board', ui.board], ['dims', ui.dims]]) {
      const button = $(`[data-do="${name}"]`, host)
      button.classList.toggle('primary', on)
      button.setAttribute('aria-pressed', String(on))
    }
    for (const button of $$('[data-mode]', host)) {
      button.classList.toggle('primary', button.dataset.mode === ui.mode)
      button.setAttribute('aria-pressed', String(button.dataset.mode === ui.mode))
    }
    $('[data-do="library"]', host).classList.toggle('primary', !library.hidden || ui.tool.startsWith('lib-'))
    $('[data-do="library"]', host).setAttribute('aria-expanded', String(!library.hidden))
    $('[data-do="board"]', host).hidden = !view.doc?.board?.file
    $('[data-do="openings"]', host).hidden = !view.board?.parts.length
    for (const button of $$('[data-hide]', host)) {
      const on = !ui.hidden.has(button.dataset.hide)
      button.hidden = !view.doc?.shell
      button.classList.toggle('primary', on)
      button.setAttribute('aria-pressed', String(on))
    }
    for (const name of ['[data-section]', '[data-do="sectionAxis"]', '[data-do="sectionFlip"]']) $(name, host).hidden = ui.section === null
    $('[data-do="sectionAxis"]', host).textContent = 'XYZ'[ui.axis]
    $('[data-do="feet"]', host).hidden = !view.doc?.shell
    for (const button of $$('[data-cam]', host)) {
      const on = button.dataset.cam === ui.preset
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', String(on))
    }
    const explodeVal = $('[data-explode-val]', host)
    if (explodeVal) {
      const pct = Math.round(ui.explode * 100)
      explodeVal.hidden = pct === 0
      explodeVal.textContent = `${pct}%`
    }
    $('[data-do="undo"]', host).disabled = !undo.length
    $('[data-do="redo"]', host).disabled = !redo.length
    canvas.classList.toggle('cs-placing', ui.tool !== 'select')
  }

  const afterBuild = action => running ? waiting.push(action) : action()

  const requestBuild = live => {
    if (!live) loadFiles(view.doc).then(count => count && !closed && requestBuild())
    queued = { id: ++sent, type: 'build', doc: view.doc, live: Boolean(live) }
    if (running) return
    running = true
    worker.postMessage(queued)
    queued = null
    setTimeout(() => (busy.hidden = !running || closed), 400)
  }

  const takeParts = data => {
    const isFirst = !result
    const before = new Map((result?.parts || []).map(part => [part.id, part]))
    for (const part of data.parts) {
      if (part.same) {
        const { vertices, edges, min, max } = before.get(part.id)
        Object.assign(part, { vertices, edges, min, max })
      } else renderer?.setBody(`body-${part.id}`, part.vertices, part.edges)
      before.delete(part.id)
    }
    for (const id of before.keys()) renderer?.dropBody(`body-${id}`)
    result = data
    view.facts = data.facts
    if (!pivot) {
      const [first] = data.parts
      pivot = data.facts ? [(data.facts.bounds[0] + data.facts.bounds[2]) / 2, (data.facts.bounds[1] + data.facts.bounds[3]) / 2, data.facts.height / 2] : first ? first.min.map((value, k) => (value + first.max[k]) / 2) : null
    }
    if (isFirst) orbit.fit(bounds(), PRESETS.iso, true)
    orbit.refresh()
  }

  worker.addEventListener('message', ({ data }) => {
    if (closed) return
    if (data.type === 'parts') return takeParts(data)
    running = false
    busy.hidden = true
    if (data.error) toast(data.error, 'bad')
    else if (data.issues) {
      Object.assign(view, { issues: data.issues, stats: data.stats, hardware: data.hardware })
      panel.render()
      showStatus()
    }
    if (queued) {
      running = true
      worker.postMessage(queued)
      queued = null
    } else for (const action of waiting.splice(0)) action()
  })
  worker.addEventListener('error', event => {
    running = false
    busy.hidden = true
    toast(event.message || 'The 3D engine did not start', 'bad')
  })

  const save = async () => {
    clearTimeout(saveTimer)
    if (saving) return saving
    if (!dirty) return
    dirty = false
    let failed = false
    const body = { project, file, doc: view.doc, stamp }
    saving = api('/api/case', { method: 'PUT', body }).then(out => (stamp = out.stamp), error => {
      if (error.message !== 'Changed on disk') {
        toast(error.message, 'bad')
        failed = true
        return
      }
      toast('The file changed on disk, loaded it. Undo brings yours back', 'bad')
      dirty = false
      stamp = ''
    })
    await saving
    saving = null
    if (failed) {
      dirty = true
      if (!closed) saveTimer = setTimeout(save, RETRY_MS)
      return false
    }
    if (dirty) return save()
  }
  const saveSoon = () => {
    dirty = true
    clearTimeout(saveTimer)
    saveTimer = setTimeout(save, SAVE_MS)
  }

  const adopt = doc => {
    view.doc = doc
    if (view.selected?.kind === 'item' && !doc.items.some(item => item.id === view.selected.id)) view.selected = null
    if (view.selected?.kind === 'part' && !doc.parts.some(part => part.id === view.selected.id)) view.selected = null
  }
  const remember = before => {
    undo.push(before)
    if (undo.length > HISTORY) undo.shift()
    redo = []
  }

  const change = (mutate, { key = '', live = false } = {}) => {
    const next = structuredClone(view.doc)
    const out = mutate(next)
    const doc = normalizeCase(next)
    const now = Date.now()
    const isSame = key && key === lastEdit.key && now - lastEdit.at < MERGE_MS
    if (!isSame && !live) remember(view.doc)
    lastEdit = { key: live ? '' : key, at: now }
    adopt(doc)
    requestBuild(live)
    if (!live) {
      saveSoon()
      panel.render()
      refreshButtons()
    }
    return out
  }
  const attempt = (...args) => {
    try {
      return change(...args)
    } catch (error) {
      toast(error.message, 'bad')
      return null
    }
  }

  const travel = (from, to) => {
    if (!from.length) return
    to.push(view.doc)
    adopt(from.pop())
    lastEdit = { key: '', at: 0 }
    requestBuild()
    saveSoon()
    panel.render()
    refreshButtons()
  }

  view.select = selected => {
    if (selected) clearMarks()
    view.selected = selected
    if (selected) ui.tool = 'select'
    panel.render()
    refreshButtons()
    orbit.refresh()
    onSelect(view.picks())
  }
  view.picks = () => {
    const { selected } = view
    if (!selected) return []
    return [selected.kind === 'board' ? `board part ${selected.id}` : `${selected.kind} ${selected.id}`]
  }

  const setKey = (target, key, value) => {
    if (value === null || value === '' || value === undefined) delete target[key]
    else target[key] = value
  }

  view.setField = (key, value) => change(doc => {
    const { selected } = view
    if (['bed', 'material'].includes(key) && !selected) return (doc.print[key] = value)
    if (!selected) return (doc.shell[key] = value)
    const list = selected.kind === 'part' ? doc.parts : doc.items
    const target = list.find(entry => entry.id === selected.id)
    if (selected.kind === 'part') return setKey(target, key, value)
    if (key === 'mirror' && value === 'off') value = null
    if (key === 'inside') value = value === true || null
    if (key === 'repeat' && value && value[0] <= 1 && value[1] <= 1) value = value[2] || value[3] ? value : null
    const wasFlat = Boolean(target.on || target.ref)
    setKey(target, key, value)
    const isFlat = Boolean(target.on || target.ref)
    if (key === 'ref') {
      const { control } = SHAPES[target.type]
      target.at = [0, 0]
      if (value && !control) {
        delete target.size
        delete target.d
      }
      if (!value) Object.assign(target, control ? {} : frameSize(target), { on: result?.frames[target.id]?.on || 'top', at: (result?.frames[target.id]?.at || [0, 0]).map(round) })
    }
    if (wasFlat && !isFlat) target.at = [0, 0, 0]
    if (!wasFlat && isFlat && key !== 'ref') target.at = [0, target.on && target.on !== 'top' && target.on !== 'bottom' ? (view.facts?.height || 20) / 2 : 0]
    if (SIDES[target.part] === undefined && target.part && target.on) delete target.on
  }, { key: `${view.selected?.id || 'shell'}.${key}` })

  const frameSize = item => {
    const resized = result?.frames[item.id]?.resized || {}
    return sizeSlot(item) === 'size' ? { size: resized.size?.map(value => round(value)) } : { d: round(resized.d || 8) }
  }

  view.setColor = (side, color) => change(doc => {
    if (side === 'item') doc.items.find(item => item.id === view.selected.id).color = color
    else if (side === 'part') doc.parts.find(part => part.id === view.selected.id).color = color
    else doc.shell.colors[side] = color
  }, { key: `color.${side}` })
  view.setLook = look => change(doc => Object.assign(doc.shell, LOOKS[look].shell))
  view.toggleItem = id => change(doc => {
    const item = doc.items.find(entry => entry.id === id)
    item.off = !item.off
  })

  const addItem = (source, at = {}) => {
    const added = attempt(doc => {
      const item = normalizeItem({ ...source, ...at, id: nextId(doc.items, source.type) }, doc.parts)
      doc.items.push(item)
      return item.id
    })
    if (added) view.select({ kind: 'item', id: added })
    return added
  }

  const newPart = () => {
    const id = attempt(doc => {
      const made = nextId(doc.parts, 'part')
      const at = [view.facts ? Math.ceil(view.facts.bounds[2] + 25) : 0, 0, 0]
      doc.parts.push({ id: made, name: `Part ${doc.parts.length + 1}`, at })
      doc.items.push({ id: nextId(doc.items, 'cylinder'), type: 'cylinder', op: 'add', part: made, at: [0, 0, 0], d: 16, depth: 8, round: 1 })
      return made
    })
    if (id) view.select({ kind: 'part', id })
  }

  const actions = {
    undo: () => travel(undo, redo),
    redo: () => travel(redo, undo),
    fit: () => orbit.fit(bounds()),
    section() {
      ui.section = ui.section === null ? Number($('[data-section]', host).value) : null
      ui.flip = false
      if (ui.section !== null) orbit.fit(bounds(), CUT_POSE[ui.axis])
    },
    xray: () => (ui.xray = !ui.xray),
    board: () => (ui.board = !ui.board),
    export: () => afterBuild(() => openCaseExport({ project, file, view, flush: view.flush })),
    help: () => openCaseHelp(TOOLS.filter(Boolean)),
    stl: () => $('[data-stl]', host).click(),
    newPart,
    addShell: () => attempt(doc => (doc.shell = structuredClone(SHELL))),
    openings() {
      let count = 0
      const next = structuredClone(view.doc)
      count = addOpenings(next, view.board).length
      if (!count) return toast('Every port is open')
      attempt(doc => Object.assign(doc, next))
      toast(`${count} opening${count === 1 ? '' : 's'}`)
    },
    openPart() {
      const part = view.board.parts.find(entry => entry.ref === view.selected.id)
      const id = attempt(doc => {
        const item = openingFor(part, doc.items)
        doc.items.push(item)
        return item.id
      })
      if (id) view.select({ kind: 'item', id })
    },
    remove() {
      const { selected } = view
      if (!selected || selected.kind === 'board') return
      attempt(doc => {
        if (selected.kind === 'part') {
          doc.parts = doc.parts.filter(part => part.id !== selected.id)
          doc.items = doc.items.filter(item => item.part !== selected.id)
        } else doc.items = doc.items.filter(item => item.id !== selected.id)
      })
      view.select(null)
    },
    sectionAxis() {
      ui.axis = (ui.axis + 1) % 3
      ui.flip = false
      orbit.fit(bounds(), CUT_POSE[ui.axis])
    },
    sectionFlip() {
      ui.flip = !ui.flip
      const { yaw, pitch } = CUT_POSE[ui.axis]
      const turned = ui.axis === 2 ? { yaw, pitch: -pitch } : { yaw: yaw + Math.PI, pitch }
      orbit.fit(bounds(), ui.flip ? turned : { yaw, pitch })
    },
    feet() {
      const feet = attempt(doc => {
        const item = normalizeItem({ ...feetFor(view.facts), id: nextId(doc.items, 'feet') })
        doc.items.push(item)
        return item.id
      })
      if (!feet) return
      view.select({ kind: 'item', id: feet })
      orbit.fit(bounds(), PRESETS.under)
    },
    fitControl() {
      const part = view.board.parts.find(entry => entry.ref === view.selected.id)
      const id = attempt(doc => fitControl(doc, part))
      if (id) view.select({ kind: 'item', id })
    },
    dims() {
      ui.dims = !ui.dims
      dims.closeEdit()
      localStorage.setItem(DIMS_KEY, ui.dims ? '1' : '0')
    },
    library: () => (library.hidden = !library.hidden),
    copy() {
      const { kind, id } = view.selected || {}
      if (kind === 'item') clipboard = { items: [itemOf()] }
      if (kind === 'part') clipboard = { part: view.doc.parts.find(part => part.id === id), items: view.doc.items.filter(item => item.part === id) }
    },
    paste() {
      if (!clipboard) return
      const { part, items } = structuredClone(clipboard)
      const aside = at => at.map((value, k) => k ? value : round(value + (part ? 25 : 5)))
      if (!part) {
        const [{ id, ...copy }] = items
        if (copy.part && !SIDES[copy.part] && !view.doc.parts.some(entry => entry.id === copy.part)) delete copy.part
        return addItem(copy, { at: aside(copy.at) })
      }
      const made = attempt(doc => {
        const id = nextId(doc.parts, 'part')
        doc.parts.push({ ...part, id, name: `${part.name} copy`, at: aside(part.at) })
        for (const item of items) doc.items.push({ ...item, id: nextId(doc.items, item.type), part: id })
        return id
      })
      if (made) view.select({ kind: 'part', id: made })
    },
    duplicate() {
      const kept = clipboard
      clipboard = null
      actions.copy()
      actions.paste()
      clipboard = kept
    }
  }
  view.run = name => {
    actions[name]?.()
    refreshButtons()
    orbit.refresh()
  }

  const editDim = (dim, value) => {
    const by = value - dim.value
    const held = grip()
    attempt(doc => {
      if (!held) {
        const { shell } = doc
        if (dim.key === 'height' || dim.key === 'split') shell[dim.key] = value
        else {
          const slot = dim.key === 'width' ? 0 : 1
          if (view.board) shell.room[slot * 2 + 1] += by
          else shell.inside[slot] += by
          if (shell.room[slot * 2 + 1] < 0) throw new Error('The board needs that room')
        }
        return
      }
      const target = doc[held.list].find(entry => entry.id === held.entry.id)
      if (dim.key === 'd') target.d = value
      else if (dim.key === 'deep') target.depth = value
      else if (dim.key === 'w' || dim.key === 'h') target.size = dim.key === 'w' ? [value, held.frame.size[1]] : [held.frame.size[0], value]
      else {
        const [slot, end] = dim.key.slice(4)
        target.at[slot] = round(target.at[slot] + (end === '0' ? by : -by))
      }
    })
    orbit.refresh()
  }

  const setMode = mode => {
    ui.mode = mode
    refreshButtons()
    orbit.refresh()
  }

  const setTool = tool => {
    library.hidden = true
    ui.tool = tool
    if (tool !== 'select') view.selected = null
    clearMarks()
    panel.render()
    refreshButtons()
    orbit.refresh()
  }

  const hitAt = (event, onlyCase = false) => {
    if (!result) return null
    const ray = orbit.rayAt(event.clientX, event.clientY)
    const clip = clipPlane()
    let best = null
    for (const part of visibleParts()) {
      if (onlyCase && part.loose) continue
      const hit = pickMesh(ray, part, offsetOf(part), clip)
      if (hit && hit.distance < (best?.distance ?? Infinity)) best = hit
    }
    if (!onlyCase && showsBoard() && view.board && (!best || ui.xray || ui.section !== null || ui.explode)) {
      const offset = boardOffset()
      offset[2] -= BOARD_THICKNESS / 2
      const hit = pickBoard(ray, view.board.parts, offset)
      if (hit && (hit.distance < (best?.distance ?? Infinity) || (ui.xray && (best?.code ?? -1) < 0))) best = hit
    }
    return best
  }

  const faceOf = ({ normal, point, part }) => {
    if (part.custom || !view.facts) return null
    const axis = normal.reduce((most, value, k) => Math.abs(value) > Math.abs(normal[most]) ? k : most, 0)
    const { bounds: [x0, y0, x1, y1], height } = view.facts
    const middle = [(x0 + x1) / 2, (y0 + y1) / 2, height / 2]
    const isOutward = normal[axis] * (point[axis] - middle[axis]) > 0
    const high = isOutward ? normal[axis] > 0 : normal[axis] < 0
    return { on: [['left', 'right'], ['front', 'back'], ['bottom', 'top']][axis][high ? 1 : 0], inside: !isOutward }
  }

  const spotAt = (event, hit) => {
    if (hit.board) {
      const ray = orbit.rayAt(event.clientX, event.clientY)
      const move = shift().map((value, k) => k === 2 ? value + lifts().board : value)
      return { home: 'board', point: ray.origin.map((value, k) => value + ray.direction[k] * hit.distance - move[k]) }
    }
    const rect = canvas.getBoundingClientRect()
    const nearest = hit.corners.map(point => ({ point, at: markSpot({ point, home: hit.part.id }) })).filter(({ at }) => at)
      .map(({ point, at }) => ({ point, away: Math.hypot(at[0] - event.clientX + rect.left, at[1] - event.clientY + rect.top) }))
      .sort((a, b) => a.away - b.away)[0]
    return { home: hit.part.id, point: nearest?.away < CORNER_PX ? nearest.point : hit.point }
  }
  const mark = event => {
    const hit = hitAt(event)
    if (!hit || marks.length > 1) clearMarks()
    if (hit) marks.push(spotAt(event, hit))
  }

  const probeText = hit => {
    if (hit.board) return `${hit.board.ref}  ${hit.board.max.map((value, k) => (value - hit.board.min[k]).toFixed(1)).join(' × ')}`
    const back = pickMesh({ origin: hit.point.map((value, k) => value - hit.normal[k] * 0.02), direction: hit.normal.map(value => -value) }, hit.part, [0, 0, 0], null)
    const item = view.doc.items.find(entry => result.codes[entry.id] === hit.code)
    const size = item && result.frames[item.id]?.size.map(value => round(value))
    const named = size ? `${labelOf(item)} ${sizeSlot(item) === 'd' ? `⌀ ${size[0]}` : size.join(' × ')}` : ''
    return [named, back && `↧ ${(back.distance + 0.02).toFixed(2)} mm`].filter(Boolean).join('   ')
  }
  const showProbe = (event, hit) => {
    const rect = stage.getBoundingClientRect()
    ghost = hit && marks.length === 1 ? spotAt(event, hit) : null
    probe = hit && !marks.length ? { text: probeText(hit), x: event.clientX - rect.left, y: event.clientY - rect.top } : null
    orbit.refresh()
  }

  const place = event => {
    if (ui.tool === 'measure') return mark(event)
    const hit = hitAt(event, true)
    const preset = PRESET_OF[ui.tool]
    if (hit?.part) {
      const face = faceOf(hit)
      if (face) {
        const at = FACE_AT[face.on].map(k => snapTo(hit.point[k], SNAP))
        if (preset.type === 'tab') at[1] = 0
        if (preset.type === 'tab' && ['top', 'bottom'].includes(face.on)) return toast('Ears go on a side wall', 'bad')
        return addItem(preset, { at, on: face.on, ...(face.inside && { inside: true }) })
      }
      if (SHAPES[preset.type].control) return toast('Place it on the case', 'bad')
      const local = hit.part.matrix ? hit.point.map((value, k) => value - hit.part.matrix[12 + k]) : hit.point
      return addItem(preset, { part: hit.part.id, at: local.map(value => snapTo(value, SNAP)) })
    }
    if (view.doc.shell || SHAPES[preset.type].control) return
    const part = view.selected?.kind === 'part' ? view.selected.id : view.doc.parts[0]?.id
    if (part) addItem({ ...preset, op: 'add' }, { part, at: [0, 0, 0] })
    else newPart()
  }

  const startShellDrag = (event, face) => {
    const { bounds: [x0, y0, x1, y1], height } = view.facts
    const origin = [(x0 + x1) / 2, (y0 + y1) / 2, height / 2].map((value, k) => value + shift()[k])
    const start = alongAxis(orbit.rayAt(event.clientX, event.clientY), origin, SIDES_OUT[face])
    if (start === null) return false
    drag = { kind: 'shell', face, origin, start, height, before: view.doc }
    return true
  }
  const resizeShell = (event, step) => {
    const { face, origin, start, height, before } = drag
    const now = alongAxis(orbit.rayAt(event.clientX, event.clientY), origin, SIDES_OUT[face])
    if (now === null) return null
    const by = snapTo(now - start, step)
    if (face === 'top') return { height: Math.max(before.shell.floor + before.shell.roof + 1, round(height + by)) }
    const slot = ROOM_AT[face]
    if (view.board) return { room: before.shell.room.map((value, k) => k === slot ? Math.max(0, round(value + by)) : value) }
    return { inside: before.shell.inside.map((value, k) => k === slot >> 1 ? Math.max(5, round(value + 2 * by)) : value) }
  }

  const startItemDrag = (event, kind) => {
    if (kind.startsWith('shell-')) return startShellDrag(event, kind.slice(6))
    const held = grip()
    if (!held) return false
    const { entry: item, frame, list, shift: move } = held
    const origin = pointIn(frame.matrix, [0, 0, item.op === 'cut' && item.on ? 0 : frame.high]).map((value, k) => value + move[k])
    const axes = [0, 1, 2].map(k => axisOf(frame.matrix, k))
    const ray = orbit.rayAt(event.clientX, event.clientY)
    const grab = (kind.startsWith('axis') ? held.axes : kind.startsWith('ring') ? held.rings : [])[kind.slice(4)]
    const pivot = held.pivot
    const start = kind.startsWith('ring') ? onPlane(ray, pivot, grab.dir) : grab ? alongAxis(ray, origin, grab.dir) : kind === 'depth' ? alongAxis(ray, origin, axes[2]) : onPlane(ray, origin, axes[2])
    if (start === null) return false
    const part = view.doc.parts.find(entry => entry.id === item.part)
    drag = { kind, grab, pivot, isPocket: item.op === 'cut' && Boolean(frame.on), low: frame.low, item, list, origin, axes, start, before: view.doc, size: frame.size, resized: frame.resized, high: frame.high, world: part ? result.parts.find(entry => entry.id === part.id)?.matrix : null }
    return true
  }

  const snapLines = (item, slots) => {
    const on = frameOf()?.on || item.on
    if (!on || item.ref || !view.facts) return () => []
    const { bounds: [x0, y0, x1, y1], height } = view.facts
    const centers = [(x0 + x1) / 2, (y0 + y1) / 2, height / 2]
    const others = view.doc.items.filter(other => other.id !== item.id && other.on === on && !other.ref && !other.off)
    return k => [{ value: centers[slots[k]], name: 'center' }, ...others.map(other => ({ value: other.at[k], name: labelOf(other) }))]
  }

  const tipFor = edit => {
    if (edit.angle !== undefined) return `${edit.angle}°`
    if (edit.room || edit.inside || edit.height && drag.kind === 'shell') return edit.height ? `Z ${edit.height}` : `Inside ${view.facts.bounds.slice(2).map((value, k) => (value - view.facts.bounds[k] - 2 * view.facts.wall).toFixed(1)).join(' × ')}`
    if (edit.at) return edit.at.map((value, k) => `${'XYZ'[drag.slots?.[k] ?? k]} ${value}`).join('  ')
    if (edit.size) return edit.size.join(' × ')
    if (edit.d) return `⌀ ${edit.d}`
    return `${edit.height ?? edit.depth} mm`
  }

  const cancelDrag = () => {
    const { before } = drag
    drag = null
    showTip('')
    adopt(before)
    requestBuild()
    panel.render()
    orbit.refresh()
  }

  const dragItem = event => {
    if (!drag?.kind) return
    const { kind, item, list, origin, axes, start, resized, world } = drag
    const step = event.shiftKey ? FINE : SNAP
    const ray = orbit.rayAt(event.clientX, event.clientY)
    const edit = {}
    let note = ''
    if (kind === 'shell') {
      const sized = resizeShell(event, step)
      if (!sized) return
      Object.assign(edit, sized)
    } else if (kind === 'depth') {
      const now = alongAxis(ray, origin, axes[2])
      if (now === null) return
      edit.depth = Math.max(FINE, snapTo(drag.isPocket ? (item.depth ?? -drag.low - 1) - now + start : (item.depth ?? drag.high) + now - start, step))
    } else if (kind.startsWith('axis')) {
      const now = alongAxis(ray, origin, drag.grab.dir)
      if (now === null) return
      const slots = item.on || item.ref ? FACE_AT[frameOf()?.on || item.on] : [0, 1, 2]
      drag.slots = slots
      const wanted = item.at[drag.grab.index] + now - start
      const line = (event.shiftKey ? [] : snapLines(item, slots)(drag.grab.index)).find(entry => Math.abs(entry.value - wanted) < PULL)
      edit.at = item.at.map((value, k) => k !== drag.grab.index ? value : line ? round(line.value) : snapTo(wanted, step))
      note = line ? `  ⌖ ${line.name}` : ''
    } else if (kind.startsWith('ring')) {
      const now = onPlane(ray, drag.pivot, drag.grab.dir)
      if (!now) return
      const [from, to] = [start, now].map(point => point.map((value, k) => value - drag.pivot[k]))
      const angle = snapTo(angleAround(from, to, drag.grab.dir), event.shiftKey ? FINE_TURN : TURN)
      if (item.on || item.ref) edit.turn = round(((item.turn || 0) + angle) % 360)
      else edit.rot = eulerOf(spinAxes(freeAxes({ rot: item.rot }), drag.grab.index, angle))
      edit.angle = angle
    } else {
      const now = onPlane(ray, origin, axes[2])
      if (!now) return
      const delta = now.map((value, k) => value - start[k])
      if (kind === 'move') {
        const local = world ? [0, 1, 2].map(k => axisOf(world, k).reduce((sum, value, i) => sum + value * delta[i], 0)) : delta
        const slots = item.on || item.ref ? FACE_AT[frameOf()?.on || item.on] : [0, 1, 2]
        const linesFor = event.shiftKey ? () => [] : snapLines(item, slots)
        const hits = []
        drag.slots = slots
        edit.at = item.at.map((value, k) => {
          const wanted = value + local[slots[k]]
          const line = linesFor(k).map(entry => ({ ...entry, away: Math.abs(entry.value - wanted) })).sort((a, b) => a.away - b.away)[0]
          if (!line || line.away > PULL) return snapTo(wanted, step)
          hits.push(line.name)
          return round(line.value)
        })
        note = hits.length ? `  ⌖ ${[...new Set(hits)].join(', ')}` : ''
      } else {
        const reach = axis => Math.abs(now.reduce((sum, value, k) => sum + (value - origin[k]) * axis[k], 0)) * 2
        const size = item.size || resized.size || drag.size
        if (kind === 'w') edit.size = [Math.max(step, snapTo(reach(axes[0]), step)), size[1]]
        if (kind === 'h') edit.size = [size[0], Math.max(step, snapTo(reach(axes[1]), step))]
        if (kind === 'd') edit.d = Math.max(step, snapTo(reach(axes[0]), step))
        if (kind === 'height') edit.height = Math.max(1.5, snapTo(reach(axes[1]), step))
      }
    }
    drag.moved = true
    const rect = stage.getBoundingClientRect()
    showTip(tipFor(edit) + note, event.clientX - rect.left, event.clientY - rect.top)
    delete edit.angle
    try {
      change(doc => {
        if (kind === 'shell') return Object.assign(doc.shell, edit)
        Object.assign(doc[list].find(entry => entry.id === item.id), edit)
      }, { live: true })
    } catch {}
  }

  const endItemDrag = () => {
    showTip('')
    if (!drag.moved) return
    if (view.doc !== drag.before) remember(drag.before)
    requestBuild()
    saveSoon()
    panel.render()
    refreshButtons()
  }

  const pointers = new Map()
  const middle = () => [0, 1].map(k => [...pointers.values()].reduce((sum, point) => sum + point[k], 0) / pointers.size)
  const spread = () => {
    const [a, b] = [...pointers.values()]
    return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0
  }
  const startOrbit = event => {
    drag = { kind: 'orbit', pan: pointers.size > 1 || event.button === 1 || event.button === 2 || event.shiftKey, moved: drag?.moved && pointers.size > 1, from: middle(), spread: spread(), yaw: orbit.pose.yaw, pitch: orbit.pose.pitch, target: [...orbit.pose.target] }
  }

  const setHover = code => {
    if (code === ui.hover) return
    ui.hover = code
    orbit.refresh()
  }
  const showHover = () => {
    const event = hoverEvent
    hoverEvent = null
    if (!event || closed || pointers.size) return
    const hit = hitAt(event)
    const code = hit?.board ? hit.board.index : hit?.code ?? -1
    if (ui.tool === 'measure') showProbe(event, hit)
    canvas.style.cursor = ui.tool !== 'select' ? (hit?.part ? 'crosshair' : '') : code >= 0 ? 'pointer' : ''
    setHover(code)
  }
  canvas.addEventListener('pointerleave', () => {
    hoverEvent = null
    setHover(-1)
  })

  canvas.addEventListener('pointerdown', event => {
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    if (!library.hidden) {
      library.hidden = true
      refreshButtons()
    }
    orbit.stopMove()
    if (pointers.size === 1) drag = null
    if (pointers.size === 1 && event.button === 0 && !event.shiftKey && ui.tool === 'select' && itemOf()) {
      const hit = hitAt(event)
      if (hit?.code === codeOf(view.selected) && startItemDrag(event, 'move')) return
    }
    startOrbit(event)
  })
  canvas.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType !== 'mouse') return
      if (!hoverEvent) requestAnimationFrame(showHover)
      hoverEvent = event
      return
    }
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    if (!drag) return
    if (drag.kind !== 'orbit') return dragItem(event)
    const now = middle()
    const [dx, dy] = [now[0] - drag.from[0], now[1] - drag.from[1]]
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    if (!drag.pan) return orbit.turn(drag.yaw - dx * 0.008, drag.pitch + dy * 0.008)
    orbit.pan(drag.target, dx, dy)
    const wide = spread()
    if (drag.spread && wide) {
      orbit.zoom(drag.spread / wide, ...now)
      startOrbit(event)
      drag.moved = true
    }
  })
  const release = event => {
    if (!pointers.delete(event.pointerId) || !drag) return
    if (pointers.size) return startOrbit(event)
    const done = drag
    if (done.kind !== 'orbit') endItemDrag()
    drag = null
    if (!done.moved && event.type === 'pointerup' && event.button === 0) {
      if (ui.tool !== 'select') place(event)
      else {
        const hit = hitAt(event)
        const item = hit?.code >= 0 ? view.doc.items.find(entry => result.codes[entry.id] === hit.code) : null
        if (hit?.board) view.select({ kind: 'board', id: hit.board.ref })
        else if (item) view.select({ kind: 'item', id: item.id })
        else view.select(hit?.part?.custom ? { kind: 'part', id: hit.part.id } : null)
      }
    }
    orbit.refresh()
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('dblclick', () => orbit.fit(bounds()))
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    const delta = Math.max(-160, Math.min(160, event.deltaY * (event.deltaMode ? 16 : 1)))
    orbit.zoom(Math.exp(delta * (event.ctrlKey ? 0.008 : 0.0016)), event.clientX, event.clientY)
  }, { passive: false })

  const grabHandle = event => {
    const { handle, grab } = event.target.closest('[data-handle], [data-grab]')?.dataset || {}
    if (!(handle || grab) || event.button !== 0 || !startItemDrag(event, handle || grab)) return
    event.preventDefault()
    event.stopPropagation()
    const move = next => next.pointerId === event.pointerId && dragItem(next)
    const stop = next => {
      if (next.pointerId !== event.pointerId) return
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', stop)
      removeEventListener('pointercancel', stop)
      if (drag) endItemDrag()
      drag = null
      orbit.refresh()
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', stop)
    addEventListener('pointercancel', stop)
    canvas.focus({ preventScroll: true })
  }
  handles.addEventListener('pointerdown', grabHandle)
  gizmo.addEventListener('pointerdown', grabHandle)
  modes.addEventListener('click', event => {
    const mode = event.target.closest('[data-mode]')?.dataset.mode
    if (mode) setMode(mode)
  })
  library.addEventListener('click', event => {
    const tool = event.target.closest('[data-lib]')?.dataset.lib
    if (!tool) return
    setTool(tool)
    canvas.focus({ preventScroll: true })
  })

  $('.cv-pane', host).addEventListener('click', event => {
    const button = event.target.closest('.cv-bar [data-do], .cv-rail [data-do], [data-cam], [data-tool], [data-hide]')
    if (!button) return
    const { cam, tool, hide } = button.dataset
    if (cam) {
      ui.preset = cam
      refreshButtons()
      return orbit.fit(bounds(), PRESETS[cam])
    }
    if (tool) return setTool(tool === ui.tool ? 'select' : tool)
    if (hide) {
      if (!ui.hidden.delete(hide)) ui.hidden.add(hide)
      refreshButtons()
      return orbit.refresh()
    }
    view.run(button.dataset.do)
  })
  $('[data-explode]', host).addEventListener('input', event => {
    ui.explode = Number(event.target.value)
    refreshButtons()
    orbit.fit(bounds(), {}, true)
  })
  $('[data-section]', host).addEventListener('input', event => {
    ui.section = Number(event.target.value)
    orbit.refresh()
  })

  const placeStl = async picked => {
    const bytes = new Uint8Array(await picked.arrayBuffer())
    let text = ''
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
    const out = await run(api('/api/case/mesh', { method: 'POST', body: { project, name: picked.name, data: btoa(text) } })).catch(() => null)
    if (!out) return
    worker.postMessage({ type: 'file', name: out.file, bytes: bytes.buffer })
    known.add(out.file)
    const id = attempt(doc => {
      const part = nextId(doc.parts, 'part')
      doc.parts.push({ id: part, name: out.file.replace(/\.stl$/i, ''), at: [view.facts ? Math.ceil(view.facts.bounds[2] + 25) : 0, 0, 0] })
      doc.items.push({ id: nextId(doc.items, 'mesh'), type: 'mesh', op: 'add', part, at: [0, 0, 0], file: out.file })
      return part
    })
    if (id) view.select({ kind: 'part', id })
  }
  $('[data-stl]', host).addEventListener('change', event => {
    const [picked] = event.target.files
    event.target.value = ''
    if (picked) placeStl(picked)
  })

  const nudge = (dx, dy, dz, fine) => {
    const item = itemOf()
    const part = view.selected?.kind === 'part' ? view.selected.id : null
    if (part) {
      const by = [dx, dy, dz].map(value => value * (fine ? FINE : SNAP))
      return attempt(doc => {
        const target = doc.parts.find(entry => entry.id === part)
        target.at = target.at.map((value, k) => round(value + by[k]))
      }, { key: `${part}.nudge` })
    }
    if (!item) return orbit.turn(orbit.pose.yaw + dx * 0.12, orbit.pose.pitch + dy * 0.12)
    const step = fine ? FINE : SNAP
    const flip = ['back', 'left', 'bottom'].includes(frameOf()?.on || item.on) ? -1 : 1
    attempt(doc => {
      const target = doc.items.find(entry => entry.id === item.id)
      target.at = target.at.map((value, k) => round(value + (k === 0 ? dx * step * flip : k === 1 ? dy * step : dz * step)))
    }, { key: `${item.id}.nudge` })
  }
  view.key = event => {
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key
    if (event.metaKey || event.ctrlKey) {
      if (key === 'z') return view.run(event.shiftKey ? 'redo' : 'undo')
      if (key === 'y') return view.run('redo')
      if (key === 'd') return view.run('duplicate')
      if (key === 'c' && ['item', 'part'].includes(view.selected?.kind)) return view.run('copy')
      if (key === 'v' && clipboard) return view.run('paste')
      return false
    }
    if (event.altKey) return false
    if (PRESET_KEYS[key]) {
      ui.preset = PRESET_KEYS[key]
      refreshButtons()
      return orbit.fit(bounds(), PRESETS[ui.preset])
    }
    if (TOOL_KEYS[key]) return setTool(TOOL_KEYS[key])
    const arrows = { ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0], ArrowUp: [0, 1, 0], ArrowDown: [0, -1, 0], PageUp: [0, 0, 1], PageDown: [0, 0, -1] }
    if (arrows[key]) return nudge(...arrows[key], event.shiftKey)
    if (key === 'w' || key === 'q') return setMode(key === 'w' ? 'move' : 'turn')
    const commands = { d: 'dims', i: 'library', f: 'fit', s: 'section', z: 'xray', g: 'board', '?': 'help', Delete: 'remove', Backspace: 'remove' }
    if (commands[key]) return view.run(commands[key])
    if (key === 'x') {
      ui.explode = ui.explode ? 0 : 1
      $('[data-explode]', host).value = ui.explode
      refreshButtons()
      return orbit.fit(bounds())
    }
    if (key === 'Escape' && drag?.before) return cancelDrag()
    if (key === 'Escape' && !library.hidden) return view.run('library')
    if (key === 'Escape' && marks.length) {
      clearMarks()
      return orbit.refresh()
    }
    if (key === 'Escape') return ui.tool !== 'select' ? setTool('select') : view.select(null)
    return false
  }
  canvas.addEventListener('keydown', event => {
    if (view.key(event) === false) return
    event.preventDefault()
    event.stopPropagation()
  })

  const drawBoard = () => {
    if (!renderer || !pcb) return
    const frame = boardFrame(pcb.outline)
    const pours = computeAllPours(pcb, boardPads(pcb), { step: 0.4 })
    const density = Math.min(24, Math.min(renderer.maxTexture || 2048, 2048) / Math.max(frame.w, frame.h))
    for (const side of ['F', 'B']) renderer.setFaceImages(side, drawFace(pcb, frame, side, faceColors('green'), pours, density), drawFace(pcb, frame, side, surfaceColors, pours, density * 0.6))
    const { faces, walls } = buildBoard(pcb, frame, outlinePolygon(frame))
    renderer.setFaces(faces)
    renderer.setWalls(walls)
    const { vertices, labels } = buildParts(pcb, boardCenter(pcb))
    renderer.setParts(vertices)
    const packed = packLabels(labels)
    renderer.setLabels(packed.vertices, packed.canvas)
  }

  const known = new Set()
  const loadFiles = async doc => {
    const names = [...new Set(doc.items.filter(item => item.type === 'mesh' && /\.stl$/i.test(item.file || '') && !known.has(item.file)).map(item => item.file))]
    const loaded = await Promise.all(names.map(async name => {
      known.add(name)
      const bytes = await fetch(`/api/case/mesh?${query(project, name)}`).then(res => res.ok ? res.arrayBuffer() : null).catch(() => null)
      if (bytes) worker.postMessage({ type: 'file', name, bytes })
      else known.delete(name)
      return Boolean(bytes)
    }))
    return loaded.filter(Boolean).length
  }

  const loadBoard = async doc => {
    if (!doc.board?.file) {
      const size = doc.board?.size
      const next = size ? plainBoard(size) : null
      if (JSON.stringify(next) === JSON.stringify(view.board)) return false
      pcb = null
      boardStamp = ''
      view.board = next
      worker.postMessage({ type: 'board', board: next })
      return true
    }
    const data = await api(`/api/circuit/design?${query(project, doc.board.file, boardStamp)}`).catch(error => {
      if (!view.board) toast(`${doc.board.file}: ${error.message}`, 'bad')
      return null
    })
    if (!data?.design || closed) return false
    boardStamp = data.stamp
    pcb = normalize(data.design)
    await loadModels(modelNames(pcb))
    view.board = boardContext(pcb)
    worker.postMessage({ type: 'board', board: view.board })
    drawBoard()
    return true
  }

  let loading = false
  view.load = async () => {
    if (loading || closed || drag || dirty || saving) return
    loading = true
    try {
      const data = await api(`/api/case?${query(project, file, stamp)}`).catch(error => {
        if (!view.doc) stage.insertAdjacentHTML('beforeend', `<div class="empty">${icon('alert')}<div>${esc(error.message)}</div></div>`)
        return null
      })
      if (!data || closed || dirty || drag) return
      const isNew = Boolean(data.doc)
      const doc = isNew ? data.doc : view.doc
      if (!doc) return
      if (isNew) await loadFiles(doc)
      const boardChanged = await loadBoard(doc)
      if (closed || dirty || drag) return
      stamp = data.stamp
      if (isNew) {
        if (view.doc) remember(view.doc)
        adopt(doc)
      }
      if (!isNew && !boardChanged) return
      requestBuild()
      panel.render()
      refreshButtons()
    } finally {
      loading = false
    }
  }
  view.flush = async () => {
    while (dirty || saving) if (await save() === false) throw new Error('Could not save the case')
  }

  const resize = () => {
    const density = Math.min(2, devicePixelRatio || 1)
    const [w, h] = [Math.max(1, Math.round(stage.clientWidth * density)), Math.max(1, Math.round(stage.clientHeight * density))]
    if (canvas.width === w && canvas.height === h) return
    canvas.width = w
    canvas.height = h
    draw()
  }
  const panel = createPanel($('.cs-panel', host), view)
  const observer = new ResizeObserver(resize)
  observer.observe(stage)
  canvas.addEventListener('webglcontextlost', event => event.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => {
    if (closed) return
    renderer = createRenderer(gl)
    for (const part of result?.parts || []) renderer.setBody(`body-${part.id}`, part.vertices, part.edges)
    drawBoard()
    orbit.refresh()
  })
  const repaint = () => {
    palette = paletteOf(host)
    orbit.refresh()
  }
  const scheme = matchMedia('(prefers-color-scheme: dark)')
  scheme.addEventListener('change', repaint)
  const themeWatch = new MutationObserver(repaint)
  themeWatch.observe(document.documentElement, { attributes: true })
  refreshButtons()

  view.destroy = () => {
    if (closed) return
    save()
    closed = true
    worker.terminate()
    orbit.destroy()
    observer.disconnect()
    themeWatch.disconnect()
    scheme.removeEventListener('change', repaint)
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return view
}
