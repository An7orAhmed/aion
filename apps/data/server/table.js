import fsp from 'node:fs/promises'
import path from 'node:path'
import { tilde } from '../../../core/files.js'
import { readSheets } from '../../documents/server/office.js'

const MAX_BYTES = 200 * 1024 * 1024

export function readCsv(text, comma) {
  const rows = []
  let row = []
  let cell = ''
  let isQuoted = false
  for (let i = 0; i < text.length; i++) {
    const mark = text[i]
    if (isQuoted) {
      if (mark !== '"') cell += mark
      else if (text[i + 1] === '"') cell += text[++i]
      else isQuoted = false
    } else if (mark === '"' && !cell) isQuoted = true
    else if (mark === comma) {
      row.push(cell)
      cell = ''
    } else if (mark === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (mark !== '\r') cell += mark
  }
  if (cell || row.length) rows.push([...row, cell])
  return rows.filter(cells => cells.some(item => item.trim()))
}

const commaOf = line => [',', ';', '\t', '|'].reduce((best, mark) => line.split(mark).length > line.split(best).length ? mark : best)

function typed(value) {
  if (typeof value !== 'string') return value
  const text = value.trim()
  return /^-?(0|[1-9]\d*)(\.\d+)?(e[-+]?\d+)?$/i.test(text) && (/[.e]/i.test(text) || text.length < 16) ? Number(text) : text
}

function named(head) {
  const seen = new Map()
  return head.map((cell, i) => {
    const name = String(cell).trim() || `column${i + 1}`
    const count = seen.get(name.toLowerCase()) || 0
    seen.set(name.toLowerCase(), count + 1)
    return count ? `${name}_${count + 1}` : name
  })
}

const fromRows = ([head = [], ...rows]) => {
  const columns = named(head)
  return { columns, rows: rows.map(row => columns.map((_, i) => typed(row[i] ?? ''))) }
}

function fromJson(data) {
  const list = Array.isArray(data) ? data : Object.values(data).find(Array.isArray) || [data]
  const columns = [...new Set(list.flatMap(item => Object.keys(item ?? {})))]
  return { columns, rows: list.map(item => columns.map(key => item?.[key] ?? null)) }
}

export async function readTables(file) {
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error(`No file ${tilde(file)}`)
  if (stat.size > MAX_BYTES) throw new Error('The file is above 200 MB')
  const bytes = await fsp.readFile(file)
  if (/\.xls[xm]$/i.test(file)) return readSheets(bytes).map(({ name, rows }, i) => ({ name: i ? name : 't', ...fromRows(rows) }))
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '')
  if (path.extname(file).toLowerCase() === '.json') return [{ name: 't', ...fromJson(JSON.parse(text)) }]
  if (/\.(jsonl|ndjson)$/i.test(file)) return [{ name: 't', ...fromJson(text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line))) }]
  return [{ name: 't', ...fromRows(readCsv(text, commaOf(text.split('\n', 1)[0]))) }]
}
