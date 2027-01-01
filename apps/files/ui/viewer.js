import { icon } from '../../shell/ui/icons.js'
import { $, ago, api, bytes, drawer, empty, esc, loading, run } from '../../shell/ui/core.js'
import { fileViews, openText } from '../../shell/ui/shared.js'
import { md } from '../../shell/ui/md.js'
import { updateWindowMeta } from '../../shell/ui/dockwin.js'
import { openNoteFile } from '../../notepad/ui/notepad.js'
import { isDrawable, openSketch } from '../../painter/ui/sketch.js'
import { fileKind } from '../shared/kinds.js'
import { zoomable } from './zoom.js'

const DESIGN_TABS = { ahsch: 'sch', ahpcb: 'pcb', ahcase: 'case' }
const LAUNCHABLE = ['image', 'video', 'audio', 'pdf', 'document']
const extensionOf = path => path.split('.').pop().toLowerCase()
const baseName = path => path.split('/').pop()
const dirName = path => path.split('/').slice(0, -1).join('/')
const url = (part, path, extra = '') => `/api/open/${part}?path=${encodeURIComponent(path)}${extra}`
const action = (name, glyph, label) => `<button class="btn sm icon" data-view="${name}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`
const card = (glyph, name, note = '') => `<div class="md-pvaudio">${icon(glyph)}<b>${esc(name)}</b>${note}</div>`
const noPreview = ({ name }) => card('file', name, '<span class="muted small">No preview</span>')

