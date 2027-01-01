import { icon } from '../../shell/ui/icons.js'
import { $, esc, toast } from '../../shell/ui/core.js'
import { BOARD_THICKNESS } from '../shared/mesh3d.js'
import { boardInput } from '../shared/physics/measure.js'
import { createSampler } from '../shared/physics/sample.js'
import { harmonicsOf } from '../shared/sim/harmonics.js'
import { isLight, colorOf } from '../shared/sim/displays.js'
import { MAX_SPEED } from '../shared/sim/runner.js'
import { formatValue } from '../shared/sim/value.js'
import { FLOW_GAP, GRADIENT, createCopperMesh, gridColors, gridMesh, heatColor } from './livemesh.js'
import { LIGHTS } from './screens.js'
import { connect, speedOptions } from './simrun.js'

const SAMPLES = 256
const UPDATE_MS = 120
const HEAT_MS = 1200
const SPECTRUM_MS = 700
const FLOW_SPEED = 14
const QUIET = 1e-3
const LEAST_AMPS = 1e-9
const PEAK_FADE = 0.95
const LEAST_RISE = 2
const NEAR = 0.6
const ROWS = { all: 2500, one: 12000 }
const BARS = 20
const USUAL_AIR = 25
const AIR = { open: 'Open air', fan: 'Fan', sealed: 'Sealed box' }
const HEIGHTS = [1, 3, 10, 30]
const KEY = 'aion-board-layer'
const LAYERS = {
  volts: { glyph: 'zap', label: 'Voltage', unit: 'V', curve: 1 },
  amps: { glyph: 'flow', label: 'Current', unit: 'A/mm²', curve: 0.5 },
  drop: { glyph: 'chevronDown', label: 'Drop', unit: 'V', curve: 0.5 },
  ohms: { glyph: 'resistor', label: 'Resistance', unit: 'Ω', curve: 0.5 },
  heat: { glyph: 'thermometer', label: 'Heat', unit: '°C', curve: 1 },
  field: { glyph: 'magnet', label: 'Magnetic', unit: 'T', curve: 0.5 },
  waves: { glyph: 'wave', label: 'Harmonics', unit: 'V', curve: 0.5 }
}

const highest = values => values.reduce((most, value) => Number.isFinite(value) ? Math.max(most, Math.abs(value)) : most, 0)
const show = (value, unit) => unit === '°C' ? `${Math.round(value * 10) / 10} °C` : formatValue(value, unit)

function mergeNotes(list) {
  const merged = new Map()
  for (const note of list) {
    const [, head, tail] = note.text.match(/^(Left out[^:]*): (.+)$/) || []
    const known = head && merged.get(head)
    if (known) Object.assign(known, { text: `${known.text}, ${tail}`, ids: [...known.ids || [], ...note.ids || []] })
    else merged.set(head || note, { ...note })
  }
  return [...merged.values()]
}

