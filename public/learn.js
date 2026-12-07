import { icon } from './icons.js'
import { $, $$, esc, api, ago, bytes, toast, run, modal, closeLayer, loading, empty, shortPath } from './core.js'
import { pages, on, state, nav, themeButton } from './shared.js'
import { subscribe, ACTIVE, allRuns } from './live.js'
import { openRunDrawer } from './runs.js'
import { learnPrefs } from './aiprefs.js'
import { createEditor } from './editor.js'
import { richMd, quizHtml, runInto, setCodeRunner, setPipInstaller } from './learnmd.js'

const VIEWS = [['lesson', 'book', 'Lesson'], ['map', 'grid', 'Roadmap'], ['cards', 'layers', 'Cards'], ['test', 'target', 'Test'], ['play', 'terminal', 'Playground'], ['saved', 'flame', 'Saved'], ['library', 'archive', 'Library']]
const FILTERS = [['all', 'list', 'All'], ['todo', 'square', 'To do'], ['bookmark', 'bookmark', 'Saved'], ['important', 'flame', 'Important']]
const LIB_ACTIONS = [
  ['organize', 'in', 'Organize inbox', 'Organize the inbox following AGENTS.md: make a source card for each item, move originals to sources/files, update notes, glossary, open questions and INDEX.md.'],
  ['find', 'globe', 'Find sources', 'Search the web for 3 to 5 trusted beginner friendly sources on this topic that are not in sources/ yet. Add a source card for each following AGENTS.md and update INDEX.md.'],
  ['summary', 'book', 'Summarize', 'Write or refresh notes/overview.md: a short, clear summary of everything in lessons, sources and notes. Update INDEX.md.'],
  ['gaps', 'target', 'Find gaps', 'Find gaps and weak spots in my lessons and notes. Add them as open questions in study/questions.md and as next steps in TASKS.md.']
]

const L = { project: null, data: null, lesson: null, file: null, editing: false, editor: null, deck: null, test: null, runs: new Map(), sel: '' }
const ui = () => (state.ui.learn ||= { view: 'lesson', filter: 'all', closed: {}, q: '' })
const enc = encodeURIComponent
const P = () => L.project

const allLessons = () => L.data?.modules.flatMap((m, mi) => m.lessons.map(l => ({ ...l, mi, module: m.title }))) || []
const lessonAt = rel => allLessons().find(l => l.path === rel)
const neighbor = (rel, step) => {
  const list = allLessons()
  const i = list.findIndex(l => l.path === rel)
  return i < 0 ? null : list[i + step] || null
}
const ring = (done, total, size = 'md') => {
  const pct = total ? Math.round((done / total) * 100) : 0
  return `<div class="st-ring ln-ring ${size}" style="--p:${pct}" title="${done}/${total} done"><span>${pct}%</span></div>`
}

async function aiRun(prompt, { lesson = null, show = false, label = 'AI started' } = {}) {
  const out = await run(api('/api/runs', { method: 'POST', body: { project: P(), prompt, agents: [learnPrefs(P())] } }), label).catch(() => null)
  if (!out) return
  for (const r of out) L.runs.set(r.id, lesson)
  paintBusy()
  if (show) openRunDrawer(out[0].id)
}

const busyRuns = () => allRuns().filter(r => r.project === P() && ACTIVE.has(r.status))

function paintBusy() {
  const el = $('#lnbusy')
  if (!el) return
  const list = busyRuns()
  el.innerHTML = list.length ? `<button class="chip on" data-act="lnRunOpen" data-id="${list[0].id}" title="Open AI run"><span class="live-dot"></span>AI working${list.length > 1 ? ` · ${list.length}` : ''}</button>` : ''
  const writing = new Set(list.map(r => L.runs.get(r.id)).filter(Boolean))
  $$('.ln-lesson').forEach(row => row.classList.toggle('busy', writing.has(row.dataset.path)))
}

subscribe('run.update', ({ run: r }) => {
  if (!L.project || r.project !== L.project || !location.hash.startsWith('#/learn/')) return
  paintBusy()
  if (ACTIVE.has(r.status)) return
  const lesson = L.runs.get(r.id)
  L.runs.delete(r.id)
  if (r.status === 'done' || lesson !== undefined) refresh(lesson === L.lesson)
})

async function refresh(reloadLesson = false) {
  L.data = await api(`/api/learn/project?project=${enc(P())}`).catch(() => L.data)
  paintSide()
  if (reloadLesson || ui().view !== 'lesson') paintMain()
  else paintLessonBar()
}

pages.learn = async (main, arg) => {
  if (!arg) return hub(main)
  if (L.project !== arg) Object.assign(L, { project: arg, data: null, lesson: null, file: null, editing: false, deck: null, test: null })
  main.innerHTML = `<div class="learn"><aside class="ln-side" id="lnside">${loading()}</aside><section class="ln-main"><div class="ln-top" id="lntop"></div><div class="ln-body" id="lnbody"></div></section></div>`
  const data = await api(`/api/learn/project?project=${enc(arg)}`).catch(e => ({ error: e.message }))
  if (data.error) return (main.innerHTML = `<div class="top"><h1>Learn</h1></div>${empty('alert', data.error)}`)
  L.data = data
  if (!L.lesson) L.lesson = data.last || allLessons().find(l => !l.done)?.path || allLessons()[0]?.path || null
  paintSide()
  paintTop()
  paintMain()
}

const TRY = ['Machine Learning', 'LLMs and agents', 'Deep Learning', 'DSA for interviews', 'System Design', 'Python for data']
const OPTS = [
  ['level', 'Level', ['New', 'Some basics', 'Experienced']],
  ['goal', 'Goal', ['Job', 'Interview', 'Projects', 'Curiosity']],
  ['pace', 'Time', ['15 min a day', '1 hour a day', 'Weekends']],
  ['depth', 'Size', ['short', 'normal', 'deep']]
]
const aiState = () => (ui().ai ||= { topic: '', known: '', level: 'New', goal: 'Projects', pace: '1 hour a day', depth: 'normal', suggest: null, plan: null, busy: null })
let busyTimer = null

