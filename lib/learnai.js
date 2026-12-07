import { httpError } from './files.js'
import { askAI } from './askai.js'
import { learnList } from './learn.js'

const clip = (v, n = 300) => String(v || '').trim().slice(0, n)

function json(text) {
  const body = text.replace(/```(?:json)?/g, '')
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  try {
    return JSON.parse(body.slice(start, end + 1))
  } catch {
    throw httpError(500, 'AI answer was not valid JSON, try again')
  }
}

const profile = b => [
  b.level && `Level: ${clip(b.level, 60)}`,
  b.goal && `Goal: ${clip(b.goal, 60)}`,
  b.pace && `Time: ${clip(b.pace, 60)}`,
  b.known && `Already knows: ${clip(b.known)}`
].filter(Boolean).join('\n')

export async function learnSuggest(body) {
  const mine = await learnList().catch(() => [])
  const prompt = `You are a friendly learning coach. Suggest 3 to 4 learning paths for this person. Beginner friendly, practical, in a sensible order.
Interest: ${clip(body.topic) || 'not sure yet, suggest good tech paths (AI, ML, LLMs, DSA, system design, web)'}
${profile(body)}
Courses they already have: ${mine.map(c => `${c.topic} (${c.done}/${c.total} done)`).join(', ') || 'none'}

Reply with JSON only, no prose:
{"paths":[{"title":"short course title","why":"one short sentence why it fits them","level":"Beginner|Intermediate|Advanced","weeks":4,"first":true,"modules":["module title", "..."]}]}
Mark exactly one path "first": true, the best place to start. 4 to 7 module titles each, short.`
  const out = json(await askAI(prompt, { task: 'learn' }))
  return { paths: (out.paths || []).slice(0, 5).map(p => ({ title: clip(p.title, 80), why: clip(p.why, 200), level: clip(p.level, 20), weeks: Number(p.weeks) || null, first: Boolean(p.first), modules: (p.modules || []).slice(0, 10).map(m => clip(m, 80)) })) }
}

export async function learnPlan(body) {
  const topic = clip(body.topic, 200)
  if (!topic) throw httpError(400, 'Type a topic')
  const size = { short: '3 to 4 modules, 3 lessons each', normal: '5 to 7 modules, 3 to 5 lessons each', deep: '8 to 10 modules, 4 to 6 lessons each' }[body.depth] || '5 to 7 modules, 3 to 5 lessons each'
  const prompt = `Design a beginner friendly course syllabus.
Topic: ${topic}
${profile(body)}
Size: ${size}.
Rules: start from intuition and the why, then core ideas, then hands on practice, end with a small project module. Lesson titles short and concrete (max 6 words). Each lesson has a one line goal in plain words. Skip what they already know.

Reply with JSON only, no prose:
{"title":"course title","goal":"one line outcome","modules":[{"title":"module title","lessons":[{"title":"lesson title","goal":"one line goal"}]}]}`
  const out = json(await askAI(prompt, { task: 'learn' }))
  const modules = (out.modules || []).slice(0, 12).map(m => ({ title: clip(m.title, 80), lessons: (m.lessons || []).slice(0, 8).map(l => ({ title: clip(l.title, 80), goal: clip(l.goal, 160) })).filter(l => l.title) })).filter(m => m.title && m.lessons.length)
  if (!modules.length) throw httpError(500, 'AI gave an empty syllabus, try again')
  return { title: clip(out.title, 80) || topic, goal: clip(out.goal, 200), modules }
}
