import test from 'node:test'
import assert from 'node:assert/strict'
import { whenUp } from './home.js'

const outcome = async (status, message) => {
  let skipped = null
  const work = whenUp(async () => {
    throw Object.assign(new Error(message), { status })
  })
  await work({ skip: why => (skipped = why) })
  return skipped
}

test('only an outside service that is down skips a test', async () => {
  for (const [status, why] of [[429, 'a.org is busy or asks to slow down, try again in a minute'], [502, 'a.org did not answer in time'], [502, 'Cannot reach a.org'], [502, 'a.org answered 503']]) assert.equal(await outcome(status, why), why)
  for (const [status, why] of [[502, 'a.org answered 400'], [404, 'Nothing found'], [undefined, 'Cannot reach a.org']]) await assert.rejects(outcome(status, why), { message: why })
})
