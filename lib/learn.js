import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { resolve } from './fsbrowse.js'
import { readJson, atomicWrite, httpError, expand, isSecret } from './files.js'
import { knownProjects } from './workspace.js'
import { studyOverview } from './study.js'

export const TRACKS = [
  {
    id: 'ai', label: 'AI Foundations', icon: 'brain', color: '#7c5cff', level: 'Start here', goal: 'Understand what AI is, the math in plain words and the Python you need',
    modules: [
      ['The big picture', ['What AI really is', 'AI vs ML vs DL vs LLM', 'A short history of AI', 'Where AI is used today']],
      ['Math without fear', ['Vectors and matrices by picture', 'Probability in plain words', 'Derivatives as slope', 'Mean, variance and distributions']],
      ['Python for AI', ['Python basics refresher', 'NumPy arrays', 'Pandas tables', 'Plotting data with Matplotlib']],
      ['How machines think', ['Problems as search', 'Rules and expert systems', 'Agents and environments', 'Reasoning under uncertainty']],
      ['AI in practice', ['Prompting basics', 'Calling an AI API', 'Bias, safety and ethics', 'Your first AI app']]
    ]
  },
  {
    id: 'ml', label: 'Machine Learning', icon: 'trend', color: '#00a67e', level: 'After AI basics', goal: 'Train, judge and ship classic ML models with scikit-learn',
    modules: [
      ['How machines learn', ['Learning from data', 'Supervised, unsupervised, reinforcement', 'The ML workflow', 'Train, validation and test split']],
      ['Regression', ['Linear regression by hand', 'Loss functions', 'Gradient descent', 'Overfitting and polynomial features']],
      ['Classification', ['Logistic regression', 'k nearest neighbors', 'Decision trees', 'Accuracy, precision, recall and F1']],
      ['Better models', ['Bias and variance', 'Regularization', 'Cross validation', 'Feature engineering and scaling']],
      ['Ensembles and margins', ['Random forests', 'Gradient boosting', 'Support vector machines']],
      ['Unsupervised learning', ['k means clustering', 'PCA and dimensionality', 'Anomaly detection']],
      ['Projects', ['scikit-learn end to end', 'House price predictor', 'Spam classifier', 'Serve a model as an API']]
    ]
  },
  {
    id: 'dl', label: 'Deep Learning', icon: 'layers', color: '#ee4c2c', level: 'After ML', goal: 'Build and train neural networks with PyTorch',
    modules: [
      ['Neurons', ['The perceptron', 'Activation functions', 'Multi layer networks', 'A forward pass by hand']],
      ['Training', ['Backpropagation intuition', 'Optimizers: SGD and Adam', 'Learning rate and batches', 'Dropout and batch norm']],
      ['PyTorch', ['Tensors', 'Autograd', 'The training loop', 'Digit classifier on MNIST']],
      ['Vision', ['Convolutions', 'CNN architectures', 'Transfer learning', 'Data augmentation']],
      ['Sequences', ['Recurrent networks', 'LSTM and GRU', 'Word embeddings', 'Attention']],
      ['Generative models', ['Autoencoders', 'Variational autoencoders', 'GANs', 'Diffusion intuition']]
    ]
  },
  {
    id: 'llm', label: 'Large Language Models', icon: 'msg', color: '#d97757', level: 'After DL basics', goal: 'Know how LLMs work and build RAG and agent apps',
    modules: [
      ['How LLMs work', ['Tokens and tokenizers', 'Next token prediction', 'Embeddings and meaning', 'The transformer', 'Self attention step by step']],
      ['How LLMs are trained', ['Pretraining', 'Fine tuning', 'RLHF and preference tuning', 'Scaling laws']],
      ['Using LLMs well', ['Prompt engineering', 'Temperature and sampling', 'Context windows', 'Structured output']],
      ['RAG', ['Vector databases', 'Chunking documents', 'Retrieval and reranking', 'Build a RAG app']],
      ['Agents', ['Tool use', 'The agent loop', 'MCP servers', 'Evaluating LLM apps']],
      ['Production', ['Cost and latency', 'Prompt caching', 'Guardrails and safety', 'Fine tuning with LoRA']]
    ]
  },
  {
    id: 'dsa', label: 'Data Structures & Algorithms', icon: 'grid', color: '#2f81f7', level: 'Any time', goal: 'Solve coding problems with the common patterns',
    modules: [
      ['Foundations', ['Big O in plain words', 'Arrays', 'Strings', 'Two pointers', 'Sliding window']],
      ['Hashing', ['Hash maps and sets', 'Prefix sums']],
      ['Lists, stacks, queues', ['Linked lists', 'Stacks', 'Queues and deques', 'Monotonic stack']],
      ['Recursion and search', ['Recursion', 'Binary search', 'Sorting algorithms', 'Backtracking']],
      ['Trees', ['Binary trees and traversal', 'Binary search trees', 'Heaps and priority queues', 'Tries']],
      ['Graphs', ['Graph basics', 'Breadth first search', 'Depth first search', 'Dijkstra shortest path', 'Topological sort', 'Union find']],
      ['DP and greedy', ['Dynamic programming intuition', '1D dynamic programming', '2D dynamic programming', 'Greedy choices']],
      ['Interview ready', ['Pattern cheat sheet', 'How to attack a new problem', 'Mock interview']]
    ]
  },
  {
    id: 'sysdesign', label: 'System Design', icon: 'db', color: '#e3a008', level: 'After DSA', goal: 'Design systems that scale and explain the trade-offs',
    modules: [
      ['Basics', ['Client, server and HTTP', 'DNS and CDN', 'Latency numbers', 'Scaling up and out']],
      ['Building blocks', ['Load balancers', 'Caching', 'SQL vs NoSQL', 'Indexes', 'Replication and sharding', 'Message queues']],
      ['Distributed systems', ['CAP theorem', 'Consistency models', 'Consistent hashing', 'Rate limiting', 'Idempotency and retries']],
      ['APIs and data', ['REST, gRPC and GraphQL', 'Pagination', 'Blob storage', 'Search engines']],
      ['Reliability', ['Monitoring and logging', 'Fault tolerance', 'Back of the envelope estimates']],
      ['Case studies', ['URL shortener', 'Chat app', 'News feed', 'Video streaming', 'Ride sharing']],
      ['Interview ready', ['A design framework', 'Trade-offs cheat sheet']]
    ]
  }
]

