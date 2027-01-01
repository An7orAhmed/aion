import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, fmt, usd, bytes, ago, shortPath, toast, run, drawer, modal, closeLayer, confirmBox, loading, empty } from '../../shell/ui/core.js'
import { stackedBars, hbars } from '../../shell/ui/charts.js'
import { lastAiTab, MODE_LABELS, AGENT_SERIES, state, on, agentOf, agentName, dot, avatar, top, match, pages, fillDays, bindSearch, openFile, agentPicker, bindPicker, nav } from '../../shell/ui/shared.js'
import { budgetCard, liveCard, refreshLive, startLivePoll } from './insights.js'
import { installBadge, manageTab } from './manage.js'
import { extBar } from './extensions.js'
import { agentCard, aiPage, bar, count, gap, groupRows, panel, pill, seg, strip } from './layout.js'

const route = () => nav.route()

aiPage('overview', { redraw: true, onChange: () => api('/api/live').then(refreshLive).catch(() => {}) })
aiPage('usage', { redraw: true, refreshOn: ['sessions'] })
aiPage('sessions', { refreshOn: ['sessions'] })
aiPage(['agents', 'context', 'mcp', 'plugins', 'skills'])

const TOTALS = ['input', 'output', 'cacheRead', 'cacheWrite', 'total', 'cost']
const RANGES = [[7, '7d'], [30, '30d'], [90, '90d'], ['all', 'All']]
const LEGEND_PX = 32
const projectName = project => project.split('/').slice(-2).join('/')

const usageTable = (days, series) => `<table><thead><tr><th>Date</th>${series.map(s => `<th class="n">${esc(s.label)}</th>`).join('')}<th class="n">Input</th><th class="n">Output</th><th class="n">Cache read</th><th class="n">Total</th><th class="n">Cost</th></tr></thead><tbody>${days.toReversed().map(d => `<tr><td>${d.date}</td>${series.map(s => `<td class="n">${fmt(d.byAgent[s.key] || 0)}</td>`).join('')}<td class="n">${fmt(d.input)}</td><td class="n">${fmt(d.output)}</td><td class="n">${fmt(d.cacheRead)}</td><td class="n">${fmt(d.total)}</td><td class="n">${usd(d.cost || 0)}</td></tr>`).join('')}</tbody></table>`

function saversPanel({ rtk, caveman: cave }) {
  const saved = rtk.installed ? rtk.gain.summary : null
  const rtkRow = `<div class="ai-saver">${icon('terminal')}<div class="col"><b>rtk</b><span class="small muted ellipsis" title="${esc(rtk.installed ? '' : rtk.error)}">${saved ? `${fmt(saved.total_saved)} saved · ${fmt(saved.total_commands)} commands` : 'Trims command output'}</span></div>${saved ? `<span class="chip ok" title="rtk ${esc(rtk.version)}">${Math.round(saved.avg_savings_pct || 0)}%</span>` : '<span class="chip">Not installed</span>'}</div>`
  const caveRow = `<div class="ai-saver">${icon('msg')}<div class="col"><b>Caveman</b><span class="small muted ellipsis">${cave.installed && cave.sessions ? `${fmt(cave.sessions)} sessions · ${ago(cave.lastUsed) || 'never'}` : 'Shorter replies'}</span></div>${cave.installed ? `<button class="switch ${cave.enabled ? 'on' : ''}" data-act="pluginToggle" data-id="${esc(cave.id)}" data-on="${cave.enabled}" aria-label="Enable caveman"></button>` : '<span class="chip">Not installed</span>'}
    ${cave.installed && cave.enabled ? `<div class="tabs" role="group" aria-label="Default mode">${cave.modes.map(m => `<button class="tab ${m === cave.mode ? 'on' : ''}" data-act="caveMode" data-mode="${m}">${esc(MODE_LABELS[m] || m)}</button>`).join('')}</div>` : ''}</div>`
  return panel('zap', 'Token savers', rtkRow + caveRow, { id: 'savers' })
}

