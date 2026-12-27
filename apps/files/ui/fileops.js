import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, toast, run, modal, closeLayer, confirmBox } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { copyFiles, pasteFiles, pasteCount, isCut, onClip } from './fileclip.js'
import { isDrawable, openSketch, openSketchFile } from '../../painter/ui/sketch.js'
import { isNote, newNoteFile, openNoteFile } from '../../notepad/ui/notepad.js'
import '../../git/ui/clone.js'

let F = null

export const ROW_H = 34
const OVERSCAN = 30
const join = (dir, name) => dir ? `${dir}/${name}` : name
const rows = () => F?.box?.isConnected ? $$('[data-sel]', F.box) : []
const isLive = () => F?.list.isConnected && F.list.offsetParent
const menuItem = (ic, label, act, attrs = '', cls = '') => `<button class="ctx-item ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`
const SEP = '<div class="ctx-sep"></div>'
const plural = (n, word) => n > 1 ? `${word} ${n}` : word
const picks = () => F.items.filter(i => i.sel).map(i => i.path)

export function fileList(list, ctx) {
  const same = F?.list === list && F.project === ctx.project && F.dir === ctx.dir
  const byPath = new Map(ctx.items.map((item, i) => [item.path, { ...item, i }]))
  F = { ...ctx, list, byPath, sel: new Set(same ? [...F.sel].filter(p => byPath.get(p)?.sel) : []), anchor: same ? F.anchor : null, range: null }
  list.innerHTML = ctx.items.length ? `<div class="list pp-files pp-vlist" style="height:${ctx.items.length * ROW_H}px"></div>` : ctx.emptyHtml
  F.box = $('.pp-vlist', list)
  paintRows()
  if (list.dataset.bound) return
  list.dataset.bound = '1'
  bindMarquee(list)
  list.addEventListener('click', onClick, true)
  list.addEventListener('contextmenu', e => {
    e.preventDefault()
    openMenu(e)
  })
}

function scroller(el) {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const y = getComputedStyle(n).overflowY
    if (y === 'auto' || y === 'scroll') return n
  }
  return document.scrollingElement
}

function paintRows() {
  if (!F?.box?.isConnected) return
  const view = scroller(F.list).getBoundingClientRect()
  const top = F.box.getBoundingClientRect().top
  const from = Math.max(0, Math.floor((view.top - top) / ROW_H) - OVERSCAN)
  const to = Math.min(F.items.length, Math.max(from, Math.ceil((view.bottom - top) / ROW_H) + OVERSCAN))
  if (F.range?.[0] !== from || F.range?.[1] !== to) {
    F.range = [from, to]
    F.box.style.paddingTop = `${from * ROW_H}px`
    F.box.innerHTML = F.items.slice(from, to).map(F.rowHtml).join('')
  }
  paintSel()
}

let painting = 0
const schedulePaint = () => {
  if (!isLive()) return
  painting ||= requestAnimationFrame(() => {
    painting = 0
    if (isLive()) paintRows()
  })
}
addEventListener('scroll', schedulePaint, { capture: true, passive: true })
addEventListener('resize', schedulePaint, { passive: true })

function paintSel() {
  for (const r of rows()) {
    r.classList.toggle('sel', F.sel.has(r.dataset.path))
    r.classList.toggle('cut', isCut(F.project, r.dataset.path))
  }
}

function onClick(e) {
  if (F.list.dataset.boxed) {
    delete F.list.dataset.boxed
    e.stopPropagation()
    return e.preventDefault()
  }
  const row = e.target.closest('[data-sel]')
  const mod = e.metaKey || e.ctrlKey
  if (!row) {
    if (!mod && !e.shiftKey) {
      F.sel.clear()
      paintSel()
    }
    return
  }
  const rel = row.dataset.path
  if (!mod && !e.shiftKey) {
    F.sel = new Set([rel])
    F.anchor = rel
    return paintSel()
  }
  e.stopPropagation()
  e.preventDefault()
  if (e.shiftKey && F.anchor) {
    const [a, b] = [F.byPath.get(F.anchor)?.i ?? 0, F.byPath.get(rel).i].sort((x, y) => x - y)
    if (!mod) F.sel.clear()
    F.items.slice(a, b + 1).forEach(i => i.sel && F.sel.add(i.path))
  } else {
    F.sel.has(rel) ? F.sel.delete(rel) : F.sel.add(rel)
    F.anchor = rel
  }
  paintSel()
}

