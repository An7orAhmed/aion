import { icon } from '../../shell/ui/icons.js'
import { $, ago, api, bytes, confirmBox, empty, esc, run, toast } from '../../shell/ui/core.js'
import { nav, on, pageOptions, pages, state, top } from '../../shell/ui/shared.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'
import { copyFiles } from '../../files/ui/fileclip.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'
import { addNavBadge } from '../../shell/ui/navbadge.js'
import { uploadsBadge } from '../../shell/shared/badges.js'
import '../../myvoice/ui/index.js'
import './cast.js'
import { voicesPage } from './voices.js'
import { allUploads, refreshUploads, youtubeSlot } from '../../youtube/ui/index.js'

const LIBRARY = '~/Movies/AION'
const VOICES = '~voices'
const THUMB_WIDTH = 480
const place = file => `project=${encodeURIComponent(LIBRARY)}&path=${encodeURIComponent(file)}`
const rawUrl = file => `/api/media/raw?${place(file)}`
const titleOf = name => name.replaceAll('-', ' ').replace(/^./u, first => first.toUpperCase())
const FOLDER_APP = /Mac/.test(navigator.platform) ? 'Finder' : 'folder'
let works = []
let shownName

pageOptions.studio = { layout: () => 'studio-page' }

addNavBadge('studio', () => uploadsBadge(allUploads()))

async function readWorks() {
  const { items } = await api(`/api/media/list?project=${encodeURIComponent(LIBRARY)}&path=`).catch(error => {
    if (/not found/i.test(error.message)) return { items: [] }
    throw error
  })
  const byName = new Map()
  for (const item of items.filter(({ dir }) => !dir)) {
    const name = item.name.replace(/(\.[^.]+\.credit)?\.[^.]+$/, '')
    const work = byName.get(name) || { name, files: [], at: 0 }
    work.files.push(item.name)
    if (item.kind === 'video' || item.kind === 'audio') {
      work[item.kind] = item
      work.at = Math.max(work.at, item.mtime)
    }
    byName.set(name, work)
  }
  return [...byName.values()].filter(({ video, audio }) => video || audio).sort((a, b) => b.at - a.at)
}

function cardHtml({ name, video, audio, at }, isOpen) {
  const main = video || audio
  const face = video ? `<img loading="lazy" alt="" src="/api/media/thumb?${place(video.name)}&w=${THUMB_WIDTH}&v=${Math.round(video.mtime)}">` : icon('volume')
  return `<div class="card work ${isOpen ? 'on' : ''}" data-name="${esc(name)}">
    <a class="work-face" href="#/studio/${encodeURIComponent(name)}" aria-label="Play ${esc(titleOf(name))}">${face}<span class="work-play">${icon('play')}</span></a>
    <div class="work-foot"><div class="col"><div class="ellipsis" title="${esc(titleOf(name))}">${esc(titleOf(name))}</div><div class="small muted">${ago(at)} · ${bytes(main.size)}</div></div>
      <button class="btn icon sm" data-act="workDelete" data-name="${esc(name)}" title="Delete" aria-label="Delete ${esc(titleOf(name))}">${icon('trash')}</button></div>
  </div>`
}

function playerHtml({ name, video, audio }) {
  const save = (item, label, mark) => item ? `<a class="btn sm" href="${rawUrl(item.name)}&dl=1" download>${icon(mark)}${label}</a>` : ''
  return `<div class="card work-player">
    ${video ? `<video controls autoplay playsinline src="${rawUrl(video.name)}"></video>` : `<audio controls autoplay src="${rawUrl(audio.name)}"></audio>`}
    <div class="row"><div class="t ellipsis">${esc(titleOf(name))}</div>${video ? youtubeSlot(`${LIBRARY}/${video.name}`) : ''}${save(video, 'Video', 'download')}${save(audio, 'Voice', 'download')}<a class="btn icon sm" href="#/studio" title="Close" aria-label="Close player">${icon('x')}</a></div>
  </div>`
}

const headHtml = tab => `${top('Studio', { actions: `<button class="btn primary" data-act="workNew">${icon('plus')}New</button>` })}<div class="tabs studio-tabs">${[['', 'film', 'Videos'], [VOICES, 'mic', 'Voices']].map(([id, mark, label]) => `<a class="tab ${id === tab ? 'on' : ''}" href="#/studio${id && `/${id}`}">${icon(mark)}<span>${label}</span></a>`).join('')}</div>`

pages.studio = async (main, name) => {
  if (!state.studioEnabled) {
    main.innerHTML = `${top('Studio')}${empty('film', 'Studio is off')}<div class="row" style="justify-content:center"><a class="btn" href="#/settings/general">${icon('settings')}Settings</a></div>`
    return
  }
  if (name === VOICES) return voicesPage(main, headHtml(VOICES))
  works = await readWorks()
  const open = works.find(work => work.name === name)
  main.innerHTML = `${headHtml('')}
    ${open ? playerHtml(open) : ''}
    ${works.length ? `<div class="works">${works.map(work => cardHtml(work, work === open)).join('')}</div>` : empty('film', 'No videos yet')}`
  $('.works', main)?.addEventListener('contextmenu', openWorkMenu)
  if (open && name !== shownName) main.scrollTop = 0
  shownName = name
  if (open?.video) refreshUploads()
}

const showFile = (path, how) => run(api('/api/fs/show', { method: 'POST', body: { project: LIBRARY, path, how } })).catch(() => {})
const clean = input => run(api('/api/tools/studio.clean', { method: 'POST', body: { by: 'user', input } })).then(({ result }) => result)

async function copyPath(file) {
  await run(navigator.clipboard.writeText(`${LIBRARY}/${file}`), 'Path copied')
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
  if (!work || !await confirmBox('Move to trash?', titleOf(name))) return
  await run(api('/api/media/op', { method: 'POST', body: { op: 'delete', items: work.files.map(path => ({ project: LIBRARY, path })) } }), 'Moved to trash')
  nav.route()
}

function openWorkMenu(event) {
  const name = event.target.closest('.work')?.dataset.name
  const work = works.find(item => item.name === name)
  if (!work) return
  event.preventDefault()
  const { video, audio } = work
  const file = (video || audio).name
  openPopMenu(event, [
    { icon: 'play', label: 'Play', run: () => { location.hash = `#/studio/${encodeURIComponent(name)}` } },
    { icon: 'external', label: 'Open in player', run: () => showFile(file, 'open') },
    { icon: 'folder', label: `Show in ${FOLDER_APP}`, run: () => showFile(file, 'reveal') },
    null,
    { icon: 'copy', label: video ? 'Copy video' : 'Copy voice', run: () => copyFiles('copy', LIBRARY, [file]) },
    { icon: 'link', label: 'Copy path', run: () => copyPath(file).catch(() => {}) },
    null,
    ...(video ? [{ icon: 'broom', label: 'Clear resources', run: () => clearResources(name).catch(() => {}) }] : []),
    { icon: 'trash', label: 'Delete', danger: true, run: () => deleteWork(name).catch(() => {}) }
  ])
}

on('workNew', () => openNewRun({ prompt: 'Make a one minute video with the AION Studio about ' }))
on('workDelete', ({ dataset: { name } }) => deleteWork(name))
