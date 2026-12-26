import fsp from 'node:fs/promises'
import { atomicWrite } from './files.js'

export function createStore(file, empty = []) {
  let turn = Promise.resolve()
  const load = async () => {
    const text = await fsp.readFile(file, 'utf8').catch(error => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    return text === null ? structuredClone(empty) : JSON.parse(text)
  }
  const change = work => {
    const next = turn.then(async () => {
      const data = await load()
      const result = await work(data)
      await atomicWrite(file, JSON.stringify(data, null, 2))
      return result
    })
    turn = next.catch(() => {})
    return next
  }
  return { load, change }
}