pages.overview = async (main, arg) => {
  const actions = `<button class="btn" data-act="prices">${icon('dollar')}<span class="hide-sm">Prices</span></button><button class="btn icon" data-act="csv" title="Export CSV" aria-label="Export CSV">${icon('download')}</button>`
  main.innerHTML = top('Overview', { actions }) + loading()
  const [u, sessions, mcp, skills, plugins, savers, liveList, budgets] = await Promise.all(['usage', 'sessions', 'mcp', 'skills', 'plugins', 'savers', 'live', 'budgets'].map(name => api(`/api/${name}`)))
  const installed = state.agents.filter(a => a.installed)
  const others = state.agents.filter(a => !a.installed)
  const mcpCount = mcp.reduce((s, g) => s + g.servers.length, 0)
  const series = Object.keys(AGENT_SERIES).filter(k => u.agents.some(a => a.agent === k)).map(k => ({ key: k, label: agentName(k), color: AGENT_SERIES[k] }))
  const todayDate = new Date().toLocaleDateString('en-CA')
  const today = u.days.find(d => d.date === todayDate)
  const todaySessions = sessions.filter(x => x.end && new Date(x.end).toLocaleDateString('en-CA') === todayDate).length
  const range = state.ui.range || 30
  const days = u.days.length ? fillDays(u.days, range) : []
  const sum = Object.fromEntries(TOTALS.map(key => [key, days.reduce((total, day) => total + (day[key] || 0), 0)]))
  state.csvDays = days
  const view = state.ui.usageView || 'chart'
  const facts = [['Total', fmt(sum.total)], ['Input', fmt(sum.input)], ['Output', fmt(sum.output)], ['Cache read', fmt(sum.cacheRead)], ['Cache write', fmt(sum.cacheWrite)], ['Cost', usd(sum.cost)]]
  const usageTools = seg('range', 'r', RANGES, range, 'Days') + seg('usageView', 'v', [['chart', '', 'chart', 'Chart'], ['table', '', 'table', 'Table']], view, 'View')
  const agentRows = installed.map(a => {
    const servers = mcp.find(g => g.agent === a.id)?.servers.length || 0
    const files = a.files.filter(f => f.exists).length
    return `<a class="item" href="#/agents/${a.id}" style="color:inherit;text-decoration:none">${avatar(a)}<div class="col ai-grow"><b class="ellipsis">${esc(a.name)}</b><span class="small muted ellipsis">${esc(a.root)}</span></div>${files ? `<span class="chip" title="Key files">${icon('file')}${files}</span>` : ''}${a.hasMcp ? `<span class="chip" title="MCP servers">${icon('plug')}${servers}</span>` : ''}</a>`
  }).join('')
  main.innerHTML = top('Overview', { actions }) + strip([
    { glyph: 'sun', label: 'Today', value: fmt(today?.total || 0), note: `${todaySessions} session${todaySessions === 1 ? '' : 's'} · ${usd(today?.cost || 0)}`, href: 'sessions' },
    { glyph: 'coins', label: 'All tokens', value: fmt(u.total.total), note: `${fmt(u.total.output)} out`, href: 'insights' },
    { glyph: 'dollar', label: 'All cost', value: usd(u.total.cost), note: 'all time', href: 'insights' },
    { glyph: 'history', label: 'Sessions', value: fmt(sessions.length), note: 'all time', href: 'sessions' },
    { glyph: 'bot', label: 'Agents', value: installed.length, note: `of ${state.agents.length}`, href: 'agents' },
    { glyph: 'sparkles', label: 'Skills', value: new Set(skills.map(s => s.name)).size, note: 'ready', href: 'skills' },
    { glyph: 'plug', label: 'MCP', value: mcpCount, note: mcpCount ? 'servers' : 'Add one', href: mcpCount ? 'mcp' : 'mcp-catalog' },
    { glyph: 'puzzle', label: 'Plugins', value: `${plugins.claude.filter(p => p.enabled).length}/${plugins.claude.length}`, note: 'enabled', href: 'plugins' }
  ]) + `<div class="ai-grid">
      ${panel('chart', 'Usage', `<div class="ai-facts">${facts.map(([label, value]) => `<div class="ai-fact"><span>${label}</span><b>${value}</b></div>`).join('')}</div><div class="ai-chart ${view}">${!days.length ? empty('chart', 'No usage yet') : view === 'table' ? usageTable(days, series) : ''}</div>`, { size: 'w8', tools: usageTools, id: 'usage' })}
      <div class="ai-stack w4">${liveCard(liveList)}${budgetCard(budgets, { compact: true })}${saversPanel(savers)}</div>
      ${panel('brain', 'Models', hbars(u.models, { label: m => m.model, value: m => m.total }) || empty('brain', 'No usage yet'), { size: 'w4', tools: '<span class="small muted">all time</span>' })}
      ${panel('folder', 'Projects', hbars(u.projects, { label: p => projectName(p.project), title: p => p.project, value: p => p.total }) || empty('folder', 'No usage yet'), { size: 'w4', tools: '<span class="small muted">all time</span>' })}
      ${panel('bot', 'Agents', `<div class="list">${agentRows || empty('bot', 'No agents yet')}</div>${others.length ? `<a class="btn sm" href="#/agents" style="margin-top:auto;align-self:flex-start">${icon('plus')}${others.length} more</a>` : ''}`, { size: 'w4 wide', total: installed.length })}
    </div>`
  const chart = $('.ai-chart', main)
  if (days.length && view === 'chart') chart.innerHTML = stackedBars(days.map(d => ({ date: d.date, ...d.byAgent })), series, { width: chart.clientWidth, height: chart.clientHeight - (series.length > 1 ? LEGEND_PX : 0) })
  if (arg === 'usage' || arg === 'savers') $(`#${arg}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  startLivePoll(refreshLive)
}

pages.ai = () => location.replace(`#/${lastAiTab()}`)

pages.usage = (main, arg) => pages.overview(main, arg || 'usage')

pages.agents = async (main, id) => {
  if (!id) {
    main.innerHTML = top('Agents', { search: 'Search agents, files, memory' }) + loading()
    const [status, ctx] = await Promise.all([api('/api/manage'), api('/api/context')])
    const isOn = a => a.installed
    const sorted = [...state.agents].sort((x, y) => isOn(y) - isOn(x))
    const render = () => {
      const q = state.ui.q
      const agents = sorted.filter(a => match(q, a.name, a.root, a.id))
      const shown = agents.filter(a => isOn(a) || a.leftover || q || state.ui.allAgents)
      const hiddenCount = agents.length - shown.length
      const global = ctx.global.filter(f => match(q, f.label, f.path, agentName(f.agent)))
      const memory = ctx.memory.filter(f => match(q, f.label, f.group))
      const groups = Object.groupBy(memory, f => f.group)
      const learned = (ctx.learned || []).filter(f => match(q, f.label, f.group))
      const badges = a => `${status[a.id] ? installBadge(status[a.id]) : `<span class="chip ${a.installed ? 'ok' : ''}">${a.installed ? 'Config' : 'Missing'}</span>`}${a.leftover ? `<span class="chip" title="Leftovers">${icon('broom')}</span>` : ''}`
      const more = hiddenCount ? `<button type="button" class="card click ai-more" data-act="allAgents">${icon('plus')}${hiddenCount} not installed</button>` : state.ui.allAgents && !q ? `<button type="button" class="card click ai-more" data-act="allAgents">${icon('check')}Installed only</button>` : ''
      const instructions = global.map(f => `<div class="item ${f.exists ? '' : 'muted'}" data-act="open" data-path="${esc(f.path)}" data-title="${esc(agentName(f.agent))} · ${esc(f.label)}">${dot(f.agent)}<div class="col ai-grow"><span class="ellipsis">${esc(agentName(f.agent))} · ${esc(f.label)}</span><span class="small muted mono ellipsis">${esc(f.path)}</span></div><span class="chip">${f.exists ? bytes(f.size) : 'Create'}</span></div>`).join('')
      const list = (rows, glyph, text) => rows ? `<div class="list ai-scroll">${rows}</div>` : empty(glyph, text)
      $('#agentsall').innerHTML = `<div class="ai-cards fit">${shown.map(a => agentCard(a, { badge: badges(a), isOff: !isOn(a) })).join('') || empty('bot', 'No agents match')}${more}</div>
        <div class="ai-grid">
          ${panel('book', 'Instructions', list(instructions, 'book', 'No instruction files'), { size: 'w4', total: global.length, id: 'context' })}
          ${panel('sparkles', 'Learned', list(groupRows(Object.groupBy(learned, f => f.group), (_, group) => group === 'Lessons' ? 'check' : 'book'), 'sparkles', 'Nothing learned yet'), { size: 'w4', total: learned.length, id: 'learned' })}
          ${panel('brain', 'Memory', list(groupRows(groups, f => f.label === 'MEMORY' ? 'list' : 'brain'), 'brain', 'No memory files'), { size: 'w4 wide', total: memory.length, id: 'memory' })}
        </div>`
    }
    main.innerHTML = top('Agents', { search: 'Search agents, files, memory' }) + '<div id="agentsall" class="ai-stack"></div>'
    render()
    bindSearch(render)
    on('allAgents', () => {
      state.ui.allAgents = !state.ui.allAgents
      render()
    })
    if (state.ui.agentsAnchor) {
      $(`#${state.ui.agentsAnchor}`)?.scrollIntoView({ behavior: 'smooth' })
      state.ui.agentsAnchor = null
    }
    return
  }
  const a = agentOf(id)
  const tab = state.ui.agentTab || 'key'
  const head = bar(`<a class="btn sm icon" href="#/agents" title="Back" aria-label="Back">${icon('left')}</a>`, `<div class="ai-head">${avatar(a)}<div class="col" style="gap:0"><b class="ellipsis">${esc(a.name)}</b><span class="small muted ellipsis">${esc(a.root)}</span></div></div>`, gap, seg('agentTab', 'tab', [['key', 'Key files', 'star'], ['all', 'All files', 'folder'], ['manage', 'Manage', 'settings']], tab, 'Agent'))
  if (tab === 'manage') {
    main.innerHTML = top(a.name) + head + '<div id="manage"></div>'
    await manageTab($('#manage'), id)
    return
  }
  if (tab === 'key') {
    const rows = a.files.map(f => `<div class="item" data-act="open" data-path="${esc(f.path)}" data-title="${esc(f.label)}">${icon(f.kind === 'context' ? 'book' : 'file', 'muted')}<div class="col ai-grow"><b class="ellipsis">${esc(f.label)}</b><span class="small muted mono ellipsis">${esc(f.path)}</span></div>${f.exists ? '' : '<span class="chip">Create</span>'}${icon('right', 'muted')}</div>`).join('')
    main.innerHTML = top(a.name) + head + panel('star', 'Key files', rows ? `<div class="ai-files">${rows}</div>` : empty('file', 'No key files'), { total: a.files.length, tools: a.hasMcp ? `<a class="btn sm" href="#/mcp">${icon('plug')}MCP servers</a>` : '' })
    return
  }
  main.innerHTML = top(a.name, { search: 'Filter files' }) + head + loading()
  const files = await api(`/api/agents/${id}/files`)
  const render = () => {
    const list = files.filter(f => match(state.ui.q, f.name))
    $('#filelist').innerHTML = panel('folder', 'All files', list.length ? `<div class="ai-files">${list.slice(0, 400).map(f => `<div class="item" data-act="open" data-path="${esc(f.path)}">${icon('file', 'muted')}<span class="mono small ellipsis ai-grow" title="${esc(f.name)}">${esc(f.name)}</span><span class="small muted hide-sm">${bytes(f.size)}</span><span class="small muted">${ago(f.mtime)}</span></div>`).join('')}</div>` : empty('folder', 'No files'), { total: list.length })
  }
  main.innerHTML = top(a.name, { search: 'Filter files' }) + head + '<div id="filelist"></div>'
  render()
  bindSearch(render)
}

pages.mcp = async main => {
  const actions = `<button class="btn primary" data-act="mcpAdd">${icon('plus')}<span class="hide-sm">Add server</span></button>`
  main.innerHTML = top('Extensions', { search: 'Search servers', actions }) + extBar('mcp') + loading()
  const groups = await api('/api/mcp')
  state.mcp = groups
  const serverRow = (g, s) => {
    const vars = Object.keys(s.env || s.headers || {}).length
    const act = (name, ic, title, cls = '') => `<button class="btn sm icon ${cls}" data-act="${name}" data-agent="${g.agent}" data-name="${esc(s.name)}" data-project="${esc(s.project || '')}" title="${title}" aria-label="${title}">${icon(ic)}</button>`
    return `<div class="item" style="cursor:default">${icon(s.transport === 'stdio' ? 'terminal' : 'globe', 'muted')}
      <div class="col ai-grow"><div class="row" style="gap:6px"><b class="ellipsis">${esc(s.name)}</b>${s.scope === 'project' ? `<span class="chip" title="${esc(s.project)}">${icon('folder')}${esc(shortPath(s.project).split('/').pop())}</span>` : ''}${vars ? `<span class="chip">${vars} vars</span>` : ''}</div><span class="small muted mono ellipsis">${esc(s.transport === 'stdio' ? [s.command, ...(s.args || [])].join(' ') : s.url)}</span></div>
      ${g.agent === 'opencode' ? `<button class="switch ${s.enabled ? 'on' : ''}" data-act="mcpToggle" data-agent="${g.agent}" data-name="${esc(s.name)}" data-on="${s.enabled}" title="Enabled"></button>` : ''}${act('mcpCopy', 'copy', 'Copy to agents')}${act('mcpRemove', 'trash', 'Remove', 'danger')}</div>`
  }
  const render = () => {
    const shown = groups.filter(g => g.servers.length || agentOf(g.agent).installed).toSorted((x, y) => y.servers.length - x.servers.length)
    $('#mcp').innerHTML = shown.map(g => {
      const servers = g.servers.filter(s => match(state.ui.q, s.name, s.command, s.url, (s.args || []).join(' ')))
      const isLocked = g.file.endsWith('.claude.json')
      const tools = `<button class="btn sm icon" data-act="open" data-path="${esc(g.file)}" ${isLocked ? 'disabled title="Contains login data"' : `title="${esc(g.file)}"`} aria-label="Open config">${icon('file')}</button><button class="btn sm icon" data-act="mcpAdd" data-agent="${g.agent}" title="Add server" aria-label="Add server to ${esc(g.name)}">${icon('plus')}</button>`
      const body = servers.length ? `<div class="list">${servers.map(s => serverRow(g, s)).join('')}</div>` : empty('plug', g.servers.length ? 'No match' : 'No servers')
      return panel('plug', g.name, body, { total: g.servers.length, tools, size: shown.length < 3 ? 'w6' : 'w4' }).replace(icon('plug'), dot(g.agent))
    }).join('') || `<div class="w12">${empty('plug', 'No agents with MCP')}</div>`
  }
  const browse = groups.some(g => g.servers.length) ? '' : `<a class="card click ai-agent" href="#/mcp-catalog"><div class="avatar" style="background:var(--accent-soft);color:var(--accent)">${icon('globe')}</div><div class="col"><b>Browse MCP servers</b><span class="small muted ellipsis">Popular ones and the whole registry</span></div>${icon('right', 'muted')}</a>`
  main.innerHTML = top('Extensions', { search: 'Search servers', actions }) + extBar('mcp') + `<div class="ai-grid" id="mcp"></div>${browse}`
  render()
  bindSearch(render)
}

on('mcpAdd', el => {
  const targets = state.agents.filter(a => a.hasMcp && a.installed)
  const m = modal('Add MCP server', `
    <div class="field"><label>Agents</label>${agentPicker(targets, [el?.dataset.agent || 'claude'])}</div>
    <div class="field"><label>Name</label><input class="input" id="name" placeholder="github"></div>
    <div class="field"><label>Type</label><select id="transport"><option value="stdio">Local command</option><option value="http">HTTP</option><option value="sse">SSE</option></select></div>
    <div id="local">
      <div class="field"><label>Command</label><input class="input mono" id="command" placeholder="npx"></div>
      <div class="field"><label>Arguments · one per line</label><textarea class="mono" id="args" rows="3" placeholder="-y\n@modelcontextprotocol/server-github"></textarea></div>
      <div class="field"><label>Env · KEY=value</label><textarea class="mono" id="env" rows="2"></textarea></div>
    </div>
    <div id="remote" hidden>
      <div class="field"><label>URL</label><input class="input mono" id="url" placeholder="https://"></div>
      <div class="field"><label>Headers · Name: value</label><textarea class="mono" id="headers" rows="2"></textarea></div>
    </div>`, `<button class="btn primary" id="ok">${icon('plus')}Add</button>`)
  const picked = bindPicker(m)
  $('#transport', m).onchange = e => {
    $('#local', m).hidden = e.target.value !== 'stdio'
    $('#remote', m).hidden = e.target.value === 'stdio'
  }
  const pairs = (text, sep) => Object.fromEntries(text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.indexOf(sep)
    return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]
  }))
  $('#ok', m).onclick = async () => {
    const server = {
      name: $('#name', m).value.trim(),
      transport: $('#transport', m).value,
      command: $('#command', m).value.trim(),
      args: $('#args', m).value.split('\n').map(s => s.trim()).filter(Boolean),
      env: pairs($('#env', m).value, '='),
      url: $('#url', m).value.trim(),
      headers: pairs($('#headers', m).value, ':')
    }
    const list = picked()
    if (!list.length) return toast('Pick an agent', 'bad')
    let ok = 0
    for (const agent of list) {
      await run(api('/api/mcp', { method: 'POST', body: { agent, server } })).then(() => ok++).catch(() => {})
    }
    if (ok) {
      toast(`Added to ${ok} agent${ok > 1 ? 's' : ''}`)
      closeLayer()
      route()
    }
  }
})