export const LEARN_RULES = `# Learn workspace rules

This folder is a beginner friendly course. A person reads it in the Agent Hub Learn page.

## Layout
- \`SYLLABUS.md\` the course. \`## Module\` headings, then lessons as \`- [Title](lessons/<nn>-<module>/<nn>-<lesson>.md)\`. Keep links stable.
- \`lessons/\` one markdown file per lesson.
- \`study/flashcards.md\` cards as \`- Q: ...\` then \`  A: ...\`.
- \`study/questions.md\` open questions as \`- [ ] question\`.
- \`study/progress.json\` written by the app. Never edit.
- \`glossary.md\` terms as \`- **Term** short meaning\`, sorted A to Z.
- \`inbox/\` raw drops, \`sources/\` one card per source, \`notes/<topic>/\` own notes.
- \`study.json\` topic, goal and track. Keep the keys.

## Lesson format
Write for a smart 15 year old. Short sentences, one idea per paragraph, no walls of text.

1. \`# Title\`
2. \`> [!TIP]\` the big idea in one line.
3. \`## Intuition\` a real life analogy first, no math.
4. \`## How it works\` small steps, then a diagram.
5. \`## Example\` worked numbers or a tiny runnable code block.
6. \`## Key points\` 3 to 6 bullets.
7. \`> [!IMPORTANT]\` the one thing to remember. \`> [!WARNING]\` for common mistakes.
8. \`## Quiz\` 3 to 5 questions in a quiz block.
9. \`## Next\` link to the next lesson.

## Rich blocks the viewer renders
Diagram (mermaid flowchart subset only: nodes and arrows):
\`\`\`mermaid
flowchart LR
  A[Data] --> B(Model)
  B -->|predicts| C[Output]
\`\`\`

Chart (bar, line or pie; first row is the x axis, then one row per series):
\`\`\`chart
type: line
title: Loss per epoch
x: 1, 2, 3, 4
Train: 0.9, 0.5, 0.3, 0.2
\`\`\`

Quiz (blank line between questions, [x] marks the right option, > explains):
\`\`\`quiz
Q: What does gradient descent make smaller?
- [ ] Accuracy
- [x] Loss
> It walks downhill on the loss curve.
\`\`\`

Runnable code: \`\`\`python and \`\`\`js blocks get a Run button. Keep them short, self contained, print results. Plots: matplotlib with plt.show(). Prefer the standard library, numpy, pandas, scikit-learn.

Math: inline \`$y = wx + b$\` or block \`$$ ... $$\`. Use simple TeX: ^ _ \\frac \\sum \\sqrt and Greek letters.
Callouts: \`> [!TIP]\`, \`> [!NOTE]\`, \`> [!IMPORTANT]\`, \`> [!WARNING]\`.

## Rules
- Never rename lesson files listed in SYLLABUS.md. Add new lessons by adding links.
- Every new term goes to the glossary. Unclear points become open questions.
- Plain simple English. Prefer a picture or table over a paragraph.
`

