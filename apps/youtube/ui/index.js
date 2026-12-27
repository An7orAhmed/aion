import { icon } from '../../shell/ui/icons.js'
import { $, api, closeLayer, esc, modal, run, toast } from '../../shell/ui/core.js'
import { subscribe } from '../../shell/ui/live.js'
import { paintNavBadge } from '../../shell/ui/navbadge.js'
import { on } from '../../shell/ui/shared.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'

const API_PAGE = 'https://console.cloud.google.com/apis/library/youtube.googleapis.com'
const PERSONAL_PAGE = 'https://console.cloud.google.com/auth/overview/personal'
const PRIVACY = [['private', 'Private'], ['unlisted', 'Unlisted'], ['public', 'Public']]
const uploads = new Map()
let target = null

const post = (action, body = {}) => api(`/api/youtube/${action}`, { method: 'POST', body })
const latestOf = file => [...uploads.values()].filter(item => item.file === file).sort((a, b) => b.at - a.at)[0]
const outLink = (href, label) => `<a class="btn sm" href="${href}" target="_blank" rel="noreferrer">${icon('external')}${label}</a>`

function slotHtml(file) {
  const upload = latestOf(file)
  const act = (name, mark, label) => `<button class="btn icon sm" data-act="${name}" data-id="${esc(upload.id)}" title="${label}" aria-label="${label}">${icon(mark)}</button>`
  if (upload?.status === 'sending') return `<span class="yt-bar" role="progressbar" aria-label="Upload" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${upload.percent}"><i style="width:${upload.percent}%"></i></span><span class="small muted">${upload.percent}%</span>${act('ytStop', 'stop', 'Pause upload')}`
  if (upload?.status === 'paused') return `<span class="small muted" title="${esc(upload.problem || '')}">${upload.percent}%</span>${act('ytResume', 'play', 'Continue upload')}${act('ytRemove', 'x', 'Remove upload')}`
  const link = upload?.status === 'done' ? `<a class="btn sm" href="${esc(upload.edit)}" target="_blank" rel="noreferrer">${icon('external')}On YouTube</a>` : ''
  return `${link}<button class="btn sm" data-act="ytOpen" data-file="${esc(file)}">${icon('youtube')}${link ? 'Again' : 'Upload'}</button>`
}

export const allUploads = () => [...uploads.values()]
export const youtubeSlot = file => `<span class="yt-slot" data-file="${esc(file)}">${slotHtml(file)}</span>`

function drawSlots() {
  for (const slot of document.querySelectorAll('.yt-slot')) slot.innerHTML = slotHtml(slot.dataset.file)
  paintNavBadge('studio')
}

async function readUploads() {
  uploads.clear()
  for (const item of await api('/api/youtube/uploads')) uploads.set(item.id, item)
  drawSlots()
}

function askClient() {
  modal('Connect YouTube', `<ol class="yt-steps">
    <li><b>1</b><span>Project, type Personal, Desktop app</span>${outLink(PERSONAL_PAGE, 'Open')}</li>
    <li><b>2</b><span>Turn on YouTube Data API</span>${outLink(API_PAGE, 'Open')}</li>
    <li><b>3</b><span>Client file (.json)</span><label class="btn sm">${icon('upload')}Choose<input type="file" id="yt-client" accept=".json,application/json" hidden></label></li>
  </ol>`, '')
  $('#yt-client').onchange = async ({ target: { files: [file] } }) => {
    if (!file) return
    await run(post('client', { text: await file.text() }), 'Client saved')
    openUpload()
  }
}

function askSignIn({ problem }) {
  modal('Connect YouTube', `<p class="muted" style="margin:0">${esc(problem || 'Use the account of your channel')}</p>`, `<button class="btn" data-act="ytClient">${icon('settings')}Other client</button><button class="btn primary" data-act="ytConnect">${icon('youtube')}Sign in</button>`)
}

