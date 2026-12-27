import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, bytes, ago, toast, run, modal, closeLayer, confirmBox, empty, loading } from '../../shell/ui/core.js'
import { pages, on, state } from '../../shell/ui/shared.js'
import { copyFiles, pasteFiles, pasteCount, isCut, onClip } from './fileclip.js'
import { isDrawable, openSketch, openSketchFile } from '../../painter/ui/sketch.js'
import { isNote, newNoteFile, openNoteFile } from '../../notepad/ui/notepad.js'
import '../../git/ui/clone.js'

const enc = encodeURIComponent
const FILTERS = [['all', 'grid', 'All'], ['image', 'image', 'Photos'], ['video', 'film', 'Videos'], ['audio', 'music', 'Audio'], ['doc', 'file', 'Docs']]
const SORTS = [['name', 'Name'], ['mtime', 'Date'], ['size', 'Size'], ['kind', 'Type']]
const SIZES = [['s', 96], ['m', 150], ['l', 230]]
const KIND_ICON = { image: 'image', video: 'play', audio: 'volume', pdf: 'file', text: 'file', file: 'file' }
const prefs = () => (state.ui.media ||= { filter: 'all', sort: 'name', size: 'm', desc: false })
const M = { project: null, path: '', items: [], sel: new Set(), anchor: null, host: null, full: false, preview: null, uploads: [] }

export const rawUrl = (project, rel, dl) => `/api/media/raw?project=${enc(project)}&path=${enc(rel)}${dl ? '&dl=1' : ''}`
const thumbUrl = (project, rel, v, w) => `/api/media/thumb?project=${enc(project)}&path=${enc(rel)}&w=${w}&v=${Math.round(v || 0)}`
const tileW = () => (SIZES.find(s => s[0] === prefs().size)[1] * (devicePixelRatio || 1) > 260 ? 480 : 240)
const img = src => `<img decoding="async" data-src="${src}" alt="">`
let seer = null

function watchThumbs(root) {
  seer?.disconnect()
  seer = new IntersectionObserver(entries => {
    for (const { target: el, isIntersecting } of entries) {
      if (isIntersecting) {
        if (!el.getAttribute('src')) el.src = el.dataset.src
      } else if (!el.classList.contains('ok') && el.getAttribute('src')) el.removeAttribute('src')
    }
  }, { root, rootMargin: '400px 0px' })
  root.querySelectorAll('img[data-src]').forEach(el => seer.observe(el))
}
const join = (a, b) => (a ? `${a}/${b}` : b)
const pathOf = item => join(M.path, item.name)

function visible() {
  const p = prefs()
  const keep = i => i.dir || p.filter === 'all' || (p.filter === 'doc' ? ['pdf', 'text', 'file'].includes(i.kind) : i.kind === p.filter)
  const cmp = {
    name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
    mtime: (a, b) => a.mtime - b.mtime,
    size: (a, b) => (a.size || 0) - (b.size || 0),
    kind: (a, b) => (a.kind || '').localeCompare(b.kind || '') || a.name.localeCompare(b.name)
  }[p.sort]
  return M.items.filter(keep).sort((a, b) => (b.dir - a.dir) || (p.desc ? -cmp(a, b) : cmp(a, b)))
}

export const holdsMedia = host => M.host === host

export async function mountMedia(host, { project, path = '', full = false }) {
  if (M.project !== project) {
    M.sel.clear()
    M.preview = null
  }
  Object.assign(M, { project, host, full })
  if (path !== M.path) M.sel.clear()
  M.path = path
  host.innerHTML = `<div class="md-wrap ${full ? 'full' : ''}" tabindex="-1"><div class="md-bar" id="mdbar"></div><div class="md-selbar" id="mdsel"></div><div class="md-grid-wrap" id="mdgridwrap"><div class="md-grid" id="mdgrid">${loading()}</div></div><div class="md-tray" id="mdtray"></div><div class="md-drop" id="mddrop">${icon('upload')}<b>Drop to upload</b></div><div class="md-pv" id="mdpv" hidden></div></div>`
  bindHost(host.firstChild)
  await load()
}

async function load() {
  const out = await api(`/api/media/list?project=${enc(M.project)}&path=${enc(M.path)}`).catch(e => ({ error: e.message }))
  if (!M.host?.isConnected) return
  if (out.error) {
    $('#mdgrid', M.host).innerHTML = empty('alert', out.error)
    return
  }
  M.items = out.items
  M.root = out.root
  for (const s of [...M.sel]) if (!M.items.some(i => pathOf(i) === s)) M.sel.delete(s)
  paint()
}

