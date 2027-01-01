import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, bytes, confirmBox, empty, esc, run, toast } from '../../shell/ui/core.js'
import { bindSearch, match, nav, on, pageOptions, pages, state, top } from '../../shell/ui/shared.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'
import { copyFiles } from '../../files/ui/fileclip.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'
import '../../myvoice/ui/index.js'
import './cast.js'
import { voicesPage } from './voices.js'
import { bindDragOut, bindPreviews, cardHtml, drawFlags, showLengths } from './cards.js'
import { coverOf, LIBRARY, pageUrl, rawUrl, readWorks, thumbUrl, titleOf, workTitle } from './library.js'
import { bindMeta, bindScript, watchHtml } from './watch.js'
import { refreshShares } from '../../share/ui/index.js'

const VOICES = '~voices'
const KINDS = [['all', 'All'], ['video', 'Videos'], ['audio', 'Audio']]
const SECTIONS = [
  ['full', 'Full videos', work => work.video && !work.isTall],
  ['tall', 'Shorts & Reels', work => work.video && work.isTall],
  ['audio', 'Audio', work => !work.video]
]
const FOLDER_APP = /Mac/.test(navigator.platform) ? 'Finder' : 'folder'
let works = []
let kind = 'all'
let openName = null

pageOptions.studio = { layout: () => 'studio-page' }

const headHtml = (options = {}) => top('Studio', { ...options, actions: `<button class="btn primary" data-act="workNew">${icon('plus')}New</button>` })
const isKind = (work, wanted) => wanted === 'all' || (work.video ? 'video' : 'audio') === wanted

function chipsHtml(isVoices) {
  const isMixed = ['video', 'audio'].every(id => works.some(work => isKind(work, id)))
  const shown = isMixed ? KINDS : KINDS.slice(0, 1)
  const chip = ([id, label]) => `<a class="studio-chip ${!isVoices && id === kind ? 'on' : ''}" href="#/studio" data-act="workKind" data-kind="${id}">${label}</a>`
  return `<nav class="studio-chips">${shown.map(chip).join('')}<a class="studio-chip ${isVoices ? 'on' : ''}" href="#/studio/${VOICES}">${icon('mic')}Voices</a></nav>`
}

function sectionsHtml(list) {
  return SECTIONS.map(([id, label, belongs]) => {
    const own = list.filter(belongs)
    return own.length ? `<section class="work-group" data-group="${id}"><h2>${esc(label)}</h2><div class="work-grid">${own.map(work => cardHtml(work, id === 'tall')).join('')}</div></section>` : ''
  }).join('')
}

function drawWorks() {
  const host = $('#main .works')
  if (!host) return
  const list = works.filter(work => work.name !== openName && (openName || isKind(work, kind)) && match(state.ui.q, workTitle(work), titleOf(work.name), work.name))
  host.innerHTML = list.length ? openName ? list.map(work => cardHtml(work)).join('') : sectionsHtml(list) : openName && !state.ui.q ? '' : empty(works.length ? 'search' : 'film', works.length ? 'Nothing found' : 'No videos yet')
  showLengths(host)
}

pages.studio = async (main, name) => {
  if (!state.studioEnabled) {
    main.innerHTML = `${top('Studio')}${empty('film', 'Studio is off')}<div class="row" style="justify-content:center"><a class="btn" href="#/settings/general">${icon('settings')}Settings</a></div>`
    return
  }
  works = await readWorks()
  if (!works.some(work => isKind(work, kind))) kind = 'all'
  if (name === VOICES) {
    openName = null
    return voicesPage(main, headHtml() + chipsHtml(true))
  }
  const open = works.find(work => work.name === name)
  const isOther = openName !== (open?.name ?? null)
  openName = open?.name ?? null
  main.innerHTML = headHtml({ search: 'Search', back: open ? '#/studio' : '' }) + (open ? watchHtml(open) : `${chipsHtml(false)}<div class="works"></div>`)
  const host = $('.works', main)
  host.addEventListener('contextmenu', openCardMenu)
  bindPreviews(host)
  bindDragOut(open ? main : host)
  bindSearch(drawWorks)
  drawWorks()
  if (isOther) main.scrollTop = 0
  if (!open) return
  if (open.video) refreshShares()
  await Promise.all([bindMeta(open, main, copyThumbnail), bindScript(open, main)])
}

const showFile = (path, how) => run(api('/api/fs/show', { method: 'POST', body: { project: LIBRARY, path, how } })).catch(() => {})
const clean = input => run(api('/api/tools/studio.clean', { method: 'POST', body: { by: 'user', input } })).then(({ result }) => result)