const sheetHtml = ({ rows, total }) => `<table class="fv-table"><tbody>${rows.map((row, i) => `<tr><th>${i + 1}</th>${row.map(cell => `<td${typeof cell === 'number' ? ' class="num"' : ''}>${esc(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>${total > rows.length ? `<div class="small muted fv-more">${rows.length} / ${total}</div>` : ''}`

function showSheets(body, sheets) {
  if (!sheets.some(({ rows }) => rows.length)) return (body.innerHTML = empty('table', 'Empty'))
  const paint = at => {
    body.innerHTML = `${sheets.length > 1 ? `<div class="tabs fv-tabs">${sheets.map(({ name }, i) => `<button class="tab ${i === at ? 'on' : ''}" data-sheet="${i}">${esc(name)}</button>`).join('')}</div>` : ''}<div class="fv-sheet">${sheetHtml(sheets[at])}</div>`
  }
  paint(0)
  body.addEventListener('click', event => {
    const tab = event.target.closest('[data-sheet]')
    if (tab) paint(Number(tab.dataset.sheet))
  })
}

async function showDocument(body, { path }) {
  body.innerHTML = loading()
  const { sheets, slides, text, isMarkdown, isCut } = await api(url('document', path))
  body.classList.add('fv-paper')
  if (sheets) return showSheets(body, sheets)
  if (slides) return (body.innerHTML = slides.length ? slides.map((lines, i) => `<section class="fv-slide"><span class="small muted">${i + 1}</span>${lines.map((line, k) => k ? `<p>${esc(line)}</p>` : `<h3>${esc(line)}</h3>`).join('')}</section>`).join('') : empty('file', 'Empty'))
  body.innerHTML = text.trim() ? `<article class="fv-page ${isMarkdown ? 'md' : 'fv-plain'}">${isMarkdown ? md(text, { headingShift: 0 }) : esc(text)}${isCut ? '<p class="muted">…</p>' : ''}</article>` : empty('file', 'Empty')
}

function showImage(body, { path, thumb }, bar) {
  body.innerHTML = `<div class="md-stage"><img class="md-pvimg" src="${url(thumb ? 'thumb' : 'raw', path)}" alt="${esc(baseName(path))}" draggable="false"></div>`
  bar.insertAdjacentHTML('afterbegin', `<div class="md-zoom">${action('out', 'minus', 'Zoom out')}<button class="btn sm fv-fit" data-view="fit" title="Fit">Fit</button>${action('in', 'plus', 'Zoom in')}</div>`)
  return zoomable($('.md-stage', body), $('.md-pvimg', body), $('.fv-fit', bar))
}

const SHOW = {
  image: showImage,
  video: (body, { path }) => void (body.innerHTML = `<video src="${url('raw', path)}" controls autoplay playsinline></video>`),
  audio: (body, { path, name }) => void (body.innerHTML = card('volume', name, `<audio src="${url('raw', path)}" controls autoplay></audio>`)),
  pdf: (body, { path, name }) => void (body.innerHTML = `<iframe src="${url('raw', path)}" title="${esc(name)}"></iframe>`),
  document: showDocument,
  table: showDocument
}

async function openViewer(path, { title, newWindow = false, forceDock = false } = {}) {
  const box = drawer(title || baseName(path), loading(), { sub: esc(path), docked: true, cls: 'file-view', newWindow, forceDock })
  const main = $('.drawer-body', box)
  let file
  try {
    file = await api(`/api/open?path=${encodeURIComponent(path)}`)
    if (!file.exists) throw new Error('File not found')
  } catch (error) {
    main.innerHTML = empty('alert', error.message)
    return
  }
  if (!box.isConnected) return
  const { kind, folder } = file
  Object.assign(box.dataset, { filePath: file.path, fileReadonly: '0', fileTitle: title || '' })
  $('.drawer-head .small', box).textContent = file.path
  updateWindowMeta(box)
  main.innerHTML = `<div class="fv-bar"><span class="chip">${folder ? 'Folder' : bytes(file.size)}</span><span class="chip">${ago(file.mtime)}</span><span class="sp"></span><div class="row fv-acts">
    ${kind === 'image' && isDrawable(file.path) ? action('sketch', 'brush', 'Edit in Sketch') : ''}
    ${kind === 'table' || extensionOf(file.path) === 'svg' ? action('text', 'code', 'Edit as text') : ''}
    ${folder ? '' : `<a class="btn sm icon" href="${url('raw', file.path, '&dl=1')}" data-act="saveFile" data-path="${esc(file.path)}" title="Save as" aria-label="Save as">${icon('download')}</a>`}
    ${action('reveal', 'folderOpen', 'Show in folder')}
    ${LAUNCHABLE.includes(kind) ? action('open', 'external', 'Open in its own app') : ''}
  </div></div><div class="md-pvbody"></div>`
  const body = $('.md-pvbody', main)
  const show = how => run(api('/api/open/show', { method: 'POST', body: { path: file.path, how } })).catch(() => {})
  let zoom = null
  const acts = {
    sketch: () => openSketch({ name: `${baseName(file.path).replace(/\.[^.]+$/, '')}-sketch`, image: url('raw', file.path) }),
    text: () => openText(file.path, { newWindow: true }),
    reveal: () => show('reveal'),
    open: () => show('open'),
    in: () => zoom?.in(),
    out: () => zoom?.out(),
    fit: () => zoom?.fit()
  }
  $('.fv-bar', main).addEventListener('click', event => acts[event.target.closest('[data-view]')?.dataset.view]?.())
  body.addEventListener('error', event => {
    if (event.target.matches('img, video, audio')) body.innerHTML = noPreview(file)
  }, true)
  try {
    if (folder || !SHOW[kind]) body.innerHTML = folder ? card('folder', file.name) : noPreview(file)
    else zoom = await SHOW[kind](body, file, $('.fv-acts', main))
  } catch (error) {
    body.innerHTML = empty('alert', error.message)
  }
}

async function openNote(path, options) {
  const file = await run(api(`/api/open?path=${encodeURIComponent(path)}`)).catch(() => null)
  if (!file) return
  if (!file.exists || file.folder) return openText(path, options)
  return openNoteFile({ project: dirName(file.path), path: file.name })
}

function openDesign(path) {
  location.hash = `#/design/${encodeURIComponent(dirName(path))}/${DESIGN_TABS[extensionOf(path)]}`
}

fileViews.other = openViewer
fileViews.pick = (path, { readonly, deletable, line }) => {
  const kind = fileKind(path)
  if (kind === 'design') return openDesign
  if (kind === 'note') return readonly || deletable || line ? null : openNote
  if (kind === 'table' && line) return null
  return SHOW[kind] ? openViewer : null
}