function crumbs() {
  const parts = M.path ? M.path.split('/') : []
  const name = M.project.split('/').pop()
  return [`<button class="md-crumb" data-act="mdGo" data-path="" data-droppath="">${icon('folder')}${esc(name)}</button>`, ...parts.map((p, i) => `<span class="muted">/</span><button class="md-crumb" data-act="mdGo" data-path="${esc(parts.slice(0, i + 1).join('/'))}" data-droppath="${esc(parts.slice(0, i + 1).join('/'))}">${esc(p)}</button>`)].join('')
}

function paint() {
  const p = prefs()
  const list = visible()
  const counts = M.items.reduce((c, i) => (c[i.dir ? 'dir' : i.kind] = (c[i.dir ? 'dir' : i.kind] || 0) + 1, c), {})
  $('#mdbar', M.host).innerHTML = `
    <div class="md-crumbs">${crumbs()}<button class="pp-copy md-crumbact" data-act="mdReload" data-tip="Refresh" aria-label="Refresh">${icon('refresh')}</button><span class="sp"></span><button class="pp-copy" data-act="mdMkfile" data-tip="New file" aria-label="New file">${icon('filePlus')}</button><button class="pp-copy" data-act="mdMkdir" data-tip="New folder" aria-label="New folder">${icon('folderPlus')}</button></div>
    <div class="md-tools">
      <div class="tabs md-filters">${FILTERS.map(([id, ic, label]) => `<button class="tab ${p.filter === id ? 'on' : ''}" data-act="mdFilter" data-f="${id}" title="${label}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>
      <span class="sp"></span>
      <select id="mdsort" title="Sort">${SORTS.map(([id, label]) => `<option value="${id}" ${p.sort === id ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <button class="btn sm icon" data-act="mdDesc" title="${p.desc ? 'Descending' : 'Ascending'}">${p.desc ? '↓' : '↑'}</button>
      <div class="tabs">${SIZES.map(([id]) => `<button class="tab ${p.size === id ? 'on' : ''}" data-act="mdSize" data-s="${id}" title="Tile size">${id.toUpperCase()}</button>`).join('')}</div>
      <button class="btn sm icon" data-act="mdUpload" title="Upload">${icon('upload')}</button>
    </div>`
  $('#mdsort', M.host).addEventListener('change', e => {
    p.sort = e.target.value
    paint()
  })
  const size = SIZES.find(s => s[0] === p.size)[1]
  const grid = $('#mdgrid', M.host)
  grid.style.setProperty('--tile', `${size}px`)
  grid.innerHTML = list.length ? list.map(tile).join('') : empty('folder', M.items.length ? 'Nothing for this filter' : 'Empty, drop files here')
  watchThumbs($('#mdgridwrap', M.host))
  grid.dataset.summary = `${counts.dir || 0} folders · ${M.items.length - (counts.dir || 0)} files`
  paintSel()
}

function tile(i) {
  const rel = pathOf(i)
  const on = M.sel.has(rel) ? 'on' : ''
  const cut = isCut(M.project, rel) ? 'cut' : ''
  const attrs = `class="md-tile ${on} ${cut} ${i.dir ? 'dir' : i.kind}" data-rel="${esc(rel)}" draggable="true" title="${esc(i.name)}"${i.dir ? ` data-droppath="${esc(rel)}"` : ''}`
  let thumb
  const w = tileW()
  if (i.dir) thumb = i.cover ? `${img(thumbUrl(M.project, i.cover, i.mtime, w))}<span class="md-dirbadge">${icon('folder')}${i.count}</span>` : `<span class="md-ic">${icon('folder')}</span><span class="md-dirbadge">${i.count}</span>`
  else if (i.kind === 'image' && (i.thumb || !i.raw)) thumb = `${img(i.thumb ? thumbUrl(M.project, rel, i.mtime, w) : rawUrl(M.project, rel))}${i.raw ? `<span class="md-rawbadge">${esc(i.name.split('.').pop())}</span>` : ''}`
  else if (i.kind === 'video') thumb = `${i.thumb ? img(thumbUrl(M.project, rel, i.mtime, w)) : `<video preload="none" muted src="${rawUrl(M.project, rel)}#t=0.5"></video>`}<span class="md-play">${icon('play')}</span>`
  else thumb = `<span class="md-ic">${icon(KIND_ICON[i.kind])}</span><span class="md-ext">${esc((i.name.split('.').pop() || '').slice(0, 5))}</span>`
  return `<div ${attrs}><div class="md-thumb">${thumb}</div><div class="md-name ellipsis">${esc(i.name)}</div><div class="md-meta">${i.dir ? `${i.count} item${i.count === 1 ? '' : 's'}` : bytes(i.size)}</div><span class="md-check">${icon('check')}</span></div>`
}

function paintSel() {
  const bar = $('#mdsel', M.host)
  if (!bar) return
  const n = M.sel.size
  const paste = pasteCount() ? `<button class="btn sm icon" data-act="mdPaste" data-tip="Paste ${pasteCount()} · Cmd+V" aria-label="Paste">${icon('paste')}</button>` : ''
  const one = n === 1 && M.items.find(i => pathOf(i) === [...M.sel][0])
  bar.innerHTML = n ? `<button class="btn sm icon" data-act="mdClip" data-mode="copy" data-tip="Copy · Cmd+C" aria-label="Copy">${icon('copy')}</button>
      <button class="btn sm icon" data-act="mdClip" data-mode="cut" data-tip="Cut · Cmd+X" aria-label="Cut">${icon('scissors')}</button>
      ${paste}
      ${one ? `<button class="btn sm icon" data-act="mdRename" data-tip="Rename · F2" aria-label="Rename">${icon('pencil')}</button>` : ''}
      ${one && !one.dir ? `<a class="btn sm icon" href="${rawUrl(M.project, [...M.sel][0], true)}" data-tip="Download" aria-label="Download">${icon('download')}</a>` : ''}
      <button class="btn sm icon danger" data-act="mdDelete" data-tip="Delete · Del" aria-label="Delete">${icon('trash')}</button>
      <span class="chip on">${n} selected</span>
      <span class="sp"></span><button class="btn sm icon" data-act="mdNone" data-tip="Clear selection · Esc" aria-label="Clear selection">${icon('x')}</button>`
    : `<span class="small muted">${esc($('#mdgrid', M.host)?.dataset.summary || '')}</span><span class="sp"></span>${paste}`
  $$('.md-tile', M.host).forEach(t => t.classList.toggle('on', M.sel.has(t.dataset.rel)))
}

function select(rel, e) {
  const list = visible().map(pathOf)
  if (e.shiftKey && M.anchor) {
    const [a, b] = [list.indexOf(M.anchor), list.indexOf(rel)].sort((x, y) => x - y)
    if (!(e.metaKey || e.ctrlKey)) M.sel.clear()
    list.slice(a, b + 1).forEach(r => M.sel.add(r))
  } else if (e.metaKey || e.ctrlKey) {
    if (M.sel.has(rel)) M.sel.delete(rel)
    else M.sel.add(rel)
    M.anchor = rel
  } else {
    M.sel.clear()
    M.sel.add(rel)
    M.anchor = rel
  }
  paintSel()
}

function open(rel) {
  const item = M.items.find(i => pathOf(i) === rel)
  if (!item) return
  if (item.dir) return go(rel)
  preview(rel)
}

function go(rel) {
  if (M.full) {
    location.hash = `#/media/${enc(M.project)}${rel ? `/${enc(rel)}` : ''}`
    return
  }
  M.path = rel
  state.ui.mediaPath = { ...state.ui.mediaPath, [M.project]: rel }
  M.sel.clear()
  $('#mdgrid', M.host).innerHTML = loading()
  load()
}

const menuItem = (ic, label, act, attrs = '', cls = '') => `<button class="ctx-item ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`
const MENU_SEP = '<div class="ctx-sep"></div>'

function closeMenu() {
  $('#mdmenu')?.remove()
}

function tileMenu(rel) {
  const n = M.sel.size
  const item = n === 1 && M.items.find(i => pathOf(i) === rel)
  return [
    item ? menuItem(item.dir ? 'folder' : 'eye', 'Open', 'mdOpen', `data-rel="${esc(rel)}"`) : '',
    item && !item.dir && isDrawable(rel) ? menuItem('brush', 'Edit in Sketch', 'mdSketch', `data-rel="${esc(rel)}"`) : '',
    item && !item.dir && isNote(rel) ? menuItem('notebook', 'Open in Notepad', 'mdNote', `data-rel="${esc(rel)}"`) : '',
    item && !item.dir ? `<a class="ctx-item" href="${rawUrl(M.project, rel, true)}">${icon('download')}<span>Download</span></a>` : '',
    item ? MENU_SEP : '',
    menuItem('copy', n > 1 ? `Copy ${n}` : 'Copy', 'mdClip', 'data-mode="copy"'),
    menuItem('scissors', n > 1 ? `Cut ${n}` : 'Cut', 'mdClip', 'data-mode="cut"'),
    pasteCount() && item?.dir ? menuItem('paste', `Paste into ${esc(item.name)}`, 'mdPasteInto', `data-rel="${esc(rel)}"`) : '',
    item ? menuItem('pencil', 'Rename', 'mdRename') : '',
    MENU_SEP,
    menuItem('trash', n > 1 ? `Delete ${n}` : 'Delete', 'mdDelete', '', 'danger')
  ].join('')
}

const areaMenu = () => [
  menuItem('filePlus', 'New file', 'mdMkfile'),
  menuItem('folderPlus', 'New folder', 'mdMkdir'),
  menuItem('brush', 'New sketch', 'mdSketch'),
  menuItem('notebook', 'New note', 'mdNote'),
  menuItem('download', 'Clone here', 'gitClone', `data-parent="${esc(join(M.project, M.path))}"`),
  menuItem('upload', 'Upload', 'mdUpload'),
  pasteCount() ? menuItem('paste', `Paste ${pasteCount()}`, 'mdPaste') : '',
  MENU_SEP,
  menuItem('checkbox', 'Select all', 'mdAll'),
  menuItem('refresh', 'Refresh', 'mdReload')
].join('')

function openMenu(e) {
  const t = e.target.closest('.md-tile')
  if (t && !M.sel.has(t.dataset.rel)) {
    M.sel.clear()
    M.sel.add(t.dataset.rel)
    M.anchor = t.dataset.rel
    paintSel()
  }
  closeMenu()
  const m = Object.assign(document.createElement('div'), { id: 'mdmenu', className: 'ctx-menu', innerHTML: t ? tileMenu(t.dataset.rel) : areaMenu() })
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.min(e.clientX, innerWidth - r.width - 6)}px`
  m.style.top = `${Math.min(e.clientY, innerHeight - r.height - 6)}px`
  m.addEventListener('click', () => setTimeout(closeMenu))
}

addEventListener('pointerdown', e => !e.target.closest('#mdmenu') && closeMenu(), true)
addEventListener('keydown', e => e.key === 'Escape' && closeMenu())
addEventListener('blur', closeMenu)
addEventListener('wheel', closeMenu, { passive: true })
addEventListener('hashchange', closeMenu)

function bindMarquee(grid) {
  let drag = null
  const point = e => {
    const r = grid.getBoundingClientRect()
    return { x: e.clientX - r.left + grid.scrollLeft, y: e.clientY - r.top + grid.scrollTop }
  }
  const update = () => {
    const { start, last, box, base, tiles } = drag
    const end = point(last)
    const [x1, x2] = [Math.min(start.x, end.x), Math.max(start.x, end.x)]
    const [y1, y2] = [Math.min(start.y, end.y), Math.max(start.y, end.y)]
    Object.assign(box.style, { left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` })
    M.sel = new Set(base)
    for (const t of tiles) {
      if (t.l < x2 && t.r > x1 && t.tp < y2 && t.b > y1) M.sel.add(t.rel)
    }
    paintSel()
  }
  const edge = () => {
    if (!drag) return
    const g = grid.getBoundingClientRect()
    const y = drag.last.clientY
    const dy = y < g.top + 30 ? -12 : y > g.bottom - 30 ? 12 : 0
    if (dy) {
      grid.scrollTop += dy
      update()
    }
    drag.raf = requestAnimationFrame(edge)
  }
  grid.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.md-tile, button, a, input, video')) return
    drag = { start: point(e), last: e, base: e.metaKey || e.ctrlKey || e.shiftKey ? [...M.sel] : [], box: null, tiles: null, id: e.pointerId }
  })
  grid.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return
    drag.last = e
    if (!drag.box) {
      const p = point(e)
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 5) return
      grid.setPointerCapture(e.pointerId)
      const g = grid.getBoundingClientRect()
      drag.tiles = $$('.md-tile', grid).map(t => {
        const r = t.getBoundingClientRect()
        const l = r.left - g.left + grid.scrollLeft
        const tp = r.top - g.top + grid.scrollTop
        return { rel: t.dataset.rel, l, r: l + r.width, tp, b: tp + r.height }
      })
      drag.box = Object.assign(document.createElement('div'), { className: 'md-marquee' })
      grid.append(drag.box)
      drag.raf = requestAnimationFrame(edge)
    }
    e.preventDefault()
    update()
  })
  const end = e => {
    if (!drag || e.pointerId !== drag.id) return
    if (drag.box) {
      drag.box.remove()
      cancelAnimationFrame(drag.raf)
      grid.dataset.boxed = '1'
    }
    drag = null
  }
  grid.addEventListener('pointerup', end)
  grid.addEventListener('pointercancel', end)
}

