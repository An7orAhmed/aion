import { axesOf } from './orbit.js'
import { AXIS_COLORS } from './gizmo.js'

const SIZE = 92
const REACH = 32
const TURN = Math.PI / 2
const ENDS = [
  { axis: 0, sign: 1, title: 'Right', pose: { yaw: TURN, pitch: 0.02 } }, { axis: 0, sign: -1, title: 'Left', pose: { yaw: -TURN, pitch: 0.02 } },
  { axis: 1, sign: 1, title: 'Back', pose: { yaw: Math.PI, pitch: 0.02 } }, { axis: 1, sign: -1, title: 'Front', pose: { yaw: 0, pitch: 0.02 } },
  { axis: 2, sign: 1, title: 'Top', pose: { yaw: 0, pitch: TURN } }, { axis: 2, sign: -1, title: 'Bottom', pose: { yaw: 0, pitch: -TURN } }
]

export function createTriad(host, orbit, look) {
  host.innerHTML = `<svg viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}"><circle class="cs-ball" cx="${SIZE / 2}" cy="${SIZE / 2}" r="${SIZE / 2 - 1}"/><g></g></svg>`
  const group = host.querySelector('g')
  let drag = null

  const draw = () => {
    const { right, up, back } = axesOf(orbit.pose)
    group.innerHTML = ENDS.map((end, index) => ({ ...end, index, x: SIZE / 2 + right[end.axis] * end.sign * REACH, y: SIZE / 2 - up[end.axis] * end.sign * REACH, near: back[end.axis] * end.sign }))
      .sort((a, b) => a.near - b.near)
      .map(({ axis, sign, title, index, x, y, near }) => `<g data-end="${index}" style="--axis:${AXIS_COLORS[axis]};opacity:${(0.72 + near * 0.28).toFixed(2)}"><title>${title}</title>${sign > 0 ? `<line x1="${SIZE / 2}" y1="${SIZE / 2}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>` : ''}<circle class="${sign > 0 ? 'on' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9"/><text x="${x.toFixed(1)}" y="${y.toFixed(1)}">${sign > 0 ? 'XYZ'[axis] : ''}</text></g>`).join('')
  }

  host.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    event.preventDefault()
    host.setPointerCapture(event.pointerId)
    drag = { x: event.clientX, y: event.clientY, yaw: orbit.pose.yaw, pitch: orbit.pose.pitch, end: event.target.closest('[data-end]')?.dataset.end, moved: false }
  })
  host.addEventListener('pointermove', event => {
    if (!drag) return
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y]
    if (!drag.moved && Math.hypot(dx, dy) < 4) return
    drag.moved = true
    orbit.turn(drag.yaw - dx * 0.02, drag.pitch + dy * 0.02)
  })
  host.addEventListener('pointerup', () => {
    if (drag && !drag.moved && drag.end) look(ENDS[drag.end].pose)
    drag = null
  })
  host.addEventListener('pointercancel', () => (drag = null))
  return { draw }
}