async function copyPath(file) {
  await run(navigator.clipboard.writeText(`${LIBRARY}/${file}`), 'Path copied')
}

async function toPngBlob(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Could not load thumbnail')
  const blob = await response.blob()
  if (blob.type === 'image/png') return blob
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d').drawImage(bitmap, 0, 0)
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!png) throw new Error('Could not encode thumbnail')
    return png
  } finally {
    bitmap.close()
  }
}

async function copyThumbnail(work) {
  const cover = coverOf(work)
  const url = cover ? rawUrl(cover.name) : work.video ? thumbUrl(work.video, 1280) : ''
  if (!url) return toast('No thumbnail')
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    await run(navigator.clipboard.write([new ClipboardItem({ 'image/png': toPngBlob(url) })]), 'Thumbnail copied')
    return
  }
  if (cover) {
    await copyFiles('copy', LIBRARY, [cover.name])
    return
  }
  toast('Could not copy thumbnail here')
}

async function markUploaded(name) {
  const work = works.find(item => item.name === name)
  if (!work) return
  if (work.isUploaded && !await confirmBox('Remove uploaded mark?', workTitle(work), 'Remove')) return
  const { isUploaded } = await run(api('/api/media/works/uploaded', { method: 'POST', body: { name, isUploaded: !work.isUploaded } }))
  work.isUploaded = isUploaded
  drawFlags(work)
}

async function clearResources(name) {
  const { bytes: size } = await clean({ name, look: true })
  if (!size) return toast('Nothing to clear')
  if (!await confirmBox('Clear resources?', `${bytes(size)} · the video stays`, 'Clear')) return
  await clean({ name })
  toast('Cleared')
  nav.route()
}

async function deleteWork(name) {
  const work = works.find(item => item.name === name)
  if (!work || !await confirmBox('Move to trash?', workTitle(work))) return
  await run(api('/api/media/op', { method: 'POST', body: { op: 'delete', items: (work.folder ? [work.folder] : work.files).map(path => ({ project: LIBRARY, path })) } }), 'Moved to trash')
  works = works.filter(item => item !== work)
  if (name === openName) location.hash = '#/studio'
  else if (openName) drawWorks()
  else nav.route()
}

function openCardMenu(event) {
  const name = event.target.closest('.work')?.dataset.name
  if (!name) return
  event.preventDefault()
  openWorkMenu(event, name)
}

function openWorkMenu(event, name) {
  const work = works.find(item => item.name === name)
  if (!work) return
  const { video, audio } = work
  const file = (video || audio).name
  openPopMenu(event, [
    ...(name === openName ? [] : [{ icon: 'play', label: 'Play', run: () => { location.hash = pageUrl(name) } }]),
    { icon: 'external', label: 'Open in player', run: () => showFile(file, 'open') },
    { icon: 'folder', label: `Show in ${FOLDER_APP}`, run: () => showFile(file, 'reveal') },
    null,
    { icon: 'copy', label: video ? 'Copy video' : 'Copy voice', run: () => copyFiles('copy', LIBRARY, [file]) },
    ...(coverOf(work) || video ? [{ icon: 'image', label: 'Copy thumbnail', run: () => copyThumbnail(work).catch(() => {}) }] : []),
    { icon: 'link', label: 'Copy path', run: () => copyPath(file).catch(() => {}) },
    null,
    ...(video ? [{ icon: 'upload', label: work.isUploaded ? 'Not uploaded' : 'Mark as uploaded', run: () => markUploaded(name).catch(() => {}) }, { icon: 'broom', label: 'Clear resources', run: () => clearResources(name).catch(() => {}) }] : []),
    { icon: 'trash', label: 'Delete', danger: true, run: () => deleteWork(name).catch(() => {}) }
  ])
}

on('workNew', () => openNewRun({ prompt: 'Make a one minute video with the AION Studio about ' }))
on('workUploaded', el => markUploaded(el.dataset.name).catch(() => {}))
on('workClean', el => clearResources(el.dataset.name).catch(() => {}))
on('workMenu', el => {
  const { right, bottom } = el.getBoundingClientRect()
  openWorkMenu({ target: el, clientX: right, clientY: bottom + 4 }, el.dataset.name)
})
on('workKind', ({ dataset }) => {
  kind = dataset.kind
  if (!$('#main .works')) {
    location.hash = '#/studio'
    return
  }
  for (const chip of $$('.studio-chip[data-kind]')) chip.classList.toggle('on', chip.dataset.kind === kind)
  drawWorks()
})
