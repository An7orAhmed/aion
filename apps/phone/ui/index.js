import { qrSvg } from '../../devices/ui/qr.js'
import { $, ago, api, confirmBox, esc, modal, run } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { on } from '../../shell/ui/shared.js'

const LOOK_MS = 2000
const row = (glyph, label, control) => `<div class="set-row"><span class="set-ic">${icon(glyph)}</span><span class="set-label">${label}</span>${control}</div>`

function cardHtml({ on: isOn, running, named, url, direct, devices, problem }) {
  const address = running ? `<span class="chip ok">${esc(url.replace('http://', ''))}</span>` : isOn ? `<span class="chip bad" title="${esc(problem)}">${icon('alert')}Not running</span>` : ''
  return `<h3><span class="set-ic">${icon('phone')}</span>Phone<span class="sp"></span>${address}</h3>
    ${row('globe', 'Open on phones in this Wi-Fi', `<button type="button" class="switch ${isOn ? 'on' : ''}" role="switch" aria-checked="${isOn}" aria-label="Phone access" data-act="phoneToggle" data-on="${isOn}"></button>`)}
    ${running && direct ? row('link', named ? 'Also at' : 'Open', `<span class="chip">${esc(direct.replace('http://', ''))}</span>`) : ''}
    ${running ? row('plus', 'Add a phone', `<button class="btn sm" data-act="phoneAdd">${icon('phone')}Show code</button>`) : ''}
    ${devices.map(({ id, name, seenAt }) => row('phone', esc(name), `<span class="small muted">${ago(seenAt)}</span><button class="btn sm icon danger" data-act="phoneRemove" data-id="${esc(id)}" data-name="${esc(name)}" title="Remove" aria-label="Remove ${esc(name)}">${icon('trash')}</button>`)).join('')}`
}

export async function loadPhone(el = $('#phoneset')) {
  const status = await api('/api/phone').catch(error => ({ on: false, devices: [], problem: error.message }))
  if (el?.isConnected) el.innerHTML = cardHtml(status)
}

on('phoneToggle', async el => {
  const next = el.dataset.on !== 'true'
  if (next && !await confirmBox('Open AION on this Wi-Fi?', 'Only paired phones can chat and see projects. Traffic is not encrypted, so use it at home, not on public Wi-Fi.', 'Turn on')) return
  await run(api('/api/phone', { method: 'POST', body: { on: next } }), next ? 'Phone access is on' : 'Phone access is off').catch(() => {})
  loadPhone()
})

on('phoneAdd', async () => {
  const known = (await api('/api/phone')).devices.length
  const made = await run(api('/api/phone/code', { method: 'POST' })).catch(() => null)
  if (!made) return
  const box = modal('Add a phone', `<div class="phone-add"><div class="phone-qr">${qrSvg(`${made.direct || made.url}/#${made.code}`)}</div><b class="phone-code">${made.code}</b><span class="small muted">Scan, or open ${esc(made.url.replace('http://', ''))}</span></div>`, '')
  while (box.isConnected && Date.now() < made.until) {
    await new Promise(resolve => setTimeout(resolve, LOOK_MS))
    const status = await api('/api/phone').catch(() => null)
    if (!status || status.devices.length <= known || !box.isConnected) continue
    $('.phone-add', box).innerHTML = `${icon('check')}<b>${esc(status.devices.at(-1).name)} is ready</b>`
    return loadPhone()
  }
})

on('phoneRemove', async el => {
  if (!await confirmBox(`Remove ${el.dataset.name}?`, 'It must be paired again.', 'Remove')) return
  await run(api('/api/phone/remove', { method: 'POST', body: { id: el.dataset.id } }), 'Removed').catch(() => {})
  loadPhone()
})
