import fsp from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { atomicWrite, backup, tilde } from '../../../core/files.js'
import { drawChart } from './chart.js'
import { chance, deviation, mean, quantile, round, variance } from './stats.js'
import { readTables } from './table.js'

const MAX_ROWS = 5000
const quote = name => `"${String(name).replaceAll('"', '""')}"`
const cell = value => value === undefined ? null : typeof value === 'boolean' ? Number(value) : value !== null && typeof value === 'object' ? JSON.stringify(value) : value
const plain = value => typeof value === 'bigint' ? Number(value) : value instanceof Uint8Array ? `${value.length} bytes` : value

async function open(file) {
  const handle = await fsp.open(file).catch(() => null)
  if (!handle) throw new Error(`No file ${tilde(file)}`)
  const { buffer } = await handle.read(Buffer.alloc(15), 0, 15, 0)
  await handle.close()
  if (buffer.toString('latin1') === 'SQLite format 3') return new DatabaseSync(file, { readOnly: true })
  const db = new DatabaseSync(':memory:')
  for (const { name, columns, rows } of await readTables(file)) {
    if (!columns.length) continue
    db.exec(`create table ${quote(name)} (${columns.map(quote).join(', ')})`)
    const add = db.prepare(`insert into ${quote(name)} values (${columns.map(() => '?').join(', ')})`)
    db.exec('begin')
    for (const row of rows) add.run(...row.map(cell))
    db.exec('commit')
  }
  return db
}

async function using(file, work) {
  const db = await open(file)
  try {
    return work(db)
  } finally {
    db.close()
  }
}

const tidy = row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, plain(value)]))

const tables = ({ file }) => using(file, db => db.prepare("select name from sqlite_master where type in ('table', 'view') and name not like 'sqlite_%'").all().map(({ name }) => {
  const columns = db.prepare(`pragma table_info(${quote(name)})`).all()
  const sample = db.prepare(`select * from ${quote(name)} limit 3`).all().map(tidy)
  return { table: name, rows: Number(db.prepare(`select count(*) as n from ${quote(name)}`).get().n), columns: columns.map(column => `${column.name}: ${column.type.toLowerCase() || (sample.some(row => typeof row[column.name] === 'number') ? 'number' : 'text')}`), sample }
}))

const query = ({ file, sql, limit }) => using(file, db => {
  if (!/^\s*(select|with|explain)\b/i.test(sql)) throw new Error('Only SELECT is allowed')
  const most = Math.min(Math.max(1, limit), MAX_ROWS)
  const rows = []
  try {
    for (const row of db.prepare(sql).iterate()) {
      if (rows.push(tidy(row)) >= most) break
    }
  } catch (error) {
    const names = db.prepare("select name from sqlite_master where type = 'table'").all().map(({ name }) => `${name}(${db.prepare(`pragma table_info(${quote(name)})`).all().map(column => column.name).join(', ')})`)
    throw new Error(`${error.message}. Tables: ${names.join(' ')}`)
  }
  return rows
})

function stats({ values }) {
  const sorted = [...values].sort((a, b) => a - b)
  const [q1, median, q3] = [0.25, 0.5, 0.75].map(part => quantile(sorted, part))
  const reach = 1.5 * (q3 - q1)
  return { count: values.length, mean: round(mean(values)), deviation: round(deviation(values)), min: sorted[0], q1: round(q1), median: round(median), q3: round(q3), max: sorted.at(-1), outliers: sorted.filter(item => item < q1 - reach || item > q3 + reach) }
}

function compare({ a, b }) {
  if (a.length < 2 || b.length < 2) throw new Error('Each group needs 2 or more numbers')
  const [first, second] = [variance(a) / a.length, variance(b) / b.length]
  if (!(first + second)) throw new Error('Both groups have no spread, a test is not possible')
  const t = (mean(a) - mean(b)) / Math.sqrt(first + second)
  const freedom = (first + second) ** 2 / (first ** 2 / (a.length - 1) + second ** 2 / (b.length - 1))
  const p = chance(t, freedom)
  const spread = Math.sqrt((variance(a) + variance(b)) / 2)
  return { 'mean a': round(mean(a)), 'mean b': round(mean(b)), difference: round(mean(a) - mean(b)), t: round(t, 4), freedom: round(freedom, 4), p: round(p, 4), effect: round((mean(a) - mean(b)) / spread, 3), result: p < 0.05 ? 'Differ at the 5 % level' : 'No clear difference at the 5 % level' }
}

function fit({ x, y }) {
  if (x.length !== y.length || x.length < 3) throw new Error('x and y need the same count, 3 or more')
  const [mx, my] = [mean(x), mean(y)]
  const sxx = x.reduce((total, item) => total + (item - mx) ** 2, 0)
  const syy = y.reduce((total, item) => total + (item - my) ** 2, 0)
  const sxy = x.reduce((total, item, i) => total + (item - mx) * (y[i] - my), 0)
  if (!sxx) throw new Error('All x values are the same')
  const slope = sxy / sxx
  const r = syy ? sxy / Math.sqrt(sxx * syy) : 0
  const freedom = x.length - 2
  return { slope: round(slope), start: round(my - slope * mx), r: round(r, 4), r2: round(r * r, 4), p: round(r * r >= 1 ? 0 : chance(r * Math.sqrt(freedom / (1 - r * r)), freedom), 4) }
}

async function chart({ out, ...rest }) {
  if (!/\.svg$/i.test(out)) throw new Error('"out" must end in .svg')
  const svg = drawChart(rest)
  await backup(out)
  await atomicWrite(out, svg)
  return { file: tilde(out) }
}

export const tools = { tables, query, stats, compare, fit, chart }
