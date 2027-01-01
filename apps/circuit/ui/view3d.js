import { round, boardPads } from '../shared/core.js'
import { outlinePolygon } from '../shared/geometry.js'
import { computeAllPours } from '../shared/pour.js'
import { loadModels } from '../shared/models.js'
import { BOARD_THICKNESS } from '../shared/mesh3d.js'
import { MASKS, boardFrame, buildBoard, drawFace, faceColors, surfaceColors } from '../shared/board3d.js'
import { buildParts, modelNames, partKey, visibleParts } from '../shared/parts3d.js'
import { createRenderer, cross, dot, packLabels, unit } from './gl3d.js'
import { createBoardSim } from './boardsim.js'
import { icon } from '../../shell/ui/icons.js'
import { run, saveAs } from '../../shell/ui/core.js'

const TANGENT = Math.tan(0.3)
const POLE = Math.PI / 2
const PRESETS = {
  iso: { label: 'Iso', yaw: -0.58, pitch: 0.78 },
  top: { label: 'Top', yaw: 0, pitch: POLE },
  bottom: { label: 'Bottom', yaw: Math.PI, pitch: -POLE },
  side: { label: 'Side', yaw: 0, pitch: 0.12 }
}
const KEYS = { 1: 'iso', 2: 'top', 3: 'bottom', 4: 'side' }
const MOVE_MS = 380
const SPIN_SPEED = 0.0005
const DIMMED = 0.8
const CONTROL_ICONS = { momentary: 'pointer', toggle: 'power' }
const hiddenByBoard = new Map()

const escapeHtml = text => String(text ?? '').replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))

function axesOf({ yaw, pitch }) {
  const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)]
  const right = [cy, sy, 0]
  const back = [cp * sy, -cp * cy, sp]
  return { right, back, up: cross(back, right) }
}

function rayBox(origin, direction, { min, max }) {
  let [enter, leave] = [0, Infinity]
  for (let k = 0; k < 3; k++) {
    const [a, b] = [(min[k] - origin[k]) / direction[k], (max[k] - origin[k]) / direction[k]]
    enter = Math.max(enter, Math.min(a, b))
    leave = Math.min(leave, Math.max(a, b))
  }
  return enter <= leave ? enter : Infinity
}