export function createBoardSim({ bar, stage, button, source, view }) {
  const saved = localStorage.getItem(KEY)
  const state = { layer: Object.hasOwn(LAYERS, saved) ? saved : 'amps', isFlowing: true, celsius: null, air: null, height: 1, signal: '' }
  let run = null
  let leave = null
  let physics = null
  let layout = null
  let copper = null
  let sampler = createSampler(SAMPLES)
  let live = null
  let heat = null
  let ohms = null
  let waves = new Map()
  let isBusy = false
  let isOpen = false
  let isOpening = false
  let isBuilding = false
  let isGone = false
  let peaks = {}
  let turn = 0
  let updatedAt = 0
  let heatedAt = -HEAT_MS
  let wavedAt = 0
  let notes = []
  let hover = null
  let glows = new Map()
  let amps = new Map()

  bar.innerHTML = `<div class="cv-sim-bar">
      <button type="button" class="btn sm icon" data-board="play"></button>
      <button type="button" class="btn sm icon" data-board="step" title="Step" aria-label="Step">${icon('stepForward')}</button>
      <button type="button" class="btn sm icon" data-board="again" title="Start again" aria-label="Start again">${icon('refresh')}</button>
      <label class="cv-sim-span" title="Simulated time per second">${icon('gauge')}<select class="input mono" data-board="speed" aria-label="Speed">${speedOptions()}</select></label>
      <span class="cv-sep"></span>
      ${Object.entries(LAYERS).map(([name, { glyph, label }]) => `<button type="button" class="btn sm" data-layer="${name}" title="${label}" aria-label="${label}">${icon(glyph)}<span class="cv-blbl">${label}</span></button>`).join('')}
      <span class="cv-sep"></span>
      <button type="button" class="btn sm icon on" data-board="flow" title="Current flow" aria-label="Current flow" aria-pressed="true">${icon('flow')}</button>
      <label class="cv-sim-span" title="Air temperature">${icon('thermometer')}<input class="input mono" data-board="celsius" type="number" min="-60" max="150" step="5" aria-label="Air temperature in °C"></label>
      <select class="input cv-board-air" data-board="air" title="Air" aria-label="Air">${Object.entries(AIR).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>
      <span class="cv-sim-end">
        <span class="cv-sim-read mono small muted" data-board-time></span>
        <span class="cv-sim-read mono small muted" data-board-pace></span>
        <button type="button" class="btn sm icon" data-board="close" title="Close" aria-label="Close">${icon('x')}</button>
      </span>
    </div>`
  const report = document.createElement('section')
  report.className = 'cv-phys'
  report.hidden = true
  report.setAttribute('aria-label', 'Board check')
  report.innerHTML = '<div class="cv-phys-facts mono"></div><div class="cv-phys-list"></div>'
  const legend = document.createElement('section')
  legend.className = 'cv-phys-legend'
  legend.hidden = true
  legend.setAttribute('aria-label', 'Scale')
  legend.innerHTML = `<div class="cv-phys-head"><b></b><select class="input" data-board="height" aria-label="Height over the board">${HEIGHTS.map(value => `<option value="${value}">${value} mm above</option>`).join('')}</select><select class="input mono" data-board="signal" aria-label="Signal"></select></div>
    <canvas class="cv-phys-bars" role="img" aria-label="Harmonics"></canvas><div class="cv-phys-scale" style="background:${GRADIENT}"></div><div class="cv-phys-marks mono"><span></span><span></span><span></span></div>`
  const tip = document.createElement('div')
  tip.className = 'cv-sim-tip mono'
  tip.hidden = true
  stage.append(report, legend, tip)
  const refOf = id => run.design?.parts.find(part => part.id === id)?.ref
  const control = name => bar.querySelector(`[data-board="${name}"]`) || legend.querySelector(`[data-board="${name}"]`)
  const [factsEl, listEl] = report.children
  const barsEl = $('.cv-phys-bars', legend)
  const timeEl = $('[data-board-time]', bar)
  const paceEl = $('[data-board-pace]', bar)

  const scaleOf = (name, found) => {
    peaks[name] = Math.max(found, (peaks[name] || 0) * PEAK_FADE)
    return peaks[name] || 1
  }
  const showLegend = (low, high) => {
    const { label, unit, curve } = LAYERS[state.layer]
    $('b', legend).textContent = label
    const marks = [0, 0.5, 1].map(share => low + (high - low) * share ** (1 / curve))
    $('.cv-phys-marks', legend).querySelectorAll('span').forEach((element, index) => { element.textContent = show(marks[index], unit) })
    control('height').hidden = state.layer !== 'field'
    control('signal').hidden = barsEl.hidden = state.layer !== 'waves'
    legend.hidden = !isOpen || !layout
  }
  const showState = () => {
    const name = run?.state || 'off'
    const isRunning = name === 'running'
    const play = control('play')
    play.innerHTML = name === 'starting' || isBuilding ? '<span class="spin"></span>' : icon(isRunning ? 'pause' : 'play')
    play.title = isRunning ? 'Pause' : 'Run'
    play.setAttribute('aria-label', play.title)
    play.classList.toggle('primary', !isRunning)
    bar.dataset.state = isBuilding ? 'building' : name
    bar.hidden = !isOpen
    button?.classList.toggle('primary', isOpen)
    button?.setAttribute('aria-pressed', String(isOpen))
    for (const element of bar.querySelectorAll('[data-layer]')) {
      const isOn = element.dataset.layer === state.layer
      element.classList.toggle('on', isOn)
      element.setAttribute('aria-pressed', String(isOn))
    }
    control('flow').classList.toggle('on', state.isFlowing)
    control('flow').setAttribute('aria-pressed', String(state.isFlowing))
  }
  const showReport = () => {
    const found = mergeNotes([...notes.filter(({ level }) => level !== 'info'), ...(heat?.found || [])])
    report.hidden = !isOpen || !(found.length || heat)
    factsEl.textContent = heat ? [`${show(heat.max, '°C')} max`, formatValue(heat.watts, 'W'), `${formatValue(heat.copperWatts, 'W')} copper`].join(' · ') : ''
    const isGood = heat && found.every(({ level }) => level === 'info')
    listEl.innerHTML = (isGood ? `<div class="cv-phys-item cv-phys-good">${icon('check')}<span>No problem found</span></div>` : '') + found.map(({ level, text }, index) => `<button type="button" class="cv-phys-item cv-sim-${level}" data-found="${index}">${icon(level === 'info' ? 'thermometer' : 'alert')}<span>${esc(text)}</span></button>`).join('')
    report.found = found
  }

  const tints = () => {
    const boxes = view.boxes()
    const colors = new Uint8Array(Math.max(1, ...boxes.map(({ index }) => index + 1)) * 4)
    const temps = new Map(heat?.temps || [])
    const low = heat?.celsius ?? 0
    for (const { index, part: { ref, x, y, side } } of boxes) {
      const glow = glows.get(ref)
      const celsius = state.layer === 'heat' && heat ? temps.get(ref)?.chip ?? temps.get(ref)?.board ?? celsiusAt([x, y], side === 'B' ? -1 : 1) : NaN
      const color = Number.isFinite(celsius) ? heatColor((celsius - low) / Math.max(LEAST_RISE, peaks.heat - low)) : null
      if (color) colors.set([...color.map(value => value * 255), 190], index * 4)
      else if (glow) colors.set([...glow.color, 255 * Math.min(1, glow.level) * 0.9], index * 4)
    }
    view.setTints(colors)
  }
  const speedOf = index => {
    const peak = peaks.flow || 0
    const share = peak > LEAST_AMPS ? Math.abs(live.now[index]) / peak : 0
    return share < QUIET ? 0 : Math.sign(live.now[index]) * FLOW_SPEED * Math.sqrt(share)
  }
  const paint = () => {
    if (!isOpen || !layout || !live) return
    const { curve } = LAYERS[state.layer]
    const { tracks, cells } = layout
    const share = (value, peak) => (Math.abs(value) / peak) ** curve
    const flow = state.isFlowing ? speedOf : null
    peaks.flow = highest(live.now)
    let [low, high] = [0, 1]
    const byNode = (values, peak) => ({ trackShare: (index, end) => share(values[end ? tracks[index].b : tracks[index].a], peak), cellShare: index => share(values[cells[index].node], peak) })
    let shares = { trackShare: () => 0.02, cellShare: () => NaN, trackAlpha: state.layer === 'heat' ? 0.03 : 1 }
    if (state.layer === 'volts') shares = byNode(live.potential, high = scaleOf('volts', highest(live.potential)))
    if (state.layer === 'drop') shares = byNode(live.drop, high = scaleOf('drop', highest(live.drop)))
    if (state.layer === 'ohms' && ohms) shares = byNode(ohms, high = highest(ohms) || 1)
    if (state.layer === 'amps') {
      const density = tracks.map((track, index) => live.rms[index] / (track.width * layout.thickness[track.layer]))
      high = scaleOf('amps', Math.max(highest(density), highest(live.density)))
      shares = { trackShare: index => share(density[index], high), cellShare: index => share(live.density[index], high) }
    }
    if (state.layer === 'waves') {
      high = scaleOf('waves', highest([...waves.values()]))
      const shareOf = net => waves.has(net) ? share(waves.get(net), high) : NaN
      shares = { trackShare: index => shareOf(tracks[index].net), cellShare: index => shareOf(cells[index].net) }
    }
    copper.paint({ ...shares, speedOf: flow })
    const { x, y, w, h } = view.frame()
    let plane = new Float32Array(0)
    let maps = null
    if (state.layer === 'heat' && heat) {
      low = heat.celsius
      high = low + Math.max(LEAST_RISE, heat.max - low)
      peaks.heat = high
      const shareOf = value => (value - low) / (high - low)
      maps = { cols: heat.grid.cols, sides: { F: gridColors(heat.grid, heat.faces.F, shareOf), B: gridColors(heat.grid, heat.faces.B, shareOf) } }
    }
    if (state.layer === 'field' && live.field) {
      const { cols, rows, values } = live.field
      high = scaleOf('field', highest(values))
      plane = gridMesh({ cols, rows, x, y, dx: w / cols, dy: h / rows }, { values, z: BOARD_THICKNESS / 2 + state.height, shareOf: value => share(value, high), alpha: level => 0.15 + 0.6 * Math.min(1, level) }, view.toBoard)
    }
    view.setLive({ copper, maps, plane, gap: FLOW_GAP, isMoving: Boolean(flow) && run.state === 'running' })
    tints()
    showLegend(low, high)
  }

  const seriesOf = (column, limit) => {
    const trace = run.record.trace()
    if (!trace) return null
    const count = trace.count()
    const first = Math.max(0, count - limit)
    return { count: count - first, timeAt: index => trace.at(first + index, 0), at: index => trace.at(first + index, column) }
  }
  const columnsOfPart = ref => run.probe.devices.find(device => refOf(device.id) === ref || device.name === ref)
  const drawBars = () => {
    const signal = state.signal || run.nets()[0]
    const device = signal?.startsWith('I ') && columnsOfPart(signal.slice(2))
    const column = device ? device.ends[0].current : run.probe.columnOf(signal)
    const series = column !== undefined && seriesOf(column, ROWS.one)
    const found = series && harmonicsOf(series, BARS)
    const ratio = devicePixelRatio || 1
    const [width, height] = [barsEl.clientWidth, barsEl.clientHeight]
    if (!width) return
    Object.assign(barsEl, { width: width * ratio, height: height * ratio })
    const context = barsEl.getContext('2d')
    context.scale(ratio, ratio)
    const style = getComputedStyle(barsEl)
    context.font = `10.5px ${style.fontFamily}`
    context.fillStyle = style.getPropertyValue('--text-2')
    const unit = device ? 'A' : 'V'
    const title = !found ? '' : found.frequency ? `${formatValue(found.frequency, 'Hz')} · THD ${Math.round(found.thd * 1000) / 10}%` : `DC ${formatValue(found.dc, unit)} · ripple ${formatValue(found.ac, unit)}`
    context.fillText(title, 2, 11)
    barsEl.dataset.title = title
    if (!found?.peaks.length) return
    const most = highest(found.peaks) || 1
    const step = width / BARS
    const floor = height - 14
    found.peaks.forEach((peak, index) => {
      const size = Math.max(1, peak / most * (floor - 18))
      context.fillStyle = `rgb(${heatColor(0.25 + 0.65 * peak / most).map(value => Math.round(value * 255)).join(' ')})`
      context.fillRect(index * step + 1.5, floor - size, step - 3, size)
      if (index % 4 && index) return
      context.fillStyle = style.getPropertyValue('--muted')
      context.fillText(String(index + 1), index * step + 2, height - 2)
    })
  }
  const showSignals = () => {
    const names = run.nets()
    const parts = run.probe.devices.map(({ id }) => refOf(id)).filter((ref, index, all) => ref && all.indexOf(ref) === index)
    if (!names.includes(state.signal) && !parts.some(ref => state.signal === `I ${ref}`)) state.signal = names[0] || ''
    control('signal').innerHTML = `<optgroup label="Voltage">${names.map(net => `<option value="${esc(net)}">${esc(net)}</option>`).join('')}</optgroup><optgroup label="Current">${parts.map(ref => `<option value="I ${esc(ref)}">I ${esc(ref)}</option>`).join('')}</optgroup>`
    control('signal').value = state.signal
  }
  const listen = () => {
    if (state.layer !== 'waves' || !run?.probe || performance.now() - wavedAt < SPECTRUM_MS) return
    wavedAt = performance.now()
    waves = new Map(run.nets().flatMap(net => {
      const found = run.probe.columnOf(net) !== undefined && harmonicsOf(seriesOf(run.probe.columnOf(net), ROWS.all), 1)
      return found ? [[net, found.rest]] : []
    }))
    drawBars()
  }

  const readParts = ({ rows, weights, stride }) => {
    const total = weights.reduce((sum, value) => sum + value, 0)
    glows = new Map()
    amps = new Map()
    for (const device of run.probe.devices) {
      let sum = 0
      for (let row = 0; row < weights.length; row++) sum += run.probe.amps(rows.subarray(row * stride, (row + 1) * stride), device) ** 2 * weights[row]
      const ref = refOf(device.id)
      amps.set(ref, Math.max(amps.get(ref) || 0, Math.sqrt(sum / total)))
    }
    for (const device of run.devices) {
      if (device.model !== 'led' && device.model !== 'rgb_led') continue
      const ref = refOf(run.built.owners[device.name])
      let level = 0
      const color = [0, 0, 0]
      for (const [name, column] of Object.entries(device.outputs)) {
        if (!isLight(name)) continue
        let sum = 0
        for (let row = 0; row < weights.length; row++) sum += rows[row * stride + column] * weights[row]
        const mean = Math.min(1, Math.max(0, sum / total))
        const ink = { glow_r: LIGHTS.red, glow_g: LIGHTS.green, glow_b: LIGHTS.blue }[name] || LIGHTS[colorOf(device)]
        level = Math.max(level, mean)
        for (let channel = 0; channel < 3; channel++) color[channel] = Math.min(255, color[channel] + parseInt(ink.slice(1 + channel * 2, 3 + channel * 2), 16) * mean)
      }
      if (level > 0.02) glows.set(ref, { level: Math.sqrt(level), color: color.map(value => Math.min(255, value / Math.sqrt(level))) })
    }
  }
  const fail = error => {
    notes = [...notes, { level: 'error', text: error.message }]
    showReport()
  }
  const work = async () => {
    const now = performance.now()
    if (isBusy || !layout || now - updatedAt < UPDATE_MS) return
    const mine = turn
    isBusy = true
    updatedAt = now
    try {
      const sample = sampler.take()
      if (sample.weights.length) {
        readParts(sample)
        const found = await physics.call('update', { sample: { ...sample, tau: run.span / 2 }, height: state.layer === 'field' ? state.height : 0 }, [])
        if (mine !== turn) return
        if (found) live = found
      }
      if (live && performance.now() - heatedAt > HEAT_MS) {
        const found = await physics.call('heat', { celsius: state.celsius, air: state.air })
        if (mine !== turn) return
        heat = found
        heatedAt = performance.now()
        showReport()
      }
      if (live && state.layer === 'ohms' && !ohms) {
        const found = await physics.call('resistance')
        if (mine !== turn) return
        ohms = found
      }
      listen()
      paint()
      refreshTip()
      view.refresh()
    } catch (error) {
      if (mine === turn) {
        fail(error)
        layout = null
        showState()
      }
    } finally {
      if (mine === turn) isBusy = false
    }
  }

  const build = async () => {
    const mine = ++turn
    physics?.close()
    layout = live = heat = ohms = copper = null
    isBusy = isBuilding = false
    peaks = {}
    waves = new Map()
    glows = new Map()
    sampler = createSampler(SAMPLES)
    view.setLive(null)
    legend.hidden = true
    showReport()
    showState()
    const pcb = view.design()
    if (!isOpen || !run.probe || !pcb) return
    sampler.reset(run.stride)
    physics = connect(() => {}, './physics-worker.js')
    isBuilding = true
    showState()
    try {
      const made = await physics.call('build', JSON.parse(JSON.stringify(boardInput(run.design, pcb, run.built, run.probe))))
      if (mine !== turn) return
      layout = { ...made, outline: view.frame() }
      if (state.celsius === null) {
        state.celsius = pcb.environment ? made.environment.temps.at(-1) : USUAL_AIR
        state.air = made.environment.air
        control('celsius').value = state.celsius
        control('air').value = state.air
      }
      if (!made.tracks.length) fail(new Error('No tracks to follow, route the board first'))
      copper = createCopperMesh(layout, view.toBoard)
      isBuilding = false
      showSignals()
      showState()
      heatedAt = -HEAT_MS
      work()
    } catch (error) {
      if (mine !== turn) return
      isBuilding = false
      showState()
      fail(error)
    }
  }

  const detach = () => {
    turn++
    leave?.()
    leave = null
    physics?.close()
    physics = null
    layout = live = heat = copper = null
    isBusy = isBuilding = false
    view.setLive(null)
    tip.hidden = true
    view.refreshControls()
  }
  const attach = next => {
    leave?.()
    run = next
    leave = run.on({
      state(name) {
        if (name === 'off') return shut()
        if (name === 'running' && layout) paint()
        showState()
      },
      reset() {
        notes = []
        turn++
        layout = live = heat = null
        view.setLive(null)
        showReport()
      },
      note({ entries }) {
        notes = [...notes, ...entries]
        showReport()
      },
      ready() {
        build()
        view.refreshControls()
      },
      frame({ rows }) {
        sampler.add(rows)
        timeEl.textContent = formatValue(run.time, 's', 4)
        paceEl.textContent = run.pace === null ? '' : `${formatValue(run.pace, 's', 2)}/s`
        work()
      }
    })
    if (run.isLive()) build()
    view.refreshControls()
  }
  const shut = () => {
    if (!isOpen) return
    isOpen = false
    detach()
    report.hidden = legend.hidden = true
    showState()
  }
  const close = () => {
    const own = source.isOwn() ? run : null
    shut()
    own?.close()
  }
  const open = async () => {
    if (isOpen || isOpening) return
    isOpening = true
    const next = await source.run().catch(error => toast(error.message, 'bad'))
    isOpening = false
    if (!next || isOpen || isGone) return
    isOpen = true
    attach(next)
    if (!run.isLive() && run.state !== 'starting') run.start()
    showState()
  }
  const restart = async options => {
    const next = await source.run().catch(error => toast(error.message, 'bad'))
    if (next && next === run && isOpen && run.state !== 'starting') run.start(options)
  }

  const nearest = ([x, y], side) => {
    const layer = side > 0 ? 'F.Cu' : 'B.Cu'
    let best = { away: NEAR, kind: null }
    layout.tracks.forEach((track, index) => {
      if (track.layer !== layer) return
      const [dx, dy] = [track.to[0] - track.from[0], track.to[1] - track.from[1]]
      const ratio = Math.max(0, Math.min(1, ((x - track.from[0]) * dx + (y - track.from[1]) * dy) / (dx * dx + dy * dy || 1)))
      const away = Math.max(0, Math.hypot(x - track.from[0] - dx * ratio, y - track.from[1] - dy * ratio) - track.width / 2)
      if (away < best.away) best = { away, kind: 'track', index, ratio }
    })
    if (best.kind) return best
    const cell = layout.cells.findIndex(item => item.layer === layer && x >= item.x && x < item.x + item.size && y >= item.y && y < item.y + item.size)
    return cell < 0 ? null : { kind: 'cell', index: cell }
  }
  const celsiusAt = ([x, y], side) => {
    const { cols, rows, dx, dy } = heat.grid
    const [column, row] = [Math.floor((x - heat.grid.x) / dx), Math.floor((y - heat.grid.y) / dy)]
    return column < 0 || row < 0 || column >= cols || row >= rows ? NaN : heat.faces[side > 0 ? 'F' : 'B'][row * cols + column]
  }
  const warmth = (at, side) => {
    const celsius = heat ? celsiusAt(at, side) : NaN
    return Number.isFinite(celsius) ? show(celsius, '°C') : ''
  }
  const describe = () => {
    if (!live || !hover) return ''
    const found = nearest(hover.at, hover.side)
    const field = state.layer === 'field' && live.field
    const near = field ? show(field.values[Math.min(field.rows - 1, Math.max(0, Math.floor((hover.at[1] - layout.outline.y) / layout.outline.h * field.rows))) * field.cols + Math.min(field.cols - 1, Math.max(0, Math.floor((hover.at[0] - layout.outline.x) / layout.outline.w * field.cols)))], 'T') : ''
    if (!found) return [near, warmth(hover.at, hover.side)].filter(Boolean).join(' · ')
    const item = found.kind === 'track' ? layout.tracks[found.index] : layout.cells[found.index]
    const node = found.kind === 'track' ? found.ratio > 0.5 ? item.b : item.a : item.node
    const current = found.kind === 'track' ? formatValue(live.rms[found.index], 'A') : formatValue(live.density[found.index], 'A/mm²')
    return [item.net, formatValue(live.potential[node], 'V'), current, `${formatValue(Math.abs(live.drop[node]), 'V')} drop`, ohms && formatValue(ohms[node], 'Ω'), near, warmth(hover.at, hover.side)].filter(Boolean).join(' · ')
  }
  const refreshTip = () => {
    const text = isOpen ? describe() : ''
    tip.hidden = !text
    if (!text) return
    tip.textContent = text
    tip.style.left = `${Math.max(4, Math.min(hover.x + 14, stage.clientWidth - tip.offsetWidth - 4))}px`
    tip.style.top = `${Math.max(4, Math.min(hover.y + 16, stage.clientHeight - tip.offsetHeight - 4))}px`
  }

  const setLayer = name => {
    state.layer = name
    localStorage.setItem(KEY, name)
    updatedAt = wavedAt = 0
    showState()
    paint()
    if (run?.state === 'paused' && layout) work()
  }
  const actions = {
    play: () => run.isLive() ? run.toggle() : restart(),
    step: () => run.isLive() ? run.step() : restart({ isPaused: true }),
    again: () => restart(),
    close,
    flow() {
      state.isFlowing = !state.isFlowing
      showState()
      paint()
    }
  }
  bar.addEventListener('click', event => {
    const pressed = event.target.closest('button')
    if (!pressed) return
    if (pressed.dataset.layer) return setLayer(pressed.dataset.layer)
    actions[pressed.dataset.board]?.()
  })
  const reheat = () => {
    heatedAt = -HEAT_MS
    updatedAt = 0
    work()
  }
  const changes = {
    speed: value => run.setSpeed(value === 'auto' || value === MAX_SPEED ? value : Number(value)),
    celsius(value) {
      const number = Number(value)
      if (value === '' || !(number >= -60 && number <= 150)) {
        control('celsius').value = state.celsius
        return toast('Air is -60 to 150 °C', 'warn')
      }
      state.celsius = number
      reheat()
    },
    air(value) {
      state.air = value
      reheat()
    },
    height(value) {
      state.height = Number(value)
      peaks.field = updatedAt = 0
      work()
    },
    signal(value) {
      state.signal = value
      drawBars()
    }
  }
  for (const host of [bar, legend]) host.addEventListener('change', ({ target }) => changes[target.dataset.board]?.(target.value))
  legend.addEventListener('pointerdown', event => event.stopPropagation())
  listEl.addEventListener('click', event => {
    const found = report.found?.[event.target.closest('[data-found]')?.dataset.found]
    const at = found?.at || found?.ids?.map(id => view.placeOf(refOf(id))).find(Boolean)
    if (at) view.lookAt(at)
  })
  showState()

  return {
    open,
    close,
    toggle: () => isOpen ? close() : open(),
    isOpen: () => isOpen,
    follow(next) {
      if (isOpen) return
      isOpen = true
      attach(next)
      showState()
    },
    changed() {
      if (isOpen && run.isLive()) build()
    },
    repaint: () => paint(),
    hover(next) {
      hover = next
      if (isOpen) refreshTip()
    },
    valuesOf(ref) {
      if (!isOpen || !live || !run.probe) return ''
      if (!amps.has(ref)) return 'not simulated'
      const watts = live?.watts.filter(([name]) => name === ref).reduce((sum, [, value]) => sum + value, 0)
      const temp = new Map(heat?.temps || []).get(ref)
      return [formatValue(amps.get(ref), 'A'), watts === undefined ? '' : formatValue(Math.abs(watts), 'W'), temp ? show(temp.chip ?? temp.board, '°C') : ''].filter(Boolean).join(' · ')
    },
    controlsOf: ref => isOpen && run.built ? run.built.live.map((item, index) => ({ ...item, index, value: run.values[`${item.ref} ${item.param}`] })).filter(({ id }) => refOf(id) === ref) : [],
    setLive: (index, value) => run.setLive(index, value).catch(error => toast(error.message, 'bad')),
    destroy() {
      isGone = true
      if (source.isOwn()) run?.close()
      isOpen = false
      detach()
    }
  }
}
