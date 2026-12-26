import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'

const store = createStore(path.join(DATA_DIR, 'factory', 'records.json'))
const MARKS = { order: 'W', defect: 'D', test: 'T', maintenance: 'M', action: 'A' }
const SHOWN = 100

export const add = input => store.change(list => {
  if (input.due && !/^\d{4}-\d{2}-\d{2}$/.test(input.due)) throw new Error('"due" looks like 2027-01-31')
  const mark = MARKS[input.type]
  const last = Math.max(0, ...list.filter(({ type }) => type === input.type).map(({ id }) => Number(id.split('-')[1])))
  const { note, ...facts } = input
  const record = { id: `${mark}-${last + 1}`, ...facts, state: 'open', made: new Date().toISOString(), notes: note ? [{ at: new Date().toISOString(), text: note }] : [] }
  list.push(record)
  return record
})

export const update = ({ id, state, note }) => store.change(list => {
  if (!state && !note) throw new Error('Give a state or a note')
  const record = list.find(item => item.id.toLowerCase() === id.toLowerCase())
  if (!record) throw new Error(`No record ${id}`)
  if (state) record.state = state
  if (note) record.notes.push({ at: new Date().toISOString(), text: note })
  record.changed = new Date().toISOString()
  return record
})

export async function records({ type, state, text }) {
  const wanted = (text || '').toLowerCase()
  const today = new Date().toLocaleDateString('en-CA')
  const list = (await store.load()).filter(item => (!type || item.type === type) && (!state || item.state === state) && JSON.stringify(item).toLowerCase().includes(wanted))
  return { count: list.length, open: list.filter(item => item.state !== 'done').length, late: list.filter(item => item.due && item.due < today && item.state !== 'done').map(({ id }) => id), records: list.slice(-SHOWN).reverse() }
}
