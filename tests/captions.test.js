import assert from 'node:assert/strict'
import test from 'node:test'
import { wordAt } from '../apps/studio/server/captions.js'

const line = { text: 'I understand everything now', start: 2, end: 4 }
test('words follow each other over the whole line, long words take longer', () => {
  const seen = Array.from({ length: 200 }, (_, i) => wordAt(line, 2 + i / 100))
  assert.deepEqual([...new Set(seen)], [0, 1, 2, 3])
  assert.ok(seen.every((word, i) => !i || word >= seen[i - 1]))
  const share = word => seen.filter(item => item === word).length
  assert.ok(share(1) > 2 * share(0))
  assert.deepEqual([wordAt(line, 1.9), wordAt(line, 4.1)], [0, 3])
})
test('a pause after a comma belongs to its word, Bangla letters count as seen', () => {
  const till = text => Array.from({ length: 100 }, (_, i) => wordAt({ text, start: 0, end: 1 }, i / 100)).filter(word => !word).length
  assert.ok(till('Well, okay') > till('Well okay'))
  assert.ok(Math.abs(till('কি কি') - 50) <= 1)
  assert.equal(wordAt({ text: 'One', start: 0, end: 1 }, 0.5), 0)
})
