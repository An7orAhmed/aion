import { icon } from '../../shell/ui/icons.js'
import { $, esc, toast } from '../../shell/ui/core.js'
import { pinsOf } from '../shared/core.js'
import { lineDistance, lineLength, partBox } from '../shared/edit.js'
import { isLight, isScreen, colorOf as lightOf } from '../shared/sim/displays.js'
import { isPlug } from '../shared/sim/guess.js'
import { GROUND, SPANS } from '../shared/sim/netlist.js'
import { MAX_SPEED } from '../shared/sim/runner.js'
import { formatValue } from '../shared/sim/value.js'
import { createBuzzer } from './buzzer.js'
import { createMonitor } from './monitor.js'
import { createScope } from './scope.js'
import { LIGHTS, createScreens } from './screens.js'
import { createFlowLayer } from './simflow.js'
import { LEVEL_ICONS, createLog } from './simlog.js'
import { createRun, speedOptions } from './simrun.js'
import { createSheetControls, createSheetFaces } from './simsheet.js'
import { createWindows } from './simwindow.js'

const MAX_TRACES = 12
const PAINT_MS = 100
const ZOOM = { step: 2, min: 1 / 8, max: 64 }
const BEHIND = 0.85
const VIEW_KEY = 'aion-sim-view'
const VIEW = { pins: true, flow: true, wires: 'volts', sound: true }
const WIRES = { off: 'Plain', volts: 'Voltage', amps: 'Current' }
const COLORS = ['#f5b942', '#4cc9f0', '#f06292', '#7ddc6f', '#b794f6', '#ff8a5c', '#5eead4', '#fde68a', '#93c5fd', '#fca5a5', '#d9f99d', '#f0abfc']
const PLOT_TOOLS = [['hold', 'snow', 'Hold'], ['in', 'plus', 'Zoom in'], ['out', 'minus', 'Zoom out'], ['fit', 'expand', 'Fit']].map(([name, glyph, label]) => `<button type="button" class="btn sm icon" data-plot="${name}" title="${label}" aria-label="${label}"${name === 'hold' ? ' aria-pressed="false"' : ''}>${icon(glyph)}</button>`).join('')
const plotBody = label => `<div class="cv-sim-nets" role="group" aria-label="Nets"></div><canvas class="cv-sim-scope" role="img" aria-label="${label}"></canvas>`
const WINDOWS = {
  scope: { glyph: 'wave', title: 'Scope', size: [580, 280], body: plotBody('Scope'), tools: PLOT_TOOLS },
  logic: { glyph: 'logic', title: 'Analyzer', size: [580, 260], body: plotBody('Logic analyzer'), tools: PLOT_TOOLS },
  serial: { glyph: 'terminal', title: 'Serial', size: [440, 280], body: '<div class="cv-serial"></div>' },
  screen: { glyph: 'monitor', title: 'Screen', size: [400, 260], body: '<div class="cv-screens"></div>' }
}
const STATES = { angle: value => `${Math.round(value)}°`, rpm: value => `${Math.round(value)} rpm`, state: value => value > 0.5 ? 'on' : 'off', sound: value => value > 0.01 ? '♪' : '' }

function readView() {
  try {
    const saved = JSON.parse(localStorage.getItem(VIEW_KEY)) || {}
    return Object.fromEntries(Object.entries(VIEW).map(([name, usual]) => [name, name === 'wires' ? Object.hasOwn(WIRES, saved.wires) ? saved.wires : usual : typeof saved[name] === 'boolean' ? saved[name] : usual]))
  } catch {
    return { ...VIEW }
  }
}

function middleOf(points) {
  const segments = points.slice(1).map((point, index) => [points[index], point])
  const [[ax, ay], [bx, by]] = segments.reduce((best, segment) => lineLength(segment) > lineLength(best) ? segment : best)
  return [(ax + bx) / 2, (ay + by) / 2]
}

function netSpots(design, nets) {
  const best = new Map()
  const boxes = design.parts.map(part => partBox(design, part))
  const isOnTop = ({ x, y }) => boxes.some(([x1, y1, x2]) => x > x1 + 1 && x < x2 - 1 && Math.abs(y - y1) < 0.1)
  for (const label of design.labels) {
    if (!nets[label.name] || nets[label.name] === GROUND) continue
    const room = Math.min(...design.labels.filter(other => other !== label).map(other => Math.hypot(other.x - label.x, other.y - label.y)))
    if (!best.has(label.name) || room > best.get(label.name).room) best.set(label.name, { room, spot: [label.x, label.y + (isOnTop(label) ? -2.3 : 1.9)] })
  }
  return new Map([...best].map(([net, { spot }]) => [net, spot]))
}

