import { round } from '../../engineering/server/numbers.js'

const MAX_CELLS = 40000
const LONG_SIDE = 120
const MAP = 8

export function heat({ width, height, thickness, conductivity, sources, cooling, air }) {
  for (const [name, item] of Object.entries({ width, height, thickness, conductivity, cooling })) if (!(item > 0)) throw new Error(`"${name}" must be above 0`)
  if (!Array.isArray(sources) || !sources.length) throw new Error('"sources" is a list like [{"x":10,"y":10,"width":5,"height":5,"watts":2}]')
  const size = Math.max(Math.max(width, height) / LONG_SIDE, Math.sqrt(width * height / MAX_CELLS))
  const [nx, ny] = [Math.max(2, Math.round(width / size)), Math.max(2, Math.round(height / size))]
  const [dx, dy] = [width / nx, height / ny]
  const n = nx * ny
  const power = new Float64Array(n)
  const spots = sources.map((source, i) => {
    const { x, y, width: wide, height: tall, watts } = source
    if (![x, y, wide, tall, watts].every(Number.isFinite) || wide <= 0 || tall <= 0) throw new Error(`Source ${i + 1} needs x, y, width, height in mm and watts`)
    if (x < 0 || y < 0 || x + wide > width + 1e-9 || y + tall > height + 1e-9) throw new Error(`Source ${i + 1} is outside the plate`)
    const cells = []
    for (let row = Math.floor(y / dy); row < ny && row * dy < y + tall; row++) {
      for (let col = Math.floor(x / dx); col < nx && col * dx < x + wide; col++) {
        const area = Math.max(0, Math.min(x + wide, (col + 1) * dx) - Math.max(x, col * dx)) * Math.max(0, Math.min(y + tall, (row + 1) * dy) - Math.max(y, row * dy))
        if (!area) continue
        power[row * nx + col] += watts * area / (wide * tall)
        cells.push(row * nx + col)
      }
    }
    return { name: source.name || `source ${i + 1}`, cells }
  })
  const [sideX, sideY] = [conductivity * thickness / 1000 * dy / dx, conductivity * thickness / 1000 * dx / dy]
  const loss = 2 * cooling * dx * dy * 1e-6
  const apply = list => {
    const out = new Float64Array(n)
    for (let row = 0; row < ny; row++) {
      for (let col = 0; col < nx; col++) {
        const i = row * nx + col
        let total = loss * list[i]
        if (col) total += sideX * (list[i] - list[i - 1])
        if (col < nx - 1) total += sideX * (list[i] - list[i + 1])
        if (row) total += sideY * (list[i] - list[i - nx])
        if (row < ny - 1) total += sideY * (list[i] - list[i + nx])
        out[i] = total
      }
    }
    return out
  }
  const inner = (a, b) => {
    let total = 0
    for (let i = 0; i < n; i++) total += a[i] * b[i]
    return total
  }
  const rise = new Float64Array(n)
  const rest = Float64Array.from(power)
  let way = Float64Array.from(power)
  let left = inner(rest, rest)
  const goal = left * 1e-20
  for (let turn = 0; turn < 20 * (nx + ny) + 2000 && left > goal; turn++) {
    const pushed = apply(way)
    const step = left / inner(way, pushed)
    for (let i = 0; i < n; i++) {
      rise[i] += step * way[i]
      rest[i] -= step * pushed[i]
    }
    const next = inner(rest, rest)
    for (let i = 0; i < n; i++) way[i] = rest[i] + next / left * way[i]
    left = next
  }
  const watts = power.reduce((total, item) => total + item, 0)
  const away = rise.reduce((total, item) => total + item, 0) * loss
  if (Math.abs(away - watts) > 1e-3 * Math.max(1e-9, Math.abs(watts))) throw new Error('The heat does not balance, the answer is not safe to use')
  const hottest = rise.reduce((best, item, i) => item > rise[best] ? i : best, 0)
  const rows = Math.min(MAP, ny)
  const cols = Math.min(MAP, nx)
  return {
    hottest: `${round(air + rise[hottest], 4)} °C`,
    at: [round((hottest % nx + 0.5) * dx, 3), round((Math.floor(hottest / nx) + 0.5) * dy, 3)],
    coldest: `${round(air + rise.reduce((low, item) => Math.min(low, item), Infinity), 4)} °C`,
    sources: Object.fromEntries(spots.map(({ name, cells }) => [name, `${round(air + Math.max(...cells.map(i => rise[i])), 4)} °C`])),
    watts: round(watts, 5),
    map: Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (__, col) => Math.round((air + rise[Math.floor((row + 0.5) * ny / rows) * nx + Math.floor((col + 0.5) * nx / cols)]) * 10) / 10)),
    note: 'Steady state, both faces cooled by air, edges closed. Real parts add their own heat path, measure a sample'
  }
}
