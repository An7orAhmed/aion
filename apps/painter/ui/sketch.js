import { addApp } from '../../shell/ui/appcenter.js'
import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, closeLayer, debounce, drawer, esc, saveAs, toast } from '../../shell/ui/core.js'
import { createKeep } from '../../shell/ui/keep.js'
import { on, state } from '../../shell/ui/shared.js'
import { printPage } from '../../shell/ui/print.js'
import { attachTargetFor, latestAttachTarget } from '../../ai-agents/ui/attach.js'
import { POPOUT, closeFloatingWindow, focusWindow, isWindowOpen } from '../../shell/ui/dockwin.js'
import { openPopMenu, pageMenu } from '../../shell/ui/popmenu.js'
import { SYMBOL_GROUPS, symbolPath } from './symbols.js'
import {
  BOXES, FONT, LINES, LINE_HEIGHT, PAPERS, STROKES, boundsOf, boxFrom, cleanSketch, hits, isLine, moveShape, newId,
  readSketch, scaleShape, shapeSvg, sketchSvg, unionBounds
} from './model.js'

const DRAFT_KEY = 'hub.sketch'
const DEFAULT_NAME = 'sketch'
const PREFS_KEY = 'hub.sketch.prefs'
const GRID = 20
const MIN_ZOOM = 0.1
const MAX_ZOOM = 8
const MAX_HISTORY = 100
const MAX_PNG = 4096
const MAX_IMAGE = 2000
const SYMBOL_SIZE = 72
const HANDLE = 9
const COLORS = ['#111111', '#ffffff', '#e5484d', '#f08c00', '#f5c518', '#2f9e44', '#1c7ed6', '#7048e8', '#d6336c']
const FILL_CYCLE = { none: 'soft', soft: 'solid', solid: 'none' }
const PAPER_CYCLE = { white: 'dark', dark: 'none', none: 'white' }
const WIDTH_SCALE = { brush: 2.4, marker: 5 }
const TOOLS = [
  ['select', 'pointer', 'Select', 'v'], ['hand', 'hand', 'Move canvas', 'm'], null,
  ['pencil', 'pencil', 'Pencil', 'p'], ['brush', 'brush', 'Brush', 'b'], ['marker', 'highlighter', 'Highlighter', 'h'], ['eraser', 'eraser', 'Eraser', 'e'], null,
  ['line', 'lineTool', 'Line', 'l'], ['arrow', 'arrowTool', 'Arrow', 'a'], ['rect', 'square', 'Rectangle', 'r'], ['ellipse', 'circle', 'Circle', 'o'],
  ['triangle', 'triangle', 'Triangle', 'g'], ['diamond', 'diamond', 'Diamond', 'd'], null,
  ['text', 'textNote', 'Text', 't'], ['symbol', 'shapes', 'Symbols', 's']
]
const TOOL_KEYS = Object.fromEntries(TOOLS.filter(Boolean).map(([id, , , key]) => [key, id]))
const DEFAULT_PREFS = { color: '#111111', width: 3, fill: 'none', grid: true, snap: false, format: 'png' }

const readStore = key => {
  try {
    return JSON.parse(localStorage.getItem(key))
  } catch {
    return null
  }
}

const writeStore = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {}
}

const readDataUrl = blob => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(new Error('Could not read image'))
  reader.readAsDataURL(blob)
})

function dataUrlBlob(url) {
  const [head, data] = url.split(',')
  return new Blob([Uint8Array.from(atob(data), char => char.charCodeAt(0))], { type: head.slice(5).split(';')[0] })
}

const svgUrl = markup => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`

async function decodeImage(src) {
  const image = new Image()
  image.src = src
  try {
    await image.decode()
  } catch {
    throw new Error('Cannot open this image')
  }
  return image
}

function drawToCanvas(image, width, height) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

async function loadPicture(source) {
  let blob = source
  if (typeof source === 'string' && source.startsWith('data:')) blob = dataUrlBlob(source)
  else if (typeof source === 'string') {
    const response = await fetch(source)
    if (!response.ok) throw new Error('Cannot open this image')
    blob = await response.blob()
  }
  const isSvg = blob.type.startsWith('image/svg')
  const sketch = isSvg && readSketch(await blob.text())
  if (sketch) return sketch
  const url = await readDataUrl(blob)
  const image = await decodeImage(url)
  const width = image.naturalWidth || 400
  const height = image.naturalHeight || 300
  const shrink = Math.min(1, MAX_IMAGE / Math.max(width, height))
  const href = isSvg || shrink === 1 ? url : drawToCanvas(image, width * shrink, height * shrink).toDataURL(blob.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9)
  return { shapes: [{ id: newId(), type: 'image', x: 0, y: 0, w: width * shrink, h: height * shrink, href }] }
}

const textContext = document.createElement('canvas').getContext('2d')

function measureText(text, size) {
  textContext.font = `${size}px ${FONT}`
  const lines = text.split('\n')
  return { w: Math.max(...lines.map(line => textContext.measureText(line).width), size / 2), h: lines.length * size * LINE_HEIGHT }
}

const railHtml = () => TOOLS.map(tool => tool
  ? `<button type="button" class="sk-btn" data-tool="${tool[0]}" title="${tool[2]} (${tool[3].toUpperCase()})" aria-label="${tool[2]}">${icon(tool[1])}</button>`
  : '<i class="sk-sep"></i>').join('')

const symbolsHtml = () => SYMBOL_GROUPS.map(({ label, names }) => `<div class="sk-group"><span>${label}</span><div>${names.map(name =>
  `<button type="button" class="sk-btn" data-symbol="${name}" title="${name}" aria-label="${name}"><svg class="i" viewBox="0 0 24 24" aria-hidden="true">${symbolPath(name)}</svg></button>`).join('')}</div></div>`).join('')

const button = (action, glyph, label, extra = '') => `<button type="button" class="sk-btn" data-do="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(glyph)}</button>`

