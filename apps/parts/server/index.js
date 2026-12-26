import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { packageHint } from '../../circuit/shared/bom.js'
import { readTables } from '../../data/server/table.js'

const store = createStore(path.join(DATA_DIR, 'parts', 'stock.json'))
const MAX_LOG = 50
const plain = text => String(text ?? '').toLowerCase().replace(/[µμ]/g, 'u').replace(/[Ωω]|\bohms?\b/g, '').replace(/[\s_-]+/g, '')
const sameName = (item, name) => [item.name, item.code].some(own => own && plain(own) === plain(name))
const samePackage = (own, wanted) => !own || !wanted || plain(own) === plain(wanted) || plain(packageHint(wanted)) === plain(own)
const show = ({ log, ...item }) => ({ ...item, ...(item.low !== undefined && item.count <= item.low ? { buy: true } : {}) })
const whole = (count, name = 'count') => {
  if (!Number.isInteger(count) || count < 0) throw new Error(`"${name}" must be a whole number, 0 or more`)
}

function pick(list, name, size) {
  const found = list.filter(item => sameName(item, name) && (!size || plain(item.package) === plain(size)))
  if (found.length > 1) throw new Error(`More than one ${name}, give "package": ${found.map(item => item.package || 'none').join(', ')}`)
  return found[0]
}

const note = (item, change, why) => {
  item.log = [...(item.log || []), { at: new Date().toISOString(), change, ...(why ? { why } : {}) }].slice(-MAX_LOG)
}

const add = ({ name, count, why, ...facts }) => store.change(list => {
  whole(count)
  if (facts.low !== undefined) whole(facts.low, 'low')
  let item = pick(list, name, facts.package)
  if (!item) list.push(item = { name: name.trim(), count: 0 })
  Object.assign(item, facts)
  item.count += count
  if (count) note(item, count, why)
  return show(item)
})

const take = ({ name, count, why, package: size }) => store.change(list => {
  whole(count)
  if (!count) throw new Error('"count" must be above 0')
  const item = pick(list, name, size)
  if (!item) throw new Error(`No part ${name}`)
  if (item.count < count) throw new Error(`Only ${item.count} of ${item.name} left`)
  item.count -= count
  note(item, -count, why)
  return show(item)
})

const count = ({ name, count: now, package: size }) => store.change(list => {
  whole(now)
  const item = pick(list, name, size)
  if (!item) throw new Error(`No part ${name}`)
  const change = now - item.count
  item.count = now
  if (change) note(item, change, 'Counted')
  return { ...show(item), change }
})

async function find({ text, low }) {
  const wanted = plain(text)
  const list = (await store.load()).map(show).filter(item => (!low || item.buy) && plain(Object.values(item).join(' ')).includes(wanted))
  return { count: list.length, value: Number(list.reduce((sum, item) => sum + item.count * (item.price || 0), 0).toFixed(2)), parts: list.slice(0, 200) }
}

async function history({ name, package: size }) {
  const item = pick(await store.load(), name, size)
  if (!item) throw new Error(`No part ${name}`)
  return { name: item.name, count: item.count, changes: [...item.log || []].reverse() }
}

const COLUMNS = { quantity: /^(qty|quantity|count|pcs)\b/i, name: /^(value|part|name|comment|item|mpn)\b/i, size: /^(footprint|package|case)\b/i, code: /^(lcsc|mpn|code|jlcpcb)/i }

async function check({ file, build }) {
  whole(build, 'build')
  if (!build) throw new Error('"build" must be above 0')
  const [{ columns, rows } = { columns: [], rows: [] }] = await readTables(file)
  const place = Object.fromEntries(Object.entries(COLUMNS).map(([key, pattern]) => [key, columns.findIndex(column => pattern.test(String(column).trim()))]))
  if (place.quantity < 0 || place.name < 0) throw new Error(`Needs a quantity and a value or part column. Found: ${columns.join(', ')}`)
  const stock = await store.load()
  const left = new Map(stock.map(item => [item, item.count]))
  const cell = (row, key) => place[key] < 0 ? '' : String(row[place[key]] ?? '').trim()
  const unread = []
  const wanted = new Map()
  for (const row of rows) {
    const [name, size, code, each] = [cell(row, 'name'), cell(row, 'size'), cell(row, 'code'), Number(cell(row, 'quantity') || NaN)]
    if (!name && !code) continue
    if (!(each > 0)) {
      unread.push(name || code)
      continue
    }
    const key = [plain(name), plain(size), plain(code)].join('|')
    const line = wanted.get(key) || { name: name || code, size, code, each: 0 }
    line.each += each
    wanted.set(key, line)
  }
  const lines = [...wanted.values()].map(({ name, size, code, each }) => {
    const need = Math.ceil(each * build - 1e-9)
    const byCode = code ? stock.filter(item => item.code && plain(item.code) === plain(code)) : []
    const matches = byCode.length ? byCode : stock.filter(item => sameName(item, name) && samePackage(item.package, size))
    let open = need
    for (const item of matches) {
      const used = Math.min(open, left.get(item))
      left.set(item, left.get(item) - used)
      open -= used
    }
    const unsure = !byCode.length && matches.some(item => !item.package) && size
    return { part: name, ...(size ? { package: packageHint(size) || size } : {}), need, have: need - open, missing: open, ...(unsure ? { check: 'The stock has no package for this part' } : {}) }
  })
  const missing = lines.filter(line => line.missing)
  return { ready: lines.length > 0 && !missing.length && !unread.length, build, parts: lines.length, missing, ...(unread.length ? { 'no quantity': unread } : {}), check: lines.filter(line => line.check && !line.missing) }
}

export const tools = { find, add, take, count, history, check }