async function hub(main) {
  main.innerHTML = `<div class="top"><h1>Learn</h1><div class="sp"></div><div class="top-end">${themeButton()}</div></div>${loading()}`
  const mine = await api('/api/learn').catch(() => [])
  const a = aiState()
  const course = c => `<a class="card ln-course" href="#/learn/${enc(c.path)}">
      ${ring(c.done, c.total)}
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(c.topic)}</b><span class="small muted ellipsis">${c.total ? `${icon('play')}${esc(c.next || 'All done')}` : 'No syllabus yet'}</span></div>
      ${c.streak ? `<span class="chip on" title="Day streak">${icon('flame')}${c.streak}</span>` : ''}
      <span class="small muted">${c.last ? ago(c.last) : ''}</span>
    </a>`
  main.innerHTML = `<div class="top"><h1>Learn</h1><div class="sp"></div><div class="top-end">${themeButton()}</div></div>
    <div class="ln-hub ${mine.length ? '' : 'fresh'}">
    ${mine.length ? `<div class="pp-title">${icon('book')}My courses</div><div class="ln-courses">${mine.map(course).join('')}</div>` : ''}
    <div class="pp-title">${icon('sparkles')}AI coach</div>
    <form class="card ln-coach" id="lncoach">
      <div class="ln-coachin">${icon('sparkles')}<input name="topic" placeholder="What do you want to learn?" value="${esc(a.topic)}" autocomplete="off"></div>
      <div class="ln-try">${TRY.map(t => `<button type="button" class="chip" data-act="lnTry" data-t="${esc(t)}">${esc(t)}</button>`).join('')}</div>
      <div class="ln-opts">${OPTS.map(([k, label, list]) => `<div class="ln-opt"><span class="small muted">${label}</span><div class="tabs">${list.map(v => `<button type="button" class="tab ${a[k] === v ? 'on' : ''}" data-act="lnOpt" data-k="${k}" data-v="${esc(v)}">${esc(v[0].toUpperCase() + v.slice(1))}</button>`).join('')}</div></div>`).join('')}</div>
      <div class="ln-coachrow">
        <input class="input" name="known" placeholder="Already know (optional)" value="${esc(a.known)}">
        <button type="button" class="btn" data-act="lnSuggest">${icon('target')}Suggest paths</button>
        <button class="btn primary">${icon('list')}Build syllabus</button>
      </div>
    </form>
    <div id="lnai"></div>
    </div>`
  const form = $('#lncoach')
  form.addEventListener('input', () => {
    a.topic = form.topic.value
    a.known = form.known.value
  })
  form.addEventListener('submit', e => {
    e.preventDefault()
    if (!a.topic.trim()) return form.topic.focus()
    aiPlan(a.topic)
  })
  paintAi()
}

const coachBody = a => ({ topic: a.topic, known: a.known, level: a.level, goal: a.goal, pace: a.pace, depth: a.depth })

function paintAi() {
  const box = $('#lnai')
  if (!box) return
  const a = aiState()
  clearInterval(busyTimer)
  if (a.busy) {
    const started = a.busy.at
    box.innerHTML = `<div class="card ln-thinking"><span class="spin"></span><b>${a.busy.kind === 'plan' ? 'Building your syllabus' : 'Finding paths for you'}</b><span class="muted small" id="lnaitime">0s</span></div>`
    busyTimer = setInterval(() => {
      const t = $('#lnaitime')
      if (!t) return clearInterval(busyTimer)
      t.textContent = `${Math.round((Date.now() - started) / 1000)}s`
    }, 1000)
    return
  }
  if (a.plan) return paintPlan(box, a.plan)
  if (a.suggest) {
    box.innerHTML = `<div class="ln-paths">${a.suggest.map((p, i) => `<div class="card ln-path ${p.first ? 'first' : ''}">
      <div class="row" style="gap:8px">${p.first ? `<span class="chip on">${icon('flame')}Start here</span>` : ''}<span class="chip">${esc(p.level)}</span>${p.weeks ? `<span class="chip">${icon('clock')}${p.weeks} weeks</span>` : ''}</div>
      <b>${esc(p.title)}</b>
      <span class="small muted">${esc(p.why)}</span>
      <ol class="ln-pathmods">${p.modules.map(m => `<li>${esc(m)}</li>`).join('')}</ol>
      <button class="btn ${p.first ? 'primary' : ''}" data-act="lnPathPlan" data-i="${i}">${icon('list')}Build syllabus</button>
    </div>`).join('')}</div>`
    return
  }
  box.innerHTML = ''
}

async function aiCall(kind, body) {
  const a = aiState()
  a.busy = { kind, at: Date.now() }
  paintAi()
  const out = await api(`/api/learn/${kind}`, { method: 'POST', body }).catch(e => ({ error: e.message }))
  a.busy = null
  if (out.error) toast(out.error, 'bad')
  else if (kind === 'plan') a.plan = out
  else {
    a.suggest = out.paths
    a.plan = null
  }
  paintAi()
}

const aiPlan = topic => aiCall('plan', { ...coachBody(aiState()), topic })

on('lnAiSet', () => {
  location.hash = '#/settings/ai'
})

on('lnTry', el => {
  const a = aiState()
  a.topic = el.dataset.t
  $('#lncoach').topic.value = a.topic
})
on('lnOpt', el => {
  aiState()[el.dataset.k] = el.dataset.v
  $$(`[data-act="lnOpt"][data-k="${el.dataset.k}"]`).forEach(b => b.classList.toggle('on', b === el))
})
on('lnSuggest', () => aiCall('suggest', coachBody(aiState())))
on('lnPathPlan', el => {
  const p = aiState().suggest[Number(el.dataset.i)]
  aiPlan(`${p.title}. Suggested modules: ${p.modules.join(', ')}`)
})

function paintPlan(box, plan) {
  const lessons = plan.modules.reduce((n, m) => n + m.lessons.length, 0)
  const name = `learn-${plan.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'course'}`
  box.innerHTML = `<div class="card ln-plan">
    <div class="row" style="gap:8px">
      <div class="col" style="flex:1;min-width:0;gap:4px">
        <input class="ln-plantitle" data-plan="title" value="${esc(plan.title)}">
        <input class="ln-plangoal" data-plan="goal" value="${esc(plan.goal)}" placeholder="Goal">
      </div>
      <span class="chip">${plan.modules.length} modules</span><span class="chip">${lessons} lessons</span>
    </div>
    <div class="ln-planmods">${plan.modules.map((m, mi) => `<div class="ln-planmod">
      <div class="row" style="gap:6px"><span class="ln-node sm">${mi + 1}</span><input class="ln-planmt" data-plan="m" data-mi="${mi}" value="${esc(m.title)}"><button type="button" class="btn sm icon" data-act="lnPlanDel" data-mi="${mi}" title="Remove module">${icon('x')}</button></div>
      ${m.lessons.map((l, li) => `<div class="ln-planles"><span class="ln-st"></span><div class="col" style="flex:1;min-width:0"><input data-plan="l" data-mi="${mi}" data-li="${li}" value="${esc(l.title)}">${l.goal ? `<span class="small muted ellipsis">${esc(l.goal)}</span>` : ''}</div><button type="button" class="btn sm icon" data-act="lnPlanDel" data-mi="${mi}" data-li="${li}" title="Remove lesson">${icon('x')}</button></div>`).join('')}
    </div>`).join('')}</div>
    <div class="ln-coachrow">
      <button class="btn" data-act="lnPlanBack">${icon('left')}Back</button>
      <button class="btn" data-act="lnPlanAgain">${icon('refresh')}Regenerate</button>
      <div class="sp" style="flex:1"></div>
      <input class="input mono" id="lnplanname" value="${esc(name)}" title="Folder name" style="width:200px">
      <input class="input mono" id="lnplanparent" value="~/MyWork/Learn" title="Inside" style="width:170px">
      <button class="btn primary" data-act="lnPlanCreate">${icon('check')}Create course</button>
    </div>
  </div>`
  box.querySelectorAll('[data-plan]').forEach(input => input.addEventListener('input', () => {
    const { plan: k, mi, li } = input.dataset
    if (k === 'title' || k === 'goal') plan[k] = input.value
    else if (k === 'm') plan.modules[mi].title = input.value
    else plan.modules[mi].lessons[li].title = input.value
  }))
}

