import { $, api, closeLayer, esc, modal, run, toast } from '../../shell/ui/core.js'
import { addNotice, dropNotices } from '../../shell/ui/notices.js'
import { subscribe } from '../../shell/ui/live.js'
import { on, openers } from '../../shell/ui/shared.js'

const inputRows = input => Object.entries(input).map(([key, value]) => `<div class="gw-pair"><span>${esc(key)}</span><code>${esc(value)}</code></div>`).join('')
const waiting = () => api('/api/approvals')

function askApproval({ id, tool, does, input, by }) {
  const box = modal(`Allow ${tool}?`, `<p class="muted gw-does">${esc(by)} · ${esc(does)}</p><div class="gw-pairs">${inputRows(input)}</div>`, `<button class="btn danger" data-act="approve" data-id="${esc(id)}" data-allow="">No</button><button class="btn primary" data-act="approve" data-id="${esc(id)}" data-allow="1">Allow</button>`)
  $('.actions [data-act="close"]', box).textContent = 'Later'
}

const keep = ({ id, tool, does, at }) => addNotice({ key: `approval:${id}`, title: `Allow ${tool}?`, body: does, kind: 'ask', icon: 'lock', target: { type: 'approval', id }, at })
const drop = isGone => dropNotices(({ target }) => target?.type === 'approval' && isGone(target.id))

function announce(approval) {
  keep(approval)
  if ($('#layer').innerHTML) toast(`${approval.tool} needs you`, 'ok', { label: 'Open', fn: () => askApproval(approval) })
  else askApproval(approval)
}

async function openApproval(id) {
  const item = (await waiting()).find(approval => approval.id === id)
  if (item) askApproval(item)
  else toast('Already answered', 'bad')
}

on('approve', async el => {
  await run(api(`/api/approvals/${el.dataset.id}`, { method: 'POST', body: { allow: Boolean(el.dataset.allow) } }))
  closeLayer()
})
openers.approval = { dock: ({ id }) => openApproval(id) }

async function refresh() {
  const list = await waiting()
  drop(id => !list.some(approval => approval.id === id))
  list.forEach(keep)
  return list
}

subscribe('approval', ({ approval }) => approval.status === 'waiting' ? announce(approval) : drop(id => id === approval.id))
subscribe('hello', () => refresh().catch(console.error))
refresh().then(list => list.forEach(announce)).catch(console.error)
