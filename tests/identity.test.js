import './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const { persona, runPersona } = await import('../apps/ai-agents/server/identity.js')

test('every chat carries the build standard', async () => {
  for (const text of await Promise.all([persona(), runPersona()])) {
    for (const quality of ['test driven', 'proven', 'scalable', 'modular', 'secure', 'optimized', 'reliable']) assert.ok(text.includes(quality), quality)
    assert.doesNotMatch(text, /\{\{\w+\}\}/)
  }
})