on('mcpCopy', el => {
  const { agent, name, project } = el.dataset
  const targets = state.agents.filter(a => a.hasMcp && a.installed && a.id !== agent)
  const m = modal(`Copy “${name}”`, `<div class="field"><label>To agents</label>${agentPicker(targets)}</div>`, `<button class="btn primary" id="ok">${icon('copy')}Copy</button>`)
  const picked = bindPicker(m)
  $('#ok', m).onclick = async () => {
    const results = await run(api('/api/mcp/copy', { method: 'POST', body: { from: agent, name, project: project || undefined, targets: picked() } }))
    const bad = results.filter(r => !r.ok)
    bad.forEach(r => toast(`${agentName(r.agent)}: ${r.error}`, 'bad'))
    if (results.length - bad.length) toast(`Copied to ${results.length - bad.length}`)
    closeLayer()
    route()
  }
})

on('mcpRemove', async el => {
  const { agent, name, project } = el.dataset
  if (!await confirmBox('Remove server', `Remove ${name} from ${agentName(agent)}? A backup is kept.`, 'Remove')) return
  await run(api('/api/mcp', { method: 'DELETE', body: { agent, name, project: project || undefined } }), 'Removed')
  route()
})

on('mcpToggle', async el => {
  await run(api('/api/mcp/toggle', { method: 'POST', body: { agent: el.dataset.agent, name: el.dataset.name, enabled: el.dataset.on !== 'true' } }))
  route()
})

