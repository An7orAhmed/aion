import { cross, dot, unit } from '../../circuit/ui/gl3d.js'

export const TANGENT = Math.tan(0.3)
const POLE = Math.PI / 2
const MOVE_MS = 320
export const PRESETS = {
  iso: { label: 'Iso', yaw: -0.58, pitch: 0.6 },
  front: { label: 'Front', yaw: 0, pitch: 0.02 },
  right: { label: 'Right', yaw: POLE, pitch: 0.02 },
  back: { label: 'Back', yaw: Math.PI, pitch: 0.02 },
  top: { label: 'Top', yaw: 0, pitch: POLE },
  under: { label: 'Under', yaw: -0.58, pitch: -0.7 }
}

const clamp = (value, low, high) => Math.max(low, Math.min(high, value))

export function axesOf({ yaw, pitch }) {
  const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)]
  const right = [cy, sy, 0]
  const back = [cp * sy, -cp * cy, sp]
  return { right, back, up: cross(back, right) }
}

export function createOrbit(canvas, draw) {
  const pose = { ...PRESETS.iso, target: [0, 0, 0], distance: 200 }
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let move = null
  let frame = 0
  let limit = 1000

  const aspect = () => canvas.clientWidth / Math.max(1, canvas.clientHeight)
  const camera = () => {
    const axes = axesOf(pose)
    return { ...axes, eye: pose.target.map((value, k) => value + axes.back[k] * pose.distance), distance: pose.distance, tangent: TANGENT, aspect: aspect() }
  }

  const tick = now => {
    frame = 0
    if (move) {
      const t = clamp((now - move.start) / MOVE_MS, 0, 1)
      const ease = 1 - (1 - t) ** 3
      const mix = (from, to) => from + (to - from) * ease
      for (const key of ['yaw', 'pitch', 'distance']) pose[key] = mix(move.from[key], move.to[key])
      pose.target = move.from.target.map((value, k) => mix(value, move.to.target[k]))
      if (t === 1) move = null
    }
    draw()
    if (move) refresh()
  }
  const refresh = () => {
    if (!frame && frame !== null) frame = requestAnimationFrame(tick)
  }

  const goTo = (to, instant) => {
    const yaw = to.yaw ?? pose.yaw
    const goal = { pitch: pose.pitch, distance: pose.distance, target: pose.target, ...to, yaw: yaw + Math.round((pose.yaw - yaw) / (Math.PI * 2)) * Math.PI * 2 }
    if (instant || calm.matches) {
      move = null
      Object.assign(pose, goal)
    } else move = { from: { ...pose }, to: goal, start: performance.now() }
    refresh()
  }

  const fit = ({ min, max }, angles = {}, instant) => {
    const wanted = { yaw: angles.yaw ?? pose.yaw, pitch: angles.pitch ?? pose.pitch }
    const { right, up, back } = axesOf(wanted)
    const middle = min.map((value, k) => (value + max[k]) / 2)
    const corners = Array.from({ length: 8 }, (_, corner) => min.map((value, k) => (corner >> k & 1 ? max[k] : value) - middle[k]))
    const reach = Math.max(...corners.map(corner => Math.max(Math.abs(dot(corner, right)) / (TANGENT * aspect()), Math.abs(dot(corner, up)) / TANGENT) + dot(corner, back)))
    goTo({ ...wanted, target: middle, distance: Math.max(10, reach * 1.14) }, instant)
  }

  const pan = (from, dx, dy) => {
    const { right, up } = axesOf(pose)
    const scale = 2 * TANGENT * pose.distance / Math.max(1, canvas.clientHeight)
    pose.target = from.map((value, k) => clamp(value + (up[k] * dy - right[k] * dx) * scale, -limit, limit))
    refresh()
  }

  const zoom = (factor, clientX, clientY) => {
    move = null
    const next = clamp(pose.distance * factor, 5, limit * 12)
    const rect = canvas.getBoundingClientRect()
    const shift = 1 - next / pose.distance
    pan(pose.target, -(clientX - rect.left - rect.width / 2) * shift, -(clientY - rect.top - rect.height / 2) * shift)
    pose.distance = next
    refresh()
  }

  const rayAt = (clientX, clientY) => {
    const rect = canvas.getBoundingClientRect()
    const { right, up, back, eye } = camera()
    const [x, y] = [((clientX - rect.left) / rect.width * 2 - 1) * TANGENT * aspect(), (1 - (clientY - rect.top) / rect.height * 2) * TANGENT]
    return { origin: eye, direction: unit([0, 1, 2].map(k => right[k] * x + up[k] * y - back[k])) }
  }

  const project = point => {
    const { right, up, back, eye } = camera()
    const at = point.map((value, k) => value - eye[k])
    const depth = -dot(at, back)
    if (depth <= 0) return null
    return [(dot(at, right) / depth / (TANGENT * aspect()) + 1) / 2 * canvas.clientWidth, (1 - dot(at, up) / depth / TANGENT) / 2 * canvas.clientHeight]
  }

  return {
    pose, camera, refresh, goTo, fit, pan, zoom, rayAt, project,
    turn(yaw, pitch) {
      move = null
      pose.yaw = yaw
      pose.pitch = clamp(pitch, -POLE, POLE)
      refresh()
    },
    stopMove: () => (move = null),
    setLimit: value => (limit = value),
    destroy() {
      if (frame) cancelAnimationFrame(frame)
      frame = null
    }
  }
}
