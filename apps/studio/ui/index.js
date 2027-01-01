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
const TABS = [
  ['full', 'Videos', work => work.video && !work.isTall],
  ['tall', 'Shorts & Reels', work => work.video && work.isTall],
  ['audio', 'Audio', work => !work.video]
]
const PAGE_SIZE = 24
const LOAD_AHEAD = '800px'
const FOLDER_APP = /Mac/.test(navigator.platform) ? 'Finder' : 'folder'
let works = []
let kind = 'full'
let shownCount = PAGE_SIZE
let leftList = null
let openName = null

pageOptions.studio = { layout: () => 'studio-page' }

const headHtml = (options = {}) => top('Studio', { ...options, actions: `<button class="btn primary" data-act="workNew">${icon('plus')}New</button>` })
const inTab = (work, id) => TABS.find(([tab]) => tab === id)[2](work)
const isFound = work => match(state.ui.q, workTitle(work), titleOf(work.name), work.name)

function chipsHtml(isVoices) {
  const filled = TABS.filter(([id]) => works.some(work => inTab(work, id)))
  const shown = filled.length ? filled : TABS.slice(0, 1)
  const chip = ([id, label]) => `<a class="studio-chip ${!isVoices && id === kind ? 'on' : ''}" href="#/studio" data-act="workKind" data-kind="${id}">${esc(label)}<small></small></a>`
  return `<nav class="studio-chips">${shown.map(chip).join('')}<a class="studio-chip ${isVoices ? 'on' : ''}" href="#/studio/${VOICES}">${icon('mic')}Voices</a></nav>`
}

function drawCounts() {
  for (const chip of $$('.studio-chip[data-kind]')) $('small', chip).textContent = works.filter(work => inTab(work, chip.dataset.kind) && isFound(work)).length || ''
}

const listed = () => works.filter(work => work.name !== openName && (openName || inTab(work, kind)) && isFound(work))
const cardsHtml = list => list.map(work => cardHtml(work, !openName && kind === 'tall')).join('')

const nearEnd = new IntersectionObserver(entries => {
  if (entries.some(({ isIntersecting }) => isIntersecting)) drawMore()
}, { root: $('#main'), rootMargin: LOAD_AHEAD })

function watchEnd(host, list) {
  nearEnd.disconnect()
  if (list.length > shownCount) nearEnd.observe(host.lastElementChild)
  showLengths(host)
}

function drawMore() {
  const host = $('#main .works')
  if (!host) return nearEnd.disconnect()
  const list = listed()
  host.insertAdjacentHTML('beforeend', cardsHtml(list.slice(shownCount, shownCount + PAGE_SIZE)))
  shownCount += PAGE_SIZE
  watchEnd(host, list)
}

function drawWorks() {
  const host = $('#main .works')
  if (!host) return
  const list = listed()
  host.classList.toggle('tall', !openName && kind === 'tall')
  host.innerHTML = list.length ? cardsHtml(list.slice(0, shownCount)) : openName && !state.ui.q ? '' : empty(works.length ? 'search' : 'film', works.length ? 'Nothing found' : 'No videos yet')
  drawCounts()
  watchEnd(host, list)
}

function drawFromStart() {
  shownCount = PAGE_SIZE
  drawWorks()
}

pages.studio = async (main, name) => {
  if (!state.studioEnabled) {
    main.innerHTML = `${top('Studio')}${empty('film', 'Studio is off')}<div class="row" style="justify-content:center"><a class="btn" href="#/settings/general">${icon('settings')}Settings</a></div>`
    return
  }
  if (!openName && $('.works', main)) leftList = { kind, shownCount, top: main.scrollTop }
  works = await readWorks()
  if (!works.some(work => inTab(work, kind))) kind = TABS.find(([id]) => works.some(work => inTab(work, id)))?.[0] || 'full'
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
  bindSearch(drawFromStart)
  const back = isOther && !open && leftList?.kind === kind ? leftList : null
  if (isOther) shownCount = back?.shownCount || PAGE_SIZE
  drawWorks()
  if (isOther) main.scrollTop = back?.top || 0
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
  drawFromStart()
  $('#main').scrollTop = 0
})