on('lnPlanDel', el => {
  const plan = aiState().plan
  const mi = Number(el.dataset.mi)
  if (el.dataset.li != null) plan.modules[mi].lessons.splice(Number(el.dataset.li), 1)
  if (el.dataset.li == null || !plan.modules[mi].lessons.length) plan.modules.splice(mi, 1)
  if (!plan.modules.length) aiState().plan = null
  paintAi()
})
on('lnPlanBack', () => {
  aiState().plan = null
  paintAi()
})
on('lnPlanAgain', () => aiPlan(aiState().topic || aiState().plan.title))
on('lnPlanCreate', async el => {
  const plan = aiState().plan
  el.disabled = true
  const ok = await createCourse({ name: $('#lnplanname').value.trim(), parent: $('#lnplanparent').value.trim(), track: 'ai', plan })
  if (ok) aiState().plan = null
  else el.disabled = false
})

async function createCourse(body) {
  const job = await run(api('/api/templates', { method: 'POST', body: { template: 'research', ...body } })).catch(() => null)
  if (!job) return false
  toast('Creating course')
  for (;;) {
    await new Promise(r => setTimeout(r, 800))
    const j = await api(`/api/jobs/${job.id}`).catch(() => null)
    if (!j || j.status === 'running') continue
    if (j.status !== 'done') {
      toast('Could not create the course', 'bad')
      return false
    }
    location.hash = `#/learn/${enc(job.project)}`
    return true
  }
}


