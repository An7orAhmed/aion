import { $, api, drawer, esc, run, toast } from '../../shell/ui/core.js'
import { focusWindow, resizeWindow, updateWindowMeta } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { on } from '../../shell/ui/shared.js'

const WIDTH = 460
const checking = new Map()
const openers = new Map()
const guideOf = kind => $(`.emu-guide[data-kind="${kind}"]`)

const commandHtml = cmd => `<div class="adb-cmd"><code class="mono ellipsis" title="${esc(cmd)}">${esc(cmd)}</code><button class="btn sm icon" data-act="emuCopy" data-text="${esc(cmd)}" title="Copy" aria-label="Copy command">${icon('copy')}</button></div>`

const stepHtml = ({ title, isDone, hint, url, cmd }, i) => `<li class="emu-step ${isDone ? 'is-done' : ''}">
  <span class="emu-step-mark" ${isDone ? 'aria-label="Installed"' : ''}>${isDone ? icon('check') : i + 1}</span>
  <div class="col emu-step-text"><b>${esc(title)}</b>${isDone ? '' : `${hint ? `<span class="small muted">${esc(hint)}</span>` : ''}${cmd ? commandHtml(cmd) : ''}`}</div>
  ${url && !isDone ? `<a class="btn sm" href="${esc(url)}" target="_blank" rel="noopener">${icon('external')}Get</a>` : ''}</li>`

const bodyHtml = (kind, steps) => `<ol class="emu-steps">${steps.map(stepHtml).join('')}</ol><button class="btn primary emu-again" data-act="emuCheck" data-kind="${kind}">${icon('refresh')}Check again</button>`

function showGuide(kind, name, mark, steps) {
  const old = guideOf(kind)
  if (old) {
    $('.drawer-body', old).innerHTML = bodyHtml(kind, steps)
    return focusWindow(old)
  }
  const box = drawer(`Set up ${name}`, bodyHtml(kind, steps), { cls: 'emu-guide', newWindow: true })
  Object.assign(box.dataset, { kind, winKey: `emulator-setup:${kind}`, winIcon: mark })
  $('[data-act="dockWinMenu"]', box).dataset.popout = '0'
  updateWindowMeta(box)
  const list = $('.drawer-body', box)
  resizeWindow(box, WIDTH, box.offsetHeight - list.clientHeight + $('.emu-steps', box).offsetHeight + $('.emu-again', box).offsetHeight + 60)
}

async function check(kind, name, mark, start) {
  const { isReady, steps } = await run(api(`/api/emulator/setup?kind=${kind}`))
  if (!isReady) return showGuide(kind, name, mark, steps)
  const guide = guideOf(kind)
  if (guide) $('[data-act="close"]', guide).click()
  start()
}

export function whenReady(kind, name, mark, start) {
  openers.set(kind, () => whenReady(kind, name, mark, start))
  if (!checking.has(kind)) checking.set(kind, check(kind, name, mark, start).catch(() => {}).finally(() => checking.delete(kind)))
  return checking.get(kind)
}

on('emuCheck', async button => {
  button.disabled = true
  await openers.get(button.dataset.kind)()
  button.disabled = false
})
on('emuCopy', async ({ dataset }) => {
  await navigator.clipboard.writeText(dataset.text)
  toast('Copied')
})