const START = `# Start here

> [!TIP]
> Learn one small idea a day, test yourself, then move on.

## How this course works
1. Pick the next lesson in the left sidebar.
2. If it is empty, press **Write lesson** and the AI writes it for you.
3. Read it, answer the quiz, then press **Done**.
4. Star what feels **important** and **bookmark** what you want to revisit.
5. At the end of a module, take the **Test**.

\`\`\`mermaid
flowchart LR
  A[Read] --> B[Quiz]
  B -->|right| C[Done]
  B -->|wrong| D[Ask AI]
  D --> A
\`\`\`

## Why small steps work
\`\`\`chart
type: line
title: Memory after review
x: Day 1, Day 2, Day 4, Day 7, Day 14
No review: 100, 55, 35, 25, 20
With quiz: 100, 90, 85, 82, 80
\`\`\`

## Try it
Code blocks run right here. Edit a number and press **Run**.
\`\`\`python
days = [1, 2, 4, 7, 14]
for d in days:
    kept = round(100 * 0.8 ** (d / 7))
    print(f"day {d:>2}: {'#' * (kept // 5)} {kept}%")
\`\`\`

> [!IMPORTANT]
> Testing yourself beats reading again. Always do the quiz.

## Quiz
\`\`\`quiz
Q: What should you do after reading a lesson?
- [ ] Read it again
- [x] Answer the quiz
- [ ] Skip to the next module
> Recall practice makes memory stick.

Q: Where do you mark a lesson as finished?
- [x] The Done button
- [ ] The glossary
> Done saves your progress and moves the ring.
\`\`\`
`

const pad = n => String(n).padStart(2, '0')
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48)

export function syllabusFor(track, topic) {
  const t = TRACKS.find(x => x.id === track)
  const head = `# ${t?.label || topic}\n\n> ${t?.goal || 'Beginner friendly path, one small lesson at a time'}\n\n## Start\n- [Start here](lessons/00-start-here.md)\n`
  if (!t) return head
  return head + t.modules.map(([title, lessons], mi) => `\n## ${title}\n${lessons.map((l, li) => `- [${l}](lessons/${pad(mi + 1)}-${slug(title)}/${pad(li + 1)}-${slug(l)}.md)`).join('\n')}\n`).join('')
}

const oneLine = v => String(v || '').replace(/[\r\n\[\]()]+/g, ' ').trim()

export function syllabusFromPlan(plan) {
  const head = `# ${oneLine(plan.title)}\n\n> ${oneLine(plan.goal) || 'Beginner friendly path, one small lesson at a time'}\n\n## Start\n- [Start here](lessons/00-start-here.md)\n`
  return head + plan.modules.map((m, mi) => `\n## ${oneLine(m.title)}\n${m.lessons.map((l, li) => `- [${oneLine(l.title)}](lessons/${pad(mi + 1)}-${slug(m.title) || 'module'}/${pad(li + 1)}-${slug(l.title) || 'lesson'}.md)${l.goal ? `: ${oneLine(l.goal)}` : ''}`).join('\n')}\n`).join('')
}

export const validPlan = plan => plan && Array.isArray(plan.modules) && plan.modules.length && plan.modules.every(m => m && m.title && Array.isArray(m.lessons) && m.lessons.length && m.lessons.every(l => l && l.title)) ? plan : null

export const learnSeedFiles = (track, topic, plan) => ({
  'SYLLABUS.md': validPlan(plan) ? syllabusFromPlan(plan) : syllabusFor(track, topic),
  'lessons/00-start-here.md': START
})