function paintSide() {
  const d = L.data
  const u = ui()
  const q = u.q.toLowerCase()
  const keep = l => (!q || l.title.toLowerCase().includes(q)) && (u.filter === 'all' || (u.filter === 'todo' ? !l.done : l[u.filter]))
  const lessonRow = l => `<div class="ln-lesson ${l.path === L.lesson ? 'on' : ''} ${l.done ? 'done' : ''} ${l.exists ? '' : 'blank'}" data-act="lnOpen" data-path="${esc(l.path)}" title="${esc(l.goal || l.title)}">
      <span class="ln-st">${l.done ? icon('check') : ''}</span>
      <span class="ellipsis" style="flex:1">${esc(l.title)}</span>
      ${l.important ? `<span class="ln-flag imp">${icon('flame')}</span>` : ''}${l.bookmark ? `<span class="ln-flag bm">${icon('bookmark')}</span>` : ''}${l.quiz ? `<span class="ln-score" title="Quiz score">${l.quiz.score}/${l.quiz.total}</span>` : ''}
    </div>`
  const mods = d.modules.map((m, mi) => {
    const list = m.lessons.filter(keep)
    if (!list.length && (q || u.filter !== 'all')) return ''
    const done = m.lessons.filter(l => l.done).length
    const closed = u.closed[`${P()}|${mi}`] && !q && u.filter === 'all'
    return `<div class="ln-mod ${closed ? 'closed' : ''}">
      <div class="ln-modh" data-act="lnFold" data-i="${mi}"><span class="ln-chev">${icon('right')}</span><b class="ellipsis" style="flex:1">${esc(m.title)}</b><span class="ln-modn ${done === m.lessons.length ? 'full' : ''}">${done}/${m.lessons.length}</span></div>
      <div class="ln-modbar"><i style="width:${(done / m.lessons.length) * 100}%"></i></div>
      ${closed ? '' : `<div class="ln-lessons">${list.map(lessonRow).join('')}</div>`}
    </div>`
  }).join('')
  $('#lnside').innerHTML = `
    <div class="ln-sidehead">
      <a class="btn sm icon" href="#/learn" title="All courses">${icon('left')}</a>
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(d.title)}</b><span class="small muted ellipsis">${d.stats.done}/${d.stats.total} lessons${d.stats.streak ? ` · ${d.stats.streak} day streak` : ''}</span></div>
      ${ring(d.stats.done, d.stats.total, 'sm')}
    </div>
    <div class="search ln-search">${icon('search')}<input id="lnq" placeholder="Find lesson" value="${esc(u.q)}"></div>
    <div class="ln-filters">${FILTERS.map(([id, ic, label]) => `<button class="chip ${u.filter === id ? 'on' : ''}" data-act="lnFilter" data-f="${id}" title="${label}">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="ln-mods">${d.hasSyllabus ? mods || '<div class="small muted" style="padding:12px">Nothing here</div>' : '<div class="small muted" style="padding:12px">No syllabus yet</div>'}</div>`
  const input = $('#lnq')
  input.addEventListener('input', () => {
    u.q = input.value
    const pos = input.selectionStart
    paintSide()
    const again = $('#lnq')
    again.focus()
    again.setSelectionRange(pos, pos)
  })
  paintBusy()
  $('.ln-lesson.on')?.scrollIntoView({ block: 'nearest' })
}

function paintTop() {
  const v = ui().view
  const a = learnPrefs(P())
  $('#lntop').innerHTML = `<div class="tabs ln-views">${VIEWS.map(([id, ic, label]) => `<button class="tab ${v === id ? 'on' : ''}" data-act="lnView" data-v="${id}" title="${label}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>
    <div class="sp"></div>
    <div class="top-end"><span id="lnbusy"></span>
    <button class="chip" title="Learn AI, change in Settings › AI" data-act="lnAiSet">${icon('bot')}${esc(a.agent)}${a.model ? ` · ${esc(a.model)}` : ''}</button>
    <button class="btn icon" data-act="lnReload" title="Refresh">${icon('refresh')}</button>
    ${themeButton()}</div>`
  paintBusy()
}

function paintMain() {
  const body = $('#lnbody')
  if (!body) return
  L.editing = false
  body.scrollTop = 0
  if (!L.data.hasSyllabus) return noSyllabus(body)
  const view = ui().view
  if (view === 'lesson') return lessonView(body)
  if (view === 'map') return mapView(body)
  if (view === 'cards') return cardsView(body)
  if (view === 'test') return testView(body)
  if (view === 'saved') return savedView(body)
  if (view === 'play') return playView(body)
  return libraryView(body)
}

async function noSyllabus(body) {
  const tracks = await api('/api/learn/tracks').catch(() => [])
  body.innerHTML = `<div class="ln-empty">
    <div class="ln-bigicon">${icon('book')}</div>
    <b>Pick a path for ${esc(L.data.topic)}</b>
    <div class="ln-tracks">${tracks.map(t => `<button class="card ln-track" data-act="lnSeed" data-track="${t.id}" style="--tc:${t.color}"><span class="ln-ticon">${icon(t.icon)}</span><b>${esc(t.label)}</b></button>`).join('')}
    <button class="card ln-track custom" data-act="lnSeed" data-track="custom"><span class="ln-ticon">${icon('sparkles')}</span><b>AI builds from my topic</b></button></div>
  </div>`
}

on('lnSeed', async el => {
  let plan = null
  if (el.dataset.track === 'custom') {
    el.disabled = true
    el.querySelector('b').textContent = 'Building syllabus…'
    plan = await api('/api/learn/plan', { method: 'POST', body: { topic: `${L.data.topic}${L.data.goal ? `. Goal: ${L.data.goal}` : ''}` } }).catch(e => (toast(e.message, 'bad'), null))
    if (!plan) return noSyllabus($('#lnbody'))
  }
  const ok = await run(api('/api/learn/syllabus', { method: 'POST', body: { project: P(), track: el.dataset.track, plan } }), 'Syllabus added').catch(() => null)
  if (ok) await refresh(true)
})

function paintLessonBar() {
  const bar = $('#lnbar')
  if (!bar || ui().view !== 'lesson') return
  bar.outerHTML = lessonBar()
}

function lessonBar() {
  const l = lessonAt(L.lesson) || { path: L.lesson, title: L.lesson?.split('/').pop() }
  const prev = neighbor(L.lesson, -1)
  const next = neighbor(L.lesson, 1)
  const inSyl = Boolean(lessonAt(L.lesson))
  const has = L.file?.content != null && L.file.content.trim().length > 40
  return `<div class="ln-bar" id="lnbar">
    <button class="btn sm icon" data-act="lnOpen" data-path="${esc(prev?.path || '')}" ${prev ? '' : 'disabled'} title="Previous">${icon('left')}</button>
    <button class="btn sm icon" data-act="lnOpen" data-path="${esc(next?.path || '')}" ${next ? '' : 'disabled'} title="Next">${icon('right')}</button>
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(l.title)}</b>${l.module ? `<span class="small muted ellipsis">${esc(l.module)}</span>` : ''}</div>
    ${inSyl ? `<button class="btn sm ${l.done ? 'ok-btn' : 'primary'}" data-act="lnMark" data-k="done" title="Mark as done">${icon('check')}<span class="hide-sm">${l.done ? 'Done' : 'Mark done'}</span></button>
    <button class="btn sm icon ${l.bookmark ? 'on bm' : ''}" data-act="lnMark" data-k="bookmark" title="Bookmark">${icon('bookmark')}</button>
    <button class="btn sm icon ${l.important ? 'on imp' : ''}" data-act="lnMark" data-k="important" title="Important">${icon('flame')}</button>` : ''}
    <span class="ln-sep"></span>
    ${has ? `<div class="ln-ai">
      <button class="btn sm" data-act="lnAi" data-k="simpler" title="Explain simpler">${icon('sparkles')}<span class="hide-sm">Simpler</span></button>
      <button class="btn sm icon" data-act="lnAi" data-k="examples" title="More examples">${icon('code')}</button>
      <button class="btn sm icon" data-act="lnAi" data-k="diagram" title="Add diagram or chart">${icon('branch')}</button>
      <button class="btn sm icon" data-act="lnAi" data-k="quiz" title="Better quiz">${icon('target')}</button>
      <button class="btn sm icon" data-act="lnAi" data-k="cards" title="Make flashcards">${icon('layers')}</button>
      <button class="btn sm icon" data-act="lnAi" data-k="rewrite" title="Rewrite lesson">${icon('refresh')}</button>
    </div>
    <button class="btn sm icon ${L.editing ? 'on' : ''}" data-act="lnEdit" title="Edit markdown">${icon('wrench')}</button>` : ''}
  </div>`
}

async function lessonView(body) {
  if (!L.lesson) return (body.innerHTML = empty('book', 'Pick a lesson'))
  body.innerHTML = loading()
  const rel = L.lesson
  const f = await api(`/api/fs/read?project=${enc(P())}&path=${enc(rel)}`).catch(e => ({ error: e.message }))
  if (rel !== L.lesson || ui().view !== 'lesson') return
  L.file = f
  const l = lessonAt(rel)
  const has = f.content != null && f.content.trim().length > 40
  if (!has) {
    body.innerHTML = lessonBar() + `<div class="ln-empty">
      <div class="ln-bigicon">${icon('sparkles')}</div>
      <b>${esc(l?.title || rel)}</b>
      ${l?.goal ? `<span class="small">${esc(l.goal)}</span>` : ''}
      <span class="muted small">Not written yet</span>
      <div class="row" style="gap:8px;flex-wrap:wrap;justify-content:center">
        <button class="btn primary" data-act="lnWrite">${icon('sparkles')}Write lesson</button>
        ${l ? `<button class="btn" data-act="lnWriteModule" data-i="${l.mi}">${icon('layers')}Write whole module</button>` : ''}
      </div>
    </div>`
    paintBusy()
    return
  }
  const next = neighbor(rel, 1)
  body.innerHTML = lessonBar() + `<div class="ln-read" id="lnread">
    <article class="reader md ln-article" id="lnarticle">${richMd(f.content)}</article>
    <div class="ln-end">
      ${l && !l.done ? `<button class="btn primary" data-act="lnDoneNext">${icon('check')}${next ? 'Done, next lesson' : 'Done'}</button>` : next ? `<button class="btn primary" data-act="lnOpen" data-path="${esc(next.path)}">${icon('right')}Next: ${esc(next.title)}</button>` : ''}
      <form class="ln-ask" id="lnask">${icon('msg')}<input class="input" name="q" placeholder="Ask about this lesson" autocomplete="off"><button class="btn sm primary">${icon('send')}</button></form>
    </div>
  </div>
  <div class="ln-selbar" id="lnselbar" hidden>
    ${SEL_ACTS.map(([k, ic, label], i) => `${i === 3 ? '<i class="ln-selsep"></i>' : ''}<button class="btn sm icon" data-act="lnSel" data-k="${k}" title="${label}">${icon(ic)}</button>`).join('')}
  </div>`
  const read = $('#lnread')
  read.scrollTop = 0
  bindSelection(read)
  $('#lnask').addEventListener('submit', e => {
    e.preventDefault()
    const q = e.target.q.value.trim()
    if (!q) return
    e.target.q.value = ''
    aiRun(`Question about the lesson ${rel}: ${q}\nAnswer short and simple, with an analogy or tiny example if it helps. Do not edit files.`, { show: true, label: 'Asking AI' })
  })
  read.addEventListener('quizdone', e => {
    if (!lessonAt(rel)) return
    const { score, total } = e.detail
    api('/api/learn/mark', { method: 'POST', body: { project: P(), path: rel, key: 'quiz', value: { score, total } } }).then(() => {
      const hit = lessonAt(rel)
      L.data.modules[hit.mi].lessons.find(x => x.path === rel).quiz = { score, total }
      paintSide()
    }).catch(() => {})
    toast(score === total ? `Perfect ${score}/${total}` : `${score}/${total}, review the red ones`, score === total ? 'ok' : 'bad')
  })
  paintBusy()
  if (l) api('/api/learn/mark', { method: 'POST', body: { project: P(), path: rel, key: 'seen', value: Date.now() } }).catch(() => {})
}

const SEL_ACTS = [['important', 'flame', 'Important'], ['explain', 'sparkles', 'Explain'], ['card', 'layers', 'Flashcard'], ['table', 'table', 'Make a table'], ['diagram', 'branch', 'Make a diagram'], ['chart', 'chart', 'Make a chart']]
const VISUAL = {
  table: 'a markdown table that compares, lists steps, or sums up the facts in it',
  diagram: 'one mermaid flowchart that shows the flow, steps, or relations in it',
  chart: 'one chart block with real or clearly labeled example numbers that make it easier to see'
}

function bindSelection(read) {
  const bar = $('#lnselbar')
  const hide = () => (bar.hidden = true)
  read.addEventListener('mouseup', () => setTimeout(() => {
    const sel = getSelection()
    const text = sel?.toString().trim()
    if (!text || text.length < 3 || !$('#lnarticle')?.contains(sel.anchorNode)) return hide()
    const r = sel.getRangeAt(0).getBoundingClientRect()
    L.sel = text
    bar.hidden = false
    bar.style.left = `${Math.max(8, Math.min(innerWidth - bar.offsetWidth - 8, r.left + r.width / 2 - bar.offsetWidth / 2))}px`
    bar.style.top = `${Math.max(8, r.top - bar.offsetHeight - 8)}px`
  }))
  read.addEventListener('scroll', hide, { passive: true })
  read.addEventListener('mousedown', e => {
    if (!bar.contains(e.target)) hide()
  })
}

on('lnSel', async el => {
  const text = L.sel
  $('#lnselbar').hidden = true
  if (!text) return
  if (el.dataset.k === 'important') {
    await run(api('/api/learn/mark', { method: 'POST', body: { project: P(), path: L.lesson, key: 'highlight', value: text } }), 'Saved as important').catch(() => null)
    L.data.highlights = [{ path: L.lesson, text, at: Date.now() }, ...L.data.highlights]
    return
  }
  if (VISUAL[el.dataset.k]) return aiRun(`In the lesson ${L.lesson}, add ${VISUAL[el.dataset.k]} for the part quoted below. If that kind does not fit, use the most useful of a table, mermaid flowchart or chart instead. Insert it right after the paragraph or list that contains the quote, with a one line caption. Use only the block formats in AGENTS.md. Keep everything else unchanged.\n\n> ${text.replace(/\n/g, '\n> ')}`, { lesson: L.lesson, label: 'Making visual' })
  if (el.dataset.k === 'card') return aiRun(`Add one or two flashcards to study/flashcards.md about this part of ${L.lesson}. Skip duplicates.\n\n> ${text.replace(/\n/g, '\n> ')}`, { label: 'Making card' })
  aiRun(`In the lesson ${L.lesson}, explain this part like I am new to it: plain words, one analogy, one tiny example. Do not edit files.\n\n> ${text.replace(/\n/g, '\n> ')}`, { show: true, label: 'Explaining' })
})

const lessonPrompt = l => {
  const next = neighbor(l.path, 1)
  return `Write the lesson file ${l.path} titled "${l.title}" (module "${l.module}" of SYLLABUS.md)${l.goal ? `. Lesson goal: ${l.goal}` : ''}. Follow the Lesson format and rich blocks in AGENTS.md: beginner friendly, intuition and analogy first, one mermaid diagram, a chart only if data helps, simple math only if needed, a worked example with a short runnable python or js block that prints its result, key points, callouts, and a quiz block with 3 to 5 questions.${next ? ` End with a link to the next lesson ${next.path}.` : ''} Add new terms to glossary.md.`
}

const AI = {
  simpler: p => `Rewrite ${p} so a total beginner gets it: simpler words, one more real life analogy, shorter paragraphs. Keep the format, diagrams, quiz block and links.`,
  examples: p => `Add 2 more worked examples to ${p} under "## Example", from easy to harder. Keep everything else.`,
  diagram: p => `Add one clear diagram to ${p} where it helps most: a mermaid flowchart, or a chart block if there is data. Only use the blocks listed in AGENTS.md. Keep everything else.`,
  quiz: p => `Improve the "## Quiz" in ${p}: 5 questions in one quiz block, mixing recall, "what happens if" and one tricky one, each with a short explanation. Keep everything else.`,
  cards: p => `Add 5 to 8 flashcards from ${p} to study/flashcards.md. Short answers, skip duplicates.`,
  rewrite: p => {
    const l = lessonAt(p)
    return l ? lessonPrompt(l).replace('Write the lesson file', 'Rewrite from scratch the lesson file') : `Rewrite ${p} to be clearer for a beginner following AGENTS.md.`
  }
}

on('lnAi', el => aiRun(AI[el.dataset.k](L.lesson), { lesson: ['cards'].includes(el.dataset.k) ? null : L.lesson, label: 'AI started' }))
on('lnWrite', () => {
  const l = lessonAt(L.lesson)
  aiRun(l ? lessonPrompt(l) : `Write ${L.lesson} following the Lesson format in AGENTS.md.`, { lesson: L.lesson, label: 'Writing lesson' })
})
on('lnWriteModule', el => {
  const m = L.data.modules[Number(el.dataset.i)]
  const missing = m.lessons.filter(l => !l.exists)
  if (!missing.length) return toast('All lessons in this module are written')
  aiRun(`Write every missing lesson in the module "${m.title}" of SYLLABUS.md, one file each, in order:\n${missing.map(l => `- ${l.path}: ${l.title}`).join('\n')}\nFollow the Lesson format and rich blocks in AGENTS.md: beginner friendly, analogy first, one mermaid diagram each, worked example, key points, callouts and a quiz block with 3 to 5 questions. Link each lesson to the next one. Add new terms to glossary.md.`, { lesson: L.lesson, label: 'Writing module' })
})

on('lnOpen', el => {
  if (!el.dataset.path) return
  L.lesson = el.dataset.path
  ui().view = 'lesson'
  paintTop()
  paintSide()
  paintMain()
})

async function mark(rel, key, value) {
  await api('/api/learn/mark', { method: 'POST', body: { project: P(), path: rel, key, value } })
  const l = lessonAt(rel)
  if (l) L.data.modules[l.mi].lessons.find(x => x.path === rel)[key] = value || undefined
  L.data.stats.done = allLessons().filter(x => x.done).length
}

on('lnMark', async el => {
  const k = el.dataset.k
  const l = lessonAt(L.lesson)
  if (!l) return
  const value = k === 'done' ? (l.done ? null : Date.now()) : !l[k]
  await mark(L.lesson, k, value).catch(e => toast(e.message, 'bad'))
  paintSide()
  paintLessonBar()
  if (k === 'done' && value) toast('Lesson done')
})

on('lnDoneNext', async () => {
  await mark(L.lesson, 'done', Date.now()).catch(e => toast(e.message, 'bad'))
  const next = neighbor(L.lesson, 1)
  const mod = lessonAt(L.lesson)
  const finished = mod && L.data.modules[mod.mi].lessons.every(x => x.done)
  if (finished) toast(`Module done, try its test`)
  if (next) L.lesson = next.path
  paintSide()
  paintMain()
})

on('lnEdit', async () => {
  const read = $('#lnread')
  if (!read) return
  if (L.editing) return paintMain()
  L.editing = true
  read.innerHTML = `<div class="ln-edit"><div class="ln-edithost" id="lnedithost"></div><div class="row" style="gap:8px;justify-content:flex-end"><button class="btn" data-act="lnEdit">${icon('x')}Cancel</button><button class="btn primary" data-act="lnSave">${icon('save')}Save</button></div></div>`
  L.editor = createEditor($('#lnedithost'), { value: L.file.content, path: L.lesson })
  L.editor.setWrap(true)
  L.editor.input.focus()
  L.editor.input.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      $('[data-act="lnSave"]')?.click()
    }
  })
  paintLessonBar()
})