pages.plugins = async main => {
  main.innerHTML = top('Extensions', { search: 'Search plugins' }) + extBar('plugins') + loading()
  const data = await api('/api/plugins')
  const amount = (ic, n, label) => n ? `<span class="chip" title="${label}">${icon(ic)}${n}</span>` : ''
  const render = () => {
    const list = data.claude.filter(p => match(state.ui.q, p.name, p.description, p.marketplace))
    const extensions = data.extensions.filter(x => match(state.ui.q, x.name, x.agent))
    const size = extensions.length && data.marketplaces.length ? 'w6' : 'w12'
    $('#plugins').innerHTML = `<div class="ai-cards fit">${list.map(p => `
        <div class="card ai-tool">
          <div class="row"><div class="avatar">${icon('puzzle')}</div><div class="col ai-grow" style="gap:1px"><b class="ellipsis">${esc(p.name)}</b><span class="small muted ellipsis">${esc(p.marketplace)} · ${esc(String(p.version || '').slice(0, 12))}</span></div><button class="switch ${p.enabled ? 'on' : ''}" data-act="pluginToggle" data-id="${esc(p.id)}" data-on="${p.enabled}" aria-label="Enable ${esc(p.name)}"></button></div>
          <div class="small muted clamp" title="${esc(p.description)}">${esc(p.description) || '–'}</div>
          <div class="row" style="gap:6px">${amount('sparkles', p.skills, 'Skills')}${amount('terminal', p.commands, 'Commands')}${amount('bot', p.agents, 'Agents')}${amount('plug', p.mcp, 'MCP servers')}${p.hooks ? `<span class="chip">${icon('link')}hooks</span>` : ''}<span class="sp"></span><span class="small muted nowrap">${ago(Date.parse(p.updatedAt))}</span></div>
        </div>`).join('') || empty('puzzle', 'No plugins')}</div>
      <div class="ai-grid">
        ${extensions.length ? panel('wrench', 'Extensions', `<div class="list ai-scroll">${extensions.map(x => `<div class="item" ${x.folder ? 'style="cursor:default"' : `data-act="open" data-path="${esc(x.path)}"`}>${dot(x.agent)}<div class="col ai-grow"><b class="ellipsis">${esc(x.name)}</b><span class="small muted mono ellipsis">${esc(x.path)}</span></div></div>`).join('')}</div>`, { size, total: extensions.length }) : ''}
        ${data.marketplaces.length ? panel('store', 'Marketplaces', `<div class="ai-files ai-scroll">${data.marketplaces.map(m => `<div class="item" style="cursor:default">${icon('store', 'muted')}<div class="col ai-grow"><b class="ellipsis">${esc(m.name)}</b><span class="small muted mono ellipsis">${esc(m.source)}</span></div><span class="small muted">${ago(Date.parse(m.updatedAt))}</span></div>`).join('')}</div>`, { size, total: data.marketplaces.length }) : ''}
      </div>`
  }
  main.innerHTML = top('Extensions', { search: 'Search plugins' }) + extBar('plugins', count(`${data.claude.filter(p => p.enabled).length} on`)) + '<div id="plugins" class="ai-stack"></div>'
  render()
  bindSearch(render)
}

