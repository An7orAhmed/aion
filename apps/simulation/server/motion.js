import fsp from 'node:fs/promises'
import path from 'node:path'
import { exists, tilde } from '../../../core/files.js'
import { compile, knownOf } from '../../engineering/server/formula.js'
import { round, value } from '../../engineering/server/numbers.js'

const SHOWN = 25
const MAX_POINTS = 100000
const MAX_STEPS = 400000
const CLOSE = 1e-8
const STAGES = [[1 / 5], [3 / 40, 9 / 40], [44 / 45, -56 / 15, 32 / 9], [19372 / 6561, -25360 / 2187, 64448 / 6561, -212 / 729], [9017 / 3168, -355 / 33, 46732 / 5247, 49 / 176, -5103 / 18656], [35 / 384, 0, 500 / 1113, 125 / 192, -2187 / 6784, 11 / 84]]
const PLACES = [1 / 5, 3 / 10, 4 / 5, 8 / 9, 1, 1]
const ERRORS = [71 / 57600, 0, -71 / 16695, 71 / 1920, -17253 / 339200, 22 / 525, -1 / 40]

function readEquations(text) {
  const lines = text.split(/[;\n]/).map(line => line.trim()).filter(Boolean)
  const list = lines.map(line => {
    const [, name, formula] = /^([a-zA-Z_]\w*)'\s*=\s*(.+)$/.exec(line) || []
    if (!name) throw new Error(`Write "${line}" like x' = -k*x`)
    return { name, ...compile(formula) }
  })
  if (!list.length) throw new Error('"equations" is empty')
  if (new Set(list.map(({ name }) => name)).size < list.length) throw new Error('A name has two equations')
  return list
}

export async function motion({ equations, start, values, to, points, out }) {
  const list = readEquations(equations)
  const names = list.map(({ name }) => name)
  if (names.includes('t') || 't' in values) throw new Error('"t" is the time, use another name')
  const known = knownOf(values)
  const missing = [...new Set([...names.filter(name => !(name in start)).map(name => `start of ${name}`), ...list.flatMap(({ names: used }) => [...used]).filter(name => name !== 't' && !names.includes(name) && !(name in known))])]
  if (missing.length) throw new Error(`Give a value for ${missing.join(', ')}`)
  const extra = Object.keys(start).find(name => !names.includes(name))
  if (extra) throw new Error(`"${extra}" has a start but no equation`)
  if (!(to > 0)) throw new Error('"to" must be above 0')
  const count = Math.min(Math.max(2, Math.round(points)), MAX_POINTS)
  if (out && (!/\.csv$/i.test(out) || exists(out))) throw new Error('"out" must be a new .csv file')

  const at = (t, state) => {
    const now = Object.assign(Object.create(null), known, { t })
    names.forEach((name, i) => (now[name] = state[i]))
    return list.map(({ run }) => run(now))
  }
  let state = names.map(name => value(start[name]))
  let slope = at(0, state)
  if (!slope.every(Number.isFinite)) throw new Error('The equations have no value at the start')
  const size = state.map(Math.abs)
  const rows = [[0, ...state]]
  let [t, step, steps] = [0, to / count / 10, 0]
  for (let point = 1; point <= count; point++) {
    const goal = to * point / count
    while (t < goal) {
      if (++steps > MAX_STEPS) throw new Error(`Stopped at t = ${round(t)}: some parts are much faster than others. Use science.run with scipy solve_ivp and method Radau`)
      const isLast = t + step >= goal
      const h = isLast ? goal - t : step
      const slopes = [slope]
      let next
      STAGES.forEach((parts, stage) => {
        next = state.map((item, i) => item + h * parts.reduce((total, part, k) => total + part * slopes[k][i], 0))
        slopes.push(at(t + PLACES[stage] * h, next))
      })
      const wrong = Math.max(...state.map((item, i) => {
        const allowed = CLOSE * Math.max(Math.abs(item), Math.abs(next[i]), size[i] * 1e-3, 1e-12)
        return Math.abs(h * ERRORS.reduce((total, part, k) => total + part * slopes[k][i], 0)) / allowed
      }))
      const isGood = wrong <= 1
      const change = Number.isFinite(wrong) ? Math.min(5, Math.max(0.2, 0.9 * Math.max(wrong, 1e-10) ** -0.2)) : 0.1
      if (isGood) {
        t = isLast ? goal : t + h
        state = next
        slope = slopes[6]
        state.forEach((item, i) => (size[i] = Math.max(size[i], Math.abs(item))))
      }
      if (!isGood || !isLast || change < 1) step = h * change
      if (step < to * 1e-14) throw new Error(`The answer runs away or breaks near t = ${round(t)}`)
    }
    rows.push([goal, ...state])
  }
  if (out) {
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.writeFile(out, `${[['t', ...names], ...rows].map(row => row.join(',')).join('\n')}\n`, { flag: 'wx' })
  }
  const shown = rows.length <= SHOWN ? rows : Array.from({ length: SHOWN }, (_, i) => rows[Math.round(i * (rows.length - 1) / (SHOWN - 1))])
  return {
    end: Object.fromEntries(names.map((name, i) => [name, round(state[i], 7)])),
    range: Object.fromEntries(names.map((name, i) => {
      const [low, high] = rows.reduce(([least, most], row) => [row[i + 1] < least[i + 1] ? row : least, row[i + 1] > most[i + 1] ? row : most], [rows[0], rows[0]])
      return [name, { min: round(low[i + 1], 6), 'min at': round(low[0], 6), max: round(high[i + 1], 6), 'max at': round(high[0], 6) }]
    })),
    columns: ['t', ...names],
    rows: shown.map(row => row.map(item => round(item, 6))),
    ...(out ? { file: tilde(out), points: rows.length } : {})
  }
}
