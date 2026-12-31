import { openMirror } from '../../devices/ui/mirror.js'
import { addApp } from '../../shell/ui/appcenter.js'
import { $, api, run } from '../../shell/ui/core.js'
import { POPOUT, closeFloatingWindow, findWindowByKey } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on } from '../../shell/ui/shared.js'
import { openStage } from './stage.js'

const NAMES = { android: 'Android', ios: 'iPhone', web: 'Web test' }
const keyOf = kind => `emulator:${kind}`
const post = (path, body) => api(`/api/emulator/${path}`, { method: 'POST', body })

async function connect(kind) {
  while (true) {
    const target = await post('start', { kind, window: false })
    if (target.state === 'ready') return target
  }
}

function show(kind) {
  const [name, key] = [NAMES[kind], keyOf(kind)]
  const retry = $('[data-e="retry"], [data-m="retry"]', findWindowByKey(key)?.el || document.createElement('div'))
  const options = { key, actions: `<button class="btn icon emu-off" data-act="emuStop" data-kind="${kind}" title="Turn off" aria-label="Turn off ${name}">${icon('power')}</button>`, connect: () => connect(kind) }
  if (kind === 'android') openMirror('', name, options)
  else openStage({ kind, name, ...options })
  retry?.click()
}

on('emuAndroid', () => show('android'))
on('emuIos', () => show('ios'))
on('emuWeb', () => show('web'))
on('emuStop', async button => {
  button.disabled = true
  await run(post('stop', { target: button.dataset.kind })).catch(() => (button.disabled = false))
})

const close = key => closeFloatingWindow(findWindowByKey(key)?.id, { force: true })

subscribe('emulator', ({ act, kind, id, step, target }) => {
  if (POPOUT) return
  if (act === 'open') show(target.kind)
  if (act === 'step') {
    const label = $('[data-booting]', findWindowByKey(keyOf(kind))?.el || document.createElement('div'))
    if (label) label.textContent = step
  }
  if (act === 'close') [keyOf(kind), `mirror:${id}`].forEach(close)
})

addApp({ act: 'emuAndroid', icon: 'android', label: 'Android', hint: 'Android emulator' })
if (/Mac/.test(navigator.platform)) addApp({ act: 'emuIos', icon: 'apple', label: 'iPhone', hint: 'iPhone simulator' })
addApp({ act: 'emuWeb', icon: 'globe', label: 'Web test', hint: 'Test a web page' })
