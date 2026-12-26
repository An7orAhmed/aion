import crypto from 'node:crypto'
import path from 'node:path'
import { DATA_DIR, atomicWrite, backup, readJson, tilde } from '../../../core/files.js'
import { deviation, mean, quantile, round } from '../../data/server/stats.js'
import { escapeHtml, pageHtml } from '../../documents/server/page.js'

const CARDS = path.join(DATA_DIR, 'teaching', 'cards.json')
const DAY = 86400000
const LETTERS = [[80, 'A+'], [75, 'A'], [70, 'A-'], [65, 'B+'], [60, 'B'], [55, 'B-'], [50, 'C+'], [45, 'C'], [40, 'D']]
const letterOf = percent => LETTERS.find(([limit]) => percent >= limit)?.[1] || 'F'
const QUIZ_STYLE = 'ol.q>li{margin:0 0 22px;break-inside:avoid}ol.o{list-style:upper-alpha;margin:8px 0 0}ol.o li{margin:4px 0}.p{float:right;color:#76756f}.w{border-bottom:1px solid #c9c9c4;height:28px}.k{break-before:page}.id{display:flex;gap:40px;margin:0 0 24px}'

function mixed(list) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const at = crypto.randomInt(i + 1)
    ;[out[i], out[at]] = [out[at], out[i]]
  }
  return out
}

async function quiz({ title, questions, out, shuffle }) {
  if (!/\.html?$/i.test(out)) throw new Error('"out" must end in .html')
  const list = questions.map(({ question, options, answer, points = 1 }, i) => {
    if (!question || answer === undefined) throw new Error(`Question ${i + 1} needs "question" and "answer"`)
    if (options && !options.map(String).includes(String(answer))) throw new Error(`Question ${i + 1}: the answer is not one of the options`)
    return { question, answer: String(answer), points, options: options && (shuffle ? mixed(options) : options).map(String) }
  })
  const total = list.reduce((sum, { points }) => sum + points, 0)
  const body = `<h1>${escapeHtml(title)}</h1><p class="id"><span>Name: ______________________</span><span>Date: ____________</span><span>Score: ____ / ${total}</span></p>
<ol class="q">${list.map(({ question, options, points }) => `<li><span class="p">${points}</span>${escapeHtml(question)}${options ? `<ol class="o">${options.map(option => `<li>${escapeHtml(option)}</li>`).join('')}</ol>` : '<div class="w"></div><div class="w"></div><div class="w"></div>'}</li>`).join('')}</ol>
<section class="k"><h2>Answers</h2><ol>${list.map(({ answer, options }) => `<li>${options ? `${String.fromCharCode(65 + options.indexOf(answer))}. ` : ''}${escapeHtml(answer)}</li>`).join('')}</ol></section>`
  await backup(out)
  await atomicWrite(out, pageHtml(title, body, QUIZ_STYLE))
  return { file: tilde(out), questions: list.length, points: total }
}

function grade({ parts }) {
  const rows = parts.map(({ name, score, max = 100, weight }) => {
    if (![score, max, weight].every(Number.isFinite) || max <= 0 || weight < 0) throw new Error(`"${name}" needs numbers for score, max and weight`)
    return { name, percent: score / max * 100, weight }
  })
  const weights = rows.reduce((sum, { weight }) => sum + weight, 0)
  if (!weights) throw new Error('The weights are 0')
  const final = rows.reduce((sum, { percent, weight }) => sum + percent * weight, 0) / weights
  return { final: round(final, 4), letter: letterOf(final), parts: rows.map(({ name, percent, weight }) => ({ name, percent: round(percent, 4), adds: round(percent * weight / weights, 4) })), ...(Math.abs(weights - 100) > 0.01 ? { note: `The weights add up to ${weights}, not 100` } : {}) }
}

function scores({ scores: list }) {
  const sorted = [...list].sort((a, b) => a - b)
  const letters = {}
  for (const item of sorted.toReversed()) letters[letterOf(item)] = (letters[letterOf(item)] || 0) + 1
  return { students: list.length, average: round(mean(list), 4), median: round(quantile(sorted, 0.5), 4), deviation: round(deviation(list), 4), lowest: sorted[0], highest: sorted.at(-1), passed: list.filter(item => item >= 40).length, letters }
}

let turn = Promise.resolve()
function change(work) {
  const next = turn.then(async () => {
    const list = await readJson(CARDS, [])
    const out = work(list)
    await atomicWrite(CARDS, JSON.stringify(list, null, 2))
    return out
  })
  turn = next.catch(() => {})
  return next
}

const cards = ({ deck, cards: added }) => change(list => {
  if (!added.every(({ front, back } = {}) => front && back)) throw new Error('Each card needs "front" and "back"')
  const known = new Set(list.filter(card => card.deck === deck).map(({ front }) => front))
  const fresh = added.filter(({ front }) => !known.has(String(front)))
  list.push(...fresh.map(({ front, back }) => ({ id: crypto.randomBytes(4).toString('hex'), deck, front: String(front), back: String(back), ease: 2.5, days: 0, times: 0, due: Date.now() })))
  return { deck, added: fresh.length, cards: known.size + fresh.length }
})

async function due({ deck, limit }) {
  const list = (await readJson(CARDS, [])).filter(card => !deck || card.deck === deck)
  const ready = list.filter(card => card.due <= Date.now()).sort((a, b) => a.due - b.due)
  const next = Math.min(...list.filter(card => card.due > Date.now()).map(card => card.due))
  return { due: ready.length, total: list.length, ...(Number.isFinite(next) ? { next: new Date(next).toLocaleDateString('en-CA') } : {}), cards: ready.slice(0, limit).map(({ id, deck: from, front, back }) => ({ id, deck: from, front, back })) }
}

const review = ({ id, score }) => change(list => {
  const card = list.find(item => item.id === id)
  if (!card) throw new Error(`No card ${id}`)
  if (!(score >= 0 && score <= 5)) throw new Error('"score" must be 0 to 5')
  card.ease = Math.max(1.3, card.ease + 0.1 - (5 - score) * (0.08 + (5 - score) * 0.02))
  card.times = score < 3 ? 0 : card.times + 1
  card.days = score < 3 ? 0 : card.times === 1 ? 1 : card.times === 2 ? 6 : Math.round(card.days * card.ease)
  card.due = Date.now() + card.days * DAY
  return { id, again: card.days ? `in ${card.days} days` : 'today' }
})

export const tools = { quiz, grade, scores, cards, due, review }