function bindHost(wrap) {
  const grid = $('#mdgridwrap', wrap)
  grid.addEventListener('load', e => e.target.tagName === 'IMG' && e.target.classList.add('ok'), true)
  grid.addEventListener('error', e => {
    const el = e.target
    if (el.tagName !== 'IMG' || el.dataset.failed) return
    el.dataset.failed = '1'
    const t = el.closest('.md-tile')
    el.replaceWith(Object.assign(document.createElement('span'), { className: 'md-ic', innerHTML: icon(t?.classList.contains('dir') ? 'folder' : t?.classList.contains('video') ? 'play' : 'image') }))
  }, true)
  bindMarquee(grid)
  grid.addEventListener('contextmenu', e => {
    e.preventDefault()
    openMenu(e)
  })
  grid.addEventListener('click', e => {
    if (grid.dataset.boxed) {
      delete grid.dataset.boxed
      return
    }
    const t = e.target.closest('.md-tile')
    if (!t) {
      if (!e.metaKey && !e.shiftKey) {
        M.sel.clear()
        paintSel()
      }
      return
    }
    select(t.dataset.rel, e)
  })
  grid.addEventListener('dblclick', e => {
    const t = e.target.closest('.md-tile')
    if (t) open(t.dataset.rel)
  })
  wrap.addEventListener('dragstart', e => {
    const t = e.target.closest('.md-tile')
    if (!t) return
    if (!M.sel.has(t.dataset.rel)) {
      M.sel.clear()
      M.sel.add(t.dataset.rel)
      paintSel()
    }
    const paths = [...M.sel]
    e.dataTransfer.setData('application/x-hub-media', JSON.stringify({ project: M.project, paths }))
    e.dataTransfer.effectAllowed = 'copyMove'
    const item = M.items.find(i => pathOf(i) === paths[0])
    if (paths.length === 1 && item && !item.dir) e.dataTransfer.setData('DownloadURL', `application/octet-stream:${item.name}:${location.origin}${rawUrl(M.project, paths[0], true)}`)
  })
  let depth = 0
  const internal = e => e.dataTransfer.types.includes('application/x-hub-media')
  const files = e => e.dataTransfer.types.includes('Files')
  wrap.addEventListener('dragenter', e => {
    if (!internal(e) && !files(e)) return
    depth++
    if (files(e) && !internal(e)) wrap.classList.add('dropping')
  })
  wrap.addEventListener('dragleave', () => {
    if (--depth <= 0) {
      depth = 0
      wrap.classList.remove('dropping')
    }
  })
  wrap.addEventListener('dragover', e => {
    if (!internal(e) && !files(e)) return
    e.preventDefault()
    const target = e.target.closest('[data-droppath]')
    $$('.drop-on', wrap).forEach(x => x !== target && x.classList.remove('drop-on'))
    target?.classList.add('drop-on')
    e.dataTransfer.dropEffect = internal(e) ? (e.altKey ? 'copy' : 'move') : 'copy'
  })
  wrap.addEventListener('drop', async e => {
    e.preventDefault()
    depth = 0
    wrap.classList.remove('dropping')
    $$('.drop-on', wrap).forEach(x => x.classList.remove('drop-on'))
    const target = e.target.closest('[data-droppath]')
    const dest = target ? target.dataset.droppath : M.path
    const raw = e.dataTransfer.getData('application/x-hub-media')
    if (raw) {
      const data = JSON.parse(raw)
      if (data.paths.includes(dest)) return
      return transfer(e.altKey ? 'copy' : 'move', data.project, data.paths, dest)
    }
    if (e.dataTransfer.files.length) upload([...e.dataTransfer.files], dest)
  })
}

