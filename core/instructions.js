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

export function instructions(app, name) {
  const shipped = read(new URL(`../apps/${app}/agents/${name}.md`, import.meta.url))
  if (!shipped) throw new Error(`No instructions ${app}/${name}`)
  const own = read(path.join(INSTRUCTIONS_DIR, app, `${name}.md`))
  return own ? `${shipped}\n\n${own}` : shipped
}

export const fill = (text, values) => text.replace(/\{\{(\w+)\}\}/g, (all, key) => values[key] ?? all)