on('lnSave', async () => {
  const ok = await run(api('/api/fs/write', { method: 'PUT', body: { project: P(), path: L.lesson, content: L.editor.input.value } }), 'Saved').catch(() => null)
  if (ok) paintMain()
})

function mapView(body) {
  const d = L.data
  const rows = d.modules.map((m, mi) => {
    const done = m.lessons.filter(l => l.done).length
    const test = d.tests[String(mi)]
    const state = done === m.lessons.length ? 'full' : done ? 'part' : ''
    return `<div class="ln-stop ${state}">
      <div class="ln-node">${state === 'full' ? icon('check') : mi + 1}</div>
      <div class="card ln-stopcard">
        <div class="row" style="gap:8px"><b class="ellipsis" style="flex:1">${esc(m.title)}</b><span class="small muted">${done}/${m.lessons.length}</span>${test ? `<span class="chip ${test.score / test.total >= 0.7 ? 'ok' : 'bad'}" title="Test">${icon('target')}${test.score}/${test.total}</span>` : ''}</div>
        <div class="ln-pills">${m.lessons.map(l => `<button class="ln-pill ${l.done ? 'done' : l.exists ? 'ready' : ''} ${l.path === L.lesson ? 'cur' : ''}" data-act="lnOpen" data-path="${esc(l.path)}" title="${esc(l.title)}">${l.important ? icon('flame') : ''}${esc(l.title)}</button>`).join('')}</div>
        <div class="row" style="gap:6px">${m.lessons.some(l => !l.exists) ? `<button class="btn sm" data-act="lnWriteModule" data-i="${mi}">${icon('sparkles')}Write missing</button>` : ''}<button class="btn sm" data-act="lnTestGo" data-i="${mi}">${icon('target')}Test</button></div>
      </div>
    </div>`
  }).join('')
  const chartSrc = `\`\`\`chart\ntype: bar\ntitle: Progress by module\nx: ${d.modules.map((m, i) => `M${i + 1}`).join(', ')}\nDone: ${d.modules.map(m => m.lessons.filter(l => l.done).length).join(', ')}\nWritten: ${d.modules.map(m => m.lessons.filter(l => l.exists).length).join(', ')}\nTotal: ${d.modules.map(m => m.lessons.length).join(', ')}\n\`\`\``
  body.innerHTML = `<div class="ln-pad">
    <div class="ln-stats">
      ${stat('check', d.stats.done, 'Done')}${stat('book', d.stats.written, 'Written')}${stat('list', d.stats.total, 'Lessons')}${stat('flame', d.stats.streak, 'Day streak')}${stat('layers', d.cards.length, 'Cards')}${stat('save', d.stats.bookmarks, 'Saved')}
    </div>
    <div class="card md ln-chartcard">${richMd(chartSrc)}</div>
    <div class="ln-road">${rows}</div>
  </div>`
}