async function transfer(op, project, paths, dest) {
  const out = await run(api('/api/media/op', { method: 'POST', body: { op, project: M.project, dest, items: paths.map(p => ({ project, path: p })) } }), op === 'copy' ? `Copied ${paths.length}` : `Moved ${paths.length}`).catch(() => null)
  if (out) {
    M.sel.clear()
    load()
  }
  return out
}

async function upload(files, dest = M.path) {
  const project = M.project
  const jobs = files.map(f => ({ name: f.name || 'pasted.png', file: f, pct: 0, state: 'up' }))
  M.uploads.push(...jobs)
  paintTray()
  for (const job of jobs) {
    await new Promise(done => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `/api/media/upload?project=${enc(project)}&path=${enc(dest)}&name=${enc(job.name)}`)
      xhr.setRequestHeader('x-aion', '1')
      xhr.upload.onprogress = e => {
        job.pct = e.lengthComputable ? e.loaded / e.total : 0
        paintTray()
      }
      xhr.onload = () => {
        job.state = xhr.status === 200 ? 'done' : 'fail'
        if (job.state === 'fail') toast(`${job.name}: ${JSON.parse(xhr.responseText || '{}').error || xhr.statusText}`, 'bad')
        done()
      }
      xhr.onerror = () => {
        job.state = 'fail'
        done()
      }
      xhr.send(job.file)
    })
    paintTray()
  }
  const ok = jobs.filter(j => j.state === 'done').length
  if (ok) toast(`Uploaded ${ok}`)
  setTimeout(() => {
    M.uploads = M.uploads.filter(j => !jobs.includes(j))
    paintTray()
  }, 2500)
  if (M.project === project) load()
}

