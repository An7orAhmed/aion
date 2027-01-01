import { icon } from '../../shell/ui/icons.js'
import { $, api, esc, toast } from '../../shell/ui/core.js'
import { pinsOf } from '../shared/core.js'
import { lineDistance, lineLength, partBox } from '../shared/edit.js'
import { isLight, isScreen, layoutOf, unpackScreens, colorOf as lightOf } from '../shared/sim/displays.js'
import { isPlug } from '../shared/sim/guess.js'
import { GROUND, SPANS, buildNetlist, firmwareChips, spanFor } from '../shared/sim/netlist.js'
import { formatValue, warningText } from '../shared/sim/value.js'
import { createMonitor } from './monitor.js'
import { createRecord, createScope } from './scope.js'
import { LIGHTS, createScreens } from './screens.js'
import { LEVEL_ICONS, createLog } from './simlog.js'
import { createSheetControls, createSheetFaces } from './simsheet.js'
import { createWindows } from './simwindow.js'

const SWEEP_SECONDS = 4
const STEPS_PER_SPAN = 1000
const LIVE_SPAN = 0.1
const MAX_TRACES = 12
const PAINT_MS = 100
const LEVELS = ['error', 'warn', 'info']
const COLORS = ['#f5b942', '#4cc9f0', '#f06292', '#7ddc6f', '#b794f6', '#ff8a5c', '#5eead4', '#fde68a', '#93c5fd', '#fca5a5', '#d9f99d', '#f0abfc']
const plotBody = label => `<div class="cv-sim-nets" role="group" aria-label="Nets"></div><canvas class="cv-sim-scope" role="img" aria-label="${label}"></canvas>`
const WINDOWS = {
  scope: { glyph: 'wave', title: 'Scope', size: [580, 280], body: plotBody('Scope') },
  logic: { glyph: 'logic', title: 'Analyzer', size: [580, 260], body: plotBody('Logic analyzer') },
  serial: { glyph: 'terminal', title: 'Serial', size: [440, 280], body: '<div class="cv-serial"></div>' },
  screen: { glyph: 'monitor', title: 'Screen', size: [400, 260], body: '<div class="cv-screens"></div>' }
}
const STATES = { angle: value => `${Math.round(value)}°`, rpm: value => `${Math.round(value)} rpm`, state: value => value > 0.5 ? 'on' : 'off', sound: value => value > 0.01 ? '♪' : '' }

let presetsLoad = null
const loadPresets = () => presetsLoad ||= fetch(new URL('../library/sim/presets.json', import.meta.url)).then(res => {
  if (!res.ok) throw new Error('Part values did not load')
  return res.json()
}).catch(error => {
  presetsLoad = null
  throw error
})

function connect(onEvent) {
  const worker = new Worker(new URL('./sim-worker.js', import.meta.url), { type: 'module' })
  const waiting = new Map()
  let last = 0
  const fail = message => {
    for (const { reject } of waiting.values()) reject(new Error(message))
    waiting.clear()
  }
  worker.onmessage = ({ data }) => {
    if (data.event) return onEvent(data)
    const call = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error) call?.reject(new Error(data.error))
    else call?.resolve(data.result)
  }
  worker.onerror = event => {
    fail(event.message || 'Simulator did not load')
    onEvent({ event: 'error', error: event.message || 'Simulator did not load' })
  }
  return {
    call: (command, input) => new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject })
      worker.postMessage({ id: last, command, input })
    }),
    close() {
      worker.terminate()
      fail('Stopped')
    }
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

let libraryLoad = null
export const loadLibrary = () => libraryLoad ||= (async () => {
  const link = connect(() => {})
  try {
    const [list, presets] = await Promise.all([link.call('models'), loadPresets()])
    return { models: Object.fromEntries(list.map(model => [model.name, model])), presets }
  } finally {
    link.close()
  }
})().catch(error => {
  libraryLoad = null
  throw error
})

