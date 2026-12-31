import test from 'node:test'
import assert from 'node:assert/strict'
import { claudeVerdict, endStatus } from '../apps/ai-agents/shared/outcome.js'

const answer = 'I built the five features.\n\n| Feature | New |'

test('a clean result is fine', () => {
  assert.equal(claudeVerdict({ is_error: false, subtype: 'success', result: answer }, answer), 'ok')
})

test('an error flag on the finished answer needs attention', () => {
  assert.equal(claudeVerdict({ is_error: true, subtype: 'success', result: answer }, answer), 'attention')
  assert.equal(claudeVerdict({ is_error: true, subtype: 'success', result: `${answer}\n` }, `\n${answer}`), 'attention')
})

test('a real error stays failed', () => {
  assert.equal(claudeVerdict({ is_error: true, subtype: 'success', result: 'API Error: 500' }, answer), 'failed')
  assert.equal(claudeVerdict({ is_error: true, subtype: 'error_max_turns', result: answer }, answer), 'failed')
  assert.equal(claudeVerdict({ is_error: true, subtype: 'success', result: '' }, ''), 'failed')
  assert.equal(claudeVerdict({ is_error: true, subtype: 'error_during_execution' }, answer), 'failed')
})

test('the end status follows failure, attention and exit code', () => {
  assert.equal(endStatus({ code: 0 }), 'done')
  assert.equal(endStatus({ code: 1 }), 'failed')
  assert.equal(endStatus({ code: 0, failure: 'boom' }), 'failed')
  assert.equal(endStatus({ code: 1, attention: 'flagged' }), 'attention')
  assert.equal(endStatus({ code: 0, attention: 'flagged' }), 'attention')
  assert.equal(endStatus({ code: 1, attention: 'flagged', failure: 'boom' }), 'failed')
})
