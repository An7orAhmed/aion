import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, fmt, usd, ago, shortPath, drawer, loading, empty } from '../../shell/ui/core.js'
import { meter } from '../../shell/ui/charts.js'
import { openTasks, pickBar, taskRow } from './tasklist.js'
import { on, agentId, dot, top, pages, bindSearch, match, state, nav } from '../../shell/ui/shared.js'

const TABS = [['projects', 'Overview', 'grid'], ['followups', 'Follow-ups', 'checkbox'], ['logs', 'Logs', 'book']]
const sameProject = (a, b) => shortPath(a) === shortPath(b)
const rel = (file, root) => file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file.split('/').pop()

function projectCard(p) {
  const tasks = p.tasks
  return `<div class="card click col" style="gap:10px" data-act="project" data-path="${esc(p.path)}">
    <div class="row"><div class="avatar" style="background:var(--panel-2);color:var(--text)">${icon('folder')}</div>
      <div class="col" style="flex:1"><b class="ellipsis">${esc(p.name)}</b><span class="small muted ellipsis">${esc(p.path)}</span></div>
      ${p.exists === false ? '<span class="chip bad">Missing</span>' : ''}
    </div>
    ${tasks?.total ? `<div class="col" style="gap:6px"><div class="row small"><span class="muted">${icon('checkbox')}</span><span>${tasks.done}/${tasks.total} tasks</span><span class="sp"></span><b>${Math.round((tasks.done / tasks.total) * 100)}%</b></div>${meter(tasks.done / tasks.total, { progress: true })}</div>` : ''}
    <div class="chips">
      ${Object.keys(p.agents).map(a => dot(agentId(a))).join('')}
      ${p.branch ? `<span class="chip">${icon('branch')}${esc(p.branch)}</span>` : ''}
      ${p.sessions ? `<span class="chip">${icon('history')}${p.sessions}</span>` : ''}
      ${p.cost ? `<span class="chip">${usd(p.cost)}</span>` : ''}
      ${p.open ? `<span class="chip on">${icon('target')}${p.open} open</span>` : ''}
      <span class="chip">${ago(p.last)}</span>
    </div>
  </div>`
}

pages.tracker = pages.projects = async main => {
  const tab = state.ui.trackTab || 'projects'
  const tabs = `<div class="tabs" style="margin-bottom:14px">${TABS.map(([id, label, ic]) => `<button class="tab ${tab === id ? 'on' : ''}" data-act="trackTab" data-tab="${id}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>`
  main.innerHTML = top('Projects', { search: 'Search' }) + tabs + loading()
  const [projects, tracker] = await Promise.all([api('/api/projects/known'), api('/api/tracker')])
  state.projects = projects
  const followups = tracker.followups.map(f => ({ ...f, kind: 'log', project: shortPath(f.project) }))
  openTasks('followups', followups, () => nav.route())
  const openCount = tracker.followups.filter(f => !f.done).length
  const doneTasks = projects.reduce((a, p) => a + (p.tasks?.done || 0), 0)
  const allTasks = projects.reduce((a, p) => a + (p.tasks?.total || 0), 0)
  const summary = `<div class="kpis" style="margin-bottom:16px">
    <div class="tile"><div class="k">${icon('folder')}Projects</div><div class="v">${projects.length}</div></div>
    <div class="tile"><div class="k">${icon('checkbox')}Tasks done</div><div class="v">${doneTasks}/${allTasks}</div></div>
    <div class="tile"><div class="k">${icon('target')}Open follow-ups</div><div class="v">${openCount}</div></div>
    <div class="tile"><div class="k">${icon('book')}Logs</div><div class="v">${tracker.logs.length}</div></div>
  </div>`
  const render = () => {
    const q = state.ui.q
    const el = $('#track')
    if (tab === 'projects') {
      const list = projects.filter(p => match(q, p.name, p.path, p.branch))
      el.innerHTML = list.length ? `<div class="grid g3">${list.map(projectCard).join('')}</div>` : empty('folder', 'No projects')
      return
    }
    if (tab === 'followups') {
      const f = state.ui.fuFilter || 'open'
      const list = followups.filter(x => (f === 'all' || (f === 'open' ? !x.done : x.done)) && match(q, x.text, x.title, x.project))
      const groups = Object.groupBy(list, x => x.file)
      el.innerHTML = `<div class="filters">${['open', 'done', 'all'].map(x => `<button class="chip ${x === f ? 'on' : ''}" data-act="fuFilter" data-f="${x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}<span class="small muted">${list.length}</span></div>` +
        (Object.keys(groups).length ? Object.entries(groups).map(([file, items]) => `<div class="card" style="margin-bottom:12px">
          <h3>${dot(agentId(items[0].tool))}<span class="ellipsis">${esc(items[0].title)}</span><span class="sp"></span><span class="small muted hide-sm">${esc(shortPath(items[0].project))}</span><button class="btn sm icon" data-act="open" data-path="${esc(file)}" title="Open log">${icon('file')}</button></h3>
          ${items.map(x => taskRow('followups', x)).join('')}
        </div>`).join('') : empty('checkbox', f === 'open' ? 'All caught up' : 'Nothing here')) + pickBar('followups')
      return
    }
    const list = tracker.logs.filter(l => match(q, l.title, l.project, l.tool, l.status, l.next))
    el.innerHTML = list.length ? `<div class="card list">${list.slice(0, 300).map(l => `
      <div class="item" data-act="open" data-path="${esc(l.file)}" data-title="${esc(l.title)}">
        ${dot(agentId(l.tool))}
        <div class="col" style="flex:1"><b class="ellipsis">${esc(l.title)}</b><span class="small muted ellipsis">${esc(shortPath(l.project))} · ${ago(l.time)}${l.next ? ` · next: ${esc(l.next)}` : ''}</span></div>
        ${l.open ? `<span class="chip on">${icon('target')}${l.open}</span>` : ''}
        <span class="chip status-chip ${esc(l.status)}">${esc(l.status)}</span>
        <button class="btn sm icon play" data-act="runLog" data-project="${esc(shortPath(l.project))}" data-file="${esc(l.file)}" data-title="${esc(l.title)}" title="Continue">${icon('play')}</button>
      </div>`).join('')}</div>` : empty('book', 'No logs')
  }
  main.innerHTML = top('Projects', { search: 'Search' }) + tabs + summary + '<div id="track" class="task-list" data-picks="followups"></div>'
  render()
  bindSearch(render)
  on('fuFilter', el => {
    state.ui.fuFilter = el.dataset.f
    render()
  })
}

