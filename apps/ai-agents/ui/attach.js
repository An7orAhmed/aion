import { icon } from '../../shell/ui/icons.js'
import { esc, api, toast } from '../../shell/ui/core.js'

let seq = 0
const targets = new Set()

const liveTargets = () => {
  for (const target of targets) if (!target.isLive()) targets.delete(target)
  return [...targets]
}

const touchTarget = target => {
  targets.delete(target)
  targets.add(target)
}

export const latestAttachTarget = () => liveTargets().findLast(target => target.field.offsetParent && !target.field.disabled) || null
export const attachTargetFor = el => {
  const box = el.closest('.run-panel, .modal, form')
  return box ? liveTargets().find(target => box.contains(target.field)) || null : null
}

const readBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] || '')
  r.onerror = () => reject(new Error('Could not read file'))
  r.readAsDataURL(file)
})

export const attachButton = () => `<button type="button" class="btn sm icon attach-btn" title="Attach files or paste an image">${icon('clip')}</button><button type="button" class="btn sm icon sketch-btn" data-act="sketchOpen" title="Sketch" aria-label="Sketch">${icon('brush')}</button>`
export const attachList = () => '<div class="attach-list" hidden></div>'

export function bindAttach({ button, list, field, items = [] }) {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })

  const render = () => {
    list.hidden = !items.length
    list.innerHTML = items.map(i => `<span class="att ${i.busy ? 'busy' : ''}" data-att="${i.id}" title="${esc(i.name)}">
      ${i.url ? `<img src="${i.url}" alt="">` : icon('file')}<span class="ellipsis">${esc(i.name)}</span>
      <button type="button" class="att-x" data-rm="${i.id}" title="Remove">${icon('x')}</button></span>`).join('')
  }

  async function upload(item, file) {
    try {
      const data = await readBase64(file)
      if (file.type.startsWith('image/')) {
        item.url = `data:${file.type};base64,${data}`
        render()
      }
      const out = await api('/api/attachments', { method: 'POST', body: { name: item.name, type: file.type, data } })
      item.path = out.path
    } catch (e) {
      toast(e.message, 'bad')
      items.splice(items.indexOf(item), 1)
    }
    item.busy = false
    render()
  }

  function add(files) {
    for (const file of files) {
      const ext = (file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')
      const item = { id: ++seq, name: file.name || `pasted.${ext}`, url: null, busy: true }
      items.push(item)
      upload(item, file)
    }
    render()
  }

  button.addEventListener('click', () => input.click())
  input.addEventListener('change', () => {
    add([...input.files])
    input.value = ''
  })
  field.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])]
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  field.addEventListener('dragover', e => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  field.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])]
    if (!files.length) return
    e.preventDefault()
    add(files)
  })
  list.addEventListener('click', e => {
    const id = Number(e.target.closest('[data-rm]')?.dataset.rm)
    if (!id) return
    const i = items.findIndex(x => x.id === id)
    if (i < 0) return
    items.splice(i, 1)
    render()
  })
  render()
  const target = { field, add, isLive: () => field.isConnected }
  touchTarget(target)
  field.addEventListener('focus', () => touchTarget(target))

  return {
    paths: () => items.filter(i => i.path).map(i => i.path),
    busy: () => items.some(i => i.busy),
    count: () => items.length,
    clear: () => {
      items.length = 0
      render()
    }
  }
}

export const filesHtml = files => files?.length ? `<div class="att-row">${files.map(f => f.image || /\.svg$/i.test(f.name)
  ? `<a href="/api/attachments/raw?path=${encodeURIComponent(f.path)}" target="_blank" rel="noopener" class="att-img" title="${esc(f.name)}"><img src="/api/attachments/raw?path=${encodeURIComponent(f.path)}" alt="${esc(f.name)}" loading="lazy"></a>`
  : `<span class="att">${icon('file')}<span class="ellipsis">${esc(f.name)}</span></span>`).join('')}</div>` : ''
