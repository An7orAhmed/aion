import { openMirror } from '../../devices/ui/mirror.js'
import { addApp } from '../../shell/ui/appcenter.js'
import { $, api, drawer, empty, esc, loading, run, toast } from '../../shell/ui/core.js'
import { POPOUT, closeFloatingWindow, findWindowByKey, focusWindowByKey, updateWindowMeta } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on } from '../../shell/ui/shared.js'
import { openStage } from './stage.js'

const KINDS = { android: ['android', 'Android'], ios: ['apple', 'iPhone'], web: ['globe', 'Web test'] }
const SIZES = [['phone', 'phone', 'Phone'], ['tablet', 'square', 'Tablet'], ['desktop', 'monitor', 'Desktop']]
const LAST_URL = 'aion.emulator.url'
const steps = new Map()
const post = (path, body) => api(`/api/emulator/${path}`, { method: 'POST', body })
const listKey = kind => `emulators:${kind}`
const byKind = { android: ({ id, name }) => openMirror(id, name), ios: openStage, web: openStage }

const show = target => byKind[target.kind](target)

function rowHtml({ id, kind, name, system, address, isOn, isStarting }) {
  const attributes = `data-id="${esc(id)}" data-kind="${kind}" data-name="${esc(name)}"`
  const state = isStarting ? `<span class="chip on">${esc(steps.get(id) || 'Starting')}</span>` : isOn ? '<span class="chip ok">On</span>' : ''
  return `<div class="emu-row"><span class="emu-icon">${icon(KINDS[kind][0])}</span>
    <div class="col emu-name"><b class="ellipsis">${esc(name)}</b><span class="small muted ellipsis">${esc(address || system || '')}</span></div>${state}
    ${isOn ? `<button class="btn icon sm" data-act="emuStop" ${attributes} title="Turn off" aria-label="Turn off ${esc(name)}">${icon('power')}</button>` : ''}
    <button class="btn sm primary" data-act="emuStart" ${attributes} ${isStarting ? 'disabled' : ''}>${isStarting ? '<div class="spin"></div>' : icon(isOn ? 'eye' : 'play')}${isOn ? 'Show' : 'Start'}</button></div>`
}

const webHtml = () => `<form class="emu-web" data-emuform><input class="input mono" name="url" value="${esc(localStorage.getItem(LAST_URL) || 'localhost:3000')}" aria-label="Web address" autocomplete="off" spellcheck="false" required>
  <div class="emu-sizes">${SIZES.map(([size, ic, label]) => `<button class="btn" name="size" value="${size}">${icon(ic)}${label}</button>`).join('')}</div></form>`

function listHtml(kind, { targets, faults }) {
  const rows = targets.map(rowHtml).join('')
  if (kind === 'web') return rows
  if (faults[kind]) return empty('alert', faults[kind])
  return rows || `<div class="emu-none">${icon(KINDS[kind][0])}<button class="btn primary" data-act="emuStart" data-kind="${kind}">${icon('plus')}New ${KINDS[kind][1]}</button></div>`
}

async function refresh(kind) {
  const box = findWindowByKey(listKey(kind))?.el
  if (!box) return
  const html = await api(`/api/emulator?kind=${kind}`).then(found => listHtml(kind, found), error => empty('alert', error.message))
  const list = $('.emu-list', box)
  if (list && list.innerHTML !== html) list.innerHTML = html
}

const refreshAll = () => Object.keys(KINDS).forEach(refresh)

async function openList(kind) {
  if (!focusWindowByKey(listKey(kind))) {
    const box = drawer(KINDS[kind][1], `${kind === 'web' ? webHtml() : ''}<div class="emu-list">${kind === 'web' ? '' : loading()}</div>`, { cls: 'emu-drawer', newWindow: true })
    Object.assign(box.dataset, { winKey: listKey(kind), kind, winIcon: KINDS[kind][0] })
    updateWindowMeta(box)
    $('[data-emuform]', box)?.addEventListener('submit', event => {
      event.preventDefault()
      const { url } = event.target
      localStorage.setItem(LAST_URL, url.value)
      start(event.submitter || $('button', event.target), { kind: 'web', url: url.value, size: event.submitter?.value || 'phone' })
    })
  }
  await refresh(kind)
}

async function start(button, input) {
  button.disabled = true
  try {
    const target = await run(post('start', { ...input, window: false }))
    if (target.state === 'ready') show(target)
    else toast(target.state)
  } catch {} finally {
    button.disabled = false
    refreshAll()
  }
}

async function openKind(kind) {
  const { targets } = await api(`/api/emulator?kind=${kind}`).catch(() => ({ targets: [] }))
  const running = targets.filter(({ isOn }) => isOn)
  if (running.length === 1 && kind !== 'web') return start(document.createElement('button'), { kind, name: running[0].id })
  return openList(kind)
}

on('emuAndroid', () => openKind('android'))
on('emuIos', () => openKind('ios'))
on('emuWeb', () => openKind('web'))
on('emuStart', (el) => el.dataset.kind === 'web' ? show({ ...el.dataset }) : start(el, { kind: el.dataset.kind, name: el.dataset.id }))
on('emuStop', async el => {
  el.disabled = true
  await run(post('stop', { target: el.dataset.id })).catch(() => {})
  refreshAll()
})

subscribe('emulator', ({ act, id, step, target }) => {
  if (POPOUT) return
  if (act === 'step') steps.set(id, step)
  if (act === 'open') show(target)
  if (act === 'close') closeFloatingWindow(findWindowByKey(`mirror:${id}`)?.id, { force: true })
  refreshAll()
})

addApp({ act: 'emuAndroid', icon: 'android', label: 'Android', hint: 'Android emulator' })
if (/Mac/.test(navigator.platform)) addApp({ act: 'emuIos', icon: 'apple', label: 'iPhone', hint: 'iPhone simulator' })
addApp({ act: 'emuWeb', icon: 'globe', label: 'Web test', hint: 'Test a web page' })
