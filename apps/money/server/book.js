import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'

const store = createStore(path.join(DATA_DIR, 'money', 'book.json'))
const SHOWN = 100
const MAX_AMOUNT = 1e12
const money = cents => cents / 100
const today = () => new Date().toLocaleDateString('en-CA')

function dayOf(text, name) {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== text) throw new Error(`"${name}" is a real date like 2026-12-31`)
  return text
}

export async function add({ kind, amount, category, date, note }) {
  const cents = Math.round(amount * 100)
  if (!(cents > 0 && amount <= MAX_AMOUNT)) throw new Error('"amount" must be above 0')
  const entry = { kind, cents, category: category.trim().toLowerCase().slice(0, 40), date: date ? dayOf(date, 'date') : today(), ...(note ? { note: note.slice(0, 200) } : {}) }
  if (!entry.category) throw new Error('"category" is missing')
  return store.change(list => {
    const last = Math.max(0, ...list.map(({ id }) => parseInt(id.slice(1), 36)))
    const saved = { id: `m${Math.max(Date.now(), last + 1).toString(36)}`, ...entry }
    list.push(saved)
    return { id: saved.id, saved: `${kind} ${money(cents)} ${entry.category} ${entry.date}` }
  })
}

export const remove = ({ id }) => store.change(list => {
  const at = list.findIndex(item => item.id === id)
  if (at < 0) throw new Error(`No entry ${id}`)
  const [{ cents, ...entry }] = list.splice(at, 1)
  return { removed: { ...entry, amount: money(cents) } }
})

const sum = (list, kind) => list.filter(item => item.kind === kind).reduce((total, { cents }) => total + cents, 0)
const groups = (list, keyOf) => Object.entries(Object.groupBy(list, keyOf))

export async function report({ from, to, category }) {
  if (from) dayOf(from, 'from')
  if (to) dayOf(to, 'to')
  const list = (await store.load()).filter(item => (!from || item.date >= from) && (!to || item.date <= to) && (!category || item.category === category.trim().toLowerCase()))
  const [income, out] = [sum(list, 'in'), sum(list, 'out')]
  return {
    in: money(income), out: money(out), left: money(income - out),
    categories: groups(list.filter(({ kind }) => kind === 'out'), item => item.category).map(([name, items]) => ({ category: name, cents: sum(items, 'out') })).sort((a, b) => b.cents - a.cents).map(({ category: name, cents }) => ({ category: name, out: money(cents), share: `${Math.round(cents / out * 1000) / 10} %` })),
    months: groups(list, item => item.date.slice(0, 7)).sort(([a], [b]) => a.localeCompare(b)).map(([month, items]) => ({ month, in: money(sum(items, 'in')), out: money(sum(items, 'out')) })),
    entries: list.sort((a, b) => b.date.localeCompare(a.date)).slice(0, SHOWN).map(({ cents, ...entry }) => ({ ...entry, amount: money(cents) }))
  }
}
