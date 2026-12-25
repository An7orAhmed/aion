import fs from 'node:fs'
import path from 'node:path'
import { INSTRUCTIONS_DIR } from './data.js'

const read = file => {
  try {
    return fs.readFileSync(file, 'utf8').trimEnd()
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

export function findInstructions(app, name) {
  const shipped = read(new URL(`../apps/${app}/agents/${name}.md`, import.meta.url))
  const own = read(path.join(INSTRUCTIONS_DIR, app, `${name}.md`))
  return [shipped, own].filter(Boolean).join('\n\n')
}

export function instructions(app, name) {
  const text = findInstructions(app, name)
  if (!text) throw new Error(`No instructions ${app}/${name}`)
  return text
}

export const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/g, (all, key) => values[key] ?? all)