const bodyHtml = (prefs, folder) => `
  <div class="sk-top">
    <div class="sk-colors">${COLORS.map(color => `<button type="button" class="sk-color" data-color="${color}" style="--c:${color}" title="${color}" aria-label="Color ${color}"></button>`).join('')}
      <label class="sk-color sk-custom" title="Any color"><input type="color" value="${prefs.color}" aria-label="Any color" data-nodraft></label></div>
    <i class="sk-sep"></i>
    <label class="sk-width" title="Thickness"><span class="sk-dot"></span><input type="range" min="1" max="24" value="${prefs.width}" aria-label="Thickness" data-nodraft></label>
    <button type="button" class="sk-btn" data-do="fill" title="Fill" aria-label="Fill"><span class="sk-fill"></span></button>
    <i class="sk-sep"></i>
    ${button('grid', 'grid', 'Grid')}${button('snap', 'magnet', 'Snap to grid')}
    <button type="button" class="sk-btn" data-do="paper" title="Paper" aria-label="Paper"><span class="sk-paper"></span></button>
    <span class="sk-space"></span>
    ${button('undo', 'undo', 'Undo')}${button('redo', 'redo', 'Redo')}${button('clear', 'trash', 'Clear')}
  </div>
  <div class="sk-mid">
    <div class="sk-rail" role="toolbar" aria-label="Tools">${railHtml()}</div>
    <div class="sk-stage" tabindex="0" aria-label="Canvas">
      <svg class="sk-svg"><g class="sk-world"><g class="sk-shapes"></g><g class="sk-draft"></g></g><g class="sk-select"></g></svg>
      <div class="sk-symbols" hidden>${symbolsHtml()}</div>
      <div class="sk-zoom">${button('zoomOut', 'minus', 'Zoom out')}<button type="button" class="sk-btn sk-pct" data-do="zoomReset" title="100%">100%</button>${button('zoomIn', 'plus', 'Zoom in')}${button('fit', 'target', 'Fit')}</div>
    </div>
  </div>
  <div class="sk-foot">
    <input class="input sk-name" value="${DEFAULT_NAME}" aria-label="File name" spellcheck="false" autocomplete="off" data-nodraft>
    <div class="sk-format" role="group" aria-label="Format"><button type="button" data-format="png">PNG</button><button type="button" data-format="svg">SVG</button></div>
    <span class="sk-space"></span>
    <button type="button" class="btn sm icon" data-do="copy" title="Copy image" aria-label="Copy image">${icon('copy')}</button>
    <button type="button" class="btn sm icon" data-do="download" title="Save as" aria-label="Save as">${icon('download')}</button>
    <button type="button" class="btn sm icon" data-do="print" title="Print" aria-label="Print">${icon('printer')}</button>
    <button type="button" class="btn sm" data-do="save" title="${esc(folder ? `${folder.project}/${folder.dir}` : '')}" ${folder ? '' : 'hidden'}>${icon('save')}Save</button>
    <button type="button" class="btn sm primary" data-do="attach">${icon('clip')}Attach</button>
  </div>`