export function createSim({ panel, layer, facesEl, logEl, svg, project, getDesign, getNets, isFree, onState, onIssue, onFix }) {
  const run = createRun({ project, getDesign })
  const view = readView()
  const buzzer = createBuzzer()
  let hasScreen = false
  let sums = null
  let means = null
  let weight = 0
  let before = 0
  let watched = []
  let paintedAt = 0
  let spots = new Map()
  let isLogOpen = true
  let zoom = 1
  let held = null
  panel.innerHTML = `<div class="cv-sim-bar">
      <button type="button" class="btn sm icon" data-sim="play"></button>
      <button type="button" class="btn sm icon" data-sim="step" title="Step" aria-label="Step">${icon('stepForward')}</button>
      <button type="button" class="btn sm icon" data-sim="again" title="Start again" aria-label="Start again">${icon('refresh')}</button>
      <label class="cv-sim-span" title="Simulated time per second">${icon('gauge')}<select class="input mono" data-sim="speed" aria-label="Speed">${speedOptions()}</select></label>
      <label class="cv-sim-span" title="Time across the scope">${icon('clock')}<select class="input mono" data-sim="span" aria-label="Time across the scope">${SPANS.map(value => `<option value="${value}">${formatValue(value, 's')}</option>`).join('')}</select></label>
      <span class="cv-sep"></span>
      <button type="button" class="btn sm icon" data-view="pins" title="Pin states" aria-label="Pin states">${icon('circle')}</button>
      <button type="button" class="btn sm icon" data-view="flow" title="Current flow" aria-label="Current flow">${icon('flow')}</button>
      <button type="button" class="btn sm icon" data-view="sound" title="Buzzer sound" aria-label="Buzzer sound" hidden>${icon('volume')}</button>
      <label class="cv-sim-span" title="Wire color">${icon('wire')}<select class="input" data-sim="wires" aria-label="Wire color">${Object.entries(WIRES).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
      <span class="cv-sep"></span>
      ${Object.entries(WINDOWS).map(([name, { glyph, title }]) => `<button type="button" class="btn sm" data-winopen="${name}" title="${title}" aria-label="${title}" aria-pressed="false">${icon(glyph)}<span class="cv-blbl">${title}</span></button>`).join('')}
      <span class="cv-sim-end">
        <button type="button" class="btn sm" data-sim="log" title="Log" aria-label="Log"></button>
        <span class="cv-sim-read mono small muted" data-sim-time></span>
        <span class="cv-sim-read mono small muted" data-sim-pace></span>
        <button type="button" class="btn sm icon" data-sim="close" title="Close" aria-label="Close">${icon('x')}</button>
      </span>
    </div>`
  const windows = createWindows(layer, svg, WINDOWS, name => {
    const button = $(`[data-winopen="${name}"]`, panel)
    button.classList.toggle('on', windows.isOpen(name))
    button.setAttribute('aria-pressed', String(windows.isOpen(name)))
    paint()
  })
  const plots = ['scope', 'logic'].map(name => {
    const body = windows.body(name)
    return { name, netsEl: $('.cv-sim-nets', body), scope: createScope($('canvas', body), run.record) }
  })
  const controls = createSheetControls(svg, { isFree, onLive: (index, value) => run.setLive(index, value).catch(error => toast(error.message, 'bad')) })
  const tip = Object.assign(document.createElement('div'), { className: 'cv-sim-tip mono', hidden: true })
  layer.append(tip)
  const flow = createFlowLayer(svg, tip)
  const sheetFaces = createSheetFaces(facesEl, svg, getDesign)
  const plugFaces = createScreens($('.cv-screens', layer))
  const monitor = createMonitor($('.cv-serial', layer), (device, text) => {
    if (!run.isLive()) return toast('Run it first', 'warn')
    run.send(device, text).catch(error => toast(error.message, 'bad'))
  })
  const log = createLog(logEl, {
    onPick: ids => onIssue(ids),
    onFix: ids => onFix(ids),
    isFixable(ids) {
      const kinds = new Set(getDesign().parts.filter(({ id }) => ids.includes(id)).map(({ part }) => part))
      return ids.length > 0 && kinds.size === 1
    },
    onClose: () => setLogOpen(false)
  })
  const paceEl = $('[data-sim-pace]', panel)
  const timeEl = $('[data-sim-time]', panel)
  const spanEl = $('[data-sim="span"]', panel)
  const playEl = $('[data-sim="play"]', panel)
  const logButton = $('[data-sim="log"]', panel)

  const colorOf = net => COLORS[watched.indexOf(net)] || ''
  const columnOf = net => run.probe?.columnOf(net)
  const voltsOf = net => run.row && columnOf(net) !== undefined ? run.row[columnOf(net)] : NaN
  const traces = () => watched.map(net => ({ net, color: colorOf(net), column: columnOf(net) })).filter(({ column }) => column !== undefined)

  const showView = () => {
    for (const button of panel.querySelectorAll('[data-view]')) {
      button.classList.toggle('on', view[button.dataset.view])
      button.setAttribute('aria-pressed', String(view[button.dataset.view]))
    }
    $('[data-sim="wires"]', panel).value = view.wires
  }
  const showState = () => {
    const { state } = run
    const isBusy = state === 'starting'
    const isRunning = state === 'running'
    playEl.innerHTML = isBusy ? '<span class="spin"></span>' : icon(isRunning ? 'pause' : 'play')
    playEl.title = isRunning ? 'Pause' : 'Run'
    playEl.setAttribute('aria-label', playEl.title)
    playEl.disabled = isBusy
    playEl.classList.toggle('primary', !isRunning)
    panel.hidden = layer.hidden = state === 'off'
    if (!isRunning) buzzer.silence()
    showLog()
    panel.dataset.state = state
    onState(state)
  }
  const showLog = () => {
    const level = ['error', 'warn'].find(log.count) || 'info'
    const problems = log.count('error') + log.count('warn')
    logEl.hidden = run.state === 'off' || !isLogOpen
    logButton.innerHTML = `${icon(LEVEL_ICONS[level])}${problems || ''}`
    logButton.className = `btn sm cv-sim-${level} ${isLogOpen ? 'on' : ''}`
    logButton.setAttribute('aria-pressed', String(isLogOpen))
  }
  const setLogOpen = isWanted => {
    isLogOpen = isWanted
    showLog()
  }
  const say = (entries, isTimed = false) => {
    const at = isTimed && run.row ? formatValue(run.time, 's', 4) : ''
    log.add(entries.map(entry => ({ ...entry, at })))
    if (entries.some(({ level }) => level === 'error')) isLogOpen = true
    showLog()
  }
  const showNets = () => {
    const html = run.nets().map(net => `<button type="button" class="cv-sim-net ${watched.includes(net) ? 'on' : ''}" data-net="${esc(net)}" aria-pressed="${watched.includes(net)}" title="${esc(net)}"><i style="background:${colorOf(net) || 'transparent'}"></i><span>${esc(net)}</span><b class="mono"></b></button>`).join('')
    for (const { netsEl } of plots) netsEl.innerHTML = html
  }
  const lightsOf = () => {
    const parts = new Map(getDesign().parts.map(part => [part.id, part]))
    return run.devices.flatMap(device => {
      const part = parts.get(run.built.owners[device.name])
      if (!part) return []
      const found = Object.entries(device.outputs)
      const glows = device.model === 'led' || device.model === 'rgb_led' ? found.filter(([name]) => isLight(name)) : []
      const spot = `cx="${part.x}" cy="${part.y}"`
      const light = glows.map(([name, column]) => {
        const level = Math.min(1, Math.max(0, means[column]))
        const color = { glow_r: LIGHTS.red, glow_g: LIGHTS.green, glow_b: LIGHTS.blue }[name] || LIGHTS[lightOf(device)]
        return `<circle ${spot} r="5" data-glow="${esc(device.name)}" style="fill:${color};opacity:${(level * 0.55).toFixed(3)}"/><circle ${spot} r="2.2" style="fill:${color};opacity:${(level * 0.8).toFixed(3)}"/>`
      })
      const text = found.filter(([name]) => STATES[name] && !(name === 'angle' && device.outputs.rpm)).map(([name, column]) => STATES[name](means[column])).filter(Boolean).join(' ')
      return text ? [...light, `<text class="cv-sim-state" data-state-of="${esc(device.name)}" x="${part.x}" y="${part.y}" text-anchor="middle" font-size="1.7">${esc(text)}</text>`] : light
    }).join('')
  }
  const paintLabels = () => {
    $('.cv-sim-volts', svg)?.remove()
    if (!run.row || run.state === 'off' || run.state === 'starting') {
      controls.hide()
      flow.hide()
      return sheetFaces.hide()
    }
    if (run.isLive()) controls.show()
    else controls.hide()
    const above = $('.cv-sim-parts', svg)
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    group.setAttribute('class', 'cv-sim-volts')
    group.innerHTML = lightsOf() + [...spots].map(([net, [x, y]]) => `<text data-simnet="${esc(net)}" x="${x}" y="${y}" font-size="1.5"${colorOf(net) ? ` style="fill:${colorOf(net)}"` : ''}>${formatValue(voltsOf(net), 'V')}</text>`).join('')
    svg.insertBefore(group, above)
    flow.show(group)
    flow.update(means, view)
  }
  const gather = rows => {
    const { stride } = run
    for (let at = 0; at < rows.length; at += stride) {
      const slice = Math.max(0, rows[at] - before)
      before = rows[at]
      weight += slice
      for (let column = 1; column < stride; column++) sums[column] += rows[at + column] * slice
    }
  }
  const settle = () => {
    if (!run.row) return
    if (weight > 0) {
      means = sums.map(sum => sum / weight)
      sums.fill(0)
      weight = 0
    } else means ||= run.row
  }
  const showPace = () => {
    const wanted = run.wantedSpeed()
    const isBehind = run.pace !== null && wanted !== MAX_SPEED && run.pace < wanted * BEHIND
    paceEl.textContent = run.pace === null || !run.row ? '' : `${formatValue(run.pace, 's', 2)}/s`
    paceEl.classList.toggle('cv-sim-warn', isBehind)
    paceEl.title = isBehind ? 'Slower than asked, this is all the computer can do' : 'Real speed'
  }
  const playSounds = () => {
    const buzzers = run.devices.filter(({ model, outputs }) => model === 'buzzer' && outputs.sound !== undefined)
    if (view.sound && run.state === 'running' && buzzers.length) buzzer.play(buzzers.map(({ name, params, outputs }) => ({ name, level: means[outputs.sound], tone: params.tone })))
  }
  const paint = () => {
    const { row, native, screens } = run
    timeEl.textContent = row ? formatValue(run.time, 's', 4) : ''
    showPace()
    settle()
    paintLabels()
    if (row) {
      sheetFaces.update(means, native, screens)
      if (windows.isOpen('screen')) plugFaces.update(means, native, screens)
      playSounds()
    }
    const time = held ? held.time : run.time
    const span = run.span / zoom
    for (const { name, netsEl, scope } of plots) {
      if (!windows.isOpen(name)) continue
      const isLogic = name === 'logic'
      const shown = traces()
      const pulses = new Map(isLogic ? shown.map(({ net, column }) => [net, run.record.pulse(column, span, run.time)]) : [])
      for (const button of netsEl.children) {
        const pulse = pulses.get(button.dataset.net)
        $('b', button).textContent = pulse ? `${formatValue(pulse.frequency, 'Hz')} ${Math.round(pulse.duty * 100)}%` : formatValue(voltsOf(button.dataset.net), 'V')
      }
      scope.draw({ traces: shown, span, time, isLogic, held: held?.trace })
    }
  }
  const setHold = isWanted => {
    const trace = isWanted && run.record.trace()
    held = trace ? { trace: trace.copy(), time: run.time } : null
    for (const button of layer.querySelectorAll('[data-plot="hold"]')) {
      button.classList.toggle('on', Boolean(held))
      button.setAttribute('aria-pressed', String(Boolean(held)))
    }
  }
  const plotTools = {
    hold: () => setHold(!held),
    in: () => { zoom = Math.min(ZOOM.max, zoom * ZOOM.step) },
    out: () => { zoom = Math.max(ZOOM.min, zoom / ZOOM.step) },
    fit: () => { zoom = 1 }
  }

  const pickNets = nets => {
    const kept = watched.filter(net => nets.includes(net))
    if (kept.length) return kept
    const named = nets.filter(net => !/^N\d+$/.test(net))
    return [...named, ...nets.filter(net => !named.includes(net))].slice(0, 3)
  }
  const placeSpots = () => {
    const design = getDesign()
    spots = netSpots(design, run.built.nets)
    const pinAt = new Map(design.parts.flatMap(part => pinsOf(design, part)).map(({ key, x, y }) => [key, [x, y]]))
    const wires = design.wires.map(({ points }) => points).sort((a, b) => lineLength(b) - lineLength(a))
    for (const [net, keys] of Object.entries(getNets())) {
      if (spots.has(net) || !run.built.nets[net] || run.built.nets[net] === GROUND) continue
      const pins = keys.map(key => pinAt.get(key)).filter(Boolean)
      const line = wires.find(points => pins.some(pin => lineDistance(points, pin) < 0.02))
      const [x, y] = line ? middleOf(line) : pins[0] || []
      if (x !== undefined) spots.set(net, [x, y - 0.7])
    }
  }

  const showDevices = names => {
    const hadScreen = hasScreen
    monitor.setup(names)
    const plugs = new Set(getDesign().parts.filter(isPlug).map(({ id }) => id))
    const [onSheet, onPlug] = [false, true].map(isWanted => run.devices.filter(device => isScreen(device) && plugs.has(run.built.owners[device.name]) === isWanted))
    sheetFaces.setup(onSheet, run.built.owners)
    plugFaces.setup(onPlug)
    hasScreen = onPlug.length > 0
    $('[data-winopen="screen"]', panel).hidden = !hasScreen
    if (!hasScreen) windows.close('screen')
    else if (!hadScreen) windows.open('screen')
  }

  run.on({
    state: showState,
    note: ({ entries, isTimed }) => say(entries, isTimed),
    reset() {
      means = null
      weight = before = 0
      setHold(false)
      log.reset()
      showLog()
    },
    built() {
      const { built, values } = run
      watched = pickNets(run.nets())
      placeSpots()
      showNets()
      controls.setup(getDesign(), built.live, built.live.map(({ ref, param }) => values[`${ref} ${param}`]))
    },
    ready() {
      spanEl.value = String(run.span)
      sums = new Float64Array(run.stride)
      showDevices(run.firmware)
      flow.setup(run, getNets())
      $('[data-view="sound"]', panel).hidden = !run.devices.some(({ model }) => model === 'buzzer')
    },
    live: ({ index, value }) => controls.show(index, value),
    frame(event) {
      gather(event.rows)
      monitor.add(event.serial, event.bauds)
      const now = performance.now()
      if (now - paintedAt < PAINT_MS && run.state === 'running') return
      paintedAt = now
      paint()
    }
  })
  const close = () => {
    run.close()
    buzzer.close()
    paintLabels()
  }
  const setView = (name, value) => {
    view[name] = value
    localStorage.setItem(VIEW_KEY, JSON.stringify(view))
    if (!view.sound) buzzer.silence()
    showView()
    paintLabels()
  }
  const watch = net => {
    if (!watched.includes(net) && watched.length === MAX_TRACES) return toast(`${MAX_TRACES} nets fit on the scope`, 'warn')
    watched = watched.includes(net) ? watched.filter(other => other !== net) : [...watched, net]
    showNets()
    paint()
  }
  panel.addEventListener('click', event => {
    const name = event.target.closest('[data-winopen]')?.dataset.winopen
    if (name) return windows.toggle(name)
    const action = event.target.closest('button[data-sim]')?.dataset.sim
    if (action === 'play') {
      run.toggle()
      if (run.isLive()) paint()
    }
    if (action === 'step') run.step()
    if (action === 'again') run.start()
    if (action === 'close') close()
    if (action === 'log') setLogOpen(!isLogOpen)
    const shown = event.target.closest('[data-view]')?.dataset.view
    if (shown) setView(shown, !view[shown])
  })
  layer.addEventListener('click', event => {
    const plot = event.target.closest('[data-plot]')?.dataset.plot
    if (plot) {
      plotTools[plot]()
      return paint()
    }
    const net = event.target.closest('[data-net]')
    if (net) watch(net.dataset.net)
  })
  spanEl.addEventListener('change', () => run.setSpan(Number(spanEl.value)))
  $('[data-sim="speed"]', panel).addEventListener('change', ({ target: { value } }) => {
    run.setSpeed(value === 'auto' || value === MAX_SPEED ? value : Number(value))
    showPace()
  })
  $('[data-sim="wires"]', panel).addEventListener('change', ({ target }) => setView('wires', target.value))
  showView()
  $('[data-winopen="screen"]', panel).hidden = true
  svg.addEventListener('pointerdown', event => {
    const net = event.target.closest?.('[data-simnet]')?.dataset.simnet
    if (!net) return
    event.stopImmediatePropagation()
    const isPlotted = windows.isOpen('scope') || windows.isOpen('logic')
    if (!isPlotted) windows.open('scope')
    if (isPlotted || !watched.includes(net)) watch(net)
  }, true)

  return {
    run,
    open: () => run.state === 'off' ? run.start() : close(),
    close,
    repaint: paintLabels,
    changed() {
      run.changed()
      paintLabels()
    },
    isOpen: () => run.state !== 'off'
  }
}
