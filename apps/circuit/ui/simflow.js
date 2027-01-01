import { esc } from '../../shell/ui/core.js'
import { lineDistance, partBox } from '../shared/edit.js'
import { createFlow, stateOf } from '../shared/sim/flow.js'
import { formatValue } from '../shared/sim/value.js'

const DOT_GAP = 2.4
const DOT_SPEED = 9
const QUIET = 1e-3
const LEAST_AMPS = 1e-9
const PIN = 0.85
const NEAR = { pin: 0.9, wire: 0.7 }

const mix = (color, share) => `color-mix(in oklch, var(${color}) ${Math.round(Math.min(1, share) * 100)}%, var(--muted))`
const colors = {
  volts: (value, peak) => mix(value >= 0 ? '--good' : '--bad', peak ? Math.abs(value) / peak : 0),
  amps: (value, peak) => mix('--warn', peak ? Math.sqrt(Math.abs(value) / peak) : 0)
}

const isSupply = port => port === 'vcc' || port === 'vdd'

export function createFlowLayer(svg, tip) {
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  group.setAttribute('class', 'cv-sim-flow')
  let flow = null
  let run = null
  let view = null
  let lines = []
  let dots = []
  let squares = []
  let boxes = []
  let speeds = []
  let offsets = []
  let amps = []
  let pins = new Map()
  let row = null
  let frame = 0
  let last = 0
  let pointer = null

  const animate = now => {
    frame = 0
    const seconds = Math.min(0.1, (now - last) / 1000)
    last = now
    dots.forEach((dot, index) => {
      if (!speeds[index]) return
      offsets[index] = (offsets[index] - speeds[index] * seconds) % DOT_GAP
      dot.style.strokeDashoffset = offsets[index].toFixed(3)
    })
    if (view?.flow && run?.state === 'running' && group.isConnected) frame = requestAnimationFrame(animate)
  }
  const wake = () => {
    if (frame || !view?.flow || run?.state !== 'running' || !group.isConnected) return
    last = performance.now()
    frame = requestAnimationFrame(animate)
  }
  const railOf = part => {
    const own = run.probe.devices.find(({ id, ends }) => id === part && ends.some(({ port, volts }) => isSupply(port) && volts >= 0))
    if (own) return row[own.ends.find(({ port }) => isSupply(port)).volts]
    return run.built.rails.reduce((most, net) => Math.max(most, run.probe.netVolts(row, net) || 0), 0)
  }

  const describe = ([x, y]) => {
    const pin = flow.pins.find(item => Math.hypot(item.x - x, item.y - y) < NEAR.pin)
    const net = name => `${name} · ${formatValue(run.probe.netVolts(row, name), 'V')}`
    if (pin) return `${pin.key} · ${net(flow.netOf.get(pin.key))} · ${formatValue(Math.abs(pins.get(pin.key) || 0), 'A')}`
    const wire = flow.edges.findIndex(({ from, to }) => lineDistance([from, to], [x, y]) < NEAR.wire)
    if (wire >= 0) return `${net(flow.edges[wire].net)} · ${formatValue(Math.abs(amps[wire]), 'A')}`
    const box = boxes.find(({ area: [x1, y1, x2, y2] }) => x > x1 && x < x2 && y > y1 && y < y2)
    if (!box) return ''
    const watts = box.devices.reduce((sum, device) => sum + run.probe.wattsOf(row, device), 0)
    const most = Math.max(...box.devices.map(device => run.probe.amps(row, device)))
    return [box.ref, box.volts(), formatValue(most, 'A'), formatValue(Math.abs(watts), 'W')].filter(Boolean).join(' · ')
  }
  const showTip = () => {
    const isOn = pointer && row && group.isConnected
    const text = isOn ? describe(pointer.at) : ''
    tip.hidden = !text
    if (!text) return
    tip.textContent = text
    const outer = tip.parentElement.getBoundingClientRect()
    tip.style.left = `${Math.max(4, Math.min(pointer.x - outer.left + 14, outer.width - tip.offsetWidth - 4))}px`
    tip.style.top = `${Math.max(4, Math.min(pointer.y - outer.top + 16, outer.height - tip.offsetHeight - 4))}px`
  }
  svg.addEventListener('pointermove', event => {
    if (!row) return
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse())
    pointer = event.buttons ? null : { at: [x, y], x: event.clientX, y: event.clientY }
    showTip()
  })
  svg.addEventListener('pointerleave', () => {
    pointer = null
    showTip()
  })

  return {
    setup(source, nets) {
      run = source
      const { design } = run
      flow = createFlow(design, nets)
      const lineOf = ({ from, to, net }, name) => `<path class="${name}" data-net="${esc(net)}" d="M${from.join(' ')}L${to.join(' ')}"/>`
      group.innerHTML = `<g class="cv-flow-wires">${flow.edges.map(edge => lineOf(edge, 'cv-flow-wire')).join('')}</g><g class="cv-flow-dots">${flow.edges.map(edge => lineOf(edge, 'cv-flow-dot')).join('')}</g><g class="cv-flow-pins">${flow.pins.map(({ key, x, y }) => `<path data-simpin="${esc(key)}" d="M${x - PIN / 2} ${y - PIN / 2}h${PIN}v${PIN}h${-PIN}z"/>`).join('')}</g>`
      ;[lines, dots, squares] = [...group.children].map(element => [...element.children])
      offsets = flow.edges.map(() => 0)
      speeds = flow.edges.map(() => 0)
      const owners = Map.groupBy(run.probe.devices, ({ id }) => id)
      boxes = design.parts.filter(({ id }) => owners.has(id)).map(part => {
        const devices = owners.get(part.id)
        const ends = devices.length === 1 && devices[0].ends.length === 2 ? devices[0].ends : null
        return { ref: part.ref, area: partBox(design, part), devices, volts: () => ends ? formatValue(Math.abs(ends.reduce((sum, { volts }, index) => sum + (volts < 0 ? 0 : row[volts]) * (index ? -1 : 1), 0)), 'V') : '' }
      })
      const parts = new Map(design.parts.map(part => [part.ref, part.id]))
      flow.pins.forEach((pin, index) => { squares[index].part = parts.get(pin.ref) })
    },
    update(means, wanted) {
      row = means
      view = wanted
      if (!row || !flow) return
      pins = run.probe.pinCurrents(row)
      amps = flow.currents(pins)
      const peak = amps.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
      const volts = flow.edges.map(({ net }) => run.probe.netVolts(row, net))
      const top = volts.reduce((most, value) => Math.max(most, Math.abs(value) || 0), 0)
      const [wires, dotted, pinned] = group.children
      wires.style.display = view.wires === 'off' ? 'none' : ''
      dotted.style.display = view.flow ? '' : 'none'
      pinned.style.display = view.pins ? '' : 'none'
      if (view.wires !== 'off') lines.forEach((line, index) => { line.style.stroke = view.wires === 'volts' ? colors.volts(volts[index] || 0, top) : colors.amps(amps[index], peak) })
      if (view.flow) dots.forEach((dot, index) => {
        const share = peak > LEAST_AMPS ? Math.abs(amps[index]) / peak : 0
        speeds[index] = share < QUIET ? 0 : Math.sign(amps[index]) * DOT_SPEED * Math.sqrt(share)
        dot.style.display = speeds[index] ? '' : 'none'
      })
      if (view.pins) {
        const rails = new Map()
        flow.pins.forEach(({ key }, index) => {
          const { part } = squares[index]
          if (!rails.has(part)) rails.set(part, railOf(part))
          squares[index].dataset.state = stateOf(run.probe.netVolts(row, flow.netOf.get(key)), rails.get(part))
        })
      }
      wake()
      showTip()
    },
    show(before) {
      if (group.parentNode !== svg || group.nextSibling !== before) svg.insertBefore(group, before || null)
      wake()
    },
    hide() {
      row = null
      group.remove()
      tip.hidden = true
    }
  }
}
