import { icon } from '../../shell/ui/icons.js'
import { $, api, esc, toast } from '../../shell/ui/core.js'
import { pinsOf } from '../shared/core.js'
import { lineDistance, lineLength } from '../shared/edit.js'
import { isLight, layoutOf, unpackScreens, colorOf as lightOf } from '../shared/sim/displays.js'
import { GROUND, SPANS, buildNetlist, firmwareChips, spanFor } from '../shared/sim/netlist.js'
import { formatValue, warningText } from '../shared/sim/value.js'
import { createMonitor } from './monitor.js'
import { createScope } from './scope.js'
import { LIGHTS, createScreens } from './screens.js'

const SWEEP_SECONDS = 4
const STEPS_PER_SPAN = 1000
const LIVE_SPAN = 0.1
const MAX_TRACES = 12
const PAINT_MS = 100
const COLORS = ['#f5b942', '#4cc9f0', '#f06292', '#7ddc6f', '#b794f6', '#ff8a5c', '#5eead4', '#fde68a', '#93c5fd', '#fca5a5', '#d9f99d', '#f0abfc']
const VIEWS = { scope: ['wave', 'Scope'], logic: ['logic', 'Logic'], serial: ['terminal', 'Serial'], screen: ['monitor', 'Screen'] }
const STATES = { angle: value => `${Math.round(value)}°`, rpm: value => `${Math.round(value)} rpm`, state: value => value > 0.5 ? 'on' : 'off', sound: value => value > 0.01 ? '♪' : '' }
const LEVEL_ICONS = { error: 'x', warn: 'alert', info: 'sparkles' }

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
  for (const label of design.labels) {
    if (!nets[label.name] || nets[label.name] === GROUND) continue
    const room = Math.min(...design.labels.filter(other => other !== label).map(other => Math.hypot(other.x - label.x, other.y - label.y)))
    if (!best.has(label.name) || room > best.get(label.name).room) best.set(label.name, { room, spot: [label.x, label.y + 1.9] })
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

export function createSim({ panel, svg, project, getDesign, getNets, onState, onIssue, onFix }) {
  let link = null
  let state = 'off'
  let built = null
  let columns = null
  let stride = 0
  let early = []
  let warnings = []
  let stopped = {}
  let devices = []
  let screens = new Map()
  let native = null
  let view = 'scope'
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
  let isListOpen = false
  panel.innerHTML = `<div class="cv-sim-bar">
      <button type="button" class="btn sm icon" data-sim="play"></button>
      <button type="button" class="btn sm icon" data-sim="again" title="Start again" aria-label="Start again">${icon('refresh')}</button>
      <label class="cv-sim-span" title="Time across the scope">${icon('clock')}<select class="input mono" data-sim="span" aria-label="Time across the scope">${SPANS.map(value => `<option value="${value}">${formatValue(value, 's')}</option>`).join('')}</select></label>
      <span class="mono small muted" data-sim-time></span>
      <div class="cv-seg" role="group" aria-label="View">${Object.entries(VIEWS).map(([name, [glyph, title]]) => `<button type="button" class="btn sm" data-view="${name}" title="${title}" aria-label="${title}">${icon(glyph)}<span>${title}</span></button>`).join('')}</div>
      <span class="cv-grow"></span>
      <button type="button" class="btn sm" data-sim="issues" aria-expanded="false" hidden></button>
      <button type="button" class="btn sm icon" data-sim="close" title="Close" aria-label="Close">${icon('x')}</button>
    </div>
    <div class="cv-sim-issues" hidden></div>
    <div class="cv-sim-live" hidden></div>
    <div class="cv-sim-body"><div class="cv-sim-nets" role="group" aria-label="Nets on the scope"></div><canvas class="cv-sim-scope" role="img" aria-label="Scope"></canvas></div>
    <div class="cv-serial" hidden></div><div class="cv-screens" hidden></div>`
  const scope = createScope($('.cv-sim-scope', panel))
  const screensEl = $('.cv-screens', panel)
  const serialEl = $('.cv-serial', panel)
  const faces = createScreens(screensEl)
  const monitor = createMonitor(serialEl, (device, text) => {
    if (state !== 'running' && state !== 'paused') return toast('Run it first', 'warn')
    link.call('send', { device, text }).catch(error => toast(error.message, 'bad'))
  })
  const netsEl = $('.cv-sim-nets', panel)
  const liveEl = $('.cv-sim-live', panel)
  const issuesEl = $('.cv-sim-issues', panel)
  const timeEl = $('[data-sim-time]', panel)
  const spanEl = $('[data-sim="span"]', panel)
  const playEl = $('[data-sim="play"]', panel)
  const countEl = $('[data-sim="issues"]', panel)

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
    panel.hidden = state === 'off'
    panel.dataset.state = state
    onState(state)
  }
  const present = { scope: true, logic: true, serial: false, screen: false }
  const showView = () => {
    if (!present[view]) view = 'scope'
    for (const button of panel.querySelectorAll('[data-view]')) {
      button.hidden = !present[button.dataset.view]
      button.classList.toggle('on', button.dataset.view === view)
      button.setAttribute('aria-pressed', String(button.dataset.view === view))
    }
    $('.cv-sim-body', panel).hidden = view === 'serial' || view === 'screen'
    serialEl.hidden = view !== 'serial'
    screensEl.hidden = view !== 'screen'
    $('.cv-sim-scope', panel).setAttribute('aria-label', VIEWS[view][1])
  }
  const noteOf = warning => ({ level: 'warn', text: warningText(warning), ids: [built?.owners[warning.instance]].filter(Boolean) })
  const showIssues = () => {
    const list = [...Object.entries(stopped).map(([ref, reason]) => ({ level: 'error', text: `${ref}: firmware stopped, ${reason}`, ids: [built?.owners[ref]].filter(Boolean) })), ...(built?.issues || []), ...warnings.map(noteOf)]
    const level = list.some(issue => issue.level === 'error') ? 'error' : list.some(issue => issue.level === 'warn') ? 'warn' : 'info'
    countEl.hidden = !list.length
    countEl.innerHTML = `${icon(LEVEL_ICONS[level])}${list.length}`
    countEl.title = 'Notes on this run'
    countEl.className = `btn sm cv-sim-${level}`
    countEl.setAttribute('aria-expanded', String(isListOpen))
    issuesEl.hidden = !isListOpen || !list.length
    const partOf = new Map(getDesign().parts.map(part => [part.id, part.part]))
    const isFixable = ({ ids }) => ids.length > 0 && new Set(ids.map(id => partOf.get(id))).size === 1
    const html = list.map(issue => `<div class="cv-sim-row"><button type="button" class="cv-sim-issue cv-sim-${issue.level}" data-ids="${esc(issue.ids.join(' '))}">${icon(LEVEL_ICONS[issue.level])}<span>${esc(issue.text)}</span></button>${isFixable(issue) ? `<button type="button" class="btn sm icon" data-fix="${esc(issue.ids.join(' '))}" title="Set the model" aria-label="Set the model">${icon('pencil')}</button>` : ''}</div>`).join('')
    if (issuesEl.dataset.key !== html) issuesEl.innerHTML = issuesEl.dataset.key = html
  }
  const showNets = () => {
    netsEl.innerHTML = shownNets().map(net => `<button type="button" class="cv-sim-net ${watched.includes(net) ? 'on' : ''}" data-net="${esc(net)}" aria-pressed="${watched.includes(net)}" title="${esc(net)}"><i style="background:${colorOf(net) || 'transparent'}"></i><span>${esc(net)}</span><b class="mono"></b></button>`).join('')
  }
  const showLive = () => {
    liveEl.hidden = !built?.live.length
    liveEl.innerHTML = (built?.live || []).map(({ ref, param, kind, label }, index) => {
      const value = values[`${ref} ${param}`]
      if (kind === 'slider') return `<label class="cv-sim-knob"><span>${esc(ref)}</span><input type="range" min="0" max="100" step="0.5" value="${value}" data-live="${index}" aria-label="${esc(`${ref} ${label}`)}"></label>`
      return `<button type="button" class="btn sm ${value ? 'primary' : ''}" data-live="${index}" aria-pressed="${Boolean(value)}" title="${esc(label)}">${icon(value ? 'check' : 'x')}${esc(ref)}</button>`
    }).join('')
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
    if (!row || state === 'off' || state === 'starting') return
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
    group.setAttribute('class', 'cv-sim-volts')
    group.innerHTML = lightsOf() + [...spots].map(([net, [x, y]]) => `<text data-simnet="${esc(net)}" x="${x}" y="${y}" font-size="1.5"${colorOf(net) ? ` style="fill:${colorOf(net)}"` : ''}>${formatValue(voltsOf(net), 'V')}</text>`).join('')
    svg.append(group)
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
    if (view === 'screen' && row) faces.update(means, native, screens)
    if (view === 'serial' || view === 'screen') return
    const shown = traces()
    const pulses = new Map(view === 'logic' ? shown.map(({ net, column }) => [net, scope.pulse(column, span, time)]) : [])
    for (const button of netsEl.children) {
      const pulse = pulses.get(button.dataset.net)
      $('b', button).textContent = pulse ? `${formatValue(pulse.frequency, 'Hz')} ${Math.round(pulse.duty * 100)}%` : formatValue(voltsOf(button.dataset.net), 'V')
    }
    scope.draw({ traces: shown, span, time, isLogic: view === 'logic' })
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
    built = { ...(built || { nets: {}, live: [], owners: {} }), issues: [{ level: 'error', text: message, ids: [] }, ...(built?.issues || [])] }
    isListOpen = true
    showIssues()
  }
  const onEvent = event => {
    if (!link) return
    if (event.event === 'error') return fail(event.error)
    if (!columns) return early.push(event)
    const { rows } = event
    scope.add(rows)
    if (rows.length) row = rows.slice(-stride)
    gather(rows)
    native = event.native
    for (const screen of unpackScreens(event.screens)) screens.set(screen.index, screen)
    monitor.add(event.serial, event.bauds)
    time = event.time
    if (event.warnings.length !== warnings.length || Object.keys(event.stopped).length !== Object.keys(stopped).length) {
      if (Object.keys(event.stopped).length) isListOpen = true
      warnings = event.warnings
      stopped = event.stopped
      showIssues()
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
    const hadScreen = present.screen
    present.serial = monitor.setup(names) > 0
    present.screen = faces.setup(devices) > 0
    if (present.screen && !hadScreen) view = 'screen'
    showView()
  }

  const start = async () => {
    halt('starting')
    const mine = run
    columns = row = null
    warnings = []
    stopped = {}
    devices = []
    screens = new Map()
    means = null
    weight = before = 0
    time = 0
    scope.reset(0)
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
      for (const { ref, param, value } of built.live) values[`${ref} ${param}`] ??= value
      watched = pickNets(shownNets())
      placeSpots()
      isListOpen = isBroken
      showIssues()
      showNets()
      showLive()
      if (isBroken) return halt('failed')
      span = pickedSpan || spanFor(built.netlist)
      spanEl.value = String(span)
      const netlist = { instances: built.netlist.instances.map(item => {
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
      scope.reset(stride)
      state = 'running'
      showState()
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
    const tab = event.target.closest('[data-view]')
    if (tab) {
      view = tab.dataset.view
      showView()
      return paint()
    }
    const net = event.target.closest('[data-net]')
    if (net) return watch(net.dataset.net)
    const fix = event.target.closest('[data-fix]')
    if (fix) return onFix(fix.dataset.fix.split(' '))
    const issue = event.target.closest('[data-ids]')
    if (issue) return issue.dataset.ids && onIssue(issue.dataset.ids.split(' '))
    const live = event.target.closest('button[data-live]')
    if (live) {
      const { ref, param } = built.live[live.dataset.live]
      setLive(Number(live.dataset.live), values[`${ref} ${param}`] ? 0 : 1)
      return showLive()
    }
    const action = event.target.closest('button[data-sim]')?.dataset.sim
    if (action === 'play') toggle()
    if (action === 'again') start()
    if (action === 'close') close()
    if (action === 'issues') {
      isListOpen = !isListOpen
      showIssues()
    }
  })
  panel.addEventListener('input', event => event.target.matches('input[data-live]') && setLive(Number(event.target.dataset.live), Number(event.target.value)))
  spanEl.addEventListener('change', () => {
    pickedSpan = Number(spanEl.value)
    start()
  })
  showView()
  svg.addEventListener('pointerdown', event => {
    const net = event.target.closest?.('[data-simnet]')?.dataset.simnet
    if (!net) return
    event.stopImmediatePropagation()
    watch(net)
  }, true)

  return {
    open: () => state === 'off' ? start() : close(),
    close,
    repaint: paintLabels,
    changed() {
      if (state === 'off' || state === 'stale') return
      row = null
      halt('stale')
      paintLabels()
    },
    isOpen: () => state !== 'off'
  }
}