function paintTray() {
  const tray = M.host && $('#mdtray', M.host)
  if (!tray) return
  tray.innerHTML = M.uploads.map(j => `<div class="md-up ${j.state}">${icon(j.state === 'done' ? 'check' : j.state === 'fail' ? 'alert' : 'upload')}<span class="ellipsis">${esc(j.name)}</span><i style="width:${Math.round(j.pct * 100)}%"></i></div>`).join('')
}

const setClip = mode => copyFiles(mode, M.project, [...M.sel])

async function paste(dest = M.path) {
  if (!await pasteFiles(M.project, typeof dest === 'string' ? dest : M.path)) return
  M.sel.clear()
  load()
}

onClip(() => active() && paint())

async function remove() {
  const paths = [...M.sel]
  if (!paths.length) return
  const ok = await confirmBox(`Delete ${paths.length} item${paths.length > 1 ? 's' : ''}?`, 'They go to the trash. Restore in Backups.', 'Move to trash')
  if (!ok) return
  const out = await run(api('/api/media/op', { method: 'POST', body: { op: 'delete', items: paths.map(path => ({ project: M.project, path })) } }), 'Moved to trash').catch(() => null)
  if (!out) return
  if (M.preview && paths.includes(M.preview)) closePreview()
  M.sel.clear()
  load()
}

