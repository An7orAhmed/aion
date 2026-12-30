import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, atomicWrite } from '../../../core/files.js'

const FILE = path.join(DATA_DIR, 'desktop.json')
const KEEP_MS = 8 * 60 * 60 * 1000

function readAll() {
  let text
  try {
    text = fs.readFileSync(FILE, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return {}
    throw error
  }
  try {
    return JSON.parse(text)
  } catch {
    return {}
  }
}

const live = () => Object.fromEntries(Object.entries(readAll()).filter(([, { until }]) => until > Date.now()))
const save = grants => atomicWrite(FILE, JSON.stringify(grants, null, 2))
const keyOf = ({ bundle, site }) => site ? `${bundle} ${site}` : bundle

export const isGranted = place => Object.hasOwn(live(), keyOf(place))
export const grant = place => save({ ...live(), [keyOf(place)]: { name: labelOf(place), until: Date.now() + KEEP_MS } })
export const forgetAll = () => save({})
export const listGrants = () => Object.values(live()).map(({ name, until }) => ({ name, until: new Date(until).toISOString() }))
export const labelOf = ({ app, site }) => site ? `${site} in ${app}` : app
