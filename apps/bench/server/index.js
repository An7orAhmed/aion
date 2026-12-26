import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'

const store = createStore(path.join(DATA_DIR, 'bench', 'tests.json'), { plans: {}, runs: [] })
const MAX_BYTES = 5 * 1024 * 1024
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i
const keyOf = product => product.trim().toLowerCase()
const percent = share => `${Number((share * 100).toFixed(2))} %`

function readSteps(steps) {
  if (!Array.isArray(steps) || !steps.length) throw new Error('"steps" is a list like [{"name": "3V3", "find": "VOUT=([0-9.]+)", "low": 3.2, "high": 3.4, "unit": "V"}]')
  const names = new Set()
  return steps.map(({ name, find, low, high, equals, unit }) => {
    if (!name || names.has(name)) throw new Error('Every step needs its own name')
    names.add(name)
    for (const limit of [low, high]) if (limit !== undefined && !Number.isFinite(limit)) throw new Error(`${name}: low and high are numbers`)
    if (low > high) throw new Error(`${name}: low is above high`)
    if (low === undefined && high === undefined && equals === undefined && !find) throw new Error(`${name}: give find, low, high or equals`)
    if (find) {
      try {
        new RegExp(find, 'gm')
      } catch {
        throw new Error(`${name}: "find" is not a valid pattern`)
      }
    }
    return { name, find, low, high, equals, unit }
  })
}

const plan = ({ product, steps }) => store.change(data => {
  const ready = readSteps(steps)
  const isNew = !data.plans[keyOf(product)]
  data.plans[keyOf(product)] = { product: product.trim(), steps: ready, changed: new Date().toISOString() }
  return { product: product.trim(), steps: ready.length, [isNew ? 'added' : 'replaced']: true }
})

function judge({ name, find, low, high, equals, unit }, log, values) {
  const given = values[name]
  const match = given === undefined && find ? [...log.matchAll(new RegExp(find, 'gm'))].at(-1) : null
  const raw = given ?? match?.[1] ?? match?.[0]
  const limits = [low !== undefined && `from ${low}`, high !== undefined && `to ${high}`, equals !== undefined && `is ${equals}`].filter(Boolean).join(' ')
  const facts = { step: name, value: raw ?? null, ...(unit ? { unit } : {}), ...(limits ? { limits } : {}) }
  if (raw === undefined || raw === null || raw === '') return { ...facts, pass: false, why: 'Not measured' }
  if (equals !== undefined && String(raw).trim() !== String(equals)) return { ...facts, pass: false, why: 'Different' }
  if (low === undefined && high === undefined) return { ...facts, pass: true }
  const number = typeof raw === 'number' ? raw : Number(String(raw).match(NUMBER)?.[0] ?? NaN)
  if (!Number.isFinite(number)) return { ...facts, pass: false, why: 'Not a number' }
  const why = number < low ? 'Too low' : number > high ? 'Too high' : ''
  return { ...facts, value: number, pass: !why, ...(why ? { why } : {}) }
}

async function readLog({ log, file }) {
  if (!file) return log || ''
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error('"file" is not a file')
  if (stat.size > MAX_BYTES) throw new Error('The log is above 5 MB')
  return fsp.readFile(file, 'utf8')
}

async function test({ product, serial, values = {}, ...source }) {
  const log = await readLog(source)
  if (!log && !Object.keys(values).length) throw new Error('Give log, file or values')
  return store.change(data => {
    const found = data.plans[keyOf(product)]
    if (!found) throw new Error(`No plan for ${product}. Add it with bench.plan`)
    const extra = Object.keys(values).filter(name => !found.steps.some(step => step.name === name))
    if (extra.length) throw new Error(`Not in the plan: ${extra.join(', ')}`)
    const steps = found.steps.map(step => judge(step, log, values))
    const pass = steps.every(step => step.pass)
    data.runs.push({ product: keyOf(product), serial, at: new Date().toISOString(), pass, steps: steps.map(({ step, value, pass: ok, why }) => ({ step, value, pass: ok, why })) })
    return { result: pass ? 'PASS' : 'FAIL', product: found.product, serial, failed: steps.filter(step => !step.pass).map(({ step, why }) => `${step}: ${why}`), steps }
  })
}

async function results({ product, serial }) {
  const { plans, runs } = await store.load()
  const list = runs.filter(run => (!product || run.product === keyOf(product)) && (!serial || run.serial === serial))
  const units = Map.groupBy(list, run => `${run.product}\0${run.serial}`)
  const all = [...units.values()]
  const fails = {}
  for (const run of list) for (const { step, pass } of run.steps) if (!pass) fails[step] = (fails[step] || 0) + 1
  return {
    plans: Object.values(plans).map(item => item.product),
    units: all.length,
    tests: list.length,
    ...(all.length ? { 'pass at first test': percent(all.filter(tests => tests[0].pass).length / all.length), 'pass now': percent(all.filter(tests => tests.at(-1).pass).length / all.length) } : {}),
    'fails by step': Object.fromEntries(Object.entries(fails).sort(([, a], [, b]) => b - a)),
    last: list.slice(-20).reverse().map(({ steps, ...run }) => ({ ...run, failed: steps.filter(({ pass }) => !pass).map(({ step, value }) => `${step}: ${value}`) }))
  }
}

export const tools = { plan, test, results }
