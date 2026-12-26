import { deviation, mean, round } from '../../data/server/stats.js'
import { readTables } from '../../data/server/table.js'
import { add, records, update } from './records.js'

const SERVICE = { 90: 1.2816, 95: 1.6449, 98: 2.0537, 99: 2.3263 }
const percent = share => `${round(share * 100, 4)} %`
const positive = values => {
  for (const [name, value] of Object.entries(values)) if (!(value > 0)) throw new Error(`"${name}" must be above 0`)
}

function oee({ planned, stopped, cycle, made, bad }) {
  positive({ planned, cycle, made })
  const running = planned - stopped
  if (!(running > 0)) throw new Error('"stopped" must be below "planned"')
  if (bad > made) throw new Error('"bad" is above "made"')
  const parts = { availability: running / planned, performance: made * cycle / 60 / running, quality: (made - bad) / made }
  const total = parts.availability * parts.performance * parts.quality
  const [weakest] = Object.entries(parts).sort(([, a], [, b]) => a - b)[0]
  return { oee: percent(total), ...Object.fromEntries(Object.entries(parts).map(([name, share]) => [name, percent(share)])), weakest, ...(parts.performance > 1 ? { check: 'Performance is above 100 %, the ideal cycle time is too long' } : {}) }
}

function reorder({ yearly, order, holding, lead, deviation: spread, service }) {
  positive({ yearly, order, holding, lead })
  const daily = yearly / 365
  const amount = Math.sqrt(2 * yearly * order / holding)
  const safety = SERVICE[service] * spread * Math.sqrt(lead)
  return { buy: Math.round(amount), 'buy again at': Math.ceil(daily * lead + safety), 'safety stock': Math.ceil(safety), 'orders per year': round(yearly / amount, 3), 'days between orders': Math.round(365 * amount / yearly) }
}

const movingSigma = values => mean(values.slice(1).map((item, i) => Math.abs(item - values[i]))) / 1.128

function capability({ values, low, high }) {
  if (values.length < 5) throw new Error('Give 5 or more values, 30 is better')
  if (low === undefined && high === undefined) throw new Error('Give low, high or both')
  if (low >= high) throw new Error('"low" must be below "high"')
  const middle = mean(values)
  const [within, overall] = [movingSigma(values), deviation(values)]
  if (!within) throw new Error('The values have no spread')
  const worst = sigma => Math.min(...[high === undefined ? Infinity : (high - middle) / (3 * sigma), low === undefined ? Infinity : (middle - low) / (3 * sigma)])
  const cpk = worst(within)
  return { mean: round(middle), ...(low !== undefined && high !== undefined ? { cp: round((high - low) / (6 * within), 3) } : {}), cpk: round(cpk, 3), ppk: round(worst(overall), 3), outside: values.filter(item => item < low || item > high).length, result: cpk >= 1.33 ? 'Capable' : cpk >= 1 ? 'Just enough, improve it' : 'Not capable', ...(values.length < 30 ? { note: `Only ${values.length} values, take 30 or more` } : {}) }
}

function control({ values }) {
  if (values.length < 5) throw new Error('Give 5 or more values')
  const middle = mean(values)
  const sigma = movingSigma(values)
  const [low, high] = [middle - 3 * sigma, middle + 3 * sigma]
  const outside = values.flatMap((value, i) => value < low || value > high ? [{ point: i + 1, value }] : [])
  let [side, length] = [0, 0]
  const runs = values.flatMap((value, i) => {
    const now = Math.sign(value - middle)
    length = now && now === side ? length + 1 : 1
    side = now
    return length === 8 ? [i + 1] : []
  })
  return { center: round(middle), low: round(low), high: round(high), outside, '8 in a row on one side, ending at': runs, result: outside.length || runs.length ? 'Find the cause' : 'Stable' }
}

function pareto({ counts }) {
  const list = Object.entries(counts).map(([cause, count]) => ({ cause, count: Number(count) })).sort((a, b) => b.count - a.count)
  const total = list.reduce((sum, { count }) => sum + count, 0)
  if (!(total > 0)) throw new Error('"counts" looks like {"solder": 42, "scratch": 11}')
  let sum = 0
  const causes = list.map(({ cause, count }) => {
    const isKey = sum < total * 0.8
    sum += count
    return { cause, count, share: percent(count / total), together: percent(sum / total), key: isKey }
  })
  return { total, causes }
}

function line({ minutes, demand, steps }) {
  positive({ minutes, demand, ...steps })
  const takt = minutes * 60 / demand
  const names = Object.keys(steps)
  const work = names.reduce((sum, name) => sum + steps[name], 0)
  const stations = []
  for (const name of names) {
    const last = stations.at(-1)
    if (last && last.seconds + steps[name] <= takt) {
      last.steps.push(name)
      last.seconds += steps[name]
    } else stations.push({ steps: [name], seconds: steps[name] })
  }
  const shown = stations.map(({ steps: list, seconds }) => ({ steps: list, seconds, people: Math.ceil(seconds / takt - 1e-9) }))
  const people = shown.reduce((sum, station) => sum + station.people, 0)
  return { 'takt seconds': round(takt, 4), 'least people': Math.ceil(work / takt - 1e-9), people, balance: percent(work / (people * takt)), stations: shown }
}

const QUANTITY = /^(qty|quantity|count|pcs|amount|no)\b/i
const PRICE = /(unit.?(price|cost)|^price|^cost|rate)/i
const NAME = /(part|name|value|description|item|mpn|model)/i

async function bom({ file, build, spare }) {
  const [{ columns, rows } = { columns: [], rows: [] }] = await readTables(file)
  const place = pattern => columns.findIndex(column => pattern.test(column))
  const [quantity, price, name] = [place(QUANTITY), place(PRICE), place(NAME)]
  if (quantity < 0 || price < 0) throw new Error(`Needs a quantity and a price column. Found: ${columns.join(', ')}`)
  const number = cell => Number(String(cell).replace(/[^\d.-]/g, ''))
  const lines = rows.map(row => ({ part: name < 0 ? '' : row[name], each: number(row[quantity]), price: String(row[price]).trim() === '' ? NaN : number(row[price]) }))
  const missing = lines.filter(({ each, price: cost }) => !(each > 0) || !Number.isFinite(cost)).map(({ part }) => part)
  const priced = lines.filter(({ each, price: cost }) => each > 0 && Number.isFinite(cost)).map(item => {
    const buy = Math.ceil(item.each * build * (1 + spare / 100) - 1e-9)
    return { part: item.part, buy, cost: round(buy * item.price) }
  })
  const total = priced.reduce((sum, { cost }) => sum + cost, 0)
  return { total: round(total, 8), 'per product': round(total / build), parts: rows.length, 'no price or quantity': missing, 'most expensive': priced.sort((a, b) => b.cost - a.cost).slice(0, 8) }
}

export const tools = { oee, reorder, capability, control, pareto, line, bom, add, records, update }
