import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, run, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { openNewRun } from './runs.js'

const ROUTES = {
  task: '/api/projects/task',
  doc: '/api/projects/followup',
  log: '/api/tracker/toggle'
}
const scopes = new Map()

const keyOf = ({ kind, file, line, text }) => JSON.stringify([kind, file, Number(line), text])
const itemOf = ({ dataset: { kind, project, file, line, text } }) => ({ kind, project, file, line: Number(line), text })
const scopeOf = el => scopes.get(el.closest('[data-picks]').dataset.picks)

export function openTasks(name, items, reload) {
  const old = scopes.get(name)?.picked || new Map()
  const open = items.filter(item => !item.done).map(item => [keyOf(item), item])
  scopes.set(name, { picked: new Map(open.filter(([key]) => old.has(key))), reload })
}

export function taskRow(name, item, { doc = '', play = item.kind === 'task' ? 'runTask' : 'runFollowup', playFile = item.file } = {}) {
  const { kind, project, file, line, text, done } = item
  const isPicked = !done && scopes.get(name).picked.has(keyOf(item))
  const mark = done ? 'Reopen' : 'Mark done'
  const box = done ? icon('checkbox') : `<button class="pick" role="checkbox" aria-checked="${isPicked}" aria-label="${esc(text)}">${icon('check')}</button>`
  return `<div class="check ${done ? 'done' : ''} ${isPicked ? 'picked' : ''}" data-task data-kind="${kind}" data-project="${esc(project)}" data-file="${esc(file)}" data-line="${line}" data-done="${Boolean(done)}" data-text="${esc(text)}" ${done ? '' : 'data-act="taskPick"'}>
    ${box}<span class="check-text">${esc(text)}</span>
    ${doc ? `<span class="chip" title="${esc(file)}">${icon('file')}${esc(doc)}</span>` : ''}
    <button class="btn sm icon play" data-act="taskMark" title="${mark}" aria-label="${mark}">${icon(done ? 'undo' : 'check')}</button>
    ${done ? '' : `<button class="btn sm icon play" data-act="${play}" data-project="${esc(project)}" data-file="${esc(playFile)}" data-text="${esc(text)}" title="Run agent" aria-label="Run agent">${icon('play')}</button>`}
  </div>`
}

const barHtml = count => `<b>${count} selected</b><span class="sp"></span>
  <button class="btn sm primary" data-act="taskAsk">${icon('sparkles')}Ask AI</button>
  <button class="btn sm" data-act="taskMarkPicked">${icon('check')}Mark done</button>
  <button class="btn sm icon" data-act="taskClear" title="Clear" aria-label="Clear">${icon('x')}</button>`

export const pickBar = name => {
  const count = scopes.get(name).picked.size
  return `<div class="pick-bar" role="group" aria-label="Selected tasks" ${count ? '' : 'hidden'}>${barHtml(count)}</div>`
}

function paint(name) {
  const { picked } = scopes.get(name)
  for (const list of $$('[data-picks]').filter(el => el.dataset.picks === name)) {
    for (const row of $$('[data-task][data-done="false"]', list)) {
      const isPicked = picked.has(keyOf(row.dataset))
      row.classList.toggle('picked', isPicked)
      $('.pick', row).setAttribute('aria-checked', isPicked)
    }
    const bar = $('.pick-bar', list)
    bar.hidden = !picked.size
    bar.innerHTML = barHtml(picked.size)
  }
}

const setDone = ({ kind, project, file, line }, done) => api(ROUTES[kind], { method: 'POST', body: { project, file, line, done } })

async function mark(scope, items, done) {
  const changed = []
  try {
    for (const item of items) {
      await run(setDone(item, done))
      changed.push(item)
    }
  } catch {
    if (!changed.length) return
  } finally {
    await scope.reload()
  }
  const label = changed.length > 1 ? `${changed.length} tasks` : changed[0].text
  const undo = { label: 'Undo', fn: () => mark(scope, changed, !done) }
  toast(`${done ? 'Done' : 'Reopened'}: ${label}`, 'ok', undo)
}

export function tasksPrompt(items) {
  const files = [...new Set(items.map(item => item.file))]
  const list = items.map(({ text, file }) => `- ${text}${files.length > 1 ? ` (${file})` : ''}`).join('\n')
  return `Work on these ${items.length} tasks:\n${list}\n\nRead ${files.join(', ')} first. Tick each task there when it is done.`
}

on('taskPick', el => {
  const { picked } = scopeOf(el)
  const key = keyOf(el.dataset)
  if (!picked.delete(key)) picked.set(key, itemOf(el))
  paint(el.closest('[data-picks]').dataset.picks)
})
on('taskClear', el => {
  scopeOf(el).picked.clear()
  paint(el.closest('[data-picks]').dataset.picks)
})
on('taskMark', el => {
  const row = el.closest('[data-task]')
  return mark(scopeOf(el), [itemOf(row)], row.dataset.done !== 'true')
})
on('taskMarkPicked', el => {
  const scope = scopeOf(el)
  return mark(scope, [...scope.picked.values()], true)
})
on('taskAsk', el => {
  const items = [...scopeOf(el).picked.values()]
  const projects = new Set(items.map(item => item.project))
  return openNewRun({
    project: projects.size === 1 ? items[0].project : '',
    prompt: tasksPrompt(items),
    source: { kind: 'task', label: items.length > 1 ? `${items.length} tasks` : items[0].text, file: items[0].file }
  })
})
