import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

process.env.HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aion-test-')))
delete process.env.AION_HOST_PORT
delete process.env.AION_RENDER
process.on('exit', () => fs.rmSync(process.env.HOME, { recursive: true, force: true }))

export const inHome = name => path.join(process.env.HOME, name)
export const near = (actual, wanted, share = 0.01) => {
  if (!(Math.abs(actual - wanted) <= Math.abs(wanted) * share)) throw new Error(`${actual} is not near ${wanted}`)
}

const DOWN = /is busy or asks|did not answer in time|Cannot reach|answered 5\d\d$/
export const whenUp = work => async t => {
  try {
    await work(t)
  } catch (error) {
    if (![429, 502].includes(error.status) || !DOWN.test(error.message)) throw error
    t.skip(error.message)
  }
}