export function createSim({ panel, layer, facesEl, logEl, svg, project, getDesign, getNets, isFree, onState, onIssue, onFix }) {
  let link = null
  let state = 'off'
  let built = null
  let columns = null
  let stride = 0
  let early = []
  let warningCount = 0
  let stopped = {}
  let devices = []
  let screens = new Map()
  let native = null
  let hasScreen = false
  let sums = null
  let means = null
  let weight = 0
  let before = 0
  let span = 0
  let pickedSpan = 0
  let time = 0
  let row = null
  let watched = []
  let values = {}
  let run = 0
  let paintedAt = 0
  let spots = new Map()
  let isLogOpen = true
  panel.innerHTML = `<div class="cv-sim-bar">
      <button type="button" class="btn sm icon" data-sim="play"></button>
      <button type="button" class="btn sm icon" data-sim="again" title="Start again" aria-label="Start again">${icon('refresh')}</button>
      <label class="cv-sim-span" title="Time across the scope">${icon('clock')}<select class="input mono" data-sim="span" aria-label="Time across the scope">${SPANS.map(value => `<option value="${value}">${formatValue(value, 's')}</option>`).join('')}</select></label>
      <span class="mono small muted" data-sim-time></span>
      <span class="cv-sep"></span>
      ${Object.entries(WINDOWS).map(([name, { glyph, title }]) => `<button type="button" class="btn sm" data-winopen="${name}" title="${title}" aria-label="${title}" aria-pressed="false">${icon(glyph)}<span class="cv-blbl">${title}</span></button>`).join('')}
      <span class="cv-grow"></span>
      <button type="button" class="btn sm" data-sim="log" title="Log" aria-label="Log"></button>
      <button type="button" class="btn sm icon" data-sim="close" title="Close" aria-label="Close">${icon('x')}</button>
    </div>`
  const record = createRecord()
  const windows = createWindows(layer, svg, WINDOWS, name => {
    const button = $(`[data-winopen="${name}"]`, panel)
    button.classList.toggle('on', windows.isOpen(name))
    button.setAttribute('aria-pressed', String(windows.isOpen(name)))
    paint()
  })
  const plots = ['scope', 'logic'].map(name => {
    const body = windows.body(name)
    return { name, netsEl: $('.cv-sim-nets', body), scope: createScope($('canvas', body), record) }
  })
  const controls = createSheetControls(svg, { isFree, onLive: (index, value) => setLive(index, value) })
  const sheetFaces = createSheetFaces(facesEl, svg, getDesign)
  const plugFaces = createScreens($('.cv-screens', layer))
  const monitor = createMonitor($('.cv-serial', layer), (device, text) => {
    if (state !== 'running' && state !== 'paused') return toast('Run it first', 'warn')
    link.call('send', { device, text }).catch(error => toast(error.message, 'bad'))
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
  const timeEl = $('[data-sim-time]', panel)
  const spanEl = $('[data-sim="span"]', panel)
  const playEl = $('[data-sim="play"]', panel)
  const logButton = $('[data-sim="log"]', panel)

  const colorOf = net => COLORS[watched.indexOf(net)] || ''
  const shownNets = () => built ? Object.keys(built.nets).filter(net => built.nets[net] !== GROUND) : []
  const voltsOf = net => row && columns?.has(built.nets[net]) ? row[columns.get(built.nets[net])] : NaN
  const traces = () => watched.map(net => ({ net, color: colorOf(net), column: columns?.get(built.nets[net]) })).filter(({ column }) => column !== undefined)

  const showState = () => {
    const isBusy = state === 'starting'
    const isRunning = state === 'running'
    playEl.innerHTML = isBusy ? '<span class="spin"></span>' : icon(isRunning ? 'pause' : 'play')
    playEl.title = isRunning ? 'Pause' : 'Run'
    playEl.setAttribute('aria-label', playEl.title)
    playEl.disabled = isBusy
    playEl.classList.toggle('primary', !isRunning)
    panel.hidden = layer.hidden = state === 'off'
    showLog()
    panel.dataset.state = state
    onState(state)
  }
  const showLog = () => {
    const level = ['error', 'warn'].find(log.count) || 'info'
    const problems = log.count('error') + log.count('warn')
    logEl.hidden = state === 'off' || !isLogOpen
    logButton.innerHTML = `${icon(LEVEL_ICONS[level])}${problems || ''}`
    logButton.className = `btn sm cv-sim-${level} ${isLogOpen ? 'on' : ''}`
    logButton.setAttribute('aria-pressed', String(isLogOpen))
  }
  const setLogOpen = isWanted => {
    isLogOpen = isWanted
    showLog()
  }
  const say = (entries, isTimed = false) => {
    const at = isTimed && row ? formatValue(time, 's', 4) : ''
    log.add(entries.map(entry => ({ ...entry, at })))
    if (entries.some(({ level }) => level === 'error')) isLogOpen = true
    showLog()
  }
  const noteOf = warning => ({ level: 'warn', text: warningText(warning), ids: [built?.owners[warning.instance]].filter(Boolean) })
  const stopNotes = () => Object.entries(stopped).map(([ref, reason]) => ({ level: 'error', text: `${ref}: firmware stopped, ${reason}`, ids: [built?.owners[ref]].filter(Boolean) }))
  const showNets = () => {
    const html = shownNets().map(net => `<button type="button" class="cv-sim-net ${watched.includes(net) ? 'on' : ''}" data-net="${esc(net)}" aria-pressed="${watched.includes(net)}" title="${esc(net)}"><i style="background:${colorOf(net) || 'transparent'}"></i><span>${esc(net)}</span><b class="mono"></b></button>`).join('')
    for (const { netsEl } of plots) netsEl.innerHTML = html
  }
  const lightsOf = () => {
    const parts = new Map(getDesign().parts.map(part => [part.id, part]))
    return devices.flatMap(device => {
      const part = parts.get(built.owners[device.name])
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
    if (!row || state === 'off' || state === 'starting') {
      controls.hide()
      return sheetFaces.hide()
    }
    if (state === 'running' || state === 'paused') controls.show()
    else controls.hide()
    const above = $('.cv-sim-parts', svg)
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    group.setAttribute('class', 'cv-sim-volts')
    group.innerHTML = lightsOf() + [...spots].map(([net, [x, y]]) => `<text data-simnet="${esc(net)}" x="${x}" y="${y}" font-size="1.5"${colorOf(net) ? ` style="fill:${colorOf(net)}"` : ''}>${formatValue(voltsOf(net), 'V')}</text>`).join('')
    svg.insertBefore(group, above)
  }
  const gather = rows => {
    for (let at = 0; at < rows.length; at += stride) {
      const slice = Math.max(0, rows[at] - before)
      before = rows[at]
      weight += slice
      for (const device of devices) for (const column of Object.values(device.outputs)) sums[column] += rows[at + column] * slice
    }
  }
  const settle = () => {
    if (!row) return
    if (weight > 0) {
      means = sums.map(sum => sum / weight)
      sums.fill(0)
      weight = 0
    } else means ||= row
  }
  const paint = () => {
    timeEl.textContent = row ? formatValue(time, 's', 4) : ''
    settle()
    paintLabels()
    if (row) {
      sheetFaces.update(means, native, screens)
      if (windows.isOpen('screen')) plugFaces.update(means, native, screens)
    }
    for (const { name, netsEl, scope } of plots) {
      if (!windows.isOpen(name)) continue
      const isLogic = name === 'logic'
      const shown = traces()
      const pulses = new Map(isLogic ? shown.map(({ net, column }) => [net, record.pulse(column, span, time)]) : [])
      for (const button of netsEl.children) {
        const pulse = pulses.get(button.dataset.net)
        $('b', button).textContent = pulse ? `${formatValue(pulse.frequency, 'Hz')} ${Math.round(pulse.duty * 100)}%` : formatValue(voltsOf(button.dataset.net), 'V')
      }
      scope.draw({ traces: shown, span, time, isLogic })
    }
  }

  const halt = next => {
    run++
    link?.close()
    link = null
    state = next
    showState()
  }
  const fail = message => {
    halt('failed')
    say([{ level: 'error', text: message }], true)
  }
  const onEvent = event => {
    if (!link) return
    if (event.event === 'error') return fail(event.error)
    if (!columns) return early.push(event)
    const { rows } = event
    record.add(rows)
    if (rows.length) row = rows.slice(-stride)
    gather(rows)
    native = event.native
    for (const screen of unpackScreens(event.screens)) screens.set(screen.index, screen)
    monitor.add(event.serial, event.bauds)
    time = event.time
    if (event.warnings.length !== warningCount || Object.keys(event.stopped).length !== Object.keys(stopped).length) {
      warningCount = event.warnings.length
      stopped = event.stopped
      say([...event.warnings.map(noteOf), ...stopNotes()], true)
    }
    const now = performance.now()
    if (now - paintedAt < PAINT_MS && state === 'running') return
    paintedAt = now
    paint()
  }

  const pickNets = nets => {
    const kept = watched.filter(net => nets.includes(net))
    if (kept.length) return kept
    const named = nets.filter(net => !/^N\d+$/.test(net))
    return [...named, ...nets.filter(net => !named.includes(net))].slice(0, 3)
  }
  const placeSpots = () => {
    const design = getDesign()
    spots = netSpots(design, built.nets)
    const pinAt = new Map(design.parts.flatMap(part => pinsOf(design, part)).map(({ key, x, y }) => [key, [x, y]]))
    const wires = design.wires.map(({ points }) => points).sort((a, b) => lineLength(b) - lineLength(a))
    for (const [net, keys] of Object.entries(getNets())) {
      if (spots.has(net) || !built.nets[net] || built.nets[net] === GROUND) continue
      const pins = keys.map(key => pinAt.get(key)).filter(Boolean)
      const line = wires.find(points => pins.some(pin => lineDistance(points, pin) < 0.02))
      const [x, y] = line ? middleOf(line) : pins[0] || []
      if (x !== undefined) spots.set(net, [x, y - 0.7])
    }
  }

  const loadFirmware = async ({ models, presets }) => {
    const chips = firmwareChips(getDesign(), models, presets).filter(({ firmware }) => firmware)
    const loaded = await Promise.all(chips.map(async ({ id, ref, firmware, model }) => {
      try {
        return { ref, hex: (await api(`/api/circuit/firmware/hex?${new URLSearchParams({ project, file: firmware, model })}`)).hex }
      } catch (error) {
        return { issue: { level: 'error', text: `${ref}: ${error.message}`, ids: [id] } }
      }
    }))
    return {
      firmware: Object.fromEntries(loaded.filter(({ hex }) => hex).map(({ ref, hex }) => [ref, hex])),
      problems: loaded.flatMap(({ issue }) => issue || [])
    }
  }
  const showDevices = names => {
    const hadScreen = hasScreen
    monitor.setup(names)
    const plugs = new Set(getDesign().parts.filter(isPlug).map(({ id }) => id))
    const [onSheet, onPlug] = [false, true].map(isWanted => devices.filter(device => isScreen(device) && plugs.has(built.owners[device.name]) === isWanted))
    sheetFaces.setup(onSheet, built.owners)
    plugFaces.setup(onPlug)
    hasScreen = onPlug.length > 0
    $('[data-winopen="screen"]', panel).hidden = !hasScreen
    if (!hasScreen) windows.close('screen')
    else if (!hadScreen) windows.open('screen')
  }

  const start = async () => {
    halt('starting')
    const mine = run
    columns = row = null
    warningCount = 0
    log.reset()
    showLog()
    stopped = {}
    devices = []
    screens = new Map()
    means = null
    weight = before = 0
    time = 0
    record.reset(0)
    early = []
    try {
      link = connect(onEvent)
      const library = await loadLibrary()
      const { models, presets } = library
      const { firmware, problems } = await loadFirmware(library)
      if (mine !== run) return
      built = buildNetlist(getDesign(), models, presets, { firmware })
      built.issues.unshift(...problems)
      const isBroken = built.issues.some(({ level }) => level === 'error')
      for (const { ref, param, kind, value } of built.live) {
        const key = `${ref} ${param}`
        values[key] = kind === 'momentary' ? value : values[key] ?? value
      }
      watched = pickNets(shownNets())
      placeSpots()
      say([...built.issues].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)))
      showNets()
      controls.setup(getDesign(), built.live, built.live.map(({ ref, param }) => values[`${ref} ${param}`]))
      if (isBroken) return halt('failed')
      span = pickedSpan || spanFor(built.netlist)
      spanEl.value = String(span)
      const netlist = { ...built.netlist, instances: built.netlist.instances.map(item => {
        const own = built.live.filter(({ ref }) => ref === item.name).map(({ param }) => [param, values[`${item.name} ${param}`]])
        return own.length ? { ...item, params: { ...item.params, ...Object.fromEntries(own) } } : item
      }) }
      const layout = await link.call('start', { netlist, options: { tstop: 1e6 * span, tstep: span / STEPS_PER_SPAN, tmax: span / STEPS_PER_SPAN, endless: true, uic: true }, speed: Object.keys(firmware).length && span >= LIVE_SPAN ? 1 : span / SWEEP_SECONDS })
      if (mine !== run) return
      columns = new Map(layout.names.slice(0, layout.nodeCount).map((name, index) => [name, 1 + index]))
      stride = layout.stride
      sums = new Float64Array(stride)
      devices = layoutOf(layout, netlist.instances, models)
      showDevices(Object.keys(firmware))
      record.reset(stride)
      state = 'running'
      showState()
      say([{ level: 'info', text: `Running, ${netlist.instances.length} parts, ${shownNets().length} nets${Object.keys(firmware).length ? `, firmware in ${Object.keys(firmware).join(', ')}` : ''}` }])
      early.splice(0).forEach(onEvent)
    } catch (error) {
      if (mine === run) fail(error.message)
    }
  }
  const toggle = () => {
    if (state === 'running' || state === 'paused') {
      const isPausing = state === 'running'
      link.call(isPausing ? 'pause' : 'resume').catch(() => {})
      state = isPausing ? 'paused' : 'running'
      showState()
      say([{ level: 'info', text: isPausing ? 'Paused' : 'Resumed' }], true)
      return paint()
    }
    if (state !== 'starting') start()
  }
  const close = () => {
    if (state === 'off') return
    halt('off')
    row = null
    paintLabels()
  }
  const watch = net => {
    if (!watched.includes(net) && watched.length === MAX_TRACES) return toast(`${MAX_TRACES} nets fit on the scope`, 'warn')
    watched = watched.includes(net) ? watched.filter(other => other !== net) : [...watched, net]
    showNets()
    paint()
  }
  const setLive = (index, value) => {
    const item = built.live[index]
    if (!item || !Number.isFinite(value)) return
    values[`${item.ref} ${item.param}`] = value
    if (state === 'running' || state === 'paused') link.call('param', { device: item.ref, param: item.param, value }).catch(error => toast(error.message, 'bad'))
  }

  panel.addEventListener('click', event => {
    const name = event.target.closest('[data-winopen]')?.dataset.winopen
    if (name) return windows.toggle(name)
    const action = event.target.closest('button[data-sim]')?.dataset.sim
    if (action === 'play') toggle()
    if (action === 'again') start()
    if (action === 'close') close()
    if (action === 'log') setLogOpen(!isLogOpen)
  })
  layer.addEventListener('click', event => {
    const net = event.target.closest('[data-net]')
    if (net) watch(net.dataset.net)
  })
  spanEl.addEventListener('change', () => {
    pickedSpan = Number(spanEl.value)
    start()
  })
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
    open: () => state === 'off' ? start() : close(),
    close,
    repaint: paintLabels,
    changed() {
      if (state === 'off' || state === 'stale') return
      row = null
      halt('stale')
      say([{ level: 'info', text: 'Sheet changed, run it again' }])
      paintLabels()
    },
    isOpen: () => state !== 'off'
  }
}
