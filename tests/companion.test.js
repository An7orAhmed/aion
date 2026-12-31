import test from 'node:test'
import assert from 'node:assert/strict'
import { awayNews, eventNews, greeting, moodOf, newsOf, nextNews, smallTalk } from '../apps/ai-agents/shared/companion.js'
import { MOOD_LABELS, MOUTHS } from '../apps/ai-agents/shared/face.js'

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
  const kinds = {
    'hi': 'hello',
    'Hello AION!': 'hello',
    'good morning': 'hello',
    "what's going on?": 'news',
    'whats up': 'news',
    'Any updates?': 'news',
    'thanks': 'thanks',
    'thank you aion': 'thanks',
    'good job': 'praise',
    'love you': 'love',
    'boop': 'play',
    'goodbye': 'bye',
    "i'm tired": 'tired',
    'how are you?': 'mood',
    'how do you feel': 'mood'
  }
  for (const [text, kind] of Object.entries(kinds)) assert.equal(smallTalk(text), kind, text)
  for (const text of ['Say hi', 'hi, fix the login', 'update aion', 'status page is broken', 'thanks, now push', '']) assert.equal(smallTalk(text), null, text)
})

test('news puts what needs the user first', () => {
  const news = newsOf(world({
    runs: [run(), run({ id: 'r2', asks: [{ id: 'a' }] }), run({ id: 'r3', status: 'failed', endedAt: at(13) + MIN }), run({ id: 'r5', status: 'attention', endedAt: at(13) + MIN }), run({ id: 'r4', status: 'done', endedAt: at(12) })],
    projects: [{ path: '~/a', name: 'a', git: { changed: 14, ahead: 0 } }, { path: '~/b', name: 'b', git: { changed: 1, ahead: 3 } }, { path: '~/c', name: 'c', git: null }],
    system: { battery: { pct: 0.12, charging: false }, disk: { total: 100, free: 4 } }
  }))
  assert.deepEqual(news.map(item => item.key), ['ask:r2:a', 'failed:r3', 'attention:r5', 'battery', 'disk', 'work:r1', 'dirty:~/a', 'ahead:~/b'])
  assert.deepEqual(news[0].act, { type: 'run', id: 'r2' })
  assert.ok(news.every(item => item.text && item.text.length < 90 && item.icon))
})

test('a quiet world has no news', () => {
  assert.deepEqual(newsOf(world()), [])
  assert.deepEqual(newsOf(world({ sessionStart: 0 })), [])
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
  assert.equal(eventNews(run(), run({ status: 'attention' })).key, 'attention:r1')
  assert.equal(eventNews(run(), run({ asks: [{ id: 'a' }] })).mood, 'asking')
  assert.equal(eventNews(run({ asks: [{ id: 'a' }] }), run({ asks: [{ id: 'a' }] })), null)
  assert.equal(eventNews(undefined, run({ status: 'done' })), null)
  assert.equal(eventNews(run(), run({ status: 'stopped' })), null)
})

test('after a break it tells what ended meanwhile', () => {
  const runs = [run({ status: 'done', endedAt: at(13) + MIN }), run({ id: 'r2', status: 'done', endedAt: at(13) + 2 * MIN }), run({ id: 'r3', status: 'done', endedAt: at(9) })]
  const many = awayNews(world({ runs }))
  assert.match(many.text, /^2 chats/)
  assert.equal(many.mood, 'excited')
  assert.deepEqual(awayNews(world({ runs: runs.slice(0, 1) })).act, { type: 'run', id: 'r1' })
  assert.equal(awayNews(world()), null)
})

test('the face follows what matters most', () => {
  const face = part => moodOf({ online: true, runs: [], isIdle: false, ...part })
  assert.equal(face({}), 'calm')
  assert.equal(face({ runs: [run()] }), 'busy')
  assert.equal(face({ runs: [run(), run({ id: 'r2' })] }), 'focused')
  assert.equal(face({ runs: [run({ asks: [{}] })], isIdle: true }), 'asking')
  assert.equal(face({ isIdle: true }), 'sleepy')
  assert.equal(face({ now: at(2) }), 'tired')
  assert.equal(face({ now: at(14), sessionStart: at(11) }), 'tired')
  assert.equal(face({ online: false, runs: [run()] }), 'offline')
  assert.deepEqual(Object.keys(MOUTHS).sort(), Object.keys(MOOD_LABELS).sort())
})

const limits = (remaining, resetAt = at(16)) => ({ claude: { buckets: [{ window: '5h', remaining, resetAt }, { window: 'weekly', remaining: 60, resetAt: at(14) + 90 * HOUR }] } })
const limitNews = part => newsOf(world({ runs: [run({ agent: 'claude', status: 'done' })], ...part }))

test('a low AI limit is told, and again when it is used up', () => {
  const [low] = limitNews({ quotas: limits(8) })
  assert.deepEqual([low.key, low.text], ['limit:claude:5h:low', 'Claude has 8% left, back at 16:00'])
  assert.deepEqual(limitNews({ quotas: limits(0) }).map(({ key, text }) => [key, text]), [['limit:claude:5h:out', 'Claude limit is used up, back at 16:00']])
  assert.match(limitNews({ quotas: limits(0, at(14) + 50 * HOUR) })[0].text, /back on Wednesday$/)
})

test('a limit that is fine, reset, unknown or of an AI not in use stays silent', () => {
  for (const quotas of [limits(11), limits(0, at(13)), limits(null), { claude: null }, {}]) assert.deepEqual(limitNews({ quotas }), [])
  assert.deepEqual(newsOf(world({ quotas: limits(0) })), [])
  assert.deepEqual(limitNews({ quotas: limits(0), runs: [run({ agent: 'claude', status: 'done', createdAt: at(14) - 8 * 24 * HOUR })] }), [])
})

test('Antigravity counts only the limit of the model in use', () => {
  const quotas = { antigravity: { groups: [{ match: 'gemini', buckets: [{ window: 'weekly', remaining: 90 }] }, { match: '3p', buckets: [{ window: 'weekly', remaining: 0 }] }] } }
  const told = model => newsOf(world({ quotas, runs: [run({ agent: 'antigravity', status: 'done', model })] })).length
  assert.deepEqual([told('gemini-pro'), told('claude-sonnet')], [0, 1])
})

test('a planned check with a problem and a close reminder are told', () => {
  const plans = [
    { id: 's1', kind: 'tool', title: 'network.site example.com', state: false, next: at(15) },
    { id: 's2', kind: 'tool', title: 'network.site good.com', state: true, next: at(15) },
    { id: 's3', kind: 'reminder', title: 'Call the PCB shop', state: null, next: at(14) + 20 * MIN },
    { id: 's4', kind: 'reminder', title: 'Tomorrow', state: null, next: at(14) + 20 * HOUR }
  ]
  assert.deepEqual(newsOf(world({ plans })).map(({ key, text }) => [key, text]), [
    ['plan:s1', '“network.site example.com” has a problem'],
    [`remind:s3:${at(14) + 20 * MIN}`, 'In 20 min: Call the PCB shop']
  ])
})
