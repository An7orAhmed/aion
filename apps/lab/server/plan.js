import { randomFrom } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'

const MAX_RUNS = 500

export function readRanges(factors) {
  const list = Object.entries(factors).map(([name, range]) => ({ name, range }))
  if (!list.length || list.length > 10) throw new Error('Give 1 to 10 factors')
  for (const { name, range } of list) if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite) || !(range[0] < range[1])) throw new Error(`"${name}" needs [low, high]`)
  return list
}

function shuffled(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1))
    ;[out[i], out[k]] = [out[k], out[i]]
  }
  return out
}

export function spreadPoints(size, runs, random) {
  let [best, room] = [null, -1]
  for (let turn = 0; turn < 60; turn++) {
    const columns = Array.from({ length: size }, () => shuffled(Array.from({ length: runs }, (_, i) => (i + 0.5) / runs), random))
    const points = Array.from({ length: runs }, (_, i) => columns.map(column => column[i]))
    let near = Infinity
    points.forEach((a, i) => points.slice(i + 1).forEach(b => (near = Math.min(near, a.reduce((total, item, k) => total + (item - b[k]) ** 2, 0)))))
    if (near > room) [best, room] = [points, near]
  }
  return best
}

export function plan({ factors, kind, runs, repeat, middle, seed }) {
  const random = randomFrom(seed)
  const times = Math.max(1, Math.round(repeat))
  let points
  if (kind === 'spread') {
    const list = readRanges(factors)
    const count = Math.round(runs ?? 10 * list.length)
    if (count < 2 || count > 200) throw new Error('"runs" is 2 to 200')
    points = spreadPoints(list.length, count, random).map(point => point.map((item, i) => round(list[i].range[0] + item * (list[i].range[1] - list[i].range[0]), 5)))
  } else {
    const lists = kind === 'corners' ? readRanges(factors).map(({ range }) => range) : Object.entries(factors).map(([name, levels]) => {
      if (!Array.isArray(levels) || !levels.length) throw new Error(`"${name}" needs a list of levels`)
      return levels
    })
    const total = lists.reduce((product, list) => product * list.length, times)
    if (!lists.length || total > MAX_RUNS) throw new Error(`This is ${total} runs, the most is ${MAX_RUNS}. Use fewer levels or kind=spread`)
    points = lists.reduce((all, list) => all.flatMap(point => list.map(level => [...point, level])), [[]])
  }
  const names = Object.keys(factors)
  const centre = kind === 'corners' && middle > 0 ? Array.from({ length: Math.min(20, Math.round(middle)) }, () => Object.values(factors).map(([low, high]) => (low + high) / 2)) : []
  const order = shuffled([...Array.from({ length: times }, () => points).flat(), ...centre], random)
  return { runs: order.length, columns: ['run', ...names], order: order.map((point, i) => [i + 1, ...point]), note: 'Run them in this mixed order, so slow changes like warming up do not look like an effect' }
}
