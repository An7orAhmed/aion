import test from 'node:test'
import assert from 'node:assert/strict'
import { suggest } from '../apps/ai-agents/shared/suggest.js'

const now = new Date(2026, 5, 10, 14).getTime()
const at = hour => new Date(2026, 5, 10, hour).getTime()
const projects = [
  { path: '~/Work/board', name: 'board', types: ['circuit'], git: { changed: 3, ahead: 0, behind: 0 } },
  { path: '~/Work/site', name: 'site', types: ['next', 'node'], git: { changed: 0, ahead: 2, behind: 1, conflicts: 0 } }
]
const texts = (place, facts = {}) => suggest(place, { projects, now, ...facts }).map(({ text }) => text)

test('ideas fit the project and its git state', () => {
  assert.deepEqual(texts({ project: '~/Work/board' }), ['Review my changes', 'Commit my changes', 'Check the schematic and board', 'Make the parts list', 'What is left to do?', 'Explain this project'])
  assert.deepEqual(texts({ project: '~/Work/site' }).slice(0, 4), ['Pull the new commits', 'Push my commits', 'Run the tests', 'Make the pages load faster'])
  assert.deepEqual(texts({ project: '~/Unknown' }).slice(0, 2), ['What is left to do?', 'Explain this project'])
})

test('a failed last chat comes first, an old or repaired one not', () => {
  const failed = { project: '~/Work/site', title: 'Fix login', status: 'failed', endedAt: now - 1000 }
  assert.match(texts({ project: '~/Work/site' }, { runs: [failed] })[0], /“Fix login” failed/)
  assert.doesNotMatch(texts({ project: '~/Work/board' }, { runs: [failed] }).join(), /Fix login/)
  assert.doesNotMatch(texts({ project: '~/Work/site' }, { runs: [failed, { ...failed, status: 'done', endedAt: now }] }).join(), /failed/)
  assert.doesNotMatch(texts({ project: '~/Work/site' }, { runs: [{ ...failed, endedAt: now - 3 * 86400000 }] }).join(), /failed/)
})

test('home names the busiest projects and knows the hour', () => {
  assert.ok(texts({ project: '', page: 'home' }).includes('Review my changes in board'))
  assert.ok(texts({ project: '', page: 'home' }, { now: at(8) }).includes('Plan my day from my projects'))
  assert.ok(texts({ project: '', page: 'home' }, { now: at(20) }).includes('Sum up what was done today'))
})

test('pages have their own ideas, a new page gets the ones of Home', () => {
  assert.match(texts({ project: '', page: 'personal' }).join(), /CV/)
  assert.match(texts({ project: '', page: 'settings' }).join(), /settings/)
  assert.equal(texts({ project: '', page: 'nothing' })[0], 'What needs my attention today?')
})

test('a full disk moves cleaning up', () => {
  const system = { disk: { total: 100, free: 4 } }
  assert.equal(texts({ project: '~' }, { system })[0], 'Free up disk space')
  assert.equal(texts({ project: '~' }, { system }).filter(text => text === 'Free up disk space').length, 1)
  assert.ok(texts({ project: '', page: 'settings' }, { system }).includes('Free up disk space'))
})

test('what the user asks often is offered again, a cut title never', () => {
  const runs = ['Sync the docs', 'Sync the docs', 'A very long tit…', 'A very long tit…'].map(title => ({ title, project: '~/Work/site', status: 'done', endedAt: now }))
  const list = texts({ project: '~/Work/site' }, { runs })
  assert.ok(list.includes('Sync the docs'))
  assert.doesNotMatch(list.join(), /…/)
})

test('typing narrows the ideas to what fits', () => {
  const runs = [{ title: 'Deploy the site to the server', project: '~', status: 'done', endedAt: now }]
  const typed = words => suggest({ project: '', page: 'home' }, { projects, runs, now, typed: words })
  assert.equal(typed('dep')[0].text, 'Deploy the site to the server')
  assert.equal(typed('dep')[0].fills, true)
  assert.ok(typed('run te').some(({ text }) => text === 'Run the tests'))
  for (const words of ['zzz qqq', 'run the tests', '.*(']) assert.deepEqual(typed(words), typed(''), `"${words}" keeps the ideas of the place, to add to the text`)
  assert.ok(typed('').every(({ fills }) => !fills))
})