function createSketch(el, { onDone, target, folder }) {
  const stage = $('.sk-stage', el)
  const svg = $('.sk-svg', el)
  const layers = { world: $('.sk-world', el), shapes: $('.sk-shapes', el), draft: $('.sk-draft', el), select: $('.sk-select', el) }
  const prefs = { ...DEFAULT_PREFS, ...readStore(PREFS_KEY) }
  const keep = createKeep(DRAFT_KEY)
  const kept = keep.read()
  const saved = cleanSketch(kept) || { paper: 'white', shapes: [] }
  const nameInput = $('.sk-name', el)
  const camera = { x: 0, y: 0, zoom: 1 }
  const nodes = new Map()
  let { paper, shapes } = saved
  let past = []
  let future = []
  let selected = new Set()
  let tool = 'pencil'
  let symbol = 'resistor'
  let gesture = null
  let spaceHeld = false
  let editor = null
  let frame = 0
  let isChanged = false
  let hasWarned = false

  const savePrefs = () => writeStore(PREFS_KEY, prefs)
  const saveNow = () => {
    if (!isChanged) return
    isChanged = false
    keep.write({ paper, shapes, name: nameInput.value }).catch(() => {
      isChanged = true
      if (!hasWarned) toast('The browser cannot keep this sketch, save it as a file', 'bad')
      hasWarned = true
    })
  }
  const saveSoon = debounce(saveNow, 400)
  const saveDraft = () => {
    isChanged = true
    saveSoon()
  }
  const picked = () => shapes.filter(shape => selected.has(shape.id))
  const toWorld = event => {
    const box = stage.getBoundingClientRect()
    return { x: (event.clientX - box.left - camera.x) / camera.zoom, y: (event.clientY - box.top - camera.y) / camera.zoom }
  }
  const toScreen = ({ x, y }) => ({ x: x * camera.zoom + camera.x, y: y * camera.zoom + camera.y })
  const snap = point => prefs.snap ? { x: Math.round(point.x / GRID) * GRID, y: Math.round(point.y / GRID) * GRID } : point

  function paintShapes() {
    const live = new Set()
    shapes.forEach((shape, i) => {
      live.add(shape.id)
      let entry = nodes.get(shape.id)
      if (entry?.shape !== shape) {
        const node = svg.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g')
        node.innerHTML = shapeSvg(shape)
        entry?.node.replaceWith(node)
        entry = { shape, node }
        nodes.set(shape.id, entry)
      }
      if (layers.shapes.children[i] !== entry.node) layers.shapes.insertBefore(entry.node, layers.shapes.children[i] || null)
      entry.node.classList.toggle('gone', Boolean(gesture?.erased?.has(shape.id)))
    })
    for (const [id, { node }] of nodes) {
      if (live.has(id)) continue
      node.remove()
      nodes.delete(id)
    }
  }

  function paintSelection() {
    const box = unionBounds(picked())
    const marquee = gesture?.type === 'marquee' ? gesture.box : null
    const outline = (area, cls) => {
      const { x, y } = toScreen(area)
      return `<rect class="${cls}" x="${x}" y="${y}" width="${area.w * camera.zoom}" height="${area.h * camera.zoom}"/>`
    }
    layers.select.innerHTML = (box ? outline(box, 'sk-box') + handles().map(({ x, y }) => `<circle class="sk-handle" cx="${x}" cy="${y}" r="5"/>`).join('') : '') + (marquee ? outline(marquee, 'sk-marquee') : '')
  }

  function paintView() {
    layers.world.setAttribute('transform', `translate(${camera.x} ${camera.y}) scale(${camera.zoom})`)
    let step = GRID * camera.zoom
    while (step < 12) step *= 5
    stage.style.setProperty('--grid', `${step}px`)
    stage.style.setProperty('--gx', `${camera.x}px`)
    stage.style.setProperty('--gy', `${camera.y}px`)
    $('.sk-pct', el).textContent = `${Math.round(camera.zoom * 100)}%`
    paintSelection()
  }

  function paintTools() {
    $$('[data-tool]', el).forEach(node => {
      node.classList.toggle('on', node.dataset.tool === tool)
      node.setAttribute('aria-pressed', String(node.dataset.tool === tool))
    })
    $$('[data-symbol]', el).forEach(node => node.classList.toggle('on', node.dataset.symbol === symbol))
    $$('[data-color]', el).forEach(node => node.classList.toggle('on', node.dataset.color === prefs.color))
    $$('[data-format]', el).forEach(node => node.classList.toggle('on', node.dataset.format === prefs.format))
    const custom = $('.sk-custom', el)
    custom.classList.toggle('on', !COLORS.includes(prefs.color))
    custom.style.setProperty('--c', prefs.color)
    $('.sk-dot', el).style.cssText = `width:${Math.min(20, prefs.width + 2)}px;height:${Math.min(20, prefs.width + 2)}px;background:${prefs.color}`
    $('.sk-fill', el).className = `sk-fill ${prefs.fill}`
    $('.sk-paper', el).className = `sk-paper ${paper}`
    for (const name of ['grid', 'snap']) $(`[data-do="${name}"]`, el).classList.toggle('on', prefs[name])
    $('[data-do="undo"]', el).disabled = !past.length
    $('[data-do="redo"]', el).disabled = !future.length
    for (const name of ['clear', 'copy', 'download', 'save', 'attach']) $(`[data-do="${name}"]`, el).disabled = !shapes.length
    stage.dataset.mode = spaceHeld ? 'hand' : tool
    stage.dataset.paper = paper
    stage.classList.toggle('grid', prefs.grid)
  }

  function paint() {
    frame = 0
    paintShapes()
    paintView()
  }

  const schedulePaint = () => { frame ||= requestAnimationFrame(paint) }

  function refresh() {
    paint()
    paintTools()
  }

  function commit(next, keep = selected) {
    past = [...past, shapes].slice(-MAX_HISTORY)
    future = []
    shapes = next
    selected = new Set([...keep].filter(id => next.some(shape => shape.id === id)))
    refresh()
    saveDraft()
  }

  function travel(from, to) {
    if (!from.length) return
    to.push(shapes)
    shapes = from.pop()
    selected = new Set([...selected].filter(id => shapes.some(shape => shape.id === id)))
    refresh()
    saveDraft()
  }

  const changePicked = change => selected.size && commit(shapes.map(shape => selected.has(shape.id) ? change(shape) : shape))
  const removePicked = () => selected.size && commit(shapes.filter(shape => !selected.has(shape.id)), [])

  function duplicate() {
    if (!selected.size) return
    const copies = picked().map(shape => ({ ...moveShape(shape, GRID, GRID), id: newId() }))
    commit([...shapes, ...copies], copies.map(copy => copy.id))
  }

  const restack = toFront => {
    const rest = shapes.filter(shape => !selected.has(shape.id))
    commit(toFront ? [...rest, ...picked()] : [...picked(), ...rest])
  }

  function setTool(next) {
    finishText()
    tool = next
    $('.sk-symbols', el).hidden = next !== 'symbol'
    if (next !== 'select') selected.clear()
    paintSelection()
    paintTools()
  }

  function zoomTo(zoom, center) {
    const box = stage.getBoundingClientRect()
    const point = center || { x: box.width / 2, y: box.height / 2 }
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom))
    camera.x = point.x - (point.x - camera.x) * next / camera.zoom
    camera.y = point.y - (point.y - camera.y) * next / camera.zoom
    camera.zoom = next
    finishText()
    schedulePaint()
  }

  function fit() {
    const area = unionBounds(shapes, true)
    const { width, height } = stage.getBoundingClientRect()
    if (!area || !width) return
    camera.zoom = Math.max(MIN_ZOOM, Math.min(1.5, (width - 80) / (area.w || 1), (height - 80) / (area.h || 1)))
    camera.x = width / 2 - (area.x + area.w / 2) * camera.zoom
    camera.y = height / 2 - (area.y + area.h / 2) * camera.zoom
    schedulePaint()
  }

  const inkWidth = type => prefs.width * (WIDTH_SCALE[type] || 1)

  function handles() {
    const list = picked()
    if (!list.length) return []
    if (list.length === 1 && isLine(list[0])) {
      const [line] = list
      return [{ ...toScreen({ x: line.x1, y: line.y1 }), end: 1 }, { ...toScreen({ x: line.x2, y: line.y2 }), end: 2 }]
    }
    const box = unionBounds(list)
    return [[0, 0], [1, 0], [1, 1], [0, 1]].map(([right, bottom]) => ({ ...toScreen({ x: box.x + box.w * right, y: box.y + box.h * bottom }), right, bottom }))
  }

  const handleAt = event => {
    const box = stage.getBoundingClientRect()
    return handles().find(({ x, y }) => Math.hypot(event.clientX - box.left - x, event.clientY - box.top - y) <= HANDLE)
  }

  const shapeAt = point => shapes.findLast(shape => hits(shape, point, 6 / camera.zoom))

  function resizeTo(point, free) {
    const { handle, box, origin } = gesture
    if (handle.end) return origin.map(line => ({ ...line, [`x${handle.end}`]: point.x, [`y${handle.end}`]: point.y }))
    const anchor = { x: handle.right ? box.x : box.x + box.w, y: handle.bottom ? box.y : box.y + box.h }
    const size = {
      w: Math.max(4, handle.right ? point.x - anchor.x : anchor.x - point.x),
      h: Math.max(4, handle.bottom ? point.y - anchor.y : anchor.y - point.y)
    }
    if (!free) {
      const scale = Math.max(box.w ? size.w / box.w : 0, box.h ? size.h / box.h : 0)
      size.w = box.w * scale
      size.h = box.h * scale
    }
    const next = { ...size, x: handle.right ? anchor.x : anchor.x - size.w, y: handle.bottom ? anchor.y : anchor.y - size.h }
    return origin.map(shape => scaleShape(shape, box, next))
  }

  function replacePicked(list) {
    const byId = new Map(list.map(shape => [shape.id, shape]))
    shapes = gesture.before.map(shape => byId.get(shape.id) || shape)
  }

  function startSelect(event, point) {
    const handle = handleAt(event)
    if (handle) {
      gesture = { type: 'resize', handle, box: unionBounds(picked()), origin: picked(), before: shapes }
      return
    }
    const hit = shapeAt(point)
    if (!hit) {
      const base = event.shiftKey ? new Set(selected) : new Set()
      selected = base
      gesture = { type: 'marquee', start: point, base, box: { ...point, w: 0, h: 0 } }
      return
    }
    if (event.shiftKey) selected.has(hit.id) ? selected.delete(hit.id) : selected.add(hit.id)
    else if (!selected.has(hit.id)) selected = new Set([hit.id])
    gesture = { type: 'move', start: point, origin: picked(), before: shapes, corner: unionBounds(picked()) }
  }

  function startDraw(event, point) {
    const base = { id: newId(), type: tool, color: prefs.color, width: inkWidth(tool) }
    if (STROKES.includes(tool)) {
      gesture = { type: 'stroke', last: { x: event.clientX, y: event.clientY }, pressure: 0.8, shape: { ...base, points: [[point.x, point.y, 0.8]] } }
      return
    }
    const start = snap(point)
    const shape = LINES.includes(tool)
      ? { ...base, x1: start.x, y1: start.y, x2: start.x, y2: start.y }
      : { ...base, ...start, w: 0, h: 0, ...(tool === 'symbol' ? { name: symbol } : { fill: prefs.fill }) }
    gesture = { type: 'shape', start, shape }
  }

  function erase(point) {
    const hit = shapes.filter(shape => !gesture.erased.has(shape.id) && hits(shape, point, 8 / camera.zoom))
    hit.forEach(shape => gesture.erased.add(shape.id))
  }

  function extendStroke(event) {
    const { shape } = gesture
    const samples = event.getCoalescedEvents?.() || []
    for (const sample of samples.length ? samples : [event]) {
      const distance = Math.hypot(sample.clientX - gesture.last.x, sample.clientY - gesture.last.y)
      if (distance < 1.5) continue
      const wanted = sample.pointerType === 'pen' && sample.pressure ? 0.25 + sample.pressure * 1.2 : Math.max(0.35, 1.15 - distance / 40)
      gesture.pressure += (wanted - gesture.pressure) * 0.3
      gesture.last = { x: sample.clientX, y: sample.clientY }
      const point = toWorld(sample)
      if (event.shiftKey && shape.type !== 'brush') shape.points.length = 1
      shape.points.push([point.x, point.y, gesture.pressure])
    }
  }

  function stretchShape(point, constrain) {
    const { start, shape } = gesture
    const end = snap(point)
    if (isLine(shape)) {
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      const straight = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4)
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      gesture.shape = { ...shape, x2: constrain ? start.x + Math.cos(straight) * length : end.x, y2: constrain ? start.y + Math.sin(straight) * length : end.y }
      return
    }
    if (constrain || shape.type === 'symbol') {
      const side = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y))
      end.x = start.x + (end.x < start.x ? -side : side)
      end.y = start.y + (end.y < start.y ? -side : side)
    }
    gesture.shape = { ...shape, ...boxFrom(start, end) }
  }

  function onPointerDown(event) {
    if (event.target.closest('.sk-symbols, .sk-zoom, .sk-text')) return
    event.preventDefault()
    stage.focus({ preventScroll: true })
    if (editor) return finishText()
    if (event.button > 1 || gesture) return
    stage.setPointerCapture(event.pointerId)
    const point = toWorld(event)
    $('.sk-symbols', el).hidden = true
    if (event.button === 1 || spaceHeld || tool === 'hand') gesture = { type: 'pan', x: event.clientX - camera.x, y: event.clientY - camera.y }
    else if (tool === 'select') startSelect(event, point)
    else if (tool === 'eraser') {
      gesture = { type: 'erase', erased: new Set() }
      erase(point)
    } else if (tool === 'text') gesture = { type: 'text', start: point }
    else startDraw(event, point)
    gesture.pointer = event.pointerId
    paintDraft()
  }

  function paintDraft() {
    layers.draft.innerHTML = gesture?.shape ? shapeSvg(gesture.shape) : ''
    if (gesture?.type !== 'stroke' && gesture?.type !== 'shape') schedulePaint()
  }

  function onPointerMove(event) {
    if (!gesture || gesture.pointer !== event.pointerId) return
    const point = toWorld(event)
    const { type } = gesture
    if (type === 'pan') Object.assign(camera, { x: event.clientX - gesture.x, y: event.clientY - gesture.y })
    else if (type === 'erase') erase(point)
    else if (type === 'stroke') extendStroke(event)
    else if (type === 'shape') stretchShape(point, event.shiftKey)
    else if (type === 'marquee') {
      gesture.box = boxFrom(gesture.start, point)
      const area = gesture.box
      const inside = shapes.filter(shape => {
        const box = boundsOf(shape)
        return box.x >= area.x && box.y >= area.y && box.x + box.w <= area.x + area.w && box.y + box.h <= area.y + area.h
      })
      selected = new Set([...gesture.base, ...inside.map(shape => shape.id)])
    } else if (type === 'move' && gesture.corner) {
      if (!gesture.moved && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) * camera.zoom < 3) return
      gesture.moved = true
      const corner = snap({ x: gesture.corner.x + point.x - gesture.start.x, y: gesture.corner.y + point.y - gesture.start.y })
      replacePicked(gesture.origin.map(shape => moveShape(shape, corner.x - gesture.corner.x, corner.y - gesture.corner.y)))
    } else if (type === 'resize') {
      gesture.moved = true
      const keepsRatio = gesture.origin.some(shape => ['text', 'symbol', 'image'].includes(shape.type))
      replacePicked(resizeTo(snap(point), keepsRatio === event.shiftKey))
    }
    paintDraft()
  }

  function onPointerUp(event) {
    if (!gesture || gesture.pointer !== event.pointerId) return
    const done = gesture
    gesture = null
    layers.draft.innerHTML = ''
    if (event.type === 'pointercancel' && done.before) shapes = done.before
    else if (done.type === 'erase' && done.erased.size) return commit(shapes.filter(shape => !done.erased.has(shape.id)))
    else if (done.type === 'text') return editText(done.start)
    else if (done.type === 'stroke') return commit([...shapes, done.shape])
    else if (done.type === 'shape') return addDrawn(done)
    else if (done.moved) {
      const changed = shapes
      shapes = done.before
      return commit(changed)
    }
    paint()
  }

  function addDrawn({ shape, start }) {
    const box = boundsOf(shape)
    const tiny = Math.max(box.w, box.h) * camera.zoom < 4
    if (tiny && shape.type !== 'symbol') return
    const half = SYMBOL_SIZE / 2
    commit([...shapes, tiny ? { ...shape, x: start.x - half, y: start.y - half, w: SYMBOL_SIZE, h: SYMBOL_SIZE } : shape])
  }

  function editText(point, shape = null) {
    finishText()
    const size = shape?.size || 12 + prefs.width * 3
    const at = toScreen(shape || { x: point.x, y: point.y - size * 0.6 })
    const area = Object.assign(stage.ownerDocument.createElement('textarea'), { className: 'sk-text', value: shape?.text || '', rows: 1, spellcheck: false })
    area.dataset.nodraft = ''
    area.style.cssText = `left:${at.x}px;top:${at.y}px;font-size:${size * camera.zoom}px;color:${shape?.color || prefs.color}`
    const grow = () => {
      const { w, h } = measureText(area.value, size)
      area.style.width = `${(w + size) * camera.zoom}px`
      area.style.height = `${h * camera.zoom + 4}px`
    }
    editor = { area, shape, size, at: shape || { x: point.x, y: point.y - size * 0.6 } }
    area.addEventListener('input', grow)
    area.addEventListener('blur', finishText)
    stage.append(area)
    grow()
    area.focus()
    if (shape) nodes.get(shape.id)?.node.classList.add('gone')
  }

  function finishText() {
    if (!editor) return
    const { area, shape, size, at } = editor
    editor = null
    const text = area.value.trimEnd()
    area.remove()
    if (text === (shape?.text || '')) return paint()
    const rest = shapes.filter(other => other.id !== shape?.id)
    if (!text) return commit(rest)
    const next = { id: newId(), type: 'text', color: prefs.color, width: 1, ...shape, x: at.x, y: at.y, size, text, ...measureText(text, size) }
    commit(shape ? shapes.map(other => other.id === shape.id ? next : other) : [...rest, next])
  }

  async function addPicture(source) {
    const [picture] = await Promise.all([loadPicture(source), restored])
    const isEmpty = !shapes.length
    if (isEmpty && picture.paper) paper = picture.paper
    const box = unionBounds(picture.shapes)
    if (!box) return
    const view = stage.getBoundingClientRect()
    const center = isEmpty ? { x: box.x + box.w / 2, y: box.y + box.h / 2 } : { x: (view.width / 2 - camera.x) / camera.zoom, y: (view.height / 2 - camera.y) / camera.zoom }
    const placed = picture.shapes.map(shape => moveShape(shape, center.x - box.x - box.w / 2, center.y - box.y - box.h / 2))
    commit([...shapes, ...placed], isEmpty ? [] : placed.map(shape => shape.id))
    if (!isEmpty) setTool('select')
    fit()
  }

  const openPicture = source => addPicture(source).catch(error => toast(error.message, 'bad'))

  async function exportBlob(format = prefs.format) {
    finishText()
    const { svg: markup, width, height } = sketchSvg(shapes, { paper, editable: format === 'svg' })
    if (format === 'svg') return new Blob([markup], { type: 'image/svg+xml' })
    const image = await decodeImage(svgUrl(markup))
    const scale = Math.min(2, MAX_PNG / Math.max(width, height))
    const blob = await new Promise(resolve => drawToCanvas(image, width * scale, height * scale).toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('Could not make the PNG')
    return blob
  }

  const fileName = () => `${nameInput.value.trim().replace(/[\\/:*?"<>|]+/g, '-').replace(/\.(png|svg)$/i, '') || DEFAULT_NAME}.${prefs.format}`

  function finish() {
    saveNow()
    onDone()
  }

  const actions = {
    undo: () => travel(past, future),
    redo: () => travel(future, past),
    clear: () => {
      nameInput.value = DEFAULT_NAME
      commit([], [])
      saveNow()
    },
    grid: () => { prefs.grid = !prefs.grid },
    snap: () => { prefs.snap = !prefs.snap },
    fill: () => {
      prefs.fill = FILL_CYCLE[prefs.fill] || 'none'
      if (picked().some(shape => BOXES.includes(shape.type))) changePicked(shape => BOXES.includes(shape.type) ? { ...shape, fill: prefs.fill } : shape)
    },
    paper: () => {
      const before = paper
      paper = PAPER_CYCLE[paper]
      if (paper === 'dark' && prefs.color === '#111111') prefs.color = '#ffffff'
      if (before === 'dark' && prefs.color === '#ffffff') prefs.color = '#111111'
      saveDraft()
    },
    zoomIn: () => zoomTo(camera.zoom * 1.25),
    zoomOut: () => zoomTo(camera.zoom / 1.25),
    zoomReset: () => zoomTo(1),
    fit,
    copy: async () => {
      const view = el.ownerDocument.defaultView
      await view.navigator.clipboard.write([new view.ClipboardItem({ 'image/png': exportBlob('png') })])
      toast('Copied')
    },
    download: async () => saveAs(await exportBlob(), fileName(), folder ? [folder.project, folder.dir].filter(Boolean).join('/') : state.ui.lastProject),
    print: () => {
      finishText()
      if (!shapes.length) throw new Error('Nothing to print')
      const { svg: markup } = sketchSvg(shapes, { paper, editable: false })
      return printPage(`<img class="sk-print" src="${svgUrl(markup)}" alt="">`, fileName().replace(/\.[^.]+$/, ''))
    },
    save: async () => {
      const query = new URLSearchParams({ project: folder.project, path: folder.dir, name: fileName() })
      const response = await fetch(`/api/media/upload?${query}`, { method: 'POST', headers: { 'x-aion': '1' }, body: await exportBlob() })
      const out = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(out.error || 'Save failed')
      toast(`Saved ${out.name}`)
      folder.reload?.()
    },
    attach: async () => {
      const file = new File([await exportBlob()], fileName(), { type: prefs.format === 'svg' ? 'image/svg+xml' : 'image/png' })
      const chat = target?.isLive() ? target : latestAttachTarget()
      if (chat) {
        chat.add([file])
        chat.field.focus()
        toast('Attached')
        return finish()
      }
      const { openNewRun } = await import('../../ai-agents/ui/runs.js')
      await openNewRun({ project: folder?.project })
      const fresh = latestAttachTarget()
      if (!fresh) throw new Error('Could not open a new chat')
      fresh.add([file])
      finish()
    }
  }

  async function act(name, node) {
    if (node) node.disabled = true
    try {
      await actions[name]()
    } catch (error) {
      toast(error.message, 'bad')
    } finally {
      if (node) node.disabled = false
    }
    if (!el.isConnected) return
    savePrefs()
    paintTools()
  }

  function setColor(color) {
    prefs.color = color
    savePrefs()
    changePicked(shape => ({ ...shape, color }))
    paintTools()
  }

  el.addEventListener('click', event => {
    const node = event.target.closest('[data-tool], [data-symbol], [data-color], [data-format], [data-do]')
    if (!node || node.disabled) return
    const { tool: nextTool, symbol: nextSymbol, color, format, do: action } = node.dataset
    if (nextTool) setTool(nextTool)
    if (nextSymbol) {
      symbol = nextSymbol
      $('.sk-symbols', el).hidden = true
      paintTools()
    }
    if (color) setColor(color)
    if (format) {
      prefs.format = format
      savePrefs()
      paintTools()
    }
    if (el.isConnected) stage.focus({ preventScroll: true })
    if (action) act(action, node)
  })

  const colorInput = $('.sk-custom input', el)
  colorInput.addEventListener('input', () => {
    prefs.color = colorInput.value
    paintTools()
  })
  colorInput.addEventListener('change', () => setColor(colorInput.value))
  const widthInput = $('.sk-width input', el)
  widthInput.addEventListener('input', () => {
    prefs.width = Number(widthInput.value)
    paintTools()
  })
  widthInput.addEventListener('change', () => {
    savePrefs()
    changePicked(shape => ['text', 'image'].includes(shape.type) ? shape : { ...shape, width: inkWidth(shape.type) })
  })

  stage.addEventListener('pointerdown', onPointerDown)
  stage.addEventListener('pointermove', onPointerMove)
  stage.addEventListener('pointerup', onPointerUp)
  stage.addEventListener('pointercancel', onPointerUp)
  stage.addEventListener('dblclick', event => {
    const shape = tool === 'select' && shapeAt(toWorld(event))
    if (shape?.type === 'text') editText(null, shape)
  })
  stage.addEventListener('wheel', event => {
    if (event.target.closest('.sk-symbols')) return
    event.preventDefault()
    const box = stage.getBoundingClientRect()
    if (event.ctrlKey || event.metaKey) return zoomTo(camera.zoom * Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) / 120), { x: event.clientX - box.left, y: event.clientY - box.top })
    camera.x -= event.shiftKey ? event.deltaY || event.deltaX : event.deltaX
    camera.y -= event.shiftKey ? 0 : event.deltaY
    finishText()
    schedulePaint()
  }, { passive: false })

  stage.addEventListener('contextmenu', event => {
    if (event.target.closest('.sk-text')) return
    event.preventDefault()
    const hit = shapeAt(toWorld(event))
    if (hit && !selected.has(hit.id)) {
      setTool('select')
      selected = new Set([hit.id])
      paintSelection()
    }
    openPopMenu(event, hit ? [
      { icon: 'copy', label: 'Duplicate', run: duplicate },
      { icon: 'layers', label: 'Bring to front', run: () => restack(true) },
      { icon: 'chevronDown', label: 'Send to back', run: () => restack(false) },
      null,
      { icon: 'trash', label: 'Delete', danger: true, run: removePicked }
    ] : [
      { icon: 'checkbox', label: 'Select all', run: selectAll },
      { icon: 'target', label: 'Fit', run: fit },
      { icon: 'grid', label: prefs.grid ? 'Hide grid' : 'Show grid', run: () => act('grid') }
    ])
  })

  const takeImages = (event, files) => {
    const image = [...(files || [])].find(file => file.type.startsWith('image/'))
    if (!image) return
    event.preventDefault()
    openPicture(image)
  }
  el.addEventListener('paste', event => {
    event.stopPropagation()
    takeImages(event, event.clipboardData?.files)
  })
  stage.addEventListener('dragover', event => event.dataTransfer?.types.includes('Files') && event.preventDefault())
  stage.addEventListener('drop', event => {
    event.stopPropagation()
    takeImages(event, event.dataTransfer?.files)
  })

  function selectAll() {
    setTool('select')
    selected = new Set(shapes.map(shape => shape.id))
    paintSelection()
  }

  function escape() {
    if (gesture) return
    if (!$('.sk-symbols', el).hidden) $('.sk-symbols', el).hidden = true
    else if (selected.size) {
      selected.clear()
      paintSelection()
    } else setTool('select')
  }

  function shortcut(event) {
    const key = event.key.toLowerCase()
    if (event.metaKey || event.ctrlKey) {
      if (key === 'z') act(event.shiftKey ? 'redo' : 'undo')
      else if (key === 'y') act('redo')
      else if (key === 'd') duplicate()
      else if (key === 'a') selectAll()
      else if (key === 'p') act('print')
      else return false
      return true
    }
    if (event.altKey) return false
    const step = event.shiftKey ? GRID : 1
    const nudge = { arrowleft: [-step, 0], arrowright: [step, 0], arrowup: [0, -step], arrowdown: [0, step] }[key]
    if (nudge) changePicked(shape => moveShape(shape, ...nudge))
    else if (key === 'delete' || key === 'backspace') removePicked()
    else if (key === 'escape') escape()
    else if (key === ' ') {
      spaceHeld = true
      paintTools()
    } else if (TOOL_KEYS[key]) setTool(TOOL_KEYS[key])
    else return false
    return true
  }

  el.addEventListener('keydown', event => {
    if (event.ctrlKey && event.key === '`') return
    event.stopPropagation()
    if (event.target.matches('.sk-text')) {
      if (event.key === 'Escape' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey))) {
        event.preventDefault()
        finishText()
        stage.focus()
      }
      return
    }
    const onControl = event.target.closest('input') || (event.target.closest('button') && event.key === ' ')
    if (!onControl && !gesture && shortcut(event)) event.preventDefault()
  })
  const releaseSpace = () => {
    if (!spaceHeld) return
    spaceHeld = false
    paintTools()
  }
  el.addEventListener('keyup', event => event.key === ' ' && releaseSpace())
  stage.addEventListener('blur', releaseSpace)

  nameInput.addEventListener('input', saveDraft)

  const restored = keep.readBig().then(value => {
    const big = cleanSketch(value)
    if (!big) return
    past = [...past, ...(shapes.length ? [big.shapes] : [])]
    paper = big.paper
    shapes = [...big.shapes, ...shapes]
    if (value.name && nameInput.value === DEFAULT_NAME) nameInput.value = value.name
    refresh()
    fit()
    if (past.length) saveDraft()
  }).catch(() => toast('The last sketch could not be opened', 'bad'))
  if (kept?.name) nameInput.value = kept.name
  refresh()
  if (shapes.length) fit()
  stage.focus({ preventScroll: true })

  return {
    el,
    openPicture,
    flush: () => {
      finishText()
      saveNow()
    },
    aim: next => {
      if (next.target) target = next.target
      if (next.folder) {
        folder = next.folder
        const save = $('[data-do="save"]', el)
        save.hidden = false
        save.title = `${folder.project}/${folder.dir}`
      }
      if (next.name) nameInput.value = next.name
    }
  }
}

