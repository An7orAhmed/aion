import { icon } from '../../../shell/ui/icons.js'
import { esc } from './text.js'

const PARTS = [['chat', 'msg', 'Chat'], ['run', 'play', 'Run'], ['git', 'branch', 'Git'], ['files', 'folder', 'Files'], ['tasks', 'checkbox', 'Tasks']]
const GROUPS = [['firmware', 'Firmware'], ['design', 'Design'], ['serve', 'Serve'], ['task', 'Tasks'], ['setup', 'Setup']]
const GIT_DONE = { commit: 'Committed', push: 'Pushed', pull: 'Pulled', fetch: 'Up to date', checkout: 'Switched' }
const FILE_STATES = { M: 'Changed', A: 'New', D: 'Deleted', R: 'Renamed', U: 'Conflict' }
const SPIN = '<div class="spin"></div>'
const none = text => `<p class="empty">${text}</p>`
const parentOf = path => path.split('/').slice(0, -1).join('/')
const sizeOf = bytes => bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`

const diffHtml = text => text ? `<pre class="code diff">${text.trimEnd().split('\n').filter(line => !/^(index |diff --git |--- (a\/|\/dev)|\+\+\+ (b\/|\/dev))/.test(line)).map(line => `<span class="${line.startsWith('+') ? 'plus' : line.startsWith('-') ? 'minus' : line.startsWith('@@') ? 'place' : ''}">${esc(line) || ' '}</span>`).join('')}</pre>` : none('No text changes')

export function createProject({ api, find, setHtml, fail, tell, composerHtml, chatsOf }) {
  let now = null
  let shown = ''
  const fresh = (path, name) => ({ path, name, part: 'chat', detail: null, git: null, dir: '', files: null, tasks: null, layer: null, draft: '', message: '', isLan: false, busy: '' })
  const at = (step, query) => `projects/${encodeURIComponent(now.path)}${step ? `/${step}` : ''}${query === undefined ? '' : `?path=${encodeURIComponent(query)}`}`

  const html = () => {
    shown = ''
    return `<section class="page project"><header id="head"></header><div class="parts" id="parts" role="tablist"></div><div class="scroll" id="part"></div><div id="dock"></div></section>`
  }

  function headHtml() {
    const { name, path, detail, layer } = now
    const { branch, ahead, behind } = detail?.git || {}
    const facts = [branch, ahead && `↑${ahead}`, behind && `↓${behind}`].filter(Boolean).join(' ')
    return `<button data-back aria-label="Back">${icon('left')}</button><span class="grow"><b>${esc(layer?.title || name)}</b><small>${esc(layer ? name : facts || path)}</small></span>`
  }

  function partsHtml() {
    const { git, tasks, procs = [] } = now.detail || {}
    const marks = { run: procs.filter(({ state }) => state === 'running').length, git: git?.changed, tasks: tasks && tasks.total - tasks.done }
    return PARTS.map(([id, glyph, label]) => `<button role="tab" data-part="${id}" aria-selected="${now.part === id}" class="${now.part === id ? 'on' : ''}">${icon(glyph)}<span>${label}</span>${marks[id] ? `<i class="mark">${marks[id] > 99 ? '99+' : marks[id]}</i>` : ''}</button>`).join('')
  }

  function commandHtml({ id, label, cmd, isWeb, isFlash, isNeeded }) {
    const last = now.detail.procs.find(({ command }) => command === id)
    const isLive = last?.state === 'running'
    const state = last ? `<i class="dot ${isLive ? 'live' : last.state === 'failed' ? 'bad' : ''}"></i>` : ''
    const button = isLive ? `<button class="round stop" data-stop-proc="${esc(last.id)}" aria-label="Stop ${esc(label)}">${icon('stop')}</button>` : `<button class="round" data-run="${esc(id)}" ${isWeb ? 'data-web' : ''} ${isFlash ? 'data-flash' : ''} aria-label="Run ${esc(label)}">${icon('play')}</button>`
    const link = isLive && last.lanUrl ? `<a class="link" href="${esc(last.lanUrl)}" target="_blank" rel="noopener noreferrer">${icon('globe')}Open</a>` : ''
    return `<div class="line"><button class="row" ${last ? `data-log="${esc(last.id)}" data-title="${esc(label)}"` : 'disabled'}><span class="grow"><b>${esc(label)}${isNeeded ? ' <em>needed</em>' : ''}</b><small class="mono">${esc(cmd)}</small></span>${state}</button>${link}${button}</div>`
  }

  function runHtml() {
    if (!now.detail) return SPIN
    const { commands } = now.detail
    const lan = commands.some(({ isWeb }) => isWeb) ? `<label class="line switch"><span class="grow"><b>Open on this phone</b><small>Shares web pages in your Wi-Fi</small></span><input type="checkbox" id="lan" ${now.isLan ? 'checked' : ''}></label>` : ''
    return lan + GROUPS.map(([id, label]) => [label, commands.filter(({ group }) => group === id)]).filter(([, list]) => list.length).map(([label, list]) => `<h2>${label}</h2>${list.map(commandHtml).join('')}`).join('') || none('Nothing to run')
  }

  function gitHtml() {
    const { git, busy } = now
    if (!git) return SPIN
    if (!git.repo) return none('No Git here')
    const button = (action, glyph, label, count) => `<button data-git="${action}" ${busy ? 'disabled' : ''}>${icon(busy === action ? 'refresh' : glyph)}${label}${count ? ` ${count}` : ''}</button>`
    const branches = git.branches.includes(git.branch) ? git.branches : [git.branch || 'No branch', ...git.branches]
    return `<label class="branch">${icon('branch')}<select id="branch" aria-label="Branch" ${busy || git.isMerging ? 'disabled' : ''}>${branches.map(name => `<option ${name === git.branch ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      ${git.hasRemote ? `<div class="trio">${button('fetch', 'refresh', 'Fetch')}${button('pull', 'in', 'Pull', git.behind)}${button('push', 'out', 'Push', git.ahead)}</div>` : ''}
      ${git.isMerging ? '<p class="warn">A merge is open. Finish it on the computer</p>' : ''}
      <h2>Changes ${git.count || ''}</h2>${git.files.map(({ path, state, isStaged }) => `<button class="row" data-diff="${esc(path)}"><i class="tag ${esc(state)}" title="${FILE_STATES[state] || 'Changed'}">${esc(state)}</i><span class="grow"><b>${esc(path.split('/').pop())}</b><small>${esc(parentOf(path) || '/')}</small></span>${isStaged ? icon('check') : ''}</button>`).join('') || none('Nothing to commit')}
      <h2>History</h2>${git.log.map(({ short, subject, author }) => `<div class="row still"><span class="grow"><b>${esc(subject)}</b><small>${esc(author)} · <span class="mono">${esc(short)}</span></small></span></div>`).join('') || none('No commits yet')}`
  }

  function filesHtml() {
    const { files, dir } = now
    if (!files) return SPIN
    const up = dir ? `<button class="row" data-dir="${esc(parentOf(dir))}"><span class="glyph">${icon('left')}</span><span class="grow"><b class="mono">${esc(dir)}</b></span></button>` : ''
    const rows = files.entries.map(({ name, dir: isDir, size, secret }) => {
      const path = esc(dir ? `${dir}/${name}` : name)
      if (secret) return `<div class="row still faint"><span class="glyph">${icon('fileLock')}</span><span class="grow"><b>${esc(name)}</b><small>Only on the computer</small></span></div>`
      return `<button class="row" ${isDir ? `data-dir="${path}"` : `data-file="${path}"`}><span class="glyph">${icon(isDir ? 'folder' : 'file')}</span><span class="grow"><b>${esc(name)}</b></span>${isDir ? icon('right') : `<time>${sizeOf(size || 0)}</time>`}</button>`
    }).join('')
    return up + (rows || none('Empty folder')) + (files.more ? none(`${files.more} more on the computer`) : '')
  }

  function tasksHtml() {
    if (!now.tasks) return SPIN
    const { items } = now.tasks
    const done = items.filter(item => item.done).length
    const row = ({ text, done: isDone, line, file }) => `<div class="line task ${isDone ? 'done' : ''}"><button class="row" role="checkbox" aria-checked="${isDone}" data-task="${line}" data-from="${esc(file)}">${icon(isDone ? 'checkbox' : 'square')}<span>${esc(text)}</span></button>${isDone ? '' : `<button class="round plain" data-ask-task="${esc(text)}" aria-label="Give to AION">${icon('sparkles')}</button>`}</div>`
    if (!items.length) return none('No task list yet')
    return `<progress value="${done}" max="${items.length}" aria-label="Done"></progress><h2>Left ${items.length - done}</h2>${items.filter(item => !item.done).map(row).join('') || none('All done')}${done ? `<h2>Done ${done}</h2>${items.filter(item => item.done).map(row).join('')}` : ''}`
  }

  function layerHtml() {
    const { kind, data } = now.layer
    if (!data) return SPIN
    if (kind === 'log') return `<pre class="code">${esc(data.log)}</pre>`
    if (kind === 'diff') return diffHtml(data.diff)
    if (data.image) return `<img class="picture" src="${data.image}" alt="${esc(data.path)}">`
    return data.problem ? none(esc(data.problem)) : `<pre class="code">${esc(data.content)}</pre>`
  }

  function dockHtml() {
    const { layer, part, git, busy } = now
    if (layer) return layer.kind === 'log' && layer.data?.state === 'running' ? `<div class="commit"><button class="danger" data-stop-proc="${esc(layer.id)}">${icon('stop')}Stop</button></div>` : ''
    if (part === 'chat') return composerHtml(`Ask about ${now.name}`)
    if (part !== 'git' || !git?.count || git.isMerging) return ''
    const lock = busy ? 'disabled' : ''
    return `<form class="commit"><textarea rows="1" placeholder="${git.staged ? `Commit ${git.staged} staged` : 'Commit all changes'}" aria-label="Commit message"></textarea><div class="pair"><button type="button" ${git.hasRemote ? '' : 'class="main"'} data-commit ${lock}>Commit</button>${git.hasRemote ? `<button type="button" class="main" data-commit="push" ${lock}>Commit &amp; push</button>` : ''}</div></form>`
  }

  const bodies = { chat: () => chatsOf(now.path) || none('No chats here yet'), run: runHtml, git: gitHtml, files: filesHtml, tasks: tasksHtml }

  function paint() {
    if (!now || !find('#part')) return
    const { part, layer, dir } = now
    setHtml('#head', headHtml())
    setHtml('#parts', partsHtml())
    find('#parts').hidden = Boolean(layer)
    const box = find('#part')
    const isLow = box.scrollHeight - box.scrollTop - box.clientHeight < 60
    const before = box.shownHtml
    setHtml('#part', layer ? layerHtml() : bodies[part]())
    const place = layer ? `${layer.kind}:${layer.id}` : `${part}:${part === 'files' ? dir : ''}`
    if (place !== shown) box.scrollTop = 0
    if (layer?.kind === 'log' && layer.data && box.shownHtml !== before && (isLow || !layer.isShown)) {
      layer.isShown = true
      box.scrollTop = box.scrollHeight
    }
    shown = place
    const dock = find('#dock')
    const old = dock.shownHtml
    setHtml('#dock', dockHtml())
    const field = find('#dock textarea')
    if (field && dock.shownHtml !== old) field.value = part === 'chat' ? now.draft : now.message
  }

  async function load() {
    if (!now) return
    const page = now
    const { part, dir, layer } = page
    const isHere = () => now === page
    const take = (key, step, query) => api(at(step, query)).then(data => {
      if (isHere() && (key !== 'files' || page.dir === dir)) page[key] = data
    })
    await Promise.all([
      take('detail', ''),
      !layer && part === 'git' && !page.busy && take('git', 'git'),
      !layer && part === 'files' && take('files', 'files', dir),
      !layer && part === 'tasks' && take('tasks', 'tasks'),
      layer?.kind === 'log' && api(`procs/${layer.id}`).then(data => (layer.data = data))
    ])
  }

  const reload = () => load().then(paint, fail)

  async function act(path, body, done) {
    try {
      const result = await api(path, body)
      if (done) tell(done)
      return result
    } catch (error) {
      fail(error)
      return null
    }
  }

  async function openLayer(layer, path) {
    now.layer = layer
    paint()
    try {
      layer.data = await api(path)
    } catch (error) {
      if (now?.layer === layer) now.layer = null
      fail(error)
    }
    paint()
  }
  const openLog = (id, title) => openLayer({ kind: 'log', id, title }, `procs/${id}`)

  async function git(action, extra) {
    const page = now
    if (page.busy) return
    page.busy = action
    paint()
    const result = await act(at('git'), { action, ...extra }, extra?.push ? 'Committed and pushed' : GIT_DONE[action])
    page.busy = ''
    if (result && action === 'commit') page.message = ''
    if (now !== page) return
    await reload()
    const field = find('.commit textarea')
    if (field) field.value = page.message
  }

  function commit(push) {
    if (!now.message.trim()) {
      tell('Write a commit message')
      return find('.commit textarea').focus()
    }
    return git('commit', { message: now.message, push })
  }

  async function start(button) {
    const { run, web, flash } = button.dataset
    const { label } = now.detail.commands.find(({ id }) => id === run)
    if (flash !== undefined && !confirm(`Flash the board with ${label}?`)) return
    button.disabled = true
    const proc = await act(at('run'), { command: run, lan: web !== undefined && now.isLan })
    button.disabled = false
    if (proc) openLog(proc.id, label)
  }

  async function tick({ dataset: { task, from } }) {
    const item = now.tasks.items.find(({ line, file }) => line === Number(task) && file === from)
    item.done = !item.done
    paint()
    if (!await act(at('task'), { file: from, line: item.line, done: item.done })) item.done = !item.done
    reload()
  }

  function show(part) {
    Object.assign(now, { part, layer: null })
    paint()
    reload()
  }

  function askTask(text) {
    now.draft = `${text}\n\nThis is an open task. Tick it in the task list when it is done.`
    show('chat')
    find('.composer textarea').focus()
  }

  function click(el) {
    if (!now) return false
    const { part, run, stopProc, log, title, diff, dir, file, task, askTask: wanted, commit: push, git: action } = el.dataset
    if (part) show(part)
    else if (run) start(el)
    else if (stopProc) act(`procs/${stopProc}/stop`, {}, 'Stopping').then(reload)
    else if (log) openLog(log, title)
    else if (diff) openLayer({ kind: 'diff', id: diff, title: diff.split('/').pop() }, at('diff', diff))
    else if (file) openLayer({ kind: 'file', id: file, title: file.split('/').pop() }, at('file', file))
    else if (dir !== undefined) {
      Object.assign(now, { dir, files: null })
      paint()
      reload()
    } else if (task !== undefined) tick(el)
    else if (wanted) askTask(wanted)
    else if (push !== undefined) commit(push === 'push')
    else if (action) git(action)
    else if ('back' in el.dataset && now.layer) {
      now.layer = null
      paint()
      reload()
    } else {
      if ('back' in el.dataset) now = null
      return false
    }
    return true
  }

  return {
    html, paint, load, click,
    path: () => now?.path || '',
    isLive: () => Boolean(now?.detail?.procs.some(({ state }) => state === 'running')),
    open(path, name) {
      if (now?.path !== path) now = fresh(path, name)
      reload()
    },
    close: () => (now = null),
    sent: () => now && (now.draft = ''),
    change(el) {
      if (el.id === 'lan') now.isLan = el.checked
      if (el.id === 'branch') git('checkout', { branch: el.value })
    },
    input(el) {
      if (!now) return
      if (el.matches('.composer textarea')) now.draft = el.value
      if (el.matches('.commit textarea')) now.message = el.value
    }
  }
}
