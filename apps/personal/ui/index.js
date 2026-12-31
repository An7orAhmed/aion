import { $, $$, api, closeLayer, confirmBox, empty, esc, modal, run, safeHref, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { bindSearch, currentPage, match, on, pageOptions, pages, state, top } from '../../shell/ui/shared.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'
import { FILE_KINDS, FILE_TYPES, KINDS, PROFILE, nameOf } from '../shared/fields.js'
import { letterPlain } from '../shared/letter.js'
import { bestPicks, shownProjects } from '../shared/picks.js'
import { bareLink, newestFirst, timeOf } from '../shared/time.js'

const FACTS = 'Read my facts with personal.look first and never invent one.'
const ASKS = {
  cvs: `${FACTS} Make a CV for this job, pick the entries that fit, save it with personal.save and make the PDF.\n\nJob: `,
  letters: `${FACTS} Write a cover letter for this job and save it as a draft with personal.save.\n\nJob: `,
  work: `Add my experience and education with personal.save from this:\n\n`,
  skills: `${FACTS} Suggest skills that my experience and projects show. Save only the ones I agree to.`,
  projects: `${FACTS} Read the code of my projects and write a better name and about for each with personal.save. Keep every claim true to the code.`,
  sites: `Check my websites with personal.look and personal.check and tell me what needs care.`,
  posts: `${FACTS} Write a post and save it as a draft with personal.save.\n\nTopic: `
}
const TONES = { live: 'ok', posted: 'ok', offer: 'ok', interview: 'on', building: 'on', sent: 'on', planned: 'on' }

const wirePrompt = ({ id }) => `This is my portfolio website. AION keeps my projects in aion-portfolio/projects.json with their pictures, inside public or static when the site has one. Make the projects part of the site read that file and show every project with picture, name, about, stack and links, in the design the site has now. Escape the texts. Never edit files in aion-portfolio. Check the result in the browser, do not publish. The website id on the Personal page is ${id}.`

let data = null
let kind = 'cvs'

pageOptions.personal = { layout: () => 'personal-page', onChange: topic => topic === 'personal' && load().catch(() => {}) }

const upper = text => text[0].toUpperCase() + text.slice(1)
const today = () => new Date().toLocaleDateString('en-CA')
const send = (path, body, method = 'POST') => run(api(`/api/personal/${path}`, { method, body }))
const itemOf = el => {
  const { kind: from, id } = el.closest('[data-kind]').dataset
  return { from, id, item: data[from].find(entry => entry.id === id) }
}

const tool = (act, ic, title, more = '') => `<button class="btn sm icon" data-act="${act}" title="${esc(title)}" aria-label="${esc(title)}" ${more}>${icon(ic)}</button>`
const linkTool = (href, ic, title) => safeHref(href) ? `<a class="btn sm icon" href="${esc(safeHref(href))}" target="_blank" rel="noopener noreferrer" title="${esc(title)}" aria-label="${esc(title)}">${icon(ic)}</a>` : ''
const fileTool = (file, ic, title) => file ? tool('open', ic, title, `data-path="${esc(file)}"`) : ''
const chip = (text, tone = '') => `<span class="chip ${tone}">${esc(text)}</span>`
const chipsOf = list => list?.length ? `<div class="chips">${list.map(text => chip(text)).join('')}</div>` : ''
const statusChip = ({ status }) => chip(upper(status), TONES[status])
const textOf = text => text ? `<p class="me-text">${esc(text)}</p>` : ''

const pictureOf = (from, item) => item.picture ? `<img class="me-picture" src="/api/personal/picture?${new URLSearchParams({ kind: from, id: item.id, at: item.picture.at })}" alt="" loading="lazy">` : ''

function card(from, item, { title = nameOf(from, item), sub = '', chips = '', body = '', tools = '', top: head = '', cls = '' } = {}) {
  return `<article class="card me-card ${cls}" data-kind="${from}" data-id="${esc(item.id)}">
    ${head}
    <div class="me-title"><h3 title="${esc(title)}">${esc(title)}</h3>${chips}</div>
    ${sub ? `<div class="small muted">${esc(sub)}</div>` : ''}${body}
    <div class="me-tools">${tools}<span class="sp"></span>${tool('meEdit', 'pencil', 'Edit')}${tool('meRemove', 'trash', 'Delete')}</div>
  </article>`
}

const paperTools = item => `${tool('mePdf', 'printer', item.pdf ? 'Make the PDF again' : 'Make PDF')}${fileTool(item.pdf, 'file', 'Open PDF')}${fileTool(item.file, 'folderOpen', 'Open own file')}${tool('meAttach', 'clip', item.file ? 'Change own file' : 'Add own file')}`
const oldPdf = item => item.pdf && item.changed > item.pdfAt ? chip('Old PDF', 'warn') : ''
const grid = (from, items, details) => `<div class="me-grid">${items.map(item => card(from, item, details(item))).join('')}</div>`

function siteChips({ seen }) {
  if (!seen) return ''
  const days = Number.isFinite(seen.days) ? chip(`SSL ${seen.days} days`, seen.days < 15 ? 'warn' : '') : ''
  return `${chip(seen.up ? 'Up' : 'Down', seen.up ? 'ok' : 'bad')}${days}`
}

function postCard(item) {
  const { options } = KINDS.posts.fields.find(({ key }) => key === 'status')
  const next = options[options.indexOf(item.status) + 1]
  const isDue = item.status === 'planned' && item.date && item.date <= today()
  return card('posts', item, {
    title: item.where.join(', ') || 'Post', chips: isDue ? chip('Due', 'warn') : '', sub: item.date, body: textOf(item.text),
    tools: `${next ? tool('meNext', 'right', `Move to ${next}`, `data-next="${next}"`) : ''}${tool('meCopy', 'copy', 'Copy text')}${linkTool(item.link, 'external', 'Open post')}`
  })
}

const PROBLEM_MAX = 220
const PHOTO_SIDE = 640

function projectCard(item) {
  return {
    cls: item.hidden ? 'off' : '', top: item.picture ? pictureOf('projects', item) : `<div class="me-picture none">${icon('image')}</div>`,
    chips: (item.source && !item.code ? chip('Private') : '') + statusChip(item), body: textOf(item.about) + chipsOf(item.stack),
    tools: `${tool('meShow', item.hidden ? 'eyeOff' : 'eye', item.hidden ? 'Show in portfolio' : 'Hide from portfolio')}${tool('mePaint', 'sparkles', 'AI thumbnail')}${item.picture?.by === 'ai' ? tool('meDraw', 'restore', 'Drawn thumbnail') : ''}${linkTool(item.link, 'external', 'Open')}${linkTool(item.code, 'code', 'Code')}`
  }
}

function siteCard(item) {
  const { url: liveUrl = '', doing = '', problem = '' } = data.now[item.id] || {}
  const { published } = item
  const isBehind = item.fedAt > (published?.at || 0)
  const bad = published?.problem || item.feedProblem || problem || (item.seen?.up === false ? item.seen.problem : '')
  const isFed = item.source && item.wired === false
  const chips = `${doing ? chip(`${doing}…`, 'on') : liveUrl ? chip('Live preview', 'ok') : ''}${siteChips(item)}${item.source && isBehind && !doing ? chip('Not published', 'warn') : ''}`
  const link = liveUrl || item.url
  const picture = item.picture ? pictureOf('sites', item) : `<div class="me-picture none">${icon('globe')}</div>`
  return {
    sub: bareLink(liveUrl || item.url || item.source), chips: '',
    top: `<div class="me-screen">${safeHref(link) ? `<a href="${esc(safeHref(link))}" target="_blank" rel="noopener noreferrer" title="Open">${picture}</a>` : picture}</div>`,
    body: `<div class="chips">${chips}</div>${bad ? `<p class="me-text bad" title="${esc(bad)}">${esc(bad.slice(0, PROBLEM_MAX))}</p>` : ''}${textOf(item.note)}${isFed ? `<button class="btn sm" data-act="meWire">${icon('sparkles')}Connect projects</button>` : ''}`,
    tools: `${item.source ? `<button class="btn sm primary" data-act="mePublish" ${doing ? 'disabled' : ''}>${icon('rocket')}Publish</button>${tool('meLive', liveUrl ? 'stop' : 'play', liveUrl ? 'Stop preview' : 'Live preview', `${doing ? 'disabled' : ''} data-on="${liveUrl ? '' : '1'}"`)}` : ''}${linkTool(item.url, 'external', 'Open')}${linkTool(item.admin, 'lock', 'Admin page')}${item.url ? tool('meCheck', 'pulse', 'Check now') : ''}`
  }
}

const VIEWS = {
  cvs: items => grid('cvs', items, item => {
    const count = key => item[key].length || data[key].length
    return { sub: item.title || data.profile.title, chips: oldPdf(item), body: chipsOf(['work', 'projects', 'skills'].map(key => `${count(key)} ${KINDS[key].label.toLowerCase()}`)), tools: paperTools(item) }
  }),
  letters: items => grid('letters', items, item => ({
    sub: item.date, chips: oldPdf(item) + statusChip(item), body: textOf(item.text),
    tools: `${paperTools(item)}${item.text ? tool('meCopy', 'copy', 'Copy text') : ''}${linkTool(item.link, 'external', 'Open job')}`
  })),
  work: items => `<div class="me-line">${items.toSorted(newestFirst).map(item => card('work', item, {
    title: item.role, sub: [item.place, timeOf(item)].filter(Boolean).join(' · '), chips: chip(upper(item.group)),
    body: item.points.length ? `<ul class="me-points">${item.points.map(point => `<li>${esc(point)}</li>`).join('')}</ul>` : ''
  })).join('')}</div>`,
  skills: items => Object.entries(Object.groupBy(items, ({ group }) => group || 'Other')).map(([group, list]) => `<section class="me-group"><h2>${esc(group)}</h2><div class="me-skills">${list.toSorted((a, b) => b.level - a.level).map(({ id, name, level }) => `<div class="me-skill" data-kind="skills" data-id="${esc(id)}">
    <button data-act="meEdit" title="Edit"><span>${esc(name)}</span><span class="me-level" role="img" aria-label="Level ${level} of 5">${[1, 2, 3, 4, 5].map(step => `<i class="${step <= level ? 'on' : ''}"></i>`).join('')}</span></button>${tool('meRemove', 'x', `Delete ${name}`)}</div>`).join('')}</div></section>`).join(''),
  projects: items => grid('projects', items.toSorted((a, b) => Boolean(a.hidden) - Boolean(b.hidden)), projectCard),
  sites: items => grid('sites', items, siteCard),
  posts: items => `<div class="me-board">${KINDS.posts.fields.find(({ key }) => key === 'status').options.map(status => {
    const list = items.filter(item => item.status === status).toSorted((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
    if (status === 'posted') list.reverse()
    return `<section class="me-column ${list.length ? '' : 'bare'}" data-status="${status}"><h2>${upper(status)}<span class="chip">${list.length}</span></h2>${list.map(postCard).join('')}</section>`
  }).join('')}</div>`
}

function headHtml() {
  const { profile } = data
  const links = PROFILE.filter(({ type, key }) => type === 'link' && safeHref(profile[key])).map(({ key, label }) => `<a class="chip" href="${esc(safeHref(profile[key]))}" target="_blank" rel="noopener noreferrer">${icon(key === 'github' ? 'code' : key === 'linkedin' ? 'users' : 'globe')}${label}</a>`)
  const facts = [['email', 'send'], ['phone', 'phone'], ['city', 'target']].filter(([key]) => profile[key]).map(([key, ic]) => `<button class="chip" data-act="copyText" data-text="${esc(profile[key])}" title="Copy">${icon(ic)}${esc(profile[key])}</button>`)
  const letters = (profile.name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(word => [...word][0].toUpperCase()).join('')
  return `<button class="me-face" data-act="mePhoto" title="${profile.photo ? 'Change photo' : 'Add photo'}" aria-label="${profile.photo ? 'Change photo' : 'Add photo'}">${profile.photo ? `<img src="/api/personal/picture?kind=profile&at=${Number(profile.photo.at)}" alt="">` : letters ? esc(letters) : icon('person')}<span>${icon('camera')}</span></button>
    <div class="me-who"><b>${esc(profile.name || 'Your profile')}</b>${profile.title ? `<span class="muted">${esc(profile.title)}</span>` : ''}<div class="chips">${facts.join('')}${links.join('')}</div></div>
    <button class="btn sm" data-act="meEdit" data-kind="profile">${icon('pencil')}Edit</button>`
}

function draw() {
  const host = $('#main .me-list')
  if (!host) return
  $('#main .me-head').innerHTML = headHtml()
  $('#main .me-tabs').innerHTML = Object.entries(KINDS).map(([id, { label, icon: ic }]) => `<a class="tab ${id === kind ? 'on' : ''}" href="#/personal/${id}">${icon(ic)}<span>${label}</span>${data[id].length ? `<small>${data[id].length}</small>` : ''}</a>`).join('')
  const items = data[kind].filter(item => match(state.ui.q, ...Object.values(item).filter(value => typeof value !== 'object' || Array.isArray(value))))
  host.innerHTML = items.length ? VIEWS[kind](items) : empty(data[kind].length ? 'search' : KINDS[kind].icon, data[kind].length ? 'Nothing found' : `No ${KINDS[kind].label === 'CVs' ? 'CVs' : KINDS[kind].label.toLowerCase()} yet`)
}

async function load() {
  data = await api('/api/personal')
  if (currentPage() === 'personal') draw()
}

pages.personal = async (main, wanted) => {
  const next = Object.hasOwn(KINDS, wanted || '') ? wanted : 'cvs'
  if (next !== kind) state.ui.q = ''
  kind = next
  data = await api('/api/personal')
  if (currentPage() !== 'personal') return
  main.innerHTML = `${top('Personal', { search: 'Search', actions: `<button class="btn" data-act="meAsk" title="Ask AI">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button><button class="btn primary" data-act="meAdd">${icon('plus')}${KINDS[kind].one}</button>` })}
    <header class="card me-head"></header><nav class="tabs me-tabs"></nav><div class="me-list"></div>`
  bindSearch(draw)
  draw()
  if (['projects', 'sites'].includes(kind)) api('/api/personal/sync', { method: 'POST', body: {} }).catch(error => toast(error.message, 'bad'))
  $('.me-tabs .on', main)?.scrollIntoView({ block: 'nearest', inline: 'center' })
}

const INPUTS = {
  long: ({ key, rows = 4, hint = '' }, value) => `<textarea name="${key}" rows="${rows}" placeholder="${esc(hint)}">${esc(value)}</textarea>`,
  lines: ({ key, hint = '' }, value) => `<textarea name="${key}" rows="4" placeholder="${esc(hint)}">${esc((value || []).join('\n'))}</textarea>`,
  tags: ({ key, hint = '' }, value) => `<input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc((value || []).join(', '))}">`,
  choice: ({ key, options }, value) => `<select name="${key}">${options.map(option => `<option value="${option}" ${option === value ? 'selected' : ''}>${upper(option)}</option>`).join('')}</select>`,
  level: ({ key }, value) => `<input type="range" name="${key}" min="1" max="5" step="1" value="${Number(value) || 3}">`,
  date: ({ key }, value) => `<input class="input" type="date" name="${key}" value="${esc(value)}">`,
  picks: ({ key, from }, value) => data[from].length ? `<div class="me-picks">${data[from].map(item => `<label class="chip"><input type="checkbox" name="${key}" value="${esc(item.id)}" ${value?.includes(item.id) ? 'checked' : ''}><span>${esc(nameOf(from, item))}</span></label>`).join('')}</div>` : `<span class="small muted">None yet</span>`
}
INPUTS.folder = ({ key, hint = '' }, value) => `<div class="me-folder"><input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc(value)}"><button type="button" class="btn icon" data-act="meFolder" title="Choose folder" aria-label="Choose folder">${icon('folderOpen')}</button></div>`
const plainInput = ({ key, hint = '' }, value) => `<input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc(value)}">`
const fieldHtml = (field, value) => `<${field.type === 'picks' ? 'div' : 'label'} data-field="${field.key}" class="field me-field ${['long', 'lines', 'picks'].includes(field.type) ? 'wide' : ''}"><span>${field.label}${field.type === 'picks' && !field.isExact ? ' <small class="muted">All when none is picked</small>' : ''}</span>${(INPUTS[field.type] || plainInput)(field, value)}</${field.type === 'picks' ? 'div' : 'label'}>`

function openForm(from, item = {}) {
  const fields = from === 'profile' ? PROFILE : KINDS[from].fields
  const box = modal(from === 'profile' ? 'Profile' : `${item.id ? 'Edit' : 'New'} ${KINDS[from].one}`, `<div class="me-form">${fields.map(field => fieldHtml(field, item[field.key])).join('')}</div><div class="me-problem" role="alert"></div>`, `<button class="btn primary">${icon('check')}Save</button>`)
  box.classList.add('me-modal')
  const button = $('.btn.primary', box)
  const save = async () => {
    if (button.disabled) return
    button.disabled = true
    const values = Object.fromEntries(fields.map(({ key, type }) => [key, type === 'picks' ? $$(`[name="${key}"]:checked`, box).map(({ value }) => value) : $(`[name="${key}"]`, box).value]))
    try {
      await api('/api/personal/items', { method: 'POST', body: { kind: from, item: { ...values, ...(item.id && { id: item.id }) } } })
      if (box.isConnected) closeLayer()
      await load()
    } catch (error) {
      if (!box.isConnected) return toast(error.message, 'bad')
      $('.me-problem', box).textContent = error.message
      button.disabled = false
    }
  }
  button.onclick = save
  box.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing && (event.target.matches('input:not([type=checkbox])') || event.metaKey || event.ctrlKey)) save()
  })
  for (const { key, when: [other, wanted] } of fields.filter(({ when }) => when)) {
    const source = $(`[name="${other}"]`, box)
    const fit = () => ($(`[data-field="${key}"]`, box).hidden = source.value !== wanted)
    source.addEventListener('change', fit)
    fit()
  }
  $('input, textarea, select', box)?.focus()
}