const stat = (ic, n, label) => `<div class="st-tile">${icon(ic)}<b>${n}</b><span>${label}</span></div>`

function cardsView(body) {
  const cards = L.data.cards
  if (!cards.length) {
    body.innerHTML = `<div class="ln-empty"><div class="ln-bigicon">${icon('layers')}</div><b>No flashcards yet</b><button class="btn primary" data-act="lnCardsAi">${icon('sparkles')}Make cards from lessons</button></div>`
    return
  }
  const deck = L.deck ||= { order: cards.map((_, i) => i), i: 0, flip: false, known: new Set() }
  const card = cards[deck.order[deck.i]] || cards[0]
  body.innerHTML = `<div class="ln-pad ln-deck">
    <div class="row" style="gap:8px"><span class="chip">${deck.i + 1} / ${deck.order.length}</span><span class="chip ok">${icon('check')}${deck.known.size} known</span><div class="sp" style="flex:1"></div><button class="btn sm" data-act="lnDeck" data-k="shuffle">${icon('swap')}Shuffle</button><button class="btn sm" data-act="lnDeck" data-k="weak">${icon('target')}Only unknown</button><button class="btn sm" data-act="lnCardsAi">${icon('sparkles')}More</button></div>
    <button class="ln-flash ${deck.flip ? 'flip' : ''}" data-act="lnDeck" data-k="flip">
      <span class="ln-face front"><span class="small muted">${icon('msg')}Question</span><span class="md">${richMd(card.q)}</span></span>
      <span class="ln-face back"><span class="small muted">${icon('check')}Answer</span><span class="md">${richMd(card.a)}</span></span>
    </button>
    <div class="row" style="gap:8px;justify-content:center">
      <button class="btn" data-act="lnDeck" data-k="prev">${icon('left')}</button>
      <button class="btn" data-act="lnDeck" data-k="again">${icon('refresh')}Again</button>
      <button class="btn primary" data-act="lnDeck" data-k="know">${icon('check')}Know it</button>
      <button class="btn" data-act="lnDeck" data-k="next">${icon('right')}</button>
    </div>
    <div class="small muted" style="text-align:center">Space flips, arrows move</div>
  </div>`
}

