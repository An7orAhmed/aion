import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR, atomicWrite } from '../../../core/files.js'

const FILE = path.join(DATA_DIR, 'desktop.json')
const save = value => atomicWrite(FILE, JSON.stringify(value))

export function isGranted() {
  let text
  try {
    text = fs.readFileSync(FILE, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  try {
    return JSON.parse(text)?.isAllowed === true
  } catch {
    return false
  }
}

export const grant = () => save({ isAllowed: true })
export const forget = () => save({})