async function busy(el, work) {
  el.disabled = true
  try {
    await work()
    await load()
  } catch {
    await load().catch(() => {})
  } finally {
    el.disabled = false
  }
}

async function squarePhoto(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error('This picture cannot be read')
  })
  const side = Math.min(image.width, image.height)
  const canvas = Object.assign(document.createElement('canvas'), { width: PHOTO_SIDE, height: PHOTO_SIDE })
  const pen = canvas.getContext('2d')
  pen.fillStyle = '#fff'
  pen.fillRect(0, 0, PHOTO_SIDE, PHOTO_SIDE)
  pen.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, PHOTO_SIDE, PHOTO_SIDE)
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9))
}

async function savePhoto(file) {
  const res = await fetch('/api/personal/photo', { method: 'POST', headers: { 'content-type': 'image/jpeg', 'x-aion': '1' }, body: await squarePhoto(file) })
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
}

function pickPhoto(el) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' })
  input.onchange = () => busy(el, () => run(savePhoto(input.files[0]), 'Photo added'))
  input.click()
}

on('mePhoto', (el, event) => {
  if (!data.profile.photo) return pickPhoto(el)
  openPopMenu(event, [
    { icon: 'image', label: 'Change photo', run: () => pickPhoto(el) },
    { icon: 'trash', label: 'Remove photo', danger: true, run: () => busy(el, () => run(api('/api/personal/photo', { method: 'DELETE' }), 'Photo removed')) }
  ])
})
on('meAdd', () => openForm(kind, kind === 'letters' ? { projects: bestPicks(data.projects) } : {}))
on('meAsk', () => openNewRun({ prompt: ASKS[kind] }))
on('meEdit', el => {
  if (el.dataset.kind === 'profile') return openForm('profile', data.profile)
  const { from, item } = itemOf(el)
  if (item) openForm(from, item)
})
on('meRemove', async el => {
  const { from, id, item } = itemOf(el)
  if (!item || !await confirmBox(`Delete this ${KINDS[from].one}?`, nameOf(from, item))) return
  await busy(el, () => send('items', { kind: from, id }, 'DELETE'))
})
on('meNext', el => {
  const { from, id } = itemOf(el)
  return busy(el, () => send('items', { kind: from, item: { id, status: el.dataset.next } }))
})
on('mePdf', el => {
  const { from, id } = itemOf(el)
  return busy(el, async () => {
    await send('pdf', { kind: from, id })
    toast('PDF is ready')
  })
})
on('meCheck', el => {
  const { id } = itemOf(el)
  return busy(el, () => send('check', { id }))
})
on('meCopy', el => {
  const { from, item } = itemOf(el)
  return run(navigator.clipboard.writeText(from === 'letters' ? letterPlain(item, shownProjects(data.projects)) : item.text), 'Copied').catch(() => {})
})
on('meShow', el => {
  const { id, item } = itemOf(el)
  return busy(el, () => send('show', { id, shown: Boolean(item.hidden) }))
})
on('mePaint', async el => {
  const { id, item } = itemOf(el)
  if (!item.code && !await confirmBox('AI thumbnail?', 'Name, about and stack of this private project go to Gemini.', 'Make it')) return
  toast('Making the thumbnail')
  await busy(el, () => send('paint', { id, ai: true }))
})
on('meDraw', el => busy(el, () => send('paint', { id: itemOf(el).id })))
on('meLive', el => busy(el, () => send('live', { id: itemOf(el).id, on: Boolean(el.dataset.on) })))
on('meWire', el => {
  const { item } = itemOf(el)
  openNewRun({ project: item.source, prompt: wirePrompt(item) })
})
on('mePublish', async el => {
  const { id, item } = itemOf(el)
  const place = item.host === 'server' ? item.server || 'your server' : 'Vercel'
  if (!await confirmBox(`Publish ${item.name}?`, `Online for everyone, with ${place}.`, 'Publish')) return
  await busy(el, async () => {
    const { url, up } = await send('publish', { id })
    toast(up === false ? `Published, but ${bareLink(url)} does not answer` : 'Published', up === false ? 'bad' : undefined)
  })
})
on('meFolder', async el => {
  const input = $('input', el.parentElement)
  const picked = await run(api('/api/pick-folder', { method: 'POST', body: { start: input.value } })).catch(() => null)
  if (picked?.path) input.value = picked.path
})
on('meAttach', el => {
  const { from, id } = itemOf(el)
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: FILE_TYPES.join(',') })
  input.onchange = () => busy(el, () => run((async () => {
    const [file] = input.files
    const res = await fetch(`/api/personal/file?${new URLSearchParams({ kind: from, id, name: file.name })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-aion': '1' }, body: file })
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
  })(), 'File added'))
  input.click()
})
