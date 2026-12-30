import test from 'node:test'
import assert from 'node:assert/strict'
import { chatsOf, findPlace, ideasOf, projectOf } from '../apps/ai-agents/shared/place.js'

const projects = [{ path: '~/Work/box', types: ['repo'] }, { path: '~/Work/box/board', types: ['circuit'], git: { changed: 3 } }, { path: '~/Work/boxer' }]

test('a file or chat belongs to the closest project', () => {
  assert.equal(projectOf('~/Work/box/board/a.ahsch', projects), '~/Work/box/board')
  assert.equal(projectOf('~/Work/boxer', projects), '~/Work/boxer')
  assert.equal(projectOf('~/Other', projects), '')
  assert.equal(projectOf(undefined, projects), '')
})

test('the window in front wins, then the project of the page, then the page', () => {
  const at = (windows, routeProject = '') => findPlace({ page: 'business', routeProject, windows, projects })
  assert.deepEqual(at([{ inside: '~/Work/box/src' }, { project: '~/Work/boxer' }]), { project: '~/Work/box', page: '' })
  assert.deepEqual(at([{ inside: '~/Public/AION/Chats' }]), { project: '', page: 'business' })
  assert.deepEqual(at([{}], '~/Work/new'), { project: '~/Work/new', page: '' })
  assert.deepEqual(at([{ isPc: true }]), { project: '~', page: '' })
})

test('chats of this place come first, else the recent ones of the bubble', () => {
  const runs = [
    { id: 1, project: '~/Work/boxer', source: { kind: 'chathead' } },
    { id: 2, project: '~/Work/box/board' },
    { id: 3, project: '~/Chats', source: { kind: 'chathead', page: 'business' } },
    { id: 4, project: '~' }
  ]
  const ids = place => chatsOf(place, runs).chats.map(({ id }) => id)
  assert.deepEqual(ids({ project: '~/Work/box' }), [2])
  assert.deepEqual(ids({ project: '~' }), [4])
  assert.deepEqual(ids({ project: '', page: 'business' }), [3])
  assert.deepEqual(chatsOf({ project: '', page: 'studio' }, runs), { isHere: false, chats: [runs[0], runs[2]] })
})

test('ideas fit the place', () => {
  assert.deepEqual(ideasOf({ project: '~/Work/box/board' }, projects), ['Review my changes', 'Check the schematic and board', 'Make the parts list'])
  assert.deepEqual(ideasOf({ project: '~/Unknown' }, projects), ['What is left to do?', 'Explain this project'])
  assert.deepEqual(ideasOf({ project: '', page: 'nothing' }, projects), [])
})
