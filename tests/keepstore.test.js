import assert from 'node:assert/strict'
import test from 'node:test'
const { createKeep } = await import('../apps/shell/ui/keep.js')

function stores(limit = Infinity) {
  const [small, big] = [new Map(), new Map()]
  return {
    small, big,
    options: {
      small: { getItem: key => small.get(key) ?? null, setItem: (key, text) => { if (text.length > limit) throw new Error('full'); small.set(key, text) }, removeItem: key => small.delete(key) },
      big: { get: async key => big.get(key), put: async (key, value) => void big.set(key, value), drop: async key => void big.delete(key) }
    }
  }
}
test('small, big, back to small and drop', async () => {
  const { small, big, options } = stores(100)
  const keep = createKeep('a', options)
  await keep.write({ n: 1 })
  assert.deepEqual(createKeep('a', options).read(), { n: 1 })
  await keep.write({ text: 'x'.repeat(200) })
  const next = createKeep('a', options)
  assert.equal(next.read(), null)
  assert.equal((await next.readBig()).text.length, 200)
  await next.write({ n: 2 })
  assert.equal(await next.readBig(), null)
  assert.deepEqual([next.read(), big.size], [{ n: 2 }, 0])
  next.drop()
  assert.deepEqual([next.read(), small.size], [null, 0])
})
test('a small write after a big one wins, a failure is told', async () => {
  const { options } = stores(100)
  const keep = createKeep('a', options)
  await Promise.all([keep.write({ text: 'x'.repeat(200) }), keep.write({ n: 3 })])
  assert.deepEqual(createKeep('a', options).read(), { n: 3 })
  options.big.put = async () => { throw new Error('no space') }
  await assert.rejects(keep.write({ text: 'x'.repeat(200) }), /no space/)
  options.small.getItem = () => '{oops'
  assert.equal(createKeep('a', options).read(), null)
})