on('pluginToggle', async el => {
  const enabled = el.dataset.on !== 'true'
  await run(api('/api/plugins/toggle', { method: 'POST', body: { id: el.dataset.id, enabled } }), enabled ? 'Enabled · restart Claude Code' : 'Disabled · restart Claude Code')
  route()
})

pages.skills = async main => {
  const actions = `<button class="btn" data-act="skillAdd">${icon('download')}<span class="hide-sm">Add</span></button><button class="btn" data-act="skillShare" title="Use all skills in all agents">${icon('users')}<span class="hide-sm">Share</span></button>`
  main.innerHTML = top('Skills', { search: 'Search skills', actions }) + loading()
  const skills = await api('/api/skills')
  state.skills = skills
  const filters = ['all', ...new Set(skills.map(s => s.source === 'plugin' ? 'plugin' : s.agent))]
  const render = () => {
    const f = state.ui.skillFilter || 'all'
    const list = skills.filter(s => (f === 'all' || (f === 'plugin' ? s.source === 'plugin' : s.agent === f && s.source !== 'plugin')) && match(state.ui.q, s.name, s.description, s.plugin))
    const groups = Object.values(Object.groupBy(list, s => `${s.name}|${s.source === 'plugin' ? s.plugin : ''}`))
    $('#skillfilters').innerHTML = filters.map(x => pill('skillFilter', 'f', x, f, x === 'all' ? 'All' : x === 'plugin' ? `${icon('puzzle')}From plugins` : `${dot(x)}${esc(agentName(x))}`)).join('') + gap + count(groups.length)
    $('#skills').innerHTML = groups.map(same => {
      const [s] = same
      return `<div class="card click ai-tool" data-act="skillOpen" data-i="${skills.indexOf(s)}">
        <div class="row" style="gap:6px"><b class="ellipsis ai-grow" title="${esc(s.name)}">${esc(s.name)}</b>${s.source === 'plugin' ? `<span class="chip">${icon('puzzle')}${esc(s.plugin.split('@')[0])}</span>` : ''}<span class="ai-dots">${same.map(one => `<button type="button" class="ai-dot" data-act="skillOpen" data-i="${skills.indexOf(one)}" title="${esc(agentName(one.agent))}${one.source === 'synced' ? ' · synced' : ''}" aria-label="Open for ${esc(agentName(one.agent))}">${dot(one.agent)}</button>`).join('')}</span></div>
        <div class="small muted clamp">${esc(s.description) || '–'}</div>
      </div>`
    }).join('') || empty('sparkles', 'No skills')
  }
  main.innerHTML = top('Skills', { search: 'Search skills', actions }) + '<div class="ai-bar" id="skillfilters"></div><div class="ai-cards" id="skills"></div>'
  render()
  bindSearch(render)
  on('skillFilter', el => {
    state.ui.skillFilter = el.dataset.f
    render()
  })
}