const switchRow = (id, mark, label) => `<div class="yt-row">${icon(mark)}<span id="${id}-label">${label}</span><button type="button" class="switch" role="switch" aria-checked="false" aria-labelledby="${id}-label" id="${id}" data-act="ytSwitch"></button></div>`

async function askDetails({ channel }) {
  const draft = await api(`/api/youtube/draft?file=${encodeURIComponent(target)}`)
  modal('Upload to YouTube', `
    <div class="yt-account">${icon('youtube')}<span class="ellipsis">${esc(channel || 'My channel')}</span><button class="btn sm" data-act="ytWrite">${icon('sparkles')}Let AION write</button><button class="btn sm" data-act="ytDisconnect">Sign out</button></div>
    <div class="field"><label for="yt-title">Title</label><input class="input" id="yt-title" maxlength="100" value="${esc(draft.title)}"></div>
    <div class="field"><label for="yt-description">Description</label><textarea id="yt-description" rows="5">${esc(draft.description)}</textarea></div>
    <div class="field"><label for="yt-tags">Tags, with commas</label><input class="input" id="yt-tags"></div>
    <div class="field"><label for="yt-privacy">Who can see it</label><select id="yt-privacy">${PRIVACY.map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select></div>
    <div class="field"><label for="yt-kids">Made for kids</label><select id="yt-kids"><option value="">Choose</option><option value="no">No</option><option value="yes">Yes</option></select></div>
    ${switchRow('yt-ai', 'bot', 'Realistic AI content')}`, `<button class="btn primary" data-act="ytSend">${icon('upload')}Upload</button>`)
}

async function openUpload() {
  const now = await run(api('/api/youtube/status'))
  if (!now.client) return askClient()
  return now.connected ? askDetails(now) : askSignIn(now)
}

on('ytOpen', ({ dataset: { file } }) => {
  target = file
  return openUpload()
})
on('ytClient', askClient)
on('ytConnect', async () => {
  const tab = window.open('about:blank', '_blank')
  try {
    const { url } = await run(post('connect'))
    if (tab) {
      tab.opener = null
      tab.location.href = url
    } else location.href = url
  } catch {
    tab?.close()
  }
})
on('ytDisconnect', async () => {
  await run(post('disconnect'), 'Signed out')
  closeLayer()
})
on('ytSwitch', el => {
  const isOn = el.classList.toggle('on')
  el.setAttribute('aria-checked', String(isOn))
})
on('ytWrite', () => {
  const file = target
  closeLayer()
  openNewRun({ prompt: `Write a title, description and tags for ${file} from its script, show them to me, ask if it is made for kids, then upload it to YouTube as private` })
})
on('ytSend', async el => {
  const kids = $('#yt-kids').value
  if (!kids) return toast('Made for kids?', 'bad')
  el.disabled = true
  try {
    const upload = await run(post('uploads', {
      file: target,
      title: $('#yt-title').value,
      description: $('#yt-description').value,
      tags: $('#yt-tags').value.split(','),
      privacy: $('#yt-privacy').value,
      kids: kids === 'yes',
      ai: $('#yt-ai').classList.contains('on')
    }), 'Upload started')
    if (!uploads.has(upload.id)) uploads.set(upload.id, upload)
    closeLayer()
    drawSlots()
  } finally {
    el.disabled = false
  }
})
on('ytStop', ({ dataset: { id } }) => run(post('stop', { id })))
on('ytResume', ({ dataset: { id } }) => run(post('resume', { id })))
on('ytRemove', async ({ dataset: { id } }) => {
  await run(post('remove', { id }))
  uploads.delete(id)
  drawSlots()
})

subscribe('youtube', ({ upload }) => {
  uploads.set(upload.id, upload)
  drawSlots()
  if (upload.status === 'done') toast(upload.problem || 'Video is on YouTube', upload.problem ? 'bad' : 'ok')
  else if (upload.problem) toast(upload.problem, 'bad')
})
subscribe('youtube-account', () => {
  if (target && $('#layer [data-act=ytConnect]')) openUpload()
})

export const refreshUploads = () => readUploads().catch(error => toast(error.message, 'bad'))