let current = null

function closeSketch() {
  const el = current?.el
  current = null
  if (!el) return
  if (el.ownerDocument !== document) return el.querySelector('[data-act="close"]')?.click()
  if (closeFloatingWindow(el, { force: true })) return
  if ($('#layer').contains(el)) closeLayer()
  else el.remove()
}

function showCurrent() {
  const page = current.el.ownerDocument
  if (page !== document) page.defaultView.focus()
  else focusWindow(current.el)
}

export function openSketch({ target = null, folder = null, image = null, name = '' } = {}) {
  if (!current?.el.isConnected) {
    const prefs = { ...DEFAULT_PREFS, ...readStore(PREFS_KEY) }
    const el = drawer('Sketch', bodyHtml(prefs, folder), {
      cls: `sketch-drawer${POPOUT ? ' sketch-cover' : ''}`,
      newWindow: true,
      onClose: () => {
        current?.flush()
        current = null
      }
    })
    if (POPOUT) {
      document.body.append(el)
      $('.dw-capsule', el).innerHTML = `<button class="dw-btn dw-close" data-act="sketchClose" title="Close" aria-label="Close">${icon('x')}</button>`
    }
    current = createSketch(el, { onDone: closeSketch, target, folder })
  } else showCurrent()
  current.aim({ target, folder, name })
  if (image) current.openPicture(image)
}