on('skillOpen', async el => {
  const s = state.skills[el.dataset.i]
  const readonly = s.source === 'plugin'
  await openFile(s.path, { readonly, title: s.name })
  const head = $('.drawer-head')
  if (!head) return
  const extra = document.createElement('div')
  extra.className = 'row'
  extra.innerHTML = `<button class="btn sm" id="scopy">${icon('copy')}<span class="hide-sm">Copy to</span></button>${readonly || s.source === 'synced' ? '' : `<button class="btn sm icon danger" id="sdel" title="Delete">${icon('trash')}</button>`}`
  head.insertBefore(extra, head.lastElementChild)
  $('#scopy').onclick = () => {
    const targets = state.agents.filter(a => SKILL_AGENTS.includes(a.id) && a.installed)
    const m = modal(`Copy “${s.name}”`, `<div class="field"><label>To agents</label>${agentPicker(targets)}</div>`, `<button class="btn primary" id="ok">${icon('copy')}Copy</button>`)
    const picked = bindPicker(m)
    $('#ok', m).onclick = async () => {
      const results = await run(api('/api/skills/copy', { method: 'POST', body: { dir: s.dir, targets: picked() } }))
      results.filter(r => !r.ok).forEach(r => toast(`${agentName(r.agent)}: ${r.error}`, 'bad'))
      const ok = results.filter(r => r.ok).length
      if (ok) toast(`Copied to ${ok}`)
      closeLayer()
      route()
    }
  }
  const del = $('#sdel')
  if (del) del.onclick = async () => {
    if (!await confirmBox('Delete skill', `Move ${s.name} to ~/.aion/trash?`)) return
    await run(api('/api/skills', { method: 'DELETE', body: { dir: s.dir } }), 'Moved to trash')
    route()
  }
})

const SKILL_AGENTS = ['claude', 'codex', 'antigravity', 'gemini', 'opencode', 'cursor']

function reportInstall(results) {
  results.filter(r => !r.ok).forEach(r => toast(`${r.skill} · ${agentName(r.agent)}: ${r.error}`, 'bad'))
  const ok = results.filter(r => r.ok).length
  if (ok) toast(`Installed ${ok}`)
  return ok
}

on('skillAdd', () => {
  const targets = state.agents.filter(a => SKILL_AGENTS.includes(a.id) && a.installed)
  const m = modal('Add skills', `
    <div class="tabs" style="margin-bottom:12px"><button type="button" class="tab on" data-tab="git">${icon('branch')}Git</button><button type="button" class="tab" data-tab="files">${icon('file')}.md files</button></div>
    <div id="srcgit" class="col" style="gap:10px">
      <div class="row"><input class="input mono" id="url" placeholder="owner/repo" style="flex:1"><button type="button" class="btn" id="find">${icon('search')}Find</button></div>
      <div class="chips" id="picks"></div>
    </div>
    <div id="srcfiles" class="col" style="gap:10px" hidden>
      <label class="btn" style="width:fit-content">${icon('upload')}Choose .md<input type="file" id="md" accept=".md,text/markdown" multiple hidden></label>
      <div class="chips" id="mdlist"></div>
    </div>
    <div class="field"><label>Agents</label>${agentPicker(targets, targets.map(a => a.id))}</div>`, `<button class="btn primary" id="ok" disabled>${icon('download')}Install</button>`)
  const picked = bindPicker(m)
  const ok = $('#ok', m)
  let tab = 'git'
  let repo = null
  let files = []
  const chip = (label, title, on = true, data = '') => `<button type="button" class="chip ${on ? 'on' : ''}" ${data} title="${esc(title)}" style="height:30px;padding:0 12px;cursor:pointer">${icon('sparkles')}${esc(label)}</button>`
  const refresh = () => {
    ok.disabled = tab === 'git' ? !repo || !$$('#picks .chip.on', m).length : !files.length
  }
  $$('[data-tab]', m).forEach(b => b.onclick = () => {
    tab = b.dataset.tab
    $$('[data-tab]', m).forEach(x => x.classList.toggle('on', x === b))
    $('#srcgit', m).hidden = tab !== 'git'
    $('#srcfiles', m).hidden = tab !== 'files'
    refresh()
  })
  const find = async () => {
    const url = $('#url', m).value.trim()
    if (!url) return
    const btn = $('#find', m)
    btn.disabled = true
    repo = null
    $('#picks', m).innerHTML = loading()
    const out = await run(api('/api/skills/repo', { method: 'POST', body: { url } })).catch(() => null)
    btn.disabled = false
    repo = out
    $('#picks', m).innerHTML = out ? out.skills.map(s => chip(s.name, s.description, true, `data-rel="${esc(s.rel)}"`)).join('') : ''
    $$('#picks .chip', m).forEach(c => c.onclick = () => {
      c.classList.toggle('on')
      refresh()
    })
    refresh()
  }
  $('#find', m).onclick = find
  $('#url', m).onkeydown = e => e.key === 'Enter' && find()
  const addFiles = async list => {
    const md = [...list].filter(f => /\.md$/i.test(f.name))
    files = [...files.filter(f => !md.some(n => n.name === f.name)), ...await Promise.all(md.map(async f => ({ name: f.name, text: await f.text() })))]
    $('#mdlist', m).innerHTML = files.map(f => chip(f.name, f.name)).join('')
    refresh()
  }
  $('#md', m).onchange = e => addFiles(e.target.files)
  m.ondragover = e => e.preventDefault()
  m.ondrop = e => {
    e.preventDefault()
    $$('[data-tab="files"]', m)[0].click()
    addFiles(e.dataTransfer.files)
  }
  ok.onclick = async () => {
    const agents = picked()
    if (!agents.length) return toast('Pick an agent', 'bad')
    ok.disabled = true
    const body = tab === 'git'
      ? { repo: repo.id, skills: $$('#picks .chip.on', m).map(c => c.dataset.rel), targets: agents }
      : { files, targets: agents }
    const results = await run(api(tab === 'git' ? '/api/skills/repo/install' : '/api/skills/files', { method: 'POST', body })).catch(() => null)
    if (!results) return refresh()
    reportInstall(results)
    closeLayer()
    route()
  }
})

