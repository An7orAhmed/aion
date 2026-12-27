import { httpError } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { nextRun, readEvery, readWhen } from './when.js'

const MAX_ITEMS = 100
const KEEP_RUNS = 50
const LATE_MS = 5 * 60 * 1000
const MAX_TEXT = 500

const dig = (value, place) => {
  let at = value
  for (const key of place.split('.')) at = at?.[key]
  return at
}
const fits = (value, wanted) => {
  const limit = /^([<>]=?)\s*(-?\d+(?:\.\d+)?)$/.exec(String(wanted))
  if (!limit) return String(value) === String(wanted)
  const [number, edge] = [typeof value === 'number' ? value : parseFloat(value), Number(limit[2])]
  return { '>': number > edge, '<': number < edge, '>=': number >= edge, '<=': number <= edge }[limit[1]]
}
const local = at => new Date(at).toLocaleString('sv').slice(0, 16)
const clip = (value, size) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
  return text.length > size ? `${text.slice(0, size)}…` : text
}

const nameOf = (tool, input) => `${tool} ${clip(Object.values(input)[0] ?? '', 60)}`.trim()

export function createSchedule({ file, now = Date.now, tell, runTool, checkTool }) {
  const store = createStore(file)
  let ticking = null

  const plan = ({ at, every }) => {
    if (!at && !every) throw httpError(400, 'Give "at" or "every"')
    const repeat = every ? readEvery(every) : null
    const from = at ? readWhen(at, now()) : now()
    return { every: every || null, repeat, from, next: at ? from : nextRun(repeat, from, from) }
  }
  const add = item => store.change(list => {
    if (list.length >= MAX_ITEMS) throw httpError(409, `There are ${MAX_ITEMS} already, remove some first`)
    let stamp = now()
    while (list.some(({ id }) => id === `s${stamp.toString(36)}`)) stamp++
    const ready = { id: `s${stamp.toString(36)}`, ...item, good: 0, bad: 0, state: null, runs: [] }
    list.push(ready)
    return { id: ready.id, next: local(ready.next), ...(ready.every ? { every: ready.every } : {}) }
  })

  async function remind({ text, ...times }) {
    const clean = String(text || '').trim()
    if (!clean || clean.length > MAX_TEXT) throw httpError(400, `"text" is 1 to ${MAX_TEXT} characters`)
    return add({ kind: 'reminder', text: clean, ...plan(times) })
  }

  async function tool({ tool: name, input = {}, expect = {}, ...times }) {
    if (String(name).startsWith('schedule.')) throw httpError(400, 'The schedule cannot plan itself')
    const times_ = plan(times)
    await checkTool(name, input)
    return add({ kind: 'tool', tool: name, input, expect, ...times_ })
  }

  const take = () => store.change(list => {
    const due = list.filter(({ next }) => next <= now()).map(item => ({ ...item, due: item.next }))
    for (const { id, repeat, from } of due) {
      const item = list.find(entry => entry.id === id)
      if (repeat) item.next = nextRun(repeat, from, now())
      else if (item.kind === 'reminder') list.splice(list.indexOf(item), 1)
      else item.next = null
    }
    return due
  })

  async function runOne(item) {
    const isLate = now() - item.due > LATE_MS
    if (item.kind === 'reminder') return tell({ key: `schedule:${item.id}:${item.due}`, kind: 'ok', title: 'Reminder', body: isLate ? `${item.text} (planned ${local(item.due)})` : item.text })
    const at = now()
    let [ok, text] = [true, '']
    try {
      const { approval, result } = await runTool(item.tool, item.input)
      const wrong = approval ? [] : Object.entries(item.expect).filter(([place, wanted]) => !fits(dig(result, place), wanted))
      if (approval) [ok, text] = [null, 'Waits for the user to allow it']
      else if (wrong.length) [ok, text] = [false, wrong.map(([place, wanted]) => `${place} is ${clip(dig(result, place) ?? 'missing', 80)}, wanted ${wanted}`).join('. ')]
      else text = clip(result, 300)
    } catch (error) {
      [ok, text] = [false, clip(error.message, 300)]
    }
    const before = await store.change(list => {
      const saved = list.find(({ id }) => id === item.id)
      if (!saved) return ok
      const old = saved.state
      if (ok !== null) {
        saved.state = ok
        saved[ok ? 'good' : 'bad']++
      }
      saved.runs = [{ at, ok, text }, ...saved.runs].slice(0, KEEP_RUNS)
      return old
    })
    const name = nameOf(item.tool, item.input)
    if (ok === false && before !== false) await tell({ key: `schedule:${item.id}:${at}`, kind: 'bad', title: `${name}: problem`, body: text })
    if (ok === true && before === false) await tell({ key: `schedule:${item.id}:${at}`, kind: 'ok', title: `${name}: good again`, body: item.tool })
    if (ok === true && !item.repeat) await tell({ key: `schedule:${item.id}:${at}`, kind: 'ok', title: `${name}: done`, body: text })
  }

  const work = async () => {
    for (const result of await Promise.allSettled((await take()).map(runOne))) if (result.status === 'rejected') console.error('Schedule', result.reason)
  }
  const tick = () => (ticking ??= work().finally(() => (ticking = null)))

  const find = (list, id) => list.find(item => item.id === id) || (() => { throw httpError(404, `No schedule ${id}`) })()
  const list = async () => (await store.load()).map(({ id, kind, text, tool: name, input, next, every, state }) => ({ id, what: kind === 'reminder' ? text : `${name} ${clip(input, 120)}`, next: next ? local(next) : 'done', ...(every ? { every } : {}), ...(state === null ? {} : { state: state ? 'good' : 'problem' }) }))
  const brief = async () => (await store.load()).filter(({ next }) => next).map(({ id, kind, text, tool: name, input, next, state }) => ({ id, kind, title: text || nameOf(name, input), next, state }))
  const results = async ({ id }) => {
    const { good, bad, runs } = find(await store.load(), id)
    return { id, good: good + bad ? `${Math.round(good / (good + bad) * 1000) / 10} %` : 'no result yet', count: good + bad, runs: runs.map(run => ({ ...run, at: local(run.at) })) }
  }
  const remove = ({ id }) => store.change(items => {
    items.splice(items.indexOf(find(items, id)), 1)
    return { removed: id }
  })
  return { remind, tool, tick, list, brief, results, remove }
}
