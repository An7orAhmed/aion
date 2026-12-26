import { solveOne } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'

const FIXED = { pin: [true, true], roller: [false, true], wall: [true, false] }
const MAX_NODES = 80

export function truss({ nodes, bars, supports, loads, area, modulus, strength, inertia }) {
  const names = Object.keys(nodes)
  if (names.length < 2 || names.length > MAX_NODES) throw new Error(`Give 2 to ${MAX_NODES} nodes`)
  if (!(area > 0 && modulus > 0)) throw new Error('"area" and "modulus" must be above 0')
  const place = name => {
    const i = names.indexOf(String(name).trim())
    if (i < 0) throw new Error(`No node ${name}`)
    return i
  }
  const pairOf = (name, item) => {
    if (!Array.isArray(item) || item.length !== 2 || !item.every(Number.isFinite)) throw new Error(`"${name}" needs two numbers`)
    return item
  }
  names.forEach(name => pairOf(name, nodes[name]))
  const stiff = area * modulus * 1000
  const free = names.length * 2
  const matrix = Array.from({ length: free }, () => Array(free).fill(0))
  const list = bars.map(text => {
    const [from, to] = String(text).split('-')
    const [a, b] = [place(from), place(to)]
    const [dx, dy] = [0, 1].map(axis => nodes[names[b]][axis] - nodes[names[a]][axis])
    const length = Math.hypot(dx, dy)
    if (!length) throw new Error(`Bar ${text} has no length`)
    const way = [-dx / length, -dy / length, dx / length, dy / length]
    const spots = [2 * a, 2 * a + 1, 2 * b, 2 * b + 1]
    spots.forEach((row, i) => spots.forEach((col, k) => (matrix[row][col] += stiff / length * way[i] * way[k])))
    return { bar: text, length, way, spots }
  })
  const push = Array(free).fill(0)
  for (const [name, load] of Object.entries(loads)) pairOf(name, load).forEach((item, axis) => (push[2 * place(name) + axis] += item))
  const held = new Set(Object.entries(supports).flatMap(([name, kind]) => {
    if (!Object.hasOwn(FIXED, kind)) throw new Error(`Support ${name} is ${Object.keys(FIXED).join(', ')}`)
    return FIXED[kind].flatMap((isHeld, axis) => isHeld ? [2 * place(name) + axis] : [])
  }))
  const open = push.map((_, i) => i).filter(i => !held.has(i))
  const moved = Array(free).fill(0)
  if (open.length) {
    const answer = solveOne(open.map(row => open.map(col => matrix[row][col])), open.map(row => push[row]), 'The frame can move freely. Add a bar or a support')
    open.forEach((spot, i) => (moved[spot] = answer[i]))
  }
  const small = Math.max(...push.map(Math.abs), 1e-9) * 1e-9
  const clean = item => Math.abs(item) < small ? 0 : round(item, 5)
  const results = list.map(({ bar, length, way, spots }) => {
    const force = stiff / length * spots.reduce((total, spot, i) => total + way[i] * moved[spot], 0)
    const stress = force / area
    const limit = inertia ? Math.PI ** 2 * modulus * 1000 * inertia / (length * 1000) ** 2 : Infinity
    const uses = [strength ? Math.abs(stress) / strength : 0, force < 0 ? -force / limit : 0]
    return { bar, force: clean(force), kind: Math.abs(force) < small ? 'empty' : force > 0 ? 'pull' : 'push', MPa: Math.abs(force) < small ? 0 : round(stress, 4), ...(strength || inertia ? { used: `${round(Math.max(...uses) * 100, 3)} %` } : {}), use: Math.max(...uses) }
  })
  const worst = results.reduce((a, b) => b.use > a.use ? b : a, results[0])
  const back = matrix.map((row, i) => row.reduce((total, item, k) => total + item * moved[k], 0) - push[i])
  return {
    bars: results.map(({ use, ...item }) => item),
    moves: Object.fromEntries(names.map((name, i) => [name, [moved[2 * i], moved[2 * i + 1]].map(item => round(item * 1000, 4))])),
    supports: Object.fromEntries(Object.keys(supports).map(name => [name, [0, 1].map(axis => held.has(2 * place(name) + axis) ? clean(back[2 * place(name) + axis]) : 0)])),
    ...(strength || inertia ? { holds: worst.use <= 1, 'safety factor': worst.use ? round(1 / worst.use, 3) : 'no load' } : {}),
    note: `Forces in N, moves in mm.${inertia ? '' : ' Pushed bars can buckle, give "inertia" to check it.'} A licensed engineer must check anything that carries people`
  }
}
