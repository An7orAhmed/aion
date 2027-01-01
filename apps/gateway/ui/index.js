import { $, api, esc, run, toast } from '../../shell/ui/core.js'
import { addNotice, dropNotices } from '../../shell/ui/notices.js'
import { subscribe } from '../../shell/ui/live.js'
import { on, openers, state } from '../../shell/ui/shared.js'

const inputRows = input => Object.entries(input).map(([key, value]) => `<div class="gw-pair"><span>${esc(key)}</span><code>${esc(value)}</code></div>`).join('')
const waiting = () => api('/api/approvals')
const titleOf = tool => `Allow ${state.apps?.find(({ id }) => id === tool.split('.')[0])?.name || tool}?`
const button = (id, label, answer, look = '') => `<button class="btn ${look}" data-act="${answer === undefined ? 'approveLater' : 'approve'}" data-id="${esc(id)}" data-allow="${answer || ''}">${label}</button>`
let asked = []

function paint() {
  const [item] = asked
  $('#asklayer').innerHTML = item ? `<div class="gw-shade"></div>
    <div class="modal" role="dialog" aria-label="${esc(titleOf(item.tool))}">
      <h2>${esc(titleOf(item.tool))}</h2>
      <p class="gw-does">${esc(item.does)}</p>
      <p class="small muted gw-does">${esc(item.by)} · ${esc(item.tool)}</p>
      <div class="gw-pairs">${inputRows(item.input)}</div>
      <div class="actions">${button(item.id, 'Later')}${button(item.id, 'No', '', 'danger')}${button(item.id, item.opens ? 'Allow in this chat' : 'Allow', '1', 'primary')}</div>
    </div>` : ''
}

function putAway(isGone) {
  asked = asked.filter(({ id }) => !isGone(id))
  paint()
}

function ask(approval, { isFirst = false } = {}) {
  const others = asked.filter(({ id }) => id !== approval.id)
  asked = isFirst ? [approval, ...others] : [...others, approval]
  paint()
}

const keep = ({ id, tool, does, at }) => addNotice({ key: `approval:${id}`, title: titleOf(tool), body: does, kind: 'ask', target: { type: 'approval', id }, at })

function drop(isGone) {
  dropNotices(({ target }) => target?.type === 'approval' && isGone(target.id))
  putAway(isGone)
}

function announce(approval) {
  keep(approval)
  ask(approval)
}

async function openApproval(id) {
  const item = (await waiting()).find(approval => approval.id === id)
  if (item) ask(item, { isFirst: true })
  else toast('Already answered', 'bad')
}

on('approve', async ({ dataset: { id, allow } }) => {
  await run(api(`/api/approvals/${id}`, { method: 'POST', body: { allow: Boolean(allow) } }))
  putAway(gone => gone === id)
})
on('approveLater', ({ dataset }) => putAway(id => id === dataset.id))
openers.approval = { dock: ({ id }) => openApproval(id) }
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !asked.length) return
  event.stopImmediatePropagation()
  event.preventDefault()
  putAway(id => id === asked[0].id)
}, true)

async function refresh() {
  const list = await waiting()
  drop(id => !list.some(approval => approval.id === id))
  list.forEach(keep)
  return list
}

subscribe('approval', ({ approval }) => approval.status === 'waiting' ? announce(approval) : drop(id => id === approval.id))
subscribe('hello', () => refresh().catch(console.error))
refresh().then(list => list.forEach(announce)).catch(console.error)