const baseName = path => path.split('/').pop().replace(/\.[^.]+$/, '')

export const isDrawable = path => /\.(png|jpe?g|gif|webp|svg)$/i.test(path)

export function openSketchFile({ project, path, folder }) {
  openSketch({ folder, name: `${baseName(path)}-sketch`, image: `/api/fs/raw?project=${encodeURIComponent(project)}&path=${encodeURIComponent(path)}` })
}

on('sketchOpen', el => {
  const { project, dir = '' } = el.dataset
  openSketch({ target: attachTargetFor(el), folder: project ? { project, dir } : null })
})
addEventListener('pagehide', () => current?.flush())
document.addEventListener('visibilitychange', () => document.hidden && current?.flush())

on('sketchClose', () => {
  current?.flush()
  closeSketch()
})

addApp({ act: 'sketchOpen', icon: 'brush', label: 'Sketch', group: 'Create', isOn: () => isWindowOpen(({ kind }) => kind === 'sketch') })

document.addEventListener('contextmenu', event => {
  if (event.defaultPrevented || event.target.closest('input, textarea, [contenteditable=""], [contenteditable="true"], .cm-content, .ctx-menu, .terminal, .taskbar, .sketch-drawer, .note-drawer')) return
  event.preventDefault()
  const picture = event.target.closest('.att-img, .att, .pp-image')?.querySelector('img')
  const target = attachTargetFor(event.target)
  openPopMenu(event, [
    picture && { icon: 'brush', label: 'Edit in Sketch', run: () => openSketch({ target, image: picture.src }) },
    { icon: 'shapes', label: target ? 'Sketch to chat' : 'New sketch', run: () => openSketch({ target }) },
    ...pageMenu
  ].filter(Boolean))
})
