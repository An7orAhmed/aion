import { add, cross, mix, placed, randomFrom, scaled, sub, unit } from './math.js'

const upTo = (from, to) => {
  const way = sub(to, from)
  const y = unit(way)
  const x = unit(cross(Math.abs(y[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0], y))
  const z = cross(x, y)
  return (wide, tall = Math.hypot(...way)) => [...scaled(x, wide), 0, ...scaled(y, tall), 0, ...scaled(z, wide), 0, ...from, 1]
}
const rays = (count, random) => Array.from({ length: count }, () => {
  const [turn, up] = [random() * 2 * Math.PI, random()]
  return { dir: unit([Math.sin(turn) * (1 - up * 0.6), up * 1.1 + 0.05, Math.cos(turn) * (1 - up * 0.6)]), power: 0.45 + random() * 0.55, turn, u: random() }
})
const fade = (age, length) => age < 0 || age > length ? 0 : 1 - age / length

export const EFFECTS_3D = {
  burst: { mesh: 'streak', count: 110, color: '#ffb14a', plan: random => rays(110, random), draw: ({ dir, power }, { age, size }) => {
    const left = fade(age, 0.7 + power * 0.7)
    if (!left) return null
    const at = t => add(scaled(dir, size * 1.7 * power * (1 - Math.exp(-t * 3.4))), [0, -size * 0.55 * t * t, 0])
    return { m: upTo(at(Math.max(0, age - 0.05)), add(at(age), [0, 1e-4, 0]))(size * 0.014 * left + 1e-5), glow: 11 * left + 0.4 }
  } },
  shockwave: { mesh: 'ring', count: 3, color: '#8fdcff', plan: () => [0, 0.09, 0.2], draw: (delay, { age, size }) => {
    const left = fade(age - delay, 0.8)
    const wide = size * 4.2 * (1 - left ** 2.6) + 0.001
    return left ? { m: placed([0, size * 0.03, 0], [0, 0, 0], [wide, size * 0.9 * left, wide]), glow: 7 * left, opacity: left ** 1.4 } : null
  } },
  beam: { mesh: 'pole', count: 2, color: '#7fd6ff', plan: () => [1, 0.35], draw: (part, { age, size, length }) => {
    const open = Math.min(1, age / 0.25) * Math.min(1, Math.max(0, length - age) / 0.4)
    return open > 0 ? { m: placed([0, 0, 0], [0, 0, 0], [size * 0.9 * part * open, size * 9, size * 0.9 * part * open]), glow: part < 1 ? 7 : 1.6, opacity: part < 1 ? 0.85 : 0.22 * open, isPuff: part === 1 } : null
  } },
  smoke: { mesh: 'puff', count: 64, color: '#a7adb8', plan: random => rays(64, random), draw: ({ turn, power, u }, { age, size, length }) => {
    const life = 2.6
    const born = u * life
    const at = age - born
    const own = (at % life + life) % life
    if (at < 0 || age - own > length) return null
    const k = own / life
    const wide = size * mix(0.45, 1.6, k) * power
    return { m: placed([Math.sin(turn + k) * size * 0.4 * k, size * (0.1 + 2.1 * k), Math.cos(turn + k * 1.4) * size * 0.4 * k], [k * 90, turn * 57, 0], [wide, wide, wide]), opacity: 0.42 * (1 - k) * Math.min(1, k * 8), isPuff: true }
  } },
  fire: { mesh: 'puff', count: 80, color: '#ff7a1a', plan: random => rays(80, random), draw: ({ turn, power, u }, { age, size, length }) => {
    const life = 0.8
    const at = age - u * life
    const own = (at % life + life) % life
    if (at < 0 || age - own > length) return null
    const k = own / life
    const wide = size * 0.5 * power * (1 - k * 0.85)
    const lean = Math.sin(age * 5 + turn * 3) * 0.08 * k
    return { m: placed([(Math.sin(turn) * 0.25 * (1 - k) + lean) * size, size * 1.5 * k * power, Math.cos(turn) * 0.25 * (1 - k) * size], [0, 0, 0], [wide, wide * 1.35, wide]), glow: mix(8, 1.2, k), opacity: 0.6 * (1 - k * 0.7), tone: [1, mix(0.42, 0.07, k), mix(0.08, 0.005, k)], isPuff: true }
  } },
  lightning: { mesh: 'streak', count: 40, color: '#bcd7ff', plan: () => Array.from({ length: 40 }, (_, i) => i), draw: (i, { age, size, length, seed }) => {
    const strike = Math.floor(age / 0.4)
    const own = age - strike * 0.4
    if (age < 0 || age > length || own > 0.17) return null
    const random = randomFrom(seed + strike * 97)
    const spots = Array.from({ length: 25 }, (_, k) => [(random() - 0.5) * size * 0.55 * Math.min(1, k / 5), size * 5 * k / 24, (random() - 0.5) * size * 0.4 * Math.min(1, k / 5)])
    const isTwig = i >= 24
    const from = isTwig ? spots[6 + i % 14] : spots[i]
    const to = isTwig ? add(from, [(i % 2 ? 1 : -1) * size * (0.2 + random() * 0.4), -size * (0.15 + random() * 0.3), 0]) : spots[i + 1]
    return { m: upTo(from, to)(size * (isTwig ? 0.014 : 0.035)), glow: 14 * (1 - own / 0.2) }
  } },
  portal: { mesh: 'streak', count: 90, color: '#a06bff', plan: random => rays(90, random), draw: ({ turn, power, u }, { age, size, length }) => {
    const open = Math.min(1, Math.max(0, age) / 0.5) * Math.min(1, Math.max(0, length - age) / 0.4)
    if (open <= 0) return null
    const angle = turn + age * (2.4 + u * 2)
    const far = size * (0.86 + 0.2 * (u - 0.5)) * open
    const spot = a => [Math.sin(a) * far, size * 1.05 + Math.cos(a) * far, (power - 0.7) * size * 0.2]
    return { m: upTo(spot(angle), spot(angle + 0.24 + u * 0.3))(size * 0.022), glow: 6 }
  } }
}

