import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { law } from './law.js'
import { next } from './next.js'
import { plan } from './plan.js'
import { effects, judge, pool, size } from './proof.js'

const SHOWN = 50
const book = createStore(path.join(DATA_DIR, 'lab', 'experiments.json'))
const today = () => new Date().toLocaleDateString('en-CA')
const shown = item => ({ ...item, ...judge(item.values.map(({ value }) => value), item.check) })

async function start({ question, guess, check, method }) {
  judge(null, check)
  const made = await book.change(items => {
    const item = { id: Math.max(0, ...items.map(({ id }) => id)) + 1, date: today(), question, guess, check: check.trim(), ...(method ? { method } : {}), values: [] }
    items.push(item)
    return item
  })
  return { ...made, note: 'The check is fixed now. For another check start a new experiment' }
}

const record = ({ id, values, note }) => book.change(items => {
  const found = items.find(item => item.id === id)
  if (!found) throw new Error(`No experiment ${id}`)
  found.values.push(...values.map(value => ({ value, date: today(), ...(note ? { note } : {}) })))
  return shown(found)
})

async function list({ find = '' }) {
  const word = find.toLowerCase()
  const items = await book.load()
  return items.filter(({ question, guess }) => `${question} ${guess}`.toLowerCase().includes(word)).reverse().slice(0, SHOWN).map(shown)
}

export const tools = { law, plan, next, effects, size, pool, start, record, list }
