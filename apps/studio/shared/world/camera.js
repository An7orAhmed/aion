import { RAD, add, clamp, cornersOf, cross, dot, joinBounds, lookFrom, mix, mixAll, randomFrom, scaled, smooth, sub, unit } from './math.js'
import { listOf, timeOf } from './spec.js'

const GATE = 24
const FILL = 0.84
const LOWEST = 0.04
const ROOM = { none: [0, 0, 1, 1], left: [0.36, 0, 0.6, 1], right: [-0.36, 0, 0.6, 1], top: [0, -0.28, 1, 0.66], sides: [0, 0, 0.6, 0.9] }

const SHOTS = {
  still: () => ({}),
  orbit: (k, { turn = 50 }) => ({ yaw: turn * (k - 0.5) }),
  360: k => ({ yaw: 360 * k }),
  spiral: k => ({ yaw: 300 * k, pitch: mix(-6, 32, k), far: mix(1.25, 0.9, k) }),
  arc: k => ({ yaw: mix(-70, 40, k), pitch: mix(14, -4, k), far: mix(1.35, 0.86, k) }),
  macro: k => ({ far: mix(0.5, 0.42, k), yaw: mix(-14, 14, k), aside: mix(-0.5, 0.5, k) }),
  push: k => ({ far: mix(1.3, 0.92, k), yaw: mix(-5, 4, k) }),
  pull: k => ({ far: mix(0.75, 1.25, k), pitch: mix(-3, 4, k) }),
  slide: k => ({ aside: mix(-0.3, 0.3, k), far: 0.95 }),
  rise: k => ({ pitch: mix(-12, 16, k), yaw: mix(-6, 6, k) }),
  reveal: k => ({ far: mix(0.5, 1.3, k), pitch: mix(-10, 10, k), yaw: mix(-28, 6, k) }),
  hero: k => ({ far: mix(1.05, 0.88, k), pitch: -11, yaw: mix(-8, 8, k) }),
  top: k => ({ far: mix(1.15, 1, k), pitchTo: 78, yaw: mix(-14, 14, k) }),
  dolly: k => ({ lens: mix(1.9, 0.62, k), far: 1 }),
  follow: k => ({ yaw: mix(-8, 8, k) }),
  fly: () => ({})
}

const spline = (points, k) => {
  const at = clamp(k) * (points.length - 1)
  const i = Math.min(points.length - 2, Math.floor(at))
  const [a, b, c, d] = [-1, 0, 1, 2].map(step => points[clamp(i + step, 0, points.length - 1)])
  const u = at - i
  return b.map((value, n) => 0.5 * (2 * value + (c[n] - a[n]) * u + (2 * a[n] - 5 * value + 4 * c[n] - d[n]) * u * u + (3 * value - a[n] - 3 * c[n] + d[n]) * u * u * u))
}

const direction = (yaw, pitch) => [Math.sin(yaw * RAD) * Math.cos(pitch * RAD), Math.sin(pitch * RAD), Math.cos(yaw * RAD) * Math.cos(pitch * RAD)]

export function fitDistance(bounds, dir, tangent, aspect, [, , wide, tall]) {
  const center = scaled(add(...bounds), 0.5)
  const { right, up, back } = lookFrom(dir, [0, 0, 0])
  let far = 0
  for (const corner of cornersOf(bounds)) {
    const away = sub(corner, center)
    const toward = dot(away, back)
    far = Math.max(far, toward + Math.abs(dot(away, right)) / (tangent * aspect * FILL * wide), toward + Math.abs(dot(away, up)) / (tangent * FILL * tall))
  }
  return Math.max(far, 0.02)
}

export function shotStarts(given, clock) {
  const list = listOf(given ?? 'orbit')
  return list.map(({ time }, i) => time === undefined ? i / list.length * clock.seconds : timeOf(time, clock)).sort((one, other) => one - other)
}