export function parseSyllabus(text) {
  const modules = []
  let title = ''
  let goal = ''
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const h1 = line.match(/^#\s+(.+)/)
    if (h1) {
      title = h1[1].trim()
      continue
    }
    const quote = line.match(/^>\s*(.+)/)
    if (quote && !modules.length) {
      goal = quote[1].trim()
      continue
    }
    const h2 = line.match(/^#{2,3}\s+(.+)/)
    if (h2) {
      modules.push({ title: h2[1].trim(), lessons: [] })
      continue
    }
    const item = line.match(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?\[([^\]]+)\]\(([^)\s]+)\)(?:\s*[:·]\s*(.+))?/)
    if (!item) continue
    if (!modules.length) modules.push({ title: 'Lessons', lessons: [] })
    modules.at(-1).lessons.push({ title: item[1].trim(), path: item[2].replace(/^\.\//, ''), goal: item[3]?.trim() || '' })
  }
  return { title, goal, modules: modules.filter(m => m.lessons.length) }
}

const progressFile = root => path.join(root, 'study', 'progress.json')
const readProgress = async root => ({ lessons: {}, highlights: [], days: [], ...(await readJson(progressFile(root), {})) })
const today = () => new Date().toLocaleDateString('en-CA')

function streak(days) {
  const set = new Set(days)
  let n = 0
  for (let d = new Date(); set.has(d.toLocaleDateString('en-CA')); d.setDate(d.getDate() - 1)) n++
  return n
}

async function syllabusOf(root) {
  const text = await fsp.readFile(path.join(root, 'SYLLABUS.md'), 'utf8').catch(() => null)
  return text == null ? null : parseSyllabus(text)
}

function safeLessonPath(root, rel) {
  const full = path.resolve(root, String(rel || '').replace(/^\/+/, ''))
  if (full !== root && !full.startsWith(root + path.sep)) return null
  if (isSecret(full)) return null
  return full
}

function withState(root, syl, progress) {
  return syl.modules.map(m => ({
    ...m,
    lessons: m.lessons.map(l => {
      const full = safeLessonPath(root, l.path)
      const st = full ? fs.statSync(full, { throwIfNoEntry: false }) : null
      return { ...l, exists: Boolean(st && st.size > 40), mtime: st?.mtimeMs || 0, ...progress.lessons[l.path] }
    })
  }))
}

export async function learnList() {
  const { list } = await knownProjects()
  const out = await Promise.all(list.map(async p => {
    const root = expand(p.path)
    const meta = await readJson(path.join(root, 'study.json'), null)
    if (!meta) return null
    const [syl, progress] = await Promise.all([syllabusOf(root), readProgress(root)])
    const lessons = syl?.modules.flatMap(m => m.lessons) || []
    const done = lessons.filter(l => progress.lessons[l.path]?.done).length
    const next = lessons.find(l => !progress.lessons[l.path]?.done)
    return { path: p.path, name: p.name, topic: meta.topic || p.name, track: meta.track || '', total: lessons.length, done, next: next?.title || '', streak: streak(progress.days), last: progress.lastAt || 0 }
  }))
  return out.filter(Boolean).sort((a, b) => b.last - a.last)
}

const parseCards = text => [...text.replace(/\r/g, '').matchAll(/^\s*(?:[-*]\s*)?Q:\s*(.+)\n\s*(?:[-*]\s*)?A:\s*(.+)/gm)].map(m => ({ q: m[1].trim(), a: m[2].trim() }))

export async function learnOverview(project) {
  const { root } = await resolve(project, '')
  const [study, syl, progress, cards, meta] = await Promise.all([
    studyOverview(project),
    syllabusOf(root),
    readProgress(root),
    fsp.readFile(path.join(root, 'study', 'flashcards.md'), 'utf8').catch(() => ''),
    readJson(path.join(root, 'study.json'), {})
  ])
  const modules = syl ? withState(root, syl, progress) : []
  const lessons = modules.flatMap(m => m.lessons)
  return {
    ...study,
    track: meta.track || '',
    title: syl?.title || study.topic,
    goal: study.goal || syl?.goal || '',
    hasSyllabus: Boolean(syl),
    modules,
    stats: { done: lessons.filter(l => l.done).length, total: lessons.length, written: lessons.filter(l => l.exists).length, important: lessons.filter(l => l.important).length, bookmarks: lessons.filter(l => l.bookmark).length, streak: streak(progress.days) },
    cards: parseCards(cards),
    highlights: progress.highlights,
    last: progress.last || null,
    tests: progress.tests || {}
  }
}

const FLAGS = new Set(['done', 'bookmark', 'important', 'quiz', 'seen'])

export async function learnMark(project, body) {
  const { root } = await resolve(project, '')
  const p = await readProgress(root)
  const now = Date.now()
  if (body.key === 'highlight') {
    const text = String(body.value || '').trim().slice(0, 600)
    if (!text) throw httpError(400, 'Empty highlight')
    p.highlights = [{ path: body.path, text, at: now }, ...p.highlights.filter(h => h.text !== text)].slice(0, 300)
  } else if (body.key === 'unhighlight') {
    p.highlights = p.highlights.filter(h => h.at !== Number(body.value))
  } else if (body.key === 'test') {
    p.tests = { ...p.tests, [String(body.path)]: { ...body.value, at: now } }
  } else {
    if (!FLAGS.has(body.key)) throw httpError(400, 'Unknown mark')
    await resolve(project, body.path)
    const cur = p.lessons[body.path] || {}
    const value = body.key === 'done' && body.value ? now : body.key === 'quiz' ? { ...body.value, at: now } : body.value
    p.lessons[body.path] = { ...cur, [body.key]: value || undefined }
    if (body.key !== 'seen') p.last = body.path
  }
  p.lastAt = now
  if (!p.days.includes(today())) p.days = [...p.days, today()].slice(-400)
  await fsp.mkdir(path.dirname(progressFile(root)), { recursive: true })
  await atomicWrite(progressFile(root), JSON.stringify(p, null, 2) + '\n')
  return { ok: true }
}

export async function learnSyllabus(project, track, plan) {
  const { root } = await resolve(project, '')
  const meta = await readJson(path.join(root, 'study.json'), null)
  if (!meta) throw httpError(404, 'Not a learn project')
  if (fs.existsSync(path.join(root, 'SYLLABUS.md'))) throw httpError(409, 'SYLLABUS.md already exists')
  for (const [rel, content] of Object.entries(learnSeedFiles(track, meta.topic, plan))) {
    const full = path.join(root, rel)
    if (fs.existsSync(full)) continue
    await fsp.mkdir(path.dirname(full), { recursive: true })
    await atomicWrite(full, content)
  }
  await atomicWrite(path.join(root, 'study.json'), JSON.stringify({ ...meta, track: validPlan(plan) ? 'ai' : track, ...(validPlan(plan) ? { topic: oneLine(plan.title), goal: oneLine(plan.goal) } : {}) }, null, 2) + '\n')
  const rules = path.join(root, 'AGENTS.md')
  const current = await fsp.readFile(rules, 'utf8').catch(() => '')
  if (!current.includes('## Lesson format')) await atomicWrite(rules, `${current.trim()}\n\n${LEARN_RULES.replace(/^# .+\n/, '')}`.trim() + '\n')
  return { ok: true }
}

export function parseQuiz(src) {
  return src.replace(/\r/g, '').split(/\n\s*\n/).map(block => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    const q = lines.find(l => /^Q:/i.test(l))?.replace(/^Q:\s*/i, '')
    const options = lines.map(l => l.match(/^[-*]\s*\[([ xX])\]\s*(.+)/)).filter(Boolean).map(m => ({ text: m[2], right: m[1] !== ' ' }))
    const why = lines.filter(l => l.startsWith('>')).map(l => l.replace(/^>\s*/, '')).join(' ')
    return q && options.length > 1 ? { q, options, why } : null
  }).filter(Boolean)
}

export async function learnTest(project, moduleIndex) {
  const { root } = await resolve(project, '')
  const syl = await syllabusOf(root)
  const mods = syl?.modules || []
  const picked = moduleIndex === 'all' ? mods : [mods[Number(moduleIndex)]].filter(Boolean)
  if (!picked.length) throw httpError(404, 'Module not found')
  const out = []
  for (const m of picked) {
    for (const l of m.lessons) {
      const full = safeLessonPath(root, l.path)
      const real = full ? await fsp.realpath(full).catch(() => null) : null
      if (!real || (real !== root && !real.startsWith(root + path.sep)) || isSecret(real)) continue
      const text = await fsp.readFile(real, 'utf8').catch(() => '')
      for (const block of text.matchAll(/```quiz\n([\s\S]*?)```/g)) out.push(...parseQuiz(block[1]).map(q => ({ ...q, lesson: l.title, path: l.path })))
    }
  }
  return { title: moduleIndex === 'all' ? 'Final test' : picked[0].title, questions: out }
}

export const trackList = () => TRACKS.map(({ modules, ...t }) => ({ ...t, modules: modules.length, lessons: modules.reduce((n, [, l]) => n + l.length, 0) }))