export function createPcb3DView(host, { lead = '', board = '', runs = null } = {}) {
  if (!hiddenByBoard.has(board)) hiddenByBoard.set(board, new Set())
  const hidden = hiddenByBoard.get(board)
  const saved = localStorage.getItem('pcb-3d-mask')
  const state = { design: null, maskKey: MASKS[saved] ? saved : 'green', showParts: true, spinning: false, hover: -1, picked: -1, preset: 'iso' }
  const pose = { yaw: PRESETS.iso.yaw, pitch: PRESETS.iso.pitch, distance: 95, target: [0, 0, 0] }
  const scene = { frame: null, pours: [], built: null, boxes: [], shown: [], radius: 50, labels: null }

  host.innerHTML = `<div class="cv-pane cv-3d-pane">
    <div class="cv-bar">
      ${lead}
      <div class="cv-seg" role="group" aria-label="Camera views">${Object.entries(PRESETS).map(([key, { label }], index) => `<button class="btn sm ${key === state.preset ? 'on' : ''}" data-cam="${key}" title="${label} (${index + 1})" aria-pressed="${key === state.preset}">${label}</button>`).join('')}</div>
      <button class="btn sm icon" data-tool="fit" title="Fit (F)" aria-label="Fit">${icon('expand')}</button>
      <span class="cv-sep"></span>
      ${runs ? `<button class="btn sm" data-tool="simulate" title="Simulate (S)" aria-label="Simulate" aria-pressed="false">${icon('play')}<span class="cv-blbl">Simulate</span></button>` : ''}
      <button class="btn sm primary" data-tool="parts" title="Components (C)" aria-pressed="true">Components</button>
      <button class="btn sm" data-tool="list" title="Show or hide parts (L)" aria-label="Show or hide parts" aria-expanded="false">${icon('list')}<span data-3d-count></span></button>
      <button class="btn sm icon" data-tool="spin" title="Spin (R)" aria-label="Spin" aria-pressed="false">${icon('rotateCw')}</button>
      <button class="btn sm icon" data-tool="photo" title="Save image" aria-label="Save image">${icon('camera')}</button>
      <span class="cv-sep"></span>
      <div class="cv-3d-masks" role="group" aria-label="Solder mask color">${Object.entries(MASKS).map(([key, { label, dot: color }]) => `<button type="button" class="cv-3d-dot ${key === state.maskKey ? 'on' : ''}" data-mask="${key}" title="${label}" aria-label="${label}" aria-pressed="${key === state.maskKey}" style="background:${color}"></button>`).join('')}</div>
      <span class="cv-grow"></span>
      <span class="mono small muted" data-3d-info></span>
    </div>
    <section class="cv-sim cv-boardsim" aria-label="Board simulation" hidden></section>
    <div class="cv-3d-body"><div class="cv-3d-stage"><canvas class="cv-3d-canvas" tabindex="0" role="img" aria-label="3D board"></canvas><div class="cv-3d-tip" hidden></div></div>
      <aside class="cv-3d-parts" aria-label="Parts" hidden>
        <div class="cv-3d-find"><input class="input" type="search" placeholder="Find part" aria-label="Find parts" autocomplete="off" data-nodraft>
          <button class="btn sm icon" data-every="show" title="Show all listed (Shift H)" aria-label="Show all listed">${icon('eye')}</button>
          <button class="btn sm icon" data-every="hide" title="Hide all listed" aria-label="Hide all listed">${icon('eyeOff')}</button></div>
        <div class="cv-3d-rows"></div>
        <div class="cv-3d-empty" hidden>No matching parts</div>
      </aside></div>
    <div class="cv-foot"><div class="cv-hints"><span class="cv-hint"><kbd>Drag</kbd>Orbit</span><span class="cv-hint"><kbd>Right drag</kbd>Pan</span><span class="cv-hint"><kbd>Scroll</kbd>Zoom</span><span class="cv-hint"><kbd>Dbl-click</kbd>Focus</span><span class="cv-hint"><kbd>H</kbd>Hide</span></div><span class="cv-grow"></span><span class="mono cv-angle-pill" data-3d-angle></span></div>
  </div>`

  const canvas = host.querySelector('.cv-3d-canvas')
  const stage = host.querySelector('.cv-3d-stage')
  const tip = host.querySelector('.cv-3d-tip')
  const panel = host.querySelector('.cv-3d-parts')
  const rowsEl = host.querySelector('.cv-3d-rows')
  const emptyEl = host.querySelector('.cv-3d-empty')
  const findEl = panel.querySelector('input')
  const countEl = host.querySelector('[data-3d-count]')
  const infoEl = host.querySelector('[data-3d-info]')
  const angleEl = host.querySelector('[data-3d-angle]')
  const tool = name => host.querySelector(`[data-tool="${name}"]`)
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true })
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let renderer = gl && createRenderer(gl)
  let flatImage = null
  let accent = [0.3, 0.56, 0.94]
  let frameId = 0
  let move = null
  let lastTick = 0
  let live = null
  let heldControl = null

  const aspect = () => canvas.width / Math.max(1, canvas.height)

  const cameraOf = () => {
    const axes = axesOf(pose)
    return { ...axes, eye: pose.target.map((value, k) => value + axes.back[k] * pose.distance), distance: pose.distance, tangent: TANGENT, aspect: aspect() }
  }

  const drawFlat = () => {
    const ctx = canvas.getContext('2d')
    if (!ctx || !flatImage) return
    const scale = Math.min(canvas.width / flatImage.width, canvas.height / flatImage.height) * 0.88
    const [w, h] = [flatImage.width * scale, flatImage.height * scale]
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(flatImage, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
  }

  const draw = () => {
    if (!state.design) return
    if (!renderer) return drawFlat()
    if (gl.isContextLost()) return
    angleEl.textContent = `${Math.round(((pose.yaw * 180 / Math.PI) % 360 + 540) % 360 - 180)}° / ${Math.round(pose.pitch * 180 / Math.PI)}°`
    renderer.render({ camera: cameraOf(), radius: scene.radius, showParts: state.showParts, hover: state.hover, picked: state.picked, accent, live: live && { gap: live.gap, dim: DIMMED, isMapped: Boolean(live.maps) } })
  }

  const tick = now => {
    frameId = 0
    if (move) {
      const t = clamp((now - move.start) / MOVE_MS, 0, 1)
      const ease = 1 - (1 - t) ** 3
      const mix = key => move.from[key] + (move.to[key] - move.from[key]) * ease
      Object.assign(pose, { yaw: mix('yaw'), pitch: mix('pitch'), distance: mix('distance'), target: move.from.target.map((value, k) => value + (move.to.target[k] - value) * ease) })
      if (t === 1) move = null
    } else if (state.spinning) pose.yaw += Math.min(50, now - lastTick) * SPIN_SPEED
    if (isFlowing() && live.copper.move(Math.min(50, now - lastTick) / 1000)) renderer.setLive('live', live.copper.data)
    lastTick = now
    draw()
    if (move || state.spinning || isFlowing()) schedule()
  }

  const isFlowing = () => Boolean(live?.isMoving) && !calm.matches
  const schedule = () => {
    if (frameId) return
    if (!move && !state.spinning && !isFlowing()) lastTick = 0
    frameId = requestAnimationFrame(tick)
  }

  const goTo = (goal, instant = calm.matches) => {
    const yaw = goal.yaw ?? pose.yaw
    const turns = Math.round((pose.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2
    const to = { yaw: yaw + turns, pitch: goal.pitch ?? pose.pitch, distance: goal.distance ?? pose.distance, target: goal.target ?? pose.target }
    if (instant) {
      move = null
      Object.assign(pose, to)
    } else move = { from: { ...pose, target: [...pose.target] }, to, start: performance.now() }
    schedule()
  }

  const fitting = (angles, boxes) => {
    const { right, up, back } = axesOf(angles)
    const corners = boxes.flatMap(({ min, max }) => Array.from({ length: 8 }, (_, corner) => min.map((value, k) => corner >> k & 1 ? max[k] : value)))
      .map(point => [dot(point, right), dot(point, up), dot(point, back)])
    const reach = [TANGENT * aspect() * 0.9, TANGENT * 0.9]
    const depth = (Math.min(...corners.map(corner => corner[2])) + Math.max(...corners.map(corner => corner[2]))) / 2
    const spans = reach.map((limit, k) => {
      const high = Math.max(...corners.map(corner => corner[k] + corner[2] * limit))
      const low = Math.min(...corners.map(corner => corner[k] - corner[2] * limit))
      return { middle: (high + low) / 2, eye: (high - low) / 2 / limit }
    })
    const distance = Math.max(6, spans[0].eye - depth, spans[1].eye - depth)
    return { target: right.map((value, k) => value * spans[0].middle + up[k] * spans[1].middle + back[k] * depth), distance }
  }

  const boardBox = () => {
    const { w, h } = scene.frame
    return { min: [-w / 2, -h / 2, -BOARD_THICKNESS / 2], max: [w / 2, h / 2, BOARD_THICKNESS / 2] }
  }

  const fit = (angles = {}, instant) => {
    if (!scene.frame) return
    const wanted = { yaw: angles.yaw ?? pose.yaw, pitch: angles.pitch ?? pose.pitch }
    goTo({ ...wanted, ...fitting(wanted, [boardBox(), ...(state.showParts ? scene.shown : [])]) }, instant)
  }

  const setPreset = key => {
    state.preset = key
    for (const button of host.querySelectorAll('[data-cam]')) {
      const on = button.dataset.cam === key
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', String(on))
    }
  }

  const setSpin = on => {
    state.spinning = on
    tool('spin').classList.toggle('primary', on)
    tool('spin').setAttribute('aria-pressed', on)
    if (on) {
      setPreset(null)
      lastTick = performance.now()
    }
    schedule()
  }

  const showPreset = key => {
    setSpin(false)
    setPreset(key)
    fit(PRESETS[key])
  }

  const toggleParts = () => {
    state.showParts = !state.showParts
    panel.classList.toggle('off', !state.showParts)
    tool('parts').classList.toggle('primary', state.showParts)
    tool('parts').setAttribute('aria-pressed', state.showParts)
    choose(-1, -1)
    schedule()
  }

  const uploadParts = () => {
    const { vertices, labels, boxes } = visibleParts(scene.built, hidden)
    scene.shown = boxes
    if (!renderer) return
    renderer.setParts(vertices)
    const packed = packLabels(labels)
    renderer.setLabels(packed.vertices, packed.canvas)
  }

  const markRows = () => {
    for (const row of rowsEl.children) {
      const box = boxOf(+row.dataset.part)
      const off = hidden.has(partKey(box.part))
      const eye = row.querySelector('[data-eye]')
      row.classList.toggle('off', off)
      row.classList.toggle('on', box.index === state.picked)
      eye.innerHTML = icon(off ? 'eyeOff' : 'eye')
      eye.title = off ? 'Show' : 'Hide'
      eye.setAttribute('aria-pressed', !off)
    }
    const count = scene.boxes.length - scene.shown.length
    countEl.textContent = count ? `${count} hidden` : ''
  }

  const filterRows = () => {
    const query = findEl.value.trim().toLowerCase()
    let shown = 0
    for (const row of rowsEl.children) {
      const { ref, value, footprint } = boxOf(+row.dataset.part).part
      const hide = !(String(ref).toLowerCase().startsWith(query) || query.length > 1 && `${value} ${footprint}`.toLowerCase().includes(query))
      row.hidden = hide
      if (!hide) shown++
    }
    emptyEl.hidden = shown > 0 || !rowsEl.children.length
  }

  const drawRows = () => {
    const sorted = [...scene.boxes].sort((a, b) => String(a.part.ref).localeCompare(String(b.part.ref), undefined, { numeric: true }))
    rowsEl.innerHTML = sorted.map(({ index, part: { ref, value } }) => `<div class="cv-3d-row" data-part="${index}"><button type="button" data-pick><b>${escapeHtml(ref)}</b><span>${escapeHtml(value)}</span></button><button type="button" data-eye aria-label="Show ${escapeHtml(ref)}"></button></div>`).join('')
    filterRows()
    markRows()
  }

  const setVisible = (boxes, visible) => {
    if (!boxes.length) return
    for (const { part } of boxes) visible ? hidden.delete(partKey(part)) : hidden.add(partKey(part))
    if (!state.showParts) toggleParts()
    uploadParts()
    const gone = index => index >= 0 && !scene.shown.some(box => box.index === index)
    choose(gone(state.hover) ? -1 : state.hover, gone(state.picked) ? -1 : state.picked)
    markRows()
    schedule()
  }

  const toggleList = () => {
    panel.hidden = !panel.hidden
    tool('list').classList.toggle('primary', !panel.hidden)
    tool('list').setAttribute('aria-expanded', !panel.hidden)
  }

  const boxOf = index => scene.boxes.find(box => box.index === index)
  const hidePicked = () => {
    const box = boxOf(state.picked >= 0 ? state.picked : state.hover)
    if (box) setVisible([box], false)
  }

  const paintFaces = withSurface => {
    const { frame, pours } = scene
    const limit = Math.min(renderer?.maxTexture || 2048, 3072)
    const density = Math.min(40, limit / Math.max(frame.w, frame.h))
    for (const side of ['F', 'B']) {
      const color = drawFace(state.design, frame, side, faceColors(state.maskKey), pours, density)
      if (side === 'F') flatImage = color
      renderer?.setFaceImages(side, color, withSurface && drawFace(state.design, frame, side, surfaceColors, pours, density * 0.6))
    }
  }

  const rebuildParts = () => {
    const { frame } = scene
    scene.built = buildParts(state.design, ([x, y]) => [x - frame.x - frame.w / 2, frame.y + frame.h / 2 - y])
    const { boxes } = scene.built
    scene.boxes = boxes
    const corners = [boardBox(), ...boxes].flatMap(box => [box.min, box.max])
    scene.radius = Math.max(...corners.map(([x, y, z]) => Math.hypot(x, y, z)), Math.hypot(frame.w, frame.h) / 2) + 1
    uploadParts()
    drawRows()
  }

  const rebuild = () => {
    const { design } = state
    const frame = scene.frame = boardFrame(design.outline)
    scene.pours = computeAllPours(design, boardPads(design), { step: 0.25 })
    infoEl.textContent = `${round(frame.w)} × ${round(frame.h)} × ${BOARD_THICKNESS} mm · ${(design.parts || []).length} parts`
    paintFaces(true)
    if (renderer) {
      const { faces, walls } = buildBoard(design, frame, outlinePolygon(frame))
      renderer.setFaces(faces)
      renderer.setWalls(walls)
    }
    rebuildParts()
  }

  const showTip = () => {
    const box = boxOf(state.hover >= 0 ? state.hover : state.picked)
    tip.hidden = !box
    if (!box) return
    const { ref, value, footprint } = box.part
    const controls = box.index === state.picked ? sim?.controlsOf(ref) || [] : []
    tip.innerHTML = `<b>${escapeHtml(ref)}</b><span>${escapeHtml(value)}</span><small class="mono">${escapeHtml(String(footprint || '').split(':').pop())}</small><span class="mono" data-3d-live></span>${controls.map(controlHtml).join('')}${box.index === state.picked ? `<button type="button" class="btn sm icon" title="Hide (H)" aria-label="Hide ${escapeHtml(ref)}">${icon('eyeOff')}</button>` : ''}`
    showLive()
  }

  const controlHtml = ({ index, kind, label, value }) => kind === 'slider'
    ? `<input type="range" min="0" max="100" value="${Math.round(value)}" data-control="${index}" aria-label="${escapeHtml(label)}">`
    : `<button type="button" class="btn sm icon ${value ? 'on' : ''}" data-control="${index}" data-kind="${kind}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}" aria-pressed="${Boolean(value)}">${icon(CONTROL_ICONS[kind])}</button>`
  const showLive = () => {
    const box = boxOf(state.hover >= 0 ? state.hover : state.picked)
    const element = tip.querySelector('[data-3d-live]')
    if (!element) return
    element.textContent = box ? sim?.valuesOf(box.part.ref) || '' : ''
    if (box) for (const { index, kind, value } of sim?.controlsOf(box.part.ref) || []) {
      const control = tip.querySelector(`[data-control="${index}"]`)
      if (!control) continue
      if (kind === 'slider') {
        if (document.activeElement !== control) control.value = value
      } else {
        control.classList.toggle('on', Boolean(value))
        control.setAttribute('aria-pressed', String(Boolean(value)))
      }
    }
  }
  const holdControl = control => {
    letGoControl()
    heldControl = control
    sim.setLive(control.index, 1)
  }
  const letGoControl = () => {
    if (!heldControl) return
    sim.setLive(heldControl.index, 0)
    heldControl = null
  }

  const choose = (hover, picked = state.picked) => {
    if (hover === state.hover && picked === state.picked) return
    Object.assign(state, { hover, picked })
    canvas.style.cursor = hover >= 0 ? 'pointer' : ''
    showTip()
    for (const row of rowsEl.children) row.classList.toggle('on', +row.dataset.part === picked)
    schedule()
  }

  const rayOf = event => {
    const rect = canvas.getBoundingClientRect()
    const [x, y] = [((event.clientX - rect.left) / rect.width * 2 - 1) * TANGENT * aspect(), (1 - (event.clientY - rect.top) / rect.height * 2) * TANGENT]
    const { right, up, back, eye } = cameraOf()
    return { eye, ray: unit([0, 1, 2].map(k => right[k] * x + up[k] * y - back[k])).map(value => value || 1e-9), x: event.clientX - rect.left, y: event.clientY - rect.top }
  }
  const boardPointAt = event => {
    if (!scene.frame) return null
    const { eye, ray, x, y } = rayOf(event)
    const side = Math.sign(-ray[2])
    const depth = (side * BOARD_THICKNESS / 2 - eye[2]) / ray[2]
    const { frame } = scene
    const at = [eye[0] + ray[0] * depth + frame.x + frame.w / 2, frame.y + frame.h / 2 - eye[1] - ray[1] * depth]
    const isInside = depth > 0 && at[0] >= frame.x && at[0] <= frame.x + frame.w && at[1] >= frame.y && at[1] <= frame.y + frame.h
    return isInside ? { at, side, x, y } : null
  }

  const partAt = event => {
    if (!state.showParts || !scene.frame) return null
    const { eye, ray } = rayOf(event)
    let best = { depth: rayBox(eye, ray, boardBox()) + 0.05, box: null }
    for (const box of scene.shown) {
      const [min, max] = box.part.side === 'B' ? [box.min, [...box.max.slice(0, 2), -BOARD_THICKNESS / 2]] : [[...box.min.slice(0, 2), BOARD_THICKNESS / 2], box.max]
      const depth = rayBox(eye, ray, { min, max })
      if (depth < best.depth) best = { depth, box }
    }
    return best.box
  }

  const slide = (from, dx, dy) => {
    const { right, up } = axesOf(pose)
    const scale = 2 * TANGENT * pose.distance / Math.max(1, canvas.clientHeight)
    pose.target = from.map((value, k) => clamp(value + (up[k] * dy - right[k] * dx) * scale, -scene.radius, scene.radius))
  }

  const zoom = (factor, clientX, clientY) => {
    move = null
    setPreset(null)
    const next = clamp(pose.distance * factor, 4, scene.radius * 12)
    const rect = canvas.getBoundingClientRect()
    const shift = 1 - next / pose.distance
    slide(pose.target, -(clientX - rect.left - rect.width / 2) * shift, -(clientY - rect.top - rect.height / 2) * shift)
    pose.distance = next
    schedule()
  }

  const pointers = new Map()
  let heldPointer = null
  let drag = null

  const startDrag = event => {
    const points = [...pointers.values()]
    drag = {
      pan: points.length > 1 || event.button === 1 || event.button === 2 || event.shiftKey,
      moved: drag?.moved || points.length > 1,
      from: middleOf(points),
      spread: spreadOf(points),
      yaw: pose.yaw,
      pitch: pose.pitch,
      target: [...pose.target]
    }
  }
  const middleOf = points => [0, 1].map(k => points.reduce((sum, point) => sum + point[k], 0) / points.length)
  const spreadOf = points => points.length > 1 ? Math.hypot(points[0][0] - points[1][0], points[0][1] - points[1][1]) : 0

  canvas.addEventListener('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId)
    if (!pointers.size) {
      drag = null
      const control = event.button === 0 && sim?.isOpen() && sim.controlsOf(partAt(event)?.part.ref)[0]
      if (control?.kind === 'momentary') {
        heldPointer = event.pointerId
        return holdControl(control)
      }
    }
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    move = null
    startDrag(event)
  })
  canvas.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) {
      if (event.pointerType !== 'mouse' || heldPointer !== null) return
      const index = partAt(event)?.index ?? -1
      choose(index)
      sim?.hover(index < 0 ? boardPointAt(event) : null)
      return
    }
    pointers.set(event.pointerId, [event.clientX, event.clientY])
    const points = [...pointers.values()]
    const now = middleOf(points)
    const [dx, dy] = [now[0] - drag.from[0], now[1] - drag.from[1]]
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    if (!drag.moved) {
      drag.moved = true
      choose(-1)
      setSpin(false)
      setPreset(null)
    }
    if (drag.pan) {
      slide(drag.target, dx, dy)
      const spread = spreadOf(points)
      if (drag.spread && spread) {
        zoom(drag.spread / spread, ...now)
        startDrag(event)
      }
    } else {
      pose.yaw = drag.yaw - dx * 0.008
      pose.pitch = clamp(drag.pitch + dy * 0.008, -POLE, POLE)
    }
    schedule()
  })
  const release = event => {
    if (event.pointerId === heldPointer) {
      heldPointer = null
      return letGoControl()
    }
    if (!pointers.delete(event.pointerId)) return
    if (pointers.size) return startDrag(event)
    if (!drag.moved && event.type === 'pointerup' && event.button === 0) {
      const box = partAt(event)
      const index = box?.index ?? -1
      const control = box && sim?.isOpen() && sim.controlsOf(box.part.ref).find(({ kind }) => kind === 'toggle')
      if (control) sim.setLive(control.index, control.value ? 0 : 1)
      if (event.pointerType !== 'mouse') sim?.hover(box ? null : boardPointAt(event))
      choose(event.pointerType === 'mouse' ? index : -1, index === state.picked ? -1 : index)
    }
    drag = null
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('pointerleave', () => {
    if (pointers.size) return
    choose(-1)
    sim?.hover(null)
  })
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('dblclick', event => {
    const box = partAt(event)
    setSpin(false)
    setPreset(null)
    if (!box) return fit()
    choose(box.index, box.index)
    const near = fitting(pose, [box])
    goTo({ target: near.target, distance: Math.max(near.distance * 1.7, 9) })
  })
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    const lines = event.deltaMode ? 16 : 1
    zoom(Math.exp(clamp(event.deltaY * lines, -160, 160) * (event.ctrlKey ? 0.008 : 0.0016)), event.clientX, event.clientY)
  }, { passive: false })

  const savePhoto = () => {
    draw()
    const [name, ...folders] = board.split('/').reverse()
    canvas.toBlob(blob => blob && run(saveAs(blob, `${name.replace(/\.[^.]+$/, '') || 'board'}-3d.png`, folders.reverse().join('/'))).catch(() => {}))
  }

  const nudge = (yaw, pitch) => {
    setPreset(null)
    move = null
    pose.yaw += yaw
    pose.pitch = clamp(pose.pitch + pitch, -POLE, POLE)
    schedule()
  }
  const zoomCenter = factor => {
    const rect = canvas.getBoundingClientRect()
    zoom(factor, rect.left + rect.width / 2, rect.top + rect.height / 2)
  }
  const tools = { fit: () => fit(), parts: toggleParts, list: toggleList, spin: () => setSpin(!state.spinning), photo: savePhoto, simulate: () => sim?.toggle() }
  const shortcuts = {
    ArrowLeft: () => nudge(-0.12, 0),
    ArrowRight: () => nudge(0.12, 0),
    ArrowUp: () => nudge(0, 0.12),
    ArrowDown: () => nudge(0, -0.12),
    '+': () => zoomCenter(0.85),
    '=': () => zoomCenter(0.85),
    '-': () => zoomCenter(1.18),
    f: tools.fit,
    c: tools.parts,
    l: tools.list,
    h: event => event.shiftKey ? setVisible(scene.boxes, true) : hidePicked(),
    r: tools.spin,
    s: tools.simulate,
    Escape: () => choose(-1, -1)
  }
  canvas.addEventListener('keydown', event => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const run = KEYS[event.key] ? () => showPreset(KEYS[event.key]) : shortcuts[event.key.length === 1 ? event.key.toLowerCase() : event.key]
    if (!run) return
    event.preventDefault()
    event.stopPropagation()
    run(event)
  })

  tip.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    const { control, kind } = button.dataset
    if (!control) return hidePicked()
    if (kind === 'toggle') sim.setLive(Number(control), button.classList.contains('on') ? 0 : 1)
  })
  tip.addEventListener('input', event => sim.setLive(Number(event.target.dataset.control), Number(event.target.value)))
  const pressedControl = event => event.target.closest('[data-kind="momentary"]')
  tip.addEventListener('pointerdown', event => {
    const button = pressedControl(event)
    if (!button) return
    button.setPointerCapture(event.pointerId)
    holdControl({ index: Number(button.dataset.control) })
  })
  for (const name of ['pointerup', 'pointercancel', 'focusout']) tip.addEventListener(name, letGoControl)
  tip.addEventListener('keydown', event => {
    const button = pressedControl(event)
    event.stopPropagation()
    if (button && !event.repeat && (event.key === ' ' || event.key === 'Enter')) holdControl({ index: Number(button.dataset.control) })
  })
  tip.addEventListener('keyup', letGoControl)
  findEl.addEventListener('input', filterRows)
  panel.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.key !== 'Escape') return
    toggleList()
    canvas.focus()
  })
  panel.addEventListener('click', event => {
    const every = event.target.closest('[data-every]')
    if (every) return setVisible([...rowsEl.children].filter(row => !row.hidden).map(row => boxOf(+row.dataset.part)), every.dataset.every === 'show')
    const row = event.target.closest('[data-part]')
    if (!row) return
    const box = boxOf(+row.dataset.part)
    const isHidden = hidden.has(partKey(box.part))
    if (event.target.closest('[data-eye]')) return setVisible([box], isHidden)
    if (isHidden || !state.showParts) setVisible([box], true)
    choose(-1, box.index === state.picked ? -1 : box.index)
  })
  rowsEl.addEventListener('pointerover', event => {
    const index = +(event.target.closest('[data-part]')?.dataset.part ?? -1)
    choose(state.showParts && scene.shown.some(box => box.index === index) ? index : -1)
  })
  rowsEl.addEventListener('pointerleave', () => choose(-1))

  host.querySelector('.cv-bar').addEventListener('click', event => {
    const button = event.target.closest('[data-cam], [data-tool], [data-mask]')
    if (!button) return
    if (button.dataset.cam) return showPreset(button.dataset.cam)
    if (button.dataset.tool) return tools[button.dataset.tool]()
    state.maskKey = button.dataset.mask
    localStorage.setItem('pcb-3d-mask', state.maskKey)
    for (const dotEl of host.querySelectorAll('[data-mask]')) {
      dotEl.classList.toggle('on', dotEl === button)
      dotEl.setAttribute('aria-pressed', dotEl === button)
    }
    if (!state.design) return
    paintFaces(false)
    schedule()
  })

  canvas.addEventListener('webglcontextlost', event => event.preventDefault())
  canvas.addEventListener('webglcontextrestored', () => {
    renderer = createRenderer(gl)
    if (!state.design) return
    rebuild()
    if (live) uploadLive()
    sim?.repaint()
    schedule()
  })

  const uploadLive = () => {
    renderer.setLive('live', live.copper.data)
    if (live.maps) for (const [side, colors] of Object.entries(live.maps.sides)) renderer.setFaceMap(side, colors, live.maps.cols)
    renderer.setLive('plane', live.plane)
  }
  const sim = runs && renderer ? createBoardSim({
    bar: host.querySelector('.cv-boardsim'),
    stage,
    button: tool('simulate'),
    source: runs,
    view: {
      design: () => state.design,
      boxes: () => scene.boxes,
      frame: () => scene.frame,
      toBoard: ([x, y]) => [x - scene.frame.x - scene.frame.w / 2, scene.frame.y + scene.frame.h / 2 - y],
      setTints: colors => renderer.setTints(colors),
      setLive(next) {
        live = next
        if (live && !gl.isContextLost()) uploadLive()
        schedule()
      },
      refresh() {
        showLive()
        schedule()
      },
      refreshControls: showTip,
      placeOf(ref) {
        const part = state.design?.parts.find(item => item.ref === ref)
        return part && [part.x, part.y]
      },
      lookAt([x, y]) {
        setSpin(false)
        setPreset(null)
        const { frame } = scene
        goTo({ target: [x - frame.x - frame.w / 2, frame.y + frame.h / 2 - y, BOARD_THICKNESS / 2], distance: Math.max(20, Math.min(pose.distance, scene.radius * 1.4)) })
      }
    }
  }) : null
  if (runs && !sim) tool('simulate').disabled = true

  const resize = () => {
    const density = Math.min(2, devicePixelRatio || 1)
    const [w, h] = [Math.max(1, Math.round(stage.clientWidth * density)), Math.max(1, Math.round(stage.clientHeight * density))]
    if (canvas.width === w && canvas.height === h) return
    canvas.width = w
    canvas.height = h
    if (state.preset && scene.frame) fit(PRESETS[state.preset], true)
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(stage)

  const readAccent = () => {
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    probe.fillStyle = getComputedStyle(host).getPropertyValue('--accent').trim() || '#4b8ff0'
    probe.fillRect(0, 0, 1, 1)
    accent = [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => value / 255)
  }

  return {
    update(design) {
      const first = !state.design
      const pickedId = boxOf(state.picked)?.part.id
      state.design = design
      readAccent()
      resize()
      rebuild()
      state.hover = -1
      state.picked = scene.boxes.find(box => pickedId && box.part.id === pickedId)?.index ?? -1
      showTip()
      if (state.preset) fit(PRESETS[state.preset], first)
      schedule()
      if (!first) sim?.changed()
      loadModels(modelNames(design)).then(loaded => {
        if (!loaded || state.design !== design) return
        rebuildParts()
        sim?.repaint()
        if (state.preset) fit(PRESETS[state.preset], true)
        schedule()
      })
    },
    follow: run => sim?.follow(run),
    closeSim: () => sim?.close(),
    destroy() {
      sim?.destroy()
      if (frameId) cancelAnimationFrame(frameId)
      frameId = -1
      observer.disconnect()
      state.design = null
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
