import { $, api, esc, run, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'
import { POPOUT } from '../../shell/ui/dockwin.js'
import { MAX_FILE, attachTargetFor, latestAttachTarget } from './attach.js'
import { openChatHead } from './chathead.js'
import { openNewRun } from './runs.js'

const MEDIA = 'application/x-hub-media'
const CHATS = '.run-panel, .modal, .chathead, form, .ppanel'
const TYPING = 'input, textarea, select, [contenteditable="true"]'
const SKIP = new Set(['node_modules', '.git', '.DS_Store', '.pio', '.dart_tool', 'Pods', '.venv', '__pycache__'])
const CHAT_LIMIT = { files: 300, bytes: 100 * 1024 * 1024 }
const COPY_LIMIT = { files: 2000, bytes: 2 * 1024 ** 3 }
const IDLE_MS = 700
const BLOCKED = { kind: 'blocked' }

let isInternal = false
let hint = null
let timer = null

const nameOf = path => path.split('/').pop()
const enc = encodeURIComponent

function hideHint() {
  clearTimeout(timer)
  hint?.remove()
  hint = null
}

function showHint({ box, glyph, label }) {
  clearTimeout(timer)
  timer = setTimeout(hideHint, IDLE_MS)
  if (!hint) {
    hint = Object.assign(document.createElement('div'), { className: 'drop-hint' })
    document.body.append(hint)
  }
  const { left, top, width, height } = box.getBoundingClientRect()
  Object.assign(hint.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
  if (hint.dataset.label === label) return
  hint.dataset.label = label
  hint.innerHTML = `<span>${icon(glyph)}${esc(label)}</span>`
}

function zoneAt(event) {
  const el = event.target.closest ? event.target : event.target.parentElement
  const types = event.dataTransfer?.types || []
  const isMedia = types.includes(MEDIA)
  const hasFiles = types.includes('Files') || isMedia
  if (!el || !hasFiles && !types.includes('text/uri-list') && !types.includes('text/plain')) return null
  const typing = el.closest(TYPING)
  if (typing && !hasFiles) return null
  const chat = attachTargetFor(el, CHATS) || (POPOUT?.kind === 'run' ? latestAttachTarget() : null)
  if (chat) {
    const head = chat.field.closest('.chathead')
    const box = head ? $(head.classList.contains('open') ? '.ch-panel' : '.ch-fab', head) : chat.field.closest('.run-panel, .modal') || chat.field.closest('form')
    return chat.field.disabled ? BLOCKED : { kind: 'chat', chat, head, box, glyph: 'clip', label: 'Attach' }
  }
  if (isInternal && !isMedia) return null
  if (POPOUT || typing) return BLOCKED
  const node = el.closest('[data-node^="p:"]')
  const panel = el.closest('.ppanel')
  const project = node?.dataset.node.slice(2) || panel?.dataset.project
  if (project) return { kind: 'project', project, box: node || panel, glyph: 'folder', label: nameOf(project) }
  const main = el.closest('#main')
  return main && !panel ? { kind: 'new', box: main, glyph: 'aion', label: 'New chat' } : BLOCKED
}

async function walk(entry, limit, found, at = '') {
  if (SKIP.has(entry.name)) return
  const name = `${at}${entry.name}`
  if (entry.isFile) {
    const file = await new Promise((resolve, reject) => entry.file(resolve, reject))
    found.bytes += file.size
    found.files.push({ path: name, file })
    if (found.files.length > limit.files || found.bytes > limit.bytes) throw new Error(`The folder is too big, up to ${limit.files} files and ${Math.round(limit.bytes / 1024 ** 2)} MB`)
    return
  }
  const reader = entry.createReader()
  while (true) {
    const list = await new Promise((resolve, reject) => reader.readEntries(resolve, reject))
    if (!list.length) return
    for (const child of list) await walk(child, limit, found, `${name}/`)
  }
}

function contentOf(transfer) {
  const media = transfer.getData(MEDIA)
  if (media) return { media: JSON.parse(media), files: [], folders: [], text: '' }
  const [files, folders] = [[], []]
  for (const item of transfer.items) {
    if (item.kind !== 'file') continue
    const entry = item.webkitGetAsEntry?.()
    if (entry?.isDirectory) folders.push(entry)
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  const links = transfer.getData('text/uri-list').split(/\r?\n/).filter(line => line && !line.startsWith('#'))
  return { files, folders, text: files.length || folders.length ? '' : links.join('\n') || transfer.getData('text/plain') }
}

async function mediaInto(chat, { project, paths }) {
  const files = []
  for (const path of paths) {
    const url = `/api/media/raw?project=${enc(project)}&path=${enc(path)}`
    const head = await fetch(url, { method: 'HEAD', headers: { 'x-aion': '1' } })
    if (head.ok && Number(head.headers.get('content-length')) <= MAX_FILE) {
      const blob = await (await fetch(url)).blob()
      files.push(new File([blob], nameOf(path), { type: blob.type }))
    } else chat.write(`\`${project}/${path}\``)
  }
  if (files.length) chat.add(files)
}

async function fill(chat, { files, folders, text, media }) {
  if (!chat) return toast('No chat to attach to', 'bad')
  if (media) return mediaInto(chat, media)
  if (files.length) chat.add(files)
  if (text) chat.write(text)
  for (const entry of folders) {
    const found = { files: [], bytes: 0 }
    await walk(entry, CHAT_LIMIT, found)
    if (!found.files.length) toast(`${entry.name} is empty`, 'bad')
    else chat.addFolder(entry.name, found.files.map(({ path, file }) => ({ path: path.slice(entry.name.length + 1), file })))
  }
}

async function ask(content, project) {
  if (!openChatHead(project)) await openNewRun(project ? { project } : {})
  await fill(latestAttachTarget(), content)
}

async function send(project, dir, name, file) {
  const res = await fetch(`/api/media/upload?project=${enc(project)}&path=${enc(dir)}&name=${enc(name)}`, { method: 'POST', headers: { 'x-aion': '1' }, body: file })
  if (res.status === 403) return 0
  if (!res.ok) throw new Error(`${name}: ${(await res.json().catch(() => ({}))).error || res.statusText}`)
  return 1
}

async function copyFolder(project, entry) {
  const found = { files: [], bytes: 0 }
  await walk(entry, COPY_LIMIT, found)
  const made = new Map()
  const folderFor = async path => {
    if (!path) return ''
    if (!made.has(path)) {
      const cut = path.lastIndexOf('/')
      const parent = await folderFor(cut < 0 ? '' : path.slice(0, cut))
      const { name } = await api('/api/media/op', { method: 'POST', body: { op: 'mkdir', project, path: parent, name: path.slice(cut + 1) } })
      made.set(path, parent ? `${parent}/${name}` : name)
    }
    return made.get(path)
  }
  await folderFor(entry.name)
  let copied = 0
  for (const { path, file } of found.files) copied += await send(project, await folderFor(path.slice(0, path.lastIndexOf('/'))), file.name, file)
  return { copied, skipped: found.files.length - copied }
}

async function copyInto(project, { files, folders, media }) {
  toast(`Copying to ${nameOf(project)}`)
  if (media) {
    await api('/api/media/op', { method: 'POST', body: { op: 'copy', project, dest: '', items: media.paths.map(path => ({ project: media.project, path })) } })
    return { copied: media.paths.length, skipped: 0 }
  }
  let copied = 0
  for (const file of files) copied += await send(project, '', file.name, file)
  let skipped = files.length - copied
  for (const entry of folders) {
    const done = await copyFolder(project, entry)
    copied += done.copied
    skipped += done.skipped
  }
  return { copied, skipped }
}

const guard = work => work.catch(error => toast(error.message, 'bad'))

function drop(event, zone) {
  const content = contentOf(event.dataTransfer)
  if (!content.media && !content.text && !content.files.length && !content.folders.length) return
  if (zone.kind === 'chat') {
    if (zone.head) openChatHead()
    return guard(fill(zone.chat, content))
  }
  if (zone.kind === 'new') return guard(ask(content))
  if (content.text) return guard(ask(content, zone.project))
  openPopMenu(event, [
    { icon: 'aion', label: 'Ask AION', run: () => guard(ask(content, zone.project)) },
    { icon: 'copy', label: 'Copy here', run: () => run(copyInto(zone.project, content).then(({ copied, skipped }) => toast(`Copied ${copied}${skipped ? `, ${skipped} protected left out` : ''}`, skipped ? 'bad' : 'ok'))).catch(() => {}) }
  ])
}

addEventListener('dragstart', () => (isInternal = true), true)
addEventListener('dragend', () => {
  isInternal = false
  hideHint()
}, true)

addEventListener('dragover', event => {
  if (event.defaultPrevented) return hideHint()
  const zone = zoneAt(event)
  if (!zone) return hideHint()
  event.preventDefault()
  event.dataTransfer.dropEffect = zone.kind === 'blocked' ? 'none' : 'copy'
  if (zone.kind === 'blocked') return hideHint()
  showHint(zone)
})

addEventListener('drop', event => {
  hideHint()
  if (event.defaultPrevented) return
  const zone = zoneAt(event)
  isInternal = false
  if (!zone) return
  event.preventDefault()
  if (zone.kind !== 'blocked') drop(event, zone)
})
