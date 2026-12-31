import { icon } from '../../shell/ui/icons.js'
import { esc, api, toast } from '../../shell/ui/core.js'
import { micButton } from '../../dictation/ui/index.js'

export const MAX_FILE = 20 * 1024 * 1024
const MAX_ITEMS = 10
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
export const attachTargetFor = (el, within = '.run-panel, .modal, form') => {
  const box = el.closest(within)
  return box ? liveTargets().find(target => box.contains(target.field)) || null : null
}

const readBase64 = file => new Promise((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result).split(',')[1] || '')
  r.onerror = () => reject(new Error('Could not read file'))
  r.readAsDataURL(file)
})

export const attachButton = () => `<button type="button" class="btn sm icon attach-btn" title="Attach files or paste an image">${icon('clip')}</button><button type="button" class="btn sm icon sketch-btn" data-act="sketchOpen" title="Sketch" aria-label="Sketch">${icon('brush')}</button>${micButton()}`
export const attachList = () => '<div class="attach-list" hidden></div>'

export function bindAttach({ button, list, field, items = [] }) {
  const input = Object.assign(document.createElement('input'), { type: 'file', multiple: true })

  const render = () => {
    list.hidden = !items.length
    list.innerHTML = items.map(i => `<span class="att ${i.busy ? 'busy' : ''}" data-att="${i.id}" ${i.path && !i.folder ? `data-act="open" data-window data-path="${esc(i.path)}" data-title="${esc(i.name)}"` : ''} title="${esc(i.name)}">
      ${i.url ? `<img src="${i.url}" alt="">` : icon(i.folder ? 'folder' : 'file')}<span class="ellipsis">${esc(i.name)}</span>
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

  const hasRoom = count => {
    if (items.length + count <= MAX_ITEMS) return true
    toast(`Up to ${MAX_ITEMS} files, drop a folder for more`, 'bad')
    return false
  }

  function add(files) {
    if (!hasRoom(files.length)) return
    for (const file of files) {
      if (file.size > MAX_FILE) {
        toast(`${file.name} is over 20 MB`, 'bad')
        continue
      }
      const ext = (file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg')
      const item = { id: ++seq, name: file.name || `pasted.${ext}`, url: null, busy: true }
      items.push(item)
      upload(item, file)
    }
    render()
  }

  async function addFolder(name, files) {
    if (!hasRoom(1)) return
    const item = { id: ++seq, name, folder: true, busy: true }
    items.push(item)
    render()
    let skipped = 0
    try {
      const { path } = await api('/api/attachments/folder', { method: 'POST', body: { name } })
      for (const { path: at, file } of files) {
        const res = await fetch(`/api/attachments/file?folder=${encodeURIComponent(path.split('/').pop())}&path=${encodeURIComponent(at)}`, { method: 'POST', headers: { 'x-aion': '1' }, body: file })
        if (!res.ok) skipped++
      }
      if (skipped === files.length) throw new Error(`${name}: no file could be attached`)
      if (skipped) toast(`${name}: ${skipped} protected or large files left out`, 'bad')
      item.path = path
    } catch (error) {
      toast(error.message, 'bad')
      const at = items.indexOf(item)
      if (at >= 0) items.splice(at, 1)
    }
    item.busy = false
    render()
  }

  function write(text) {
    field.value = `${field.value.trimEnd()}${field.value.trim() ? '\n' : ''}${text}`
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.focus()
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
    if (field.ownerDocument !== document && e.dataTransfer?.types.includes('Files')) e.preventDefault()
  })
  field.addEventListener('drop', e => {
    const files = [...(e.dataTransfer?.files || [])]
    if (field.ownerDocument === document || !files.length) return
    e.preventDefault()
    add(files)
  })
  list.addEventListener('click', e => {
    const id = Number(e.target.closest('[data-rm]')?.dataset.rm)
    if (!id) return
    e.stopPropagation()
    const i = items.findIndex(x => x.id === id)
    if (i < 0) return
    items.splice(i, 1)
    render()
  })
  render()
  const target = { field, add, addFolder, write, isLive: () => field.isConnected }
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
  ? `<a href="/api/attachments/raw?path=${encodeURIComponent(f.path)}" target="_blank" rel="noopener" class="att-img" data-act="open" data-window data-path="${esc(f.path)}" data-title="${esc(f.name)}" title="${esc(f.name)}"><img src="/api/attachments/raw?path=${encodeURIComponent(f.path)}" alt="${esc(f.name)}" loading="lazy"></a>`
  : `<button type="button" class="att" data-act="open" data-window data-path="${esc(f.path)}" data-title="${esc(f.name)}" title="${esc(f.name)}">${icon('file')}<span class="ellipsis">${esc(f.name)}</span></button>`).join('')}</div>` : ''
