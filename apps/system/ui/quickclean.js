import { $, $$, esc, api, bytes, run, toast, modal, closeLayer, loading } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { on } from '../../shell/ui/shared.js'
import { addNotice } from '../../shell/ui/notices.js'

function row({ value, group, checked, ic, title, sub = '', size, tip = '' }) {
  return `<label class="item" title="${esc(tip)}"><input type="checkbox" data-group="${group}" value="${esc(value)}" ${checked ? 'checked' : ''}>${icon(ic)}
    <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(title)}</span>${sub ? `<span class="small muted ellipsis">${esc(sub)}</span>` : ''}</div><b class="small">${bytes(size)}</b></label>`
}

const ageOf = seconds => seconds < 3600 ? `${Math.floor(seconds / 60)}m` : seconds < 86400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86400)}d`

function listHtml({ disk, orphans }) {
  const diskRows = disk.map(d => row({ value: d.id, group: 'ids', checked: true, ic: 'archive', title: d.label, size: d.size }))
  const orphanRows = orphans.map(o => row({ value: o.pid, group: 'pids', checked: !o.ports.length, ic: 'pulse', title: o.label, sub: [`pid ${o.pid}`, ageOf(o.age), o.ports.length && `port ${o.ports.join(', ')}`].filter(Boolean).join(' · '), size: o.memory, tip: o.command }))
  const section = (title, rows) => `<div class="pp-title" style="margin:12px 0 6px">${title}</div>${rows.length ? `<div class="list">${rows.join('')}</div>` : `<div class="small muted">Nothing to clean</div>`}`
  return section('Disk', diskRows) + section('Orphaned processes · RAM', orphanRows)
}

on('quickClean', async () => {
  const box = modal('Quick cleanup', `<div id="qclist">${loading()}</div>`, `<button class="btn primary" id="qcgo" disabled>${icon('broom')}Clean</button>`)
  const found = await run(api('/api/quickclean')).catch(() => null)
  if (!box.isConnected) return
  if (!found) return closeLayer()
  $('#qclist', box).innerHTML = listHtml(found)
  const button = $('#qcgo', box)
  button.disabled = false
  button.onclick = async () => {
    const picked = group => $$(`input[data-group="${group}"]:checked`, box).map(input => input.value)
    const body = { ids: picked('ids'), pids: picked('pids').map(Number) }
    button.disabled = true
    $('#qclist', box).innerHTML = loading()
    const out = await run(api('/api/quickclean', { method: 'POST', body })).catch(() => null)
    if (box.isConnected) closeLayer()
    if (!out) return
    const summary = [`${bytes(out.freed)} disk`, `${bytes(out.memory)} RAM`, `${out.killed} stopped`, out.isPurged && 'memory cache purged'].filter(Boolean).join(' · ')
    addNotice({ key: `clean:${Date.now()}`, title: 'Cleanup done', body: summary, kind: 'ok', icon: 'broom' })
    toast(`Cleaned · ${summary}`)
  }
})