function rename() {
  const rel = [...M.sel][0]
  if (!rel) return
  const name = rel.split('/').pop()
  const m = modal('Rename', `<input class="input" id="mdname" value="${esc(name)}" autocomplete="off" data-nodraft>`, `<button class="btn primary" id="mdok">${icon('check')}Rename</button>`)
  const input = $('#mdname', m)
  const dot = name.lastIndexOf('.')
  input.focus()
  input.setSelectionRange(0, dot > 0 ? dot : name.length)
  const go2 = async () => {
    const out = await run(api('/api/media/op', { method: 'POST', body: { op: 'rename', project: M.project, path: rel, name: input.value.trim() } }), 'Renamed').catch(() => null)
    if (!out) return
    closeLayer()
    M.sel.clear()
    M.sel.add(join(M.path, out.name))
    load()
  }
  $('#mdok', m).onclick = go2
  input.addEventListener('keydown', e => e.key === 'Enter' && go2())
}

function create(op) {
  const dir = op === 'mkdir'
  const m = modal(dir ? 'New folder' : 'New file', `<input class="input" id="mdname" value="${dir ? 'New folder' : 'New file.txt'}" autocomplete="off" data-nodraft>`, `<button class="btn primary" id="mdok">${icon(dir ? 'folderPlus' : 'filePlus')}Create</button>`)
  const input = $('#mdname', m)
  input.focus()
  input.setSelectionRange(0, dir ? input.value.length : input.value.lastIndexOf('.'))
  const submit = async () => {
    const out = await run(api('/api/media/op', { method: 'POST', body: { op, project: M.project, path: M.path, name: input.value.trim() } }), dir ? 'Folder created' : 'File created').catch(() => null)
    if (!out) return
    closeLayer()
    load()
  }
  $('#mdok', m).onclick = submit
  input.addEventListener('keydown', e => e.key === 'Enter' && submit())
}

function preview(rel) {
  M.preview = rel
  const pv = $('#mdpv', M.host)
  const files = visible().filter(i => !i.dir).map(pathOf)
  const idx = files.indexOf(rel)
  const item = M.items.find(i => pathOf(i) === rel)
  const url = rawUrl(M.project, rel)
  const body = {
    image: () => item.thumb ? `<div class="md-stage"><img class="md-pvimg" src="${thumbUrl(M.project, rel, item.mtime, 1600)}" alt="" draggable="false" ${item.raw ? '' : `data-full="${url}"`}></div>` : item.raw ? `<div class="md-pvaudio">${icon('eye')}<b>${esc(item.name)}</b><span class="muted small">RAW photo, no preview here</span></div>` : `<div class="md-stage"><img class="md-pvimg" src="${url}" alt="" draggable="false"></div>`,
    video: () => `<video src="${url}" controls autoplay playsinline></video>`,
    audio: () => `<div class="md-pvaudio">${icon('volume')}<b>${esc(item.name)}</b><audio src="${url}" controls autoplay></audio></div>`,
    pdf: () => `<iframe src="${url}" title="${esc(item.name)}"></iframe>`,
    text: () => `<pre class="md-pvtext" id="mdpvtext">Loading…</pre>`,
    file: () => `<div class="md-pvaudio">${icon('file')}<b>${esc(item.name)}</b><span class="muted small">No preview</span></div>`
  }[item.kind]()
  pv.hidden = false
  pv.innerHTML = `<div class="md-pvbar">
      <button class="btn sm icon" data-act="mdPv" data-step="-1" ${idx > 0 ? '' : 'disabled'} title="Previous (Left)">${icon('left')}</button>
      <button class="btn sm icon" data-act="mdPv" data-step="1" ${idx < files.length - 1 ? '' : 'disabled'} title="Next (Right)">${icon('right')}</button>
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(item.name)}</b><span class="small muted">${idx + 1} / ${files.length} · ${bytes(item.size)} · ${ago(item.mtime)}<span id="mddims"></span></span></div>
      ${body.includes('md-stage') ? `<div class="md-zoom"><button class="btn sm icon" data-act="mdZoom" data-z="out" title="Zoom out (-)">−</button><button class="btn sm" data-act="mdZoom" data-z="fit" id="mdzl" title="Fit (0)">Fit</button><button class="btn sm icon" data-act="mdZoom" data-z="in" title="Zoom in (+)">+</button></div>` : ''}
      <a class="btn sm icon" href="${url}" target="_blank" rel="noopener" title="Open in new tab">${icon('globe')}</a>
      <a class="btn sm icon" href="${rawUrl(M.project, rel, true)}" title="Download">${icon('download')}</a>
      <button class="btn sm icon danger" data-act="mdPvDelete" title="Delete">${icon('trash')}</button>
      <button class="btn sm icon" data-act="mdPvClose" title="Close (Esc)">${icon('x')}</button>
    </div><div class="md-pvbody">${body}</div>`
  const pic = $('.md-pvimg', pv)
  M.view?.stop()
  M.view = pic ? viewer($('.md-stage', pv), pic, $('#mdzl', pv)) : null
  if (pic) pic.addEventListener('load', () => {
    if (!pic.dataset.full && !item.raw) $('#mddims', pv).textContent = ` · ${pic.naturalWidth}×${pic.naturalHeight}`
  })
  for (const n of [files[idx + 1], files[idx - 1]]) {
    const near = n && M.items.find(i => pathOf(i) === n)
    if (near?.kind === 'image' && near.thumb) new Image().src = thumbUrl(M.project, n, near.mtime, 1600)
  }
  if (item.kind === 'text') fetch(url).then(r => r.text()).then(t => {
    const el = $('#mdpvtext', pv)
    if (el) el.textContent = t.slice(0, 200000)
  })
  M.sel.clear()
  M.sel.add(rel)
  paintSel()
}