export function planCamera(given, { clock, aspect, room, boundsOf, hasFloor, seed }) {
  const list = listOf(given ?? 'orbit').map(shot => typeof shot === 'string' ? { shot } : shot)
  const space = ROOM[room] || ROOM.none
  const starts = list.map((shot, i) => shot.time === undefined ? i / list.length * clock.seconds : timeOf(shot.time, clock))
  const order = list.map((shot, i) => ({ ...shot, from: starts[i] })).sort((a, b) => a.from - b.from)
  order[0].from = 0
  const random = randomFrom(seed)
  const phases = Array.from({ length: 6 }, () => random() * 6.28)
  const shots = order.map((shot, i) => {
    const until = order[i + 1]?.from ?? clock.seconds
    const lens = shot.lens ?? (shot.on ? 50 : 38)
    return { shot: 'orbit', ...shot, until: Math.max(until, shot.from + 0.1), lens, yaw: shot.side ?? (i % 2 ? -26 : 24), pitch: shot.height ?? (shot.on ? 9 : 14), middle: (shot.from + until) / 2 }
  })

  const poseIn = (shot, time) => {
    const raw = clamp((time - shot.from) / (shot.until - shot.from))
    const k = shot.shot === '360' ? raw : mix(raw, smooth(raw), 0.55)
    const { far = 1, yaw = 0, pitch = 0, pitchTo, aside = 0, lens = 1 } = SHOTS[shot.shot](k, shot)
    const isFollowing = shot.shot === 'follow'
    const bounds = isFollowing ? boundsOf(shot.on, time) : shot.bounds ||= joinBounds([shot.from, shot.middle, shot.until].map(at => boundsOf(shot.on, at)))
    const center = scaled(add(...bounds), 0.5)
    const tangent = GATE / (2 * shot.lens * lens) * (aspect < 1 ? 1 / Math.max(aspect, 0.6) : 1)
    const base = Math.max(shot.pitch, shot.height === undefined ? 2 : -89)
    const angles = [shot.yaw + yaw, clamp(pitchTo ?? base + pitch, -88, 88)]
    const dir = direction(...angles)
    let target = center
    let eye
    if (shot.shot === 'fly') {
      eye = spline(shot.path, k)
      if (!shot.on) target = add(eye, sub(spline(shot.path, Math.min(1, k + 0.02)), spline(shot.path, Math.max(0, k - 0.02))))
    } else {
      const away = fitDistance(bounds, direction(shot.yaw, clamp(pitchTo ?? base, -88, 88)), tangent, aspect, space) * far / (shot.zoom ?? 1)
      const right = unit(cross([0, 1, 0], dir))
      target = add(center, scaled(right, aside * away * tangent * aspect))
      eye = add(target, scaled(dir, away))
    }
    const shake = (shot.shake ?? 0) * 0.012 * Math.hypot(...sub(eye, target))
    if (shake) {
      const wave = i => Math.sin(time * 1.9 + phases[i]) * 0.6 + Math.sin(time * 4.3 + phases[i + 1]) * 0.3 + Math.sin(time * 9.1 + phases[i + 2]) * 0.1
      eye = add(eye, [wave(0) * shake, wave(1) * shake, wave(2) * shake])
      target = add(target, [wave(3) * shake * 0.6, wave(2) * shake * 0.6, 0])
    }
    if (hasFloor) eye[1] = Math.max(eye[1], LOWEST)
    const focus = shot.focus ? scaled(add(...boundsOf(shot.focus, time)), 0.5) : target
    const front = shot.shot === 'fly' ? 0 : (bounds[1][2] - bounds[0][2]) * 0.2
    return { eye, target, tangent, blur: shot.blur ?? (shot.on ? 0.35 : 0.12), focus: Math.max(0.02, dot(sub(focus, eye), unit(sub(target, eye))) - front), tilt: shot.tilt ?? 0 }
  }

  const poseAt = (time, held) => {
    const at = Math.max(0, held ?? shots.findLastIndex(({ from }) => time >= from - 1e-4))
    const now = poseIn(shots[at], time)
    const blend = shots[at].blend
    if (!blend || !at || time >= shots[at].from + blend) return now
    const before = poseIn(shots[at - 1], shots[at].from)
    const k = smooth(clamp((time - shots[at].from) / blend))
    return { eye: mixAll(before.eye, now.eye, k), target: mixAll(before.target, now.target, k), ...Object.fromEntries(['tangent', 'blur', 'focus', 'tilt'].map(key => [key, mix(before[key], now[key], k)])) }
  }
  return { poseAt, shift: [space[0], space[1]], cutAt: time => shots.findLastIndex(({ from }) => time >= from - 1e-4), shots }
}

export const unionOf = (names, find, all) => names === undefined ? all : joinBounds(listOf(names).map(find))
