import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aion-test-')))
process.on('exit', () => fs.rmSync(process.env.HOME, { recursive: true, force: true }))

export const inHome = name => path.join(process.env.HOME, name)
export const near = (actual, wanted, share = 0.01) => {
  if (!(Math.abs(actual - wanted) <= Math.abs(wanted) * share)) throw new Error(`${actual} is not near ${wanted}`)
}