function viewer(stage, pic, label) {
  const v = { s: 1, x: 0, y: 0, fit: 1, fitted: true }
  const apply = () => {
    pic.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`
    stage.classList.toggle('zoomed', !v.fitted)
    if (label) label.textContent = v.fitted ? 'Fit' : `${Math.round((v.s / v.fit) * 100)}%`
  }
  const fit = () => {
    const w = pic.naturalWidth
    const h = pic.naturalHeight
    if (!w || !stage.clientWidth) return
    v.fit = Math.min(stage.clientWidth / w, stage.clientHeight / h, 1)
    v.s = v.fit
    v.x = (stage.clientWidth - w * v.s) / 2
    v.y = (stage.clientHeight - h * v.s) / 2
    v.fitted = true
    apply()
  }
  const upgrade = () => {
    const src = pic.dataset.full
    if (!src) return
    delete pic.dataset.full
    const big = new Image()
    big.onload = () => {
      const ratio = pic.naturalWidth / big.naturalWidth
      pic.src = src
      v.s *= ratio
      v.fit *= ratio
      apply()
    }
    big.src = src
  }
  const zoomAt = (s, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) => {
    s = Math.min(Math.max(s, v.fit), v.fit * 20, 8)
    if (s <= v.fit * 1.001) return fit()
    v.x = cx - ((cx - v.x) * s) / v.s
    v.y = cy - ((cy - v.y) * s) / v.s
    v.s = s
    v.fitted = false
    upgrade()
    apply()
  }
  const point = e => {
    const r = stage.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  pic.addEventListener('load', () => v.fitted && fit())
  if (pic.complete) requestAnimationFrame(fit)
  const ro = new ResizeObserver(() => v.fitted && fit())
  ro.observe(stage)
  stage.addEventListener('wheel', e => {
    e.preventDefault()
    if (!e.deltaY) return
    zoomAt(v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), ...point(e))
  }, { passive: false })
  stage.addEventListener('dblclick', e => (v.fitted ? zoomAt(v.fit * 3, ...point(e)) : fit()))
  stage.addEventListener('pointerdown', e => {
    if (v.fitted || e.button) return
    const start = [e.clientX - v.x, e.clientY - v.y]
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const move = m => {
      v.x = m.clientX - start[0]
      v.y = m.clientY - start[1]
      apply()
    }
    const up = () => {
      stage.classList.remove('panning')
      stage.removeEventListener('pointermove', move)
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', up, { once: true })
    stage.addEventListener('pointercancel', up, { once: true })
  })
  return {
    in: () => zoomAt(v.s * 1.5),
    out: () => zoomAt(v.s / 1.5),
    fit,
    stop: () => ro.disconnect()
  }
}

function closePreview() {
  const pv = M.host && $('#mdpv', M.host)
  if (pv) {
    pv.hidden = true
    pv.innerHTML = ''
  }
  M.preview = null
  M.view?.stop()
  M.view = null
}

function step(n) {
  const files = visible().filter(i => !i.dir).map(pathOf)
  const next = files[files.indexOf(M.preview) + n]
  if (next) preview(next)
}

const active = () => M.host?.isConnected && M.host.offsetParent !== null

document.addEventListener('keydown', e => {
  if (!active() || $('#layer').innerHTML || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return
  const mod = e.metaKey || e.ctrlKey
  if (M.preview) {
    if (e.key === 'Escape') closePreview()
    else if (e.key === 'ArrowRight') step(1)
    else if (e.key === 'ArrowLeft') step(-1)
    else if (e.key === 'Delete' || (e.key === 'Backspace' && mod)) remove()
    else if (M.view && (e.key === '+' || e.key === '=')) M.view.in()
    else if (M.view && e.key === '-') M.view.out()
    else if (M.view && e.key === '0') M.view.fit()
    else return
    return e.preventDefault()
  }
  if (mod && e.key === 'a') {
    visible().forEach(i => M.sel.add(pathOf(i)))
    paintSel()
  } else if (mod && e.key === 'c') setClip('copy')
  else if (mod && e.key === 'x') setClip('cut')
  else if (mod && e.key === 'v') {
    if (!pasteCount()) return
    paste()
  } else if (e.key === 'Delete' || (e.key === 'Backspace' && mod)) remove()
  else if (e.key === 'F2') rename()
  else if (e.key === 'Enter' && M.sel.size === 1) open([...M.sel][0])
  else if (e.key === ' ' && M.sel.size === 1) preview([...M.sel][0])
  else if (e.key === 'Escape' && M.sel.size) {
    M.sel.clear()
    paintSel()
  } else if (e.key === 'Backspace' && M.path) go(M.path.split('/').slice(0, -1).join('/'))
  else return
  e.preventDefault()
})

document.addEventListener('paste', e => {
  if (!active() || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return
  const files = [...(e.clipboardData?.files || [])]
  if (!files.length) return
  e.preventDefault()
  const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-')
  upload(files.map(f => f.name && f.name !== 'image.png' ? f : new File([f], `Pasted ${stamp}.${(f.type.split('/')[1] || 'png').replace('jpeg', 'jpg')}`, { type: f.type })))
})

on('mdGo', el => go(el.dataset.path))
on('mdFilter', el => {
  prefs().filter = el.dataset.f
  paint()
})
on('mdSize', el => {
  prefs().size = el.dataset.s
  paint()
})
on('mdDesc', () => {
  prefs().desc = !prefs().desc
  paint()
})
on('mdReload', () => load())
addEventListener('hub:cloned', () => M.host?.isConnected && load())
on('mdUpload', () => {
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.onchange = () => input.files.length && upload([...input.files])
  input.click()
})
on('mdMkdir', () => create('mkdir'))
on('mdMkfile', () => create('mkfile'))
on('mdClip', el => setClip(el.dataset.mode))
on('mdPaste', () => paste())
on('mdPasteInto', el => paste(el.dataset.rel))
on('mdOpen', el => open(el.dataset.rel))
on('mdAll', () => {
  visible().forEach(i => M.sel.add(pathOf(i)))
  paintSel()
})
on('mdRename', rename)
on('mdDelete', remove)
on('mdNone', () => {
  M.sel.clear()
  paintSel()
})
on('mdPv', el => step(Number(el.dataset.step)))
on('mdPvClose', closePreview)
on('mdPvDelete', remove)
on('mdZoom', el => M.view?.[el.dataset.z]())
on('mdPage', el => {
  const same = !el.dataset.path || el.dataset.path === M.project
  const project = same ? M.project : el.dataset.path
  const rel = same ? M.path : state.ui.mediaPath?.[project] || ''
  location.hash = `#/media/${enc(project)}${rel ? `/${enc(rel)}` : ''}`
})