on('lnDeck', el => {
  const deck = L.deck
  const n = deck.order.length
  const k = el.dataset.k
  if (k === 'flip') deck.flip = !deck.flip
  else {
    if (k === 'know') deck.known.add(deck.order[deck.i])
    if (k === 'again') deck.known.delete(deck.order[deck.i])
    if (k === 'shuffle') deck.order.sort(() => Math.random() - 0.5)
    if (k === 'weak') {
      const left = L.data.cards.map((_, i) => i).filter(i => !deck.known.has(i))
      if (!left.length) return toast('You know them all')
      deck.order = left
      deck.i = 0
    }
    if (['next', 'know', 'again'].includes(k)) deck.i = (deck.i + 1) % n
    if (k === 'prev') deck.i = (deck.i - 1 + n) % n
    if (k === 'shuffle') deck.i = 0
    deck.flip = false
  }
  cardsView($('#lnbody'))
})

on('lnCardsAi', () => aiRun('Add flashcards to study/flashcards.md from the written lessons in lessons/. 3 to 5 per lesson, short answers, skip duplicates.', { label: 'Making cards' }))

document.addEventListener('keydown', e => {
  if (!location.hash.startsWith('#/learn/') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || $('#layer').innerHTML) return
  const view = ui().view
  if (view === 'cards' && L.deck) {
    const k = { ' ': 'flip', ArrowRight: 'next', ArrowLeft: 'prev' }[e.key]
    if (!k) return
    e.preventDefault()
    $(`[data-act="lnDeck"][data-k="${k}"]`)?.click()
  }
  if (view === 'lesson' && (e.key === 'ArrowRight' || e.key === 'ArrowLeft') && e.altKey) {
    const n = neighbor(L.lesson, e.key === 'ArrowRight' ? 1 : -1)
    if (n) $(`.ln-lesson[data-path="${CSS.escape(n.path)}"]`)?.click()
  }
})

async function testView(body) {
  const d = L.data
  const sel = L.test?.module ?? 'all'
  const past = Object.entries(d.tests)
  body.innerHTML = `<div class="ln-pad">
    <div class="row ln-testpick">
      <select id="lntestmod"><option value="all">Final test · all modules</option>${d.modules.map((m, i) => `<option value="${i}" ${String(sel) === String(i) ? 'selected' : ''}>${i + 1}. ${esc(m.title)}</option>`).join('')}</select>
      <button class="btn primary" data-act="lnTestStart">${icon('play')}Start</button>
      <button class="btn" data-act="lnTestAi" title="AI adds quiz blocks to written lessons">${icon('sparkles')}More questions</button>
    </div>
    ${past.length ? `<div class="card md ln-chartcard">${richMd(`\`\`\`chart\ntype: bar\ntitle: Test scores %\nx: ${past.map(([k]) => k === 'all' ? 'Final' : `M${Number(k) + 1}`).join(', ')}\nScore: ${past.map(([, t]) => Math.round((t.score / t.total) * 100)).join(', ')}\n\`\`\``)}</div>` : ''}
    <div id="lntest">${L.test?.questions ? testHtml() : `<div class="ln-empty small">${icon('target')}<span class="muted">Pick a module and press Start</span></div>`}</div>
  </div>`
  $('#lntestmod').addEventListener('change', e => {
    L.test = { module: e.target.value }
    testView(body)
  })
  $('#lntest').addEventListener('quizdone', async e => {
    const { score, total } = e.detail
    await api('/api/learn/mark', { method: 'POST', body: { project: P(), path: String(L.test.module), key: 'test', value: { score, total } } }).catch(() => {})
    d.tests[String(L.test.module)] = { score, total, at: Date.now() }
    toast(`Test ${score}/${total} · ${Math.round((score / total) * 100)}%`, score / total >= 0.7 ? 'ok' : 'bad')
  })
}

const testHtml = () => L.test.questions.length ? `<div class="ln-testhead"><b>${esc(L.test.title)}</b><span class="chip">${L.test.questions.length} questions</span></div>${quizHtml(L.test.questions, { id: `test:${L.test.module}`, test: true })}` : `<div class="ln-empty small">${icon('alert')}<span class="muted">No quiz questions yet. Write lessons first or press More questions.</span></div>`

on('lnTestGo', el => {
  ui().view = 'test'
  L.test = { module: el.dataset.i }
  paintTop()
  paintMain()
  setTimeout(() => $('[data-act="lnTestStart"]')?.click(), 50)
})

on('lnTestStart', async () => {
  const module = $('#lntestmod').value
  const t = await api(`/api/learn/test?project=${enc(P())}&module=${module}`).catch(e => ({ error: e.message }))
  if (t.error) return toast(t.error, 'bad')
  const questions = t.questions.sort(() => Math.random() - 0.5).slice(0, module === 'all' ? 25 : 15).map(q => ({ ...q, options: [...q.options].sort(() => Math.random() - 0.5) }))
  L.test = { module, title: t.title, questions }
  $('#lntest').innerHTML = testHtml()
})

on('lnTestAi', () => {
  const module = $('#lntestmod')?.value || 'all'
  const scope = module === 'all' ? 'every written lesson' : `the written lessons of the module "${L.data.modules[Number(module)].title}"`
  aiRun(`Check the "## Quiz" in ${scope} under lessons/. Make sure each has one quiz block (format in AGENTS.md) with 5 good questions and short explanations. Do not change other parts.`, { label: 'Adding questions' })
})

function savedView(body) {
  const d = L.data
  const list = allLessons()
  const row = l => `<div class="item" data-act="lnOpen" data-path="${esc(l.path)}">${l.done ? icon('check', 'ok') : icon('book', 'muted')}<span class="ellipsis" style="flex:1">${esc(l.title)}</span><span class="small muted">${esc(l.module)}</span></div>`
  const imp = list.filter(l => l.important)
  const bm = list.filter(l => l.bookmark)
  body.innerHTML = `<div class="ln-pad ln-saved">
    <div class="card"><div class="pp-title">${icon('flame')}Important lessons</div>${imp.length ? `<div class="list">${imp.map(row).join('')}</div>` : '<div class="small muted">Use the flame in a lesson</div>'}</div>
    <div class="card"><div class="pp-title">${icon('bookmark')}Bookmarks</div>${bm.length ? `<div class="list">${bm.map(row).join('')}</div>` : '<div class="small muted">Use the bookmark in a lesson</div>'}</div>
    <div class="card ln-hl"><div class="pp-title">${icon('sparkles')}Highlights</div>${d.highlights.length ? d.highlights.map(h => `<div class="ln-hlrow"><blockquote data-act="lnOpen" data-path="${esc(h.path)}">${esc(h.text)}</blockquote><div class="row small muted" style="gap:6px"><span class="ellipsis" style="flex:1">${esc(lessonAt(h.path)?.title || h.path)} · ${ago(h.at)}</span><button class="btn sm icon" data-act="lnUnhl" data-at="${h.at}" title="Remove">${icon('x')}</button></div></div>`).join('') : '<div class="small muted">Select text in a lesson, then Important</div>'}</div>
  </div>`
}