on('skillShare', async () => {
  const { skills, agents } = await run(api('/api/skills/share'))
  const missing = agents.filter(agent => agent.missing)
  if (!missing.length) return toast(`All ${skills} skills are in every agent`)
  const text = `Use all ${skills} skills in every installed agent? New: ${missing.map(agent => `${agentName(agent.id)} ${agent.missing}`).join(', ')}`
  if (!await confirmBox('Share skills', text, 'Share')) return
  reportInstall(await run(api('/api/skills/share', { method: 'POST', body: {} })))
  route()
})

pages.context = (main, arg) => {
  state.ui.agentsAnchor = arg === 'memory' ? 'memory' : 'context'
  return pages.agents(main)
}

const DAY_MS = 86400000
const dateOf = time => new Date(time).toLocaleDateString('en-CA')

function dayName(time) {
  if (!time) return 'Earlier'
  const date = dateOf(time)
  if (date === dateOf(Date.now())) return 'Today'
  if (date === dateOf(Date.now() - DAY_MS)) return 'Yesterday'
  return new Date(time).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(new Date(time).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })
}

const byDay = (list, timeOf, row) => Object.entries(Object.groupBy(list, item => dayName(timeOf(item)))).map(([name, items]) => `<div class="ai-group">${name}${count(items.length)}</div>${items.map(row).join('')}`).join('')
const tokensOf = s => s.tokens ? s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite : 0

const sessionRow = s => `<div class="item ai-session" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(shortPath(s.project))}" data-title="${esc(s.title || s.firstPrompt || 'Session')}">
  ${dot(s.agent)}<div class="col"><b class="ellipsis">${esc(s.title || s.firstPrompt || 'Untitled')}</b><span class="small muted ellipsis">${ago(s.end)} · ${s.prompts} prompt${s.prompts === 1 ? '' : 's'}${s.subagents ? ` · ${s.subagents} sub` : ''}</span></div>
  <span class="small muted ellipsis where" title="${esc(shortPath(s.project))}">${esc(projectName(shortPath(s.project)))}</span><span class="num model ellipsis" title="${esc(s.models[0] || '')}">${esc((s.models[0] || '').replace(/^claude-/, ''))}</span><span class="num" title="Tokens">${fmt(tokensOf(s))}</span><span class="num cost">${s.cost ? usd(s.cost) : ''}</span>
</div>`

const promptRow = p => `<div class="item" data-act="copyText" data-text="${esc(p.text)}" title="Click to copy">${dot(p.agent)}<div class="col ai-grow"><span class="clamp">${esc(p.text)}</span><span class="small muted ellipsis">${esc(p.project || '')} · ${ago(p.time)}</span></div>${icon('copy', 'muted')}</div>`

pages.sessions = async main => {
  const tab = state.ui.histTab || 'sessions'
  const tabs = seg('histTab', 'tab', [['sessions', 'Sessions', 'history'], ['prompts', 'Prompts', 'msg']], tab, 'History')
  main.innerHTML = top('History', { search: 'Search history' }) + bar(tabs) + loading()
  const data = await api(tab === 'sessions' ? '/api/sessions' : '/api/prompts')
  const agentsIn = [...new Set(data.map(s => s.agent))]
  const render = () => {
    const f = state.ui.histAgent || 'all'
    const sort = state.ui.histSort || 'recent'
    const list = data.filter(s => (f === 'all' || s.agent === f) && match(state.ui.q, s.title, s.firstPrompt, s.project, s.text))
    if (tab === 'sessions' && sort !== 'recent') list.sort(sort === 'cost' ? (a, b) => (b.cost || 0) - (a.cost || 0) : (a, b) => tokensOf(b) - tokensOf(a))
    $('#histfilters').innerHTML = tabs + ['all', ...agentsIn].map(x => pill('histAgent', 'f', x, f, x === 'all' ? 'All' : `${dot(x)}${esc(agentName(x))}`)).join('') + gap + count(list.length) + (tab === 'sessions' ? seg('histSort', 's', [['recent', '', 'clock', 'Sort by recent'], ['tokens', '', 'coins', 'Sort by tokens'], ['cost', '', 'dollar', 'Sort by cost']], sort, 'Sort') : '')
    $('#hist').innerHTML = !list.length ? empty('history', 'Nothing found')
      : tab === 'prompts' ? byDay(list.slice(0, 400), p => p.time, promptRow)
        : sort === 'recent' ? byDay(list.slice(0, 300), s => s.end, sessionRow) : list.slice(0, 300).map(sessionRow).join('')
  }
  main.innerHTML = top('History', { search: 'Search history' }) + '<div class="ai-bar" id="histfilters"></div><div class="card list ai-history" id="hist"></div>'
  render()
  bindSearch(render)
  on('histAgent', el => {
    state.ui.histAgent = el.dataset.f
    render()
  })
  on('histSort', el => {
    state.ui.histSort = el.dataset.s
    render()
  })
}