pages.media = async main => {
  const [project, ...rest] = location.hash.replace(/^#\/media\/?/, '').split('/').map(decodeURIComponent)
  if (!project) {
    main.innerHTML = `<div class="top"><h1>Media</h1></div>${empty('folder', 'Open a media folder from Home')}`
    return
  }
  main.innerHTML = `<div class="md-page"><div class="md-pagehead"><a class="btn sm icon" href="#/home" title="Home">${icon('left')}</a><b class="ellipsis">${esc(project)}</b><span class="sp"></span></div><div class="md-pagebody" id="mdpage"></div></div>`
  await mountMedia($('#mdpage'), { project, path: rest.join('/'), full: true })
}

export const mediaPathFor = project => state.ui.mediaPath?.[project] || ''

const openFolder = () => {
  const { project, path: dir } = M
  return { project, dir, reload: () => M.project === project && load() }
}

on('mdSketch', el => {
  const folder = openFolder()
  const { rel } = el.dataset
  if (rel) openSketchFile({ project: folder.project, path: rel, folder })
  else openSketch({ folder })
})
on('mdNote', el => {
  const folder = openFolder()
  const { rel } = el.dataset
  if (rel) openNoteFile({ project: folder.project, path: rel, folder })
  else newNoteFile(folder)
})