function bindMarquee(list) {
  let drag = null
  const point = e => {
    const r = list.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  const update = () => {
    const end = point(drag.last)
    const [x1, x2] = [Math.min(drag.start.x, end.x), Math.max(drag.start.x, end.x)]
    const [y1, y2] = [Math.min(drag.start.y, end.y), Math.max(drag.start.y, end.y)]
    Object.assign(drag.box.style, { left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` })
    const offset = F.box ? F.box.getBoundingClientRect().top - list.getBoundingClientRect().top : 0
    const a = Math.max(0, Math.floor((y1 - offset) / ROW_H))
    const b = Math.min(F.items.length, Math.ceil((y2 - offset) / ROW_H))
    F.sel = new Set(drag.base)
    for (let i = a; i < b; i++) if (F.items[i].sel) F.sel.add(F.items[i].path)
    paintSel()
  }
  const edge = () => {
    if (!drag) return
    const s = drag.scroller
    const g = s.getBoundingClientRect()
    const y = drag.last.clientY
    const dy = y < g.top + 30 ? -10 : y > g.bottom - 30 ? 10 : 0
    if (dy) {
      s.scrollTop += dy
      drag.start.y -= s.scrollTop - drag.scrollTop
      drag.scrollTop = s.scrollTop
      update()
    }
    drag.raf = requestAnimationFrame(edge)
  }
  list.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('button, a, input')) return
    const s = scroller(list)
    drag = { start: point(e), last: e, base: e.metaKey || e.ctrlKey || e.shiftKey ? [...F.sel] : [], box: null, id: e.pointerId, scroller: s, scrollTop: s.scrollTop }
  })
  list.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return
    drag.last = e
    if (!drag.box) {
      const p = point(e)
      if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) < 6) return
      list.setPointerCapture(e.pointerId)
      drag.box = Object.assign(document.createElement('div'), { className: 'md-marquee' })
      list.append(drag.box)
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
      list.dataset.boxed = '1'
      setTimeout(() => delete list.dataset.boxed, 0)
    }
    drag = null
  }
  list.addEventListener('pointerup', end)
  list.addEventListener('pointercancel', end)
}

function closeMenu() {
  $('#pfmenu')?.remove()
}

function rowMenu(rel) {
  const n = F.sel.size
  const row = n === 1 && F.byPath.get(rel)
  const dir = Boolean(row?.dir)
  return [
    row ? menuItem(dir ? 'folder' : 'file', 'Open', 'pfOpen') : '',
    row && !dir && isDrawable(rel) ? menuItem('brush', 'Edit in Sketch', 'pfSketch', `data-path="${esc(rel)}"`) : '',
    row && !dir && isNote(rel) ? menuItem('notebook', 'Open in Notepad', 'pfNote', `data-path="${esc(rel)}"`) : '',
    row ? SEP : '',
    menuItem('copy', plural(n, 'Copy'), 'pfClip', 'data-mode="copy"'),
    menuItem('scissors', plural(n, 'Cut'), 'pfClip', 'data-mode="cut"'),
    pasteCount() && dir ? menuItem('paste', `Paste into ${esc(rel.split('/').pop())}`, 'pfPaste', `data-dest="${esc(rel)}"`) : '',
    pasteCount() && !dir ? menuItem('paste', `Paste ${pasteCount()}`, 'pfPaste') : '',
    row && dir ? menuItem('download', `Clone into ${esc(rel.split('/').pop())}`, 'gitClone', `data-parent="${esc(join(F.project, rel))}"`) : '',
    row && dir ? menuItem('home', 'Add to canvas', 'pfCanvas', `data-path="${esc(join(F.project, rel))}"`) : '',
    SEP,
    menuItem('link', n > 1 ? `Copy ${n} paths` : 'Copy path', 'pfCopyPath'),
    menuItem('link', n > 1 ? `Copy ${n} relative paths` : 'Copy relative path', 'pfCopyPath', 'data-rel="1"'),
    SEP,
    row ? menuItem('pencil', 'Rename', 'pfRename') : '',
    menuItem('trash', plural(n, 'Delete'), 'pfDelete', '', 'danger')
  ].join('')
}

const areaMenu = () => [
  menuItem('filePlus', 'New file', 'pfCreate', 'data-op="mkfile"'),
  menuItem('folderPlus', 'New folder', 'pfCreate', 'data-op="mkdir"'),
  menuItem('brush', 'New sketch', 'pfSketch'),
  menuItem('notebook', 'New note', 'pfNote'),
  menuItem('download', 'Clone here', 'gitClone', `data-parent="${esc(join(F.project, F.dir))}"`),
  pasteCount() ? menuItem('paste', `Paste ${pasteCount()}`, 'pfPaste') : '',
  SEP,
  menuItem('link', 'Copy folder path', 'pfCopyPath', 'data-here="1"'),
  menuItem('checkbox', 'Select all', 'pfAll'),
  menuItem('refresh', 'Refresh', 'pfReload')
].join('')

function openMenu(e) {
  const row = e.target.closest('[data-sel]')
  if (row && !F.sel.has(row.dataset.path)) {
    F.sel = new Set([row.dataset.path])
    F.anchor = row.dataset.path
    paintSel()
  }
  closeMenu()
  const m = Object.assign(document.createElement('div'), { id: 'pfmenu', className: 'ctx-menu', innerHTML: row ? rowMenu(row.dataset.path) : areaMenu() })
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.max(6, Math.min(e.clientX, innerWidth - r.width - 6))}px`
  m.style.top = `${Math.max(6, Math.min(e.clientY, innerHeight - r.height - 6))}px`
  m.addEventListener('click', () => setTimeout(closeMenu))
}

addEventListener('pointerdown', e => !e.target.closest('#pfmenu') && closeMenu(), true)
addEventListener('keydown', e => e.key === 'Escape' && closeMenu())
addEventListener('blur', closeMenu)
addEventListener('wheel', closeMenu, { passive: true })

const op = (body, done) => run(api('/api/media/op', { method: 'POST', body: { from: 'Files', ...body } }), done).catch(() => null)

const setClip = mode => copyFiles(mode, F.project, [...F.sel])

async function paste(dest = F.dir) {
  if (await pasteFiles(F.project, dest)) F.reload()
}

onClip(() => isLive() && paintSel())
addEventListener('hub:cloned', () => isLive() && F.reload())

async function copyPaths({ rel, here } = {}) {
  const list = here ? [F.dir] : [...F.sel]
  const text = list.map(p => rel ? p || '.' : join(F.project, p).replace(/\/$/, '')).join('\n')
  await navigator.clipboard.writeText(text)
  toast(list.length > 1 ? `Copied ${list.length} paths` : 'Path copied')
}

async function remove() {
  const paths = [...F.sel]
  if (!paths.length) return
  const name = paths.length > 1 ? `${paths.length} items` : paths[0].split('/').pop()
  if (!await confirmBox(`Delete ${name}?`, 'Goes to the trash. Restore in Backups.', 'Move to trash')) return
  if (!await op({ op: 'delete', items: paths.map(path => ({ project: F.project, path })) }, 'Moved to trash')) return
  F.sel.clear()
  F.reload()
}

function nameBox(title, value, okIcon, okLabel, submit) {
  const m = modal(title, `<input class="input" id="pfname" value="${esc(value)}" autocomplete="off" data-nodraft>`, `<button class="btn primary" id="pfok">${icon(okIcon)}${okLabel}</button>`)
  const input = $('#pfname', m)
  const dot = value.lastIndexOf('.')
  input.focus()
  input.setSelectionRange(0, dot > 0 ? dot : value.length)
  const go = async () => {
    const name = input.value.trim()
    if (name && await submit(name)) closeLayer()
  }
  $('#pfok', m).onclick = go
  input.addEventListener('keydown', e => e.key === 'Enter' && go())
}

function rename() {
  const rel = [...F.sel][0]
  if (!rel) return
  nameBox('Rename', rel.split('/').pop(), 'check', 'Rename', async name => {
    const out = await op({ op: 'rename', project: F.project, path: rel, name }, 'Renamed')
    if (!out) return false
    F.sel = new Set([join(F.dir, out.name)])
    F.reload()
    return true
  })
}

function create(kind) {
  const dir = kind === 'mkdir'
  nameBox(dir ? 'New folder' : 'New file', dir ? 'New folder' : 'untitled.txt', dir ? 'folderPlus' : 'filePlus', 'Create', async name => {
    const out = await op({ op: kind, project: F.project, path: F.dir, name }, dir ? 'Folder created' : 'File created')
    if (!out) return false
    const rel = join(F.dir, out.name)
    F.sel = new Set([rel])
    if (dir) F.reload()
    else F.open(rel, false)
    return true
  })
}

function openSel() {
  const rel = [...F.sel][0]
  const item = F.byPath.get(rel)
  if (item) F.open(rel, Boolean(item.dir))
}

document.addEventListener('keydown', e => {
  if (!isLive() || $('#layer').innerHTML || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return
  if ($('#mdgridwrap')?.offsetParent) return
  const mod = e.metaKey || e.ctrlKey
  const picked = F.sel.size > 0
  if (mod && e.key === 'a') {
    F.sel = new Set(picks())
    paintSel()
  } else if (mod && (e.key === 'c' || e.key === 'x') && picked && !getSelection().toString()) setClip(e.key === 'x' ? 'cut' : 'copy')
  else if (mod && e.key === 'v' && pasteCount()) paste()
  else if (picked && (e.key === 'Delete' || (e.key === 'Backspace' && mod))) remove()
  else if (e.key === 'F2' && F.sel.size === 1) rename()
  else if (e.key === 'Enter' && F.sel.size === 1) openSel()
  else if (e.key === 'Escape' && picked) {
    F.sel.clear()
    paintSel()
  } else return
  e.preventDefault()
})

on('pfOpen', openSel)
on('pfClip', el => setClip(el.dataset.mode))
on('pfPaste', el => paste(el.dataset.dest ?? F.dir))
on('pfCopyPath', el => copyPaths({ rel: Boolean(el.dataset.rel), here: Boolean(el.dataset.here) }).catch(() => toast('Copy failed')))
on('pfRename', rename)
on('pfDelete', remove)
on('pfCreate', el => create(el.dataset.op))
on('pfCanvas', async el => {
  const added = await run(api('/api/workspace/pin', { method: 'POST', body: { path: el.dataset.path } }), 'Added to canvas').catch(() => null)
  if (added) dispatchEvent(new CustomEvent('hub:pinned', { detail: added }))
})
on('pfAll', () => {
  F.sel = new Set(picks())
  paintSel()
})
on('pfReload', () => F.reload())
on('pfSketch', el => {
  const { project, dir, reload } = F
  const folder = { project, dir, reload }
  const { path } = el.dataset
  if (path) openSketchFile({ project, path, folder })
  else openSketch({ folder })
})
on('pfNote', el => {
  const { project, dir, reload } = F
  const folder = { project, dir, reload }
  const { path } = el.dataset
  if (path) openNoteFile({ project, path, folder })
  else newNoteFile(folder)
})
