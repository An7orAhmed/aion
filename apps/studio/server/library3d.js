import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite } from '../../../core/files.js'
import { LIBRARY_DIR } from '../../../core/data.js'
import { checkWorld, listOf } from '../shared/world/spec.js'

const DIR = path.join(LIBRARY_DIR, 'world')
const NAME = /^[a-z][a-z0-9-]{1,39}$/
const fileOf = name => path.join(DIR, `${name}.json`)

const usedIn = parts => listOf(parts).flatMap(part => part && typeof part === 'object' ? [...(typeof part.use === 'string' ? [part.use] : []), ...usedIn(part.parts)] : [])
export const savedThings = async () => (await fsp.readdir(DIR).catch(() => [])).filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)).sort()

export async function withSaved(world) {
  if (!world || typeof world !== 'object' || (world.define !== undefined && (typeof world.define !== 'object' || !world.define))) return world
  const define = { ...world.define }
  const open = [...usedIn(world.things), ...Object.values(define).flatMap(usedIn)]
  for (const name of open) {
    if (define[name] || !NAME.test(name)) continue
    const parts = await fsp.readFile(fileOf(name), 'utf8').then(JSON.parse).catch(() => null)
    if (!parts) continue
    define[name] = parts
    open.push(...usedIn(parts))
  }
  return Object.keys(define).length ? { ...world, define } : world
}

export async function keepThing({ name, parts }) {
  if (!NAME.test(name)) throw new Error('"name" needs 2 to 40 small letters, numbers or -')
  if (usedIn(parts).includes(name)) throw new Error('A thing cannot use itself')
  const { problems } = checkWorld(await withSaved({ define: { [name]: parts }, things: [{ use: name }] }))
  if (problems.length) throw new Error(problems.join('; '))
  await fsp.mkdir(DIR, { recursive: true })
  await atomicWrite(fileOf(name), JSON.stringify(parts, null, 1))
  return { kept: name, use: `{"use": "${name}"}`, all: await savedThings() }
}