on('trackTab', el => {
  state.ui.trackTab = el.dataset.tab
  nav.route()
})

async function showProject(path) {
  const p = state.projects.find(x => x.path === path)
  if (!p) return
  state.openProject = path
  const d = drawer(p.name, loading(), { sub: esc(p.path) })
  const [sessions, tracker] = await Promise.all([api('/api/sessions'), api('/api/tracker')])
  const own = sessions.filter(s => sameProject(s.project, p.path))
  const logs = tracker.logs.filter(l => sameProject(l.project, p.path))
  const follow = tracker.followups.filter(f => sameProject(f.project, p.path) && !f.done)
  const docs = (p.followups || []).filter(f => !f.done)
  const tasks = p.tasks
  const scope = `project:${p.path}`
  const taskItems = (tasks?.items || []).map(t => ({ ...t, kind: 'task', project: p.path, file: t.file || tasks.file }))
  const followItems = [...docs.map(f => ({ ...f, kind: 'doc', project: p.path })), ...follow.map(f => ({ ...f, kind: 'log', project: p.path }))]
  openTasks(scope, [...taskItems, ...followItems], async () => {
    state.projects = await api('/api/projects/known')
    await showProject(path)
  })
  const body = `<div class="task-list" data-picks="${esc(scope)}">
    <div class="kpis" style="margin-bottom:16px">
      <div class="tile"><div class="k">${icon('history')}Sessions</div><div class="v">${own.length}</div></div>
      <div class="tile"><div class="k">${icon('coins')}Tokens</div><div class="v">${fmt(p.tokens)}</div></div>
      <div class="tile"><div class="k">${icon('dollar')}Cost</div><div class="v">${usd(p.cost)}</div></div>
      <div class="tile"><div class="k">${icon('clock')}Active</div><div class="v" style="font-size:16px">${ago(p.last)}</div></div>
    </div>
    <div class="chips" style="margin-bottom:16px">
      ${p.exists !== false ? `<button class="btn sm primary" data-act="runProject" data-project="${esc(p.path)}">${icon('play')}Run agent</button>` : ''}
      ${p.branch ? `<span class="chip">${icon('branch')}${esc(p.branch)}</span>` : ''}
      ${tasks ? `<button class="chip" data-act="open" data-path="${esc(tasks.file)}">${icon('file')}${esc(rel(tasks.file, p.path))}</button>` : ''}
      ${p.plan ? `<button class="chip" data-act="open" data-path="${esc(p.plan)}">${icon('file')}${esc(rel(p.plan, p.path))}</button>` : ''}
    </div>
    ${tasks?.items.length ? `<div class="section-title">${icon('checkbox')}Tasks<span class="chip">${tasks.done}/${tasks.total}</span></div>
      <div class="card" style="margin-bottom:16px">${meter(tasks.done / tasks.total, { progress: true })}<div style="margin-top:8px">${taskItems.map(t => taskRow(scope, t, { doc: tasks.files?.length > 1 ? t.doc : '', playFile: t.doc || '' })).join('')}</div></div>` : ''}
    ${followItems.length ? `<div class="section-title">${icon('target')}Open follow-ups</div><div class="card" style="margin-bottom:16px">${followItems.map(f => taskRow(scope, f, { doc: f.doc })).join('')}</div>` : ''}
    ${logs.length ? `<div class="section-title">${icon('book')}Logs</div><div class="card list" style="margin-bottom:16px">${logs.map(l => `<div class="item" data-act="open" data-path="${esc(l.file)}" data-title="${esc(l.title)}">${dot(agentId(l.tool))}<span class="ellipsis" style="flex:1">${esc(l.title)}</span><span class="chip status-chip ${esc(l.status)}">${esc(l.status)}</span></div>`).join('')}</div>` : ''}
    ${own.length ? `<div class="section-title">${icon('history')}Sessions</div><div class="card list">${own.slice(0, 60).map(s => `<div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(p.path)}" data-title="${esc(s.title || s.firstPrompt || 'Session')}">${dot(s.agent)}<span class="ellipsis" style="flex:1">${esc(s.title || s.firstPrompt || 'Untitled')}</span><span class="chip">${usd(s.cost)}</span><span class="small muted">${ago(s.end)}</span></div>`).join('')}</div>` : ''}${pickBar(scope)}</div>`
  const bodyEl = $('.drawer-body', d)
  if (bodyEl) bodyEl.innerHTML = body
}

on('project', el => showProject(el.dataset.path))
