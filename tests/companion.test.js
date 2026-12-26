import test from 'node:test'
import assert from 'node:assert/strict'
import { awayNews, eventNews, greeting, moodOf, newsOf, nextNews, smallTalk } from '../apps/ai-agents/shared/companion.js'

const MIN = 60 * 1000
const HOUR = 60 * MIN
const at = hour => new Date(2026, 0, 5, hour).getTime()
const world = (part = {}) => ({ now: at(14), runs: [], projects: [], system: null, since: at(13), sessionStart: at(13), ...part })
const run = (part = {}) => ({ id: 'r1', title: 'Fix the login', status: 'running', createdAt: at(13), ...part })

test('the greeting fits the hour', () => {
  const words = [[2, /still/i], [8, /morning/i], [14, /afternoon/i], [19, /evening/i], [23, /late|night/i]]
  for (const [hour, word] of words) for (let turn = 0; turn < 4; turn++) assert.match(greeting(at(hour), turn), word)
  assert.notEqual(greeting(at(8), 0), greeting(at(8), 1))
})

test('small talk is only a whole short message, a task goes to the AI', () => {
  const kinds = { 'hi': 'hello', 'Hello AION!': 'hello', 'good morning': 'hello', "what's going on?": 'news', 'whats up': 'news', 'Any updates?': 'news', 'thanks': 'thanks', 'thank you aion': 'thanks', 'how are you?': 'mood' }
  for (const [text, kind] of Object.entries(kinds)) assert.equal(smallTalk(text), kind, text)
  for (const text of ['Say hi', 'hi, fix the login', 'update aion', 'status page is broken', 'thanks, now push', '']) assert.equal(smallTalk(text), null, text)
})

test('news puts what needs the user first', () => {
  const news = newsOf(world({
    runs: [run(), run({ id: 'r2', asks: [{ id: 'a' }] }), run({ id: 'r3', status: 'failed', endedAt: at(13) + MIN }), run({ id: 'r4', status: 'done', endedAt: at(12) })],
    projects: [{ path: '~/a', name: 'a', git: { changed: 14, ahead: 0 } }, { path: '~/b', name: 'b', git: { changed: 1, ahead: 3 } }, { path: '~/c', name: 'c', git: null }],
    system: { battery: { pct: 0.12, charging: false }, disk: { total: 100, free: 4 } }
  }))
  assert.deepEqual(news.map(item => item.key), ['ask:r2:a', 'failed:r3', 'battery', 'disk', 'work:r1', 'dirty:~/a', 'ahead:~/b'])
  assert.deepEqual(news[0].act, { type: 'run', id: 'r2' })
  assert.ok(news.every(item => item.text && item.text.length < 90 && item.icon))
})

test('a quiet world has no news', () => {
  assert.deepEqual(newsOf(world()), [])
  assert.deepEqual(newsOf(world({ system: { battery: { pct: 0.1, charging: true }, disk: null } })), [])
})

test('a break is offered after two hours and late at night', () => {
  assert.equal(newsOf(world({ sessionStart: at(14) - 2 * HOUR }))[0].key, 'break')
  assert.equal(newsOf(world({ now: at(2), since: at(1), sessionStart: at(1) }))[0].key, 'late')
})

test('the same news is not told twice in a while', () => {
  const news = [{ key: 'a' }, { key: 'b' }]
  assert.equal(nextNews(news, {}, at(14)).key, 'a')
  assert.equal(nextNews(news, { a: at(13) }, at(14)).key, 'b')
  assert.equal(nextNews(news, { a: at(13), b: at(13) }, at(14)), null)
  assert.equal(nextNews(news, { a: at(5) }, at(14)).key, 'a')
})

test('a change of a chat is told once', () => {
  assert.equal(eventNews(run(), run({ status: 'done' })).mood, 'happy')
  assert.equal(eventNews(run(), run({ status: 'failed' })).mood, 'worried')
  assert.equal(eventNews(run(), run({ asks: [{ id: 'a' }] })).mood, 'asking')
  assert.equal(eventNews(run({ asks: [{ id: 'a' }] }), run({ asks: [{ id: 'a' }] })), null)
  assert.equal(eventNews(undefined, run({ status: 'done' })), null)
  assert.equal(eventNews(run(), run({ status: 'stopped' })), null)
})

test('after a break it tells what ended meanwhile', () => {
  const runs = [run({ status: 'done', endedAt: at(13) + MIN }), run({ id: 'r2', status: 'done', endedAt: at(13) + 2 * MIN }), run({ id: 'r3', status: 'done', endedAt: at(9) })]
  assert.match(awayNews(world({ runs })).text, /^2 chats/)
  assert.deepEqual(awayNews(world({ runs: runs.slice(0, 1) })).act, { type: 'run', id: 'r1' })
  assert.equal(awayNews(world()), null)
})

test('the face follows what matters most', () => {
  const face = part => moodOf({ online: true, runs: [], isIdle: false, ...part })
  assert.equal(face({}), 'calm')
  assert.equal(face({ runs: [run()] }), 'busy')
  assert.equal(face({ runs: [run({ asks: [{}] })], isIdle: true }), 'asking')
  assert.equal(face({ isIdle: true }), 'sleepy')
  assert.equal(face({ online: false, runs: [run()] }), 'offline')
})