on('histTab', el => {
  state.ui.histTab = el.dataset.tab
  route()
})

on('session', async el => {
  const { agent, id, title, project, sid } = el.dataset
  if (!id) return toast('Only subagent logs found', 'bad')
  const cont = project ? `<button class="btn sm primary" data-act="continueSession" data-agent="${agent}" data-id="${esc(id)}" data-sid="${esc(sid || '')}" data-project="${esc(project)}">${icon('play')}<span class="hide-sm">Continue</span></button>` : ''
  const dr = drawer(title, loading(), { sub: agentName(agent), actions: cont })
  const t = await api(`/api/sessions/${agent}/transcript?id=${encodeURIComponent(id)}`).catch(e => ({ error: e.message }))
  const d = $('.drawer-body', dr)
  if (!d) return
  if (t.error) return (d.innerHTML = empty('alert', t.error))
  const time = v => v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
  const renderItem = m => {
    if (m.role === 'tool') return `<div class="msg tool"><b>${esc(m.name)}</b> ${esc(m.text)}</div>`
    if (m.role === 'result') return `<div class="msg result ${m.error ? 'err' : ''}">${esc(m.text)}</div>`
    if (m.role === 'meta') return `<div class="msg meta">${esc(m.text.slice(0, 300))}</div>`
    return `<div class="msg ${m.role}"><div class="who">${icon(m.role === 'user' ? 'msg' : 'bot')}${m.role === 'user' ? 'You' : esc(m.model || agentName(agent))}<span>${time(m.time)}</span></div>${esc(m.text)}</div>`
  }
  const parts = []
  let group = []
  const flush = () => {
    if (!group.length) return
    const steps = group.filter(m => m.role !== 'result').length || group.length
    const hasErr = group.some(m => m.role === 'result' && m.error)
    const lastTool = [...group].reverse().find(m => m.role === 'tool')
    const last = lastTool ? `${lastTool.name}${lastTool.text ? `: ${lastTool.text}` : ''}` : group[group.length - 1].text || ''
    const summary = String(last).replace(/\s+/g, ' ').trim().slice(0, 140)
    parts.push(`<details class="run-activity${hasErr ? ' has-err' : ''}"><summary class="run-activity-sum"><span class="ra-chev">${icon('right')}</span><span class="ra-count">${steps} step${steps === 1 ? '' : 's'}</span><span class="ra-last ellipsis" title="${esc(summary)}">${esc(summary)}</span><span class="ra-toggle">Details</span></summary><div class="run-activity-body">${group.map(renderItem).join('')}</div></details>`)
    group = []
  }
  for (const m of t.items) {
    if (m.role === 'tool' || m.role === 'result' || m.role === 'meta') group.push(m)
    else {
      flush()
      parts.push(renderItem(m))
    }
  }
  flush()
  const body = (t.total > t.items.length ? `<div class="chip" style="margin-bottom:10px">Last ${t.items.length} of ${t.total}</div>` : '') + parts.join('')
  d.innerHTML = body || empty('msg', 'Empty session')
  d.scrollTop = d.scrollHeight
})

on('caveMode', async el => {
  await run(api('/api/caveman/mode', { method: 'POST', body: { mode: el.dataset.mode } }), `Caveman ${MODE_LABELS[el.dataset.mode]} · new sessions`)
  route()
})

on('csv', () => {
  const rows = [['date', 'input', 'output', 'cache_read', 'cache_write', 'total', 'cost_usd', 'claude', 'codex', 'antigravity'], ...(state.csvDays || []).map(d => [d.date, d.input, d.output, d.cacheRead, d.cacheWrite, d.total, (d.cost || 0).toFixed(4), d.byAgent.claude || 0, d.byAgent.codex || 0, d.byAgent.antigravity || 0])]
  const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `agent-usage-${new Date().toLocaleDateString('en-CA')}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
})

async function keepScroll(fn) {
  const main = $('#main')
  const y = main ? main.scrollTop : scrollY
  fn()
  await route()
  if (main) main.scrollTop = y
  else scrollTo(0, y)
}

on('range', el => keepScroll(() => {
  state.ui.range = el.dataset.r === 'all' ? 'all' : Number(el.dataset.r)
}))

on('usageView', el => keepScroll(() => {
  state.ui.usageView = el.dataset.v
}))

on('openMem', el => openFile(el.dataset.path, { title: el.dataset.title, deletable: true }))
on('memDelete', async el => {
  const name = el.dataset.path.split('/').pop()
  if (!await confirmBox('Delete memory', `Delete ${name}? Its line in MEMORY.md is removed too. You can restore it from Backups → Trash.`)) return
  const out = await run(api('/api/memory', { method: 'DELETE', body: { path: el.dataset.path } }), 'Memory deleted').catch(() => null)
  if (!out) return
  closeLayer()
  route()
})
on('agentTab', el => {
  state.ui.agentTab = el.dataset.tab
  route()
})
