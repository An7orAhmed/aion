import { openMirror } from '../../devices/ui/mirror.js'
import { addApp, markApps } from '../../shell/ui/appcenter.js'
import { $, api, run } from '../../shell/ui/core.js'
import { POPOUT, closeFloatingWindow, findWindowByKey, isWindowOpen } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on } from '../../shell/ui/shared.js'
import { whenReady } from './guide.js'
import { openStage } from './stage.js'

const APPS = {
  android: { act: 'emuAndroid', icon: 'android', label: 'Android', hint: 'Android emulator' },
  ios: { act: 'emuIos', icon: 'apple', label: 'iPhone', hint: 'iPhone simulator' },
  web: { act: 'emuWeb', icon: 'globe', label: 'Web test', hint: 'Test a web page' }
}
const running = new Set()
const keyOf = kind => `emulator:${kind}`
const dockedBox = kind => $(`#layer .drawer[data-win-key="${keyOf(kind)}"]`)
const boxOf = kind => findWindowByKey(keyOf(kind))?.el || dockedBox(kind)
const post = (path, body) => api(`/api/emulator/${path}`, { method: 'POST', body })

async function connect(kind) {
  while (true) {
    const target = await post('start', { kind, window: false })
    if (target.state === 'ready') return target
  }
}

function show(kind) {
  const [name, key, box] = [APPS[kind].label, keyOf(kind), boxOf(kind)]
  const retry = box && $('[data-e="retry"], [data-m="retry"]', box)
  const options = { key, actions: `<button class="btn icon emu-off" data-act="emuStop" data-kind="${kind}" title="Turn off" aria-label="Turn off ${name}">${icon('power')}</button>`, connect: () => connect(kind) }
  if (!dockedBox(kind)) {
    if (kind === 'android') openMirror('', name, options)
    else openStage({ kind, name, ...options })
  }
  retry?.click()
}

function closeBoxes(kind, id) {
  const docked = dockedBox(kind)
  if (docked) $('[data-act="close"]', docked).click()
  for (const key of [keyOf(kind), `mirror:${id}`]) closeFloatingWindow(findWindowByKey(key)?.id, { force: true })
}

function openApp(kind) {
  const { label, icon: mark } = APPS[kind]
  if (kind === 'web' || boxOf(kind)) return show(kind)
  return whenReady(kind, label, mark, () => show(kind))
}

for (const [kind, { act }] of Object.entries(APPS)) on(act, () => openApp(kind))
on('emuStop', async button => {
  button.disabled = true
  await run(post('stop', { target: button.dataset.kind })).catch(() => (button.disabled = false))
})

subscribe('emulator', ({ act, kind, id, step, target }) => {
  if (POPOUT) return
  if (act === 'open') show(target.kind)
  if (act === 'on') running.add(kind)
  if (act === 'step') {
    const box = boxOf(kind)
    const label = box && $('[data-booting]', box)
    if (label) label.textContent = step
  }
  if (act === 'close') {
    running.delete(kind)
    closeBoxes(kind, id)
  }
  markApps()
})

async function check() {
  const { targets } = await api('/api/emulator')
  running.clear()
  for (const { kind, isOn, isStarting } of targets) if (isOn || isStarting) running.add(kind)
}

if (!POPOUT) api('/api/emulator/kinds').then(kinds => {
  for (const kind of kinds) addApp({ ...APPS[kind], group: 'Test', check, isOn: () => running.has(kind) || isWindowOpen(({ key }) => key === keyOf(kind)) })
}).catch(console.error)
