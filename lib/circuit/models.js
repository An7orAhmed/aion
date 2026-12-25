import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, httpError } from '../files.js'
import { LIBRARY_DIR } from './library.js'
import { wrlMesh } from './wrl.js'

const DIR = path.join(LIBRARY_DIR, 'models')
const NAME = /^my-[a-z0-9_-]{1,60}$/

export async function saveModel(fileName, text) {
  const name = `my-${String(fileName || 'model').replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'model'}`
  await atomicWrite(path.join(DIR, `${name}.json`), JSON.stringify(wrlMesh(text, name)))
  return name
}

export async function listModels() {
  const files = await fsp.readdir(DIR).catch(() => [])
  return files.filter(file => file.endsWith('.json')).map(file => file.slice(0, -5)).filter(name => NAME.test(name)).sort()
}

export async function readModel(name) {
  if (!NAME.test(name || '')) throw httpError(400, 'Bad model name')
  const text = await fsp.readFile(path.join(DIR, `${name}.json`), 'utf8').catch(() => null)
  if (!text) throw httpError(404, `No model ${name}`)
  return JSON.parse(text)
}