on('lnUnhl', async el => {
  await api('/api/learn/mark', { method: 'POST', body: { project: P(), key: 'unhighlight', value: Number(el.dataset.at) } }).catch(() => {})
  L.data.highlights = L.data.highlights.filter(h => h.at !== Number(el.dataset.at))
  savedView($('#lnbody'))
})

function libraryView(body) {
  const s = L.data
  const doc = f => `<div class="item" data-act="lnOpen" data-path="${esc(f.path)}">${icon('file', 'muted')}<span class="ellipsis" style="flex:1">${esc(f.title || f.name)}</span><span class="small muted">${ago(f.mtime)}</span></div>`
  body.innerHTML = `<div class="ln-pad">
    <div class="ln-stats">${stat('in', s.inbox.length, 'Inbox')}${stat('archive', s.sources.length, 'Sources')}${stat('book', s.notes.length, 'Notes')}${stat('alert', s.questions.open, 'Open Qs')}${stat('list', s.terms, 'Terms')}</div>
    <div class="st-actions">${LIB_ACTIONS.map(([id, ic, label]) => `<button class="btn sm" data-act="lnLib" data-id="${id}">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="ln-libgrid">
      <div class="card"><div class="pp-title">${icon('list')}Quick open</div><div class="list">${[['glossary.md', 'Glossary'], ['study/questions.md', 'Open questions'], ['study/flashcards.md', 'Flashcards'], ['INDEX.md', 'Map'], ['SYLLABUS.md', 'Syllabus'], ['TASKS.md', 'Plan']].map(([p, t]) => doc({ path: p, title: t })).join('')}</div></div>
      <div class="card"><div class="pp-title">${icon('book')}Notes</div>${s.notes.length ? `<div class="list">${s.notes.map(doc).join('')}</div>` : '<div class="small muted">No notes yet</div>'}</div>
      <div class="card"><div class="pp-title">${icon('archive')}Sources</div>${s.sources.length ? `<div class="list">${s.sources.slice(0, 40).map(doc).join('')}</div>` : '<div class="small muted">No sources yet</div>'}</div>
      <div class="card"><div class="pp-title">${icon('in')}Inbox</div>${s.inbox.length ? `<div class="list">${s.inbox.map(f => `<div class="item" ${/\.(md|txt|markdown)$/i.test(f.name) ? `data-act="lnOpen" data-path="${esc(f.path)}"` : ''}>${icon('file', 'muted')}<span class="ellipsis mono" style="flex:1">${esc(f.name)}</span><span class="small muted">${bytes(f.size)}</span></div>`).join('')}</div>` : `<div class="small muted">Drop files in ${esc(shortPath(P()))}/inbox</div>`}</div>
    </div>
  </div>`
}

on('lnLib', el => {
  const a = LIB_ACTIONS.find(x => x[0] === el.dataset.id)
  if (a) aiRun(a[3], { label: a[2] })
})

on('lnView', el => {
  ui().view = el.dataset.v
  paintTop()
  paintMain()
})
on('lnFilter', el => {
  ui().filter = el.dataset.f
  paintSide()
})
on('lnFold', el => {
  const k = `${P()}|${el.dataset.i}`
  const u = ui()
  u.closed = { ...u.closed, [k]: !u.closed[k] }
  paintSide()
})
on('lnReload', () => refresh(true))
on('lnRunOpen', el => openRunDrawer(el.dataset.id))

setCodeRunner(({ lang, code }) => api('/api/learn/run', { method: 'POST', body: { project: P(), lang, code } }))
setPipInstaller(async name => {
  toast(`Installing ${name} in .venv`)
  const ok = await run(api('/api/learn/pip', { method: 'POST', body: { project: P(), name } }), `${name} installed`).catch(() => null)
  return Boolean(ok)
})

const PLAY_START = {
  python: 'import random\n\ndata = [random.gauss(0, 1) for _ in range(1000)]\nmean = sum(data) / len(data)\nprint(f"mean = {mean:.3f}")\n',
  js: 'const nums = [5, 3, 8, 1, 9]\nconst sorted = [...nums].sort((a, b) => a - b)\nconsole.log(sorted)\n'
}
const playKey = lang => `hub.learn.play.${lang}`
const playCode = lang => {
  try {
    return localStorage.getItem(playKey(lang)) ?? PLAY_START[lang]
  } catch {
    return PLAY_START[lang]
  }
}

function playView(body) {
  const lang = ui().playLang || 'python'
  body.innerHTML = `<div class="ln-pad ln-play">
    <div class="row" style="gap:8px">
      <div class="tabs">${[['python', 'Python'], ['js', 'JavaScript']].map(([id, label]) => `<button class="tab ${lang === id ? 'on' : ''}" data-act="lnPlayLang" data-l="${id}">${label}</button>`).join('')}</div>
      <span class="small muted">Runs in ${esc(shortPath(P()))}${lang === 'python' ? ', uses .venv when present' : ''}</span>
      <div class="sp" style="flex:1"></div>
      <button class="btn sm" data-act="lnPlayAi" title="AI explains this code">${icon('sparkles')}Explain</button>
      <button class="btn sm icon" data-act="lnPlayReset" title="Reset">${icon('restore')}</button>
      <button class="btn sm primary" data-act="lnPlayRun" title="Run (Cmd+Enter)">${icon('play')}Run</button>
    </div>
    <div class="ln-playedit" id="lnplayhost"></div>
    <div class="lm-out" id="lnplayout" hidden></div>
  </div>`
  L.editor = createEditor($('#lnplayhost'), { value: playCode(lang), path: lang === 'python' ? 'main.py' : 'main.js' })
  const input = L.editor.input
  input.addEventListener('input', () => {
    try {
      localStorage.setItem(playKey(lang), input.value)
    } catch {}
  })
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      $('[data-act="lnPlayRun"]').click()
    }
  })
  input.focus()
}

on('lnPlayLang', el => {
  ui().playLang = el.dataset.l
  playView($('#lnbody'))
})
on('lnPlayRun', () => runInto($('#lnplayout'), ui().playLang || 'python', L.editor.input.value))
on('lnPlayReset', () => {
  const lang = ui().playLang || 'python'
  try {
    localStorage.removeItem(playKey(lang))
  } catch {}
  playView($('#lnbody'))
})
on('lnPlayAi', () => {
  const lang = ui().playLang || 'python'
  aiRun(`Explain this ${lang === 'python' ? 'Python' : 'JavaScript'} code line by line for a beginner, then suggest one small change to try. Do not edit files.\n\n\`\`\`${lang}\n${L.editor.input.value}\n\`\`\``, { show: true, label: 'Explaining' })
})

export const openLearnPage = path => {
  location.hash = `#/learn/${enc(path)}`
  nav.route()
}

