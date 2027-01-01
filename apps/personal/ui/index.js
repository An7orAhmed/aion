import { $, $$, api, closeLayer, confirmBox, empty, esc, modal, run, safeHref, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { md } from '../../shell/ui/md.js'
import { printPage } from '../../shell/ui/print.js'
import { bindSearch, currentPage, match, nav, on, pageOptions, pages, state, top } from '../../shell/ui/shared.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'
import { greeting } from '../../ai-agents/shared/companion.js'
import { CV_ACCENTS, CV_PHOTO_MODES, CV_SHEET_CSS, CV_TEMPLATES, pickAccent, pickTemplate, renderCvMarkup } from '../../papers/shared/cv-templates.js'
import { cvOf } from '../shared/cv.js'
import { FILE_TYPES, JOB_NAMES, JOB_STAGES, KINDS, PROFILE, nameOf } from '../shared/fields.js'
import { letterPlain } from '../shared/letter.js'
import { bestPicks, shownProjects } from '../shared/picks.js'
import { bareLink, newestFirst, timeOf } from '../shared/time.js'

const FACTS = 'Read my facts with personal.look first and never invent one.'
const ASKS = {
  cvs: `${FACTS} Make a CV for this job, pick the entries that fit, save it with personal.save and make the PDF.\n\nJob: `,
  letters: `${FACTS} Write a cover letter for this job and save it as a draft with personal.save.\n\nJob: `,
  jobs: `Read my jobs with personal.look kind=jobs and tell me which one needs a follow up, and what to prepare next.`,
  work: `Add my experience and education with personal.save from this:\n\n`,
  skills: `${FACTS} Suggest skills that my experience and projects show. Save only the ones I agree to.`,
  projects: `${FACTS} Read the code of my projects and write a better name and about for each with personal.save. Keep every claim true to the code.`,
  sites: `Check my websites with personal.look and personal.check and tell me what needs care.`
}
const TONES = { live: 'ok', offer: 'ok', interview: 'on', building: 'on', sent: 'on' }
const WORK_TONES = { job: 'on', education: 'ok', certificate: 'warn' }
const JOB_TONES = { applied: 'on', call: 'on', interview: 'on', offer: 'ok', accepted: 'ok', rejected: 'bad' }
const SKILL_GROUPS = [
  [/embedded|hardware|firmware|mcu|pcb|iot/i, 'cpu', 'var(--series-2)'],
  [/protocol|network|comm|radio|wireless/i, 'wifi', 'var(--series-3)'],
  [/mobile|flutter|android|ios|app/i, 'phone', 'var(--accent)'],
  [/web|backend|front|cloud|api/i, 'globe', 'var(--syn-fn)'],
  [/data|database|sql|ml|ai|analytics/i, 'db', 'var(--series-4)'],
  [/language/i, 'msg', 'var(--good)'],
  [/engineer|tool|design|test|dev/i, 'wrench', 'var(--syn-kw)']
]
const PROBLEM_MAX = 220
const PHOTO_SIDE = 640

const wirePrompt = ({ id }) => `This is my portfolio website. AION keeps my projects in aion-portfolio/projects.json with their pictures, inside public or static when the site has one. Make the projects part of the site read that file and show every project with picture, name, about, stack and links, in the design the site has now. Escape the texts. Never edit files in aion-portfolio. Check the result in the browser, do not publish. The website id on the Personal page is ${id}.`

let data = null
let kind = 'jobs'
let skillFilter = 'all'
let jobFilter = 'all'

pageOptions.personal = { layout: () => 'personal-page', onChange: topic => topic === 'personal' && state.personalEnabled && load().catch(() => {}) }

const upper = text => text[0].toUpperCase() + text.slice(1)
const send = (path, body, method = 'POST') => run(api(`/api/personal/${path}`, { method, body }))
const itemOf = el => {
  const { kind: from, id } = el.closest('[data-kind]').dataset
  return { from, id, item: data[from].find(entry => entry.id === id) }
}
const profilePhotoUrl = () => data?.profile?.photo ? `/api/personal/picture?kind=profile&at=${Number(data.profile.photo.at)}` : ''

function ensureCvStyle() {
  if (document.getElementById('me-cv-style')) return
  const style = document.createElement('style')
  style.id = 'me-cv-style'
  style.textContent = CV_SHEET_CSS
  document.head.append(style)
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
    ${sub ? `<div class="small muted me-sub">${esc(sub)}</div>` : ''}${body}
    <div class="me-tools">${tools}<span class="sp"></span>${tool('meEdit', 'pencil', 'Edit')}${tool('meRemove', 'trash', 'Delete')}</div>
  </article>`
}

const paperTools = item => `${tool('mePreview', 'eye', 'Preview')}${tool('mePdf', 'printer', item.pdf ? 'Make the PDF again' : 'Make PDF')}${fileTool(item.pdf, 'file', 'Open PDF')}${fileTool(item.file, 'folderOpen', 'Open own file')}${tool('meAttach', 'clip', item.file ? 'Change own file' : 'Add own file')}`
const oldPdf = item => item.pdf && item.changed > item.pdfAt ? chip('Old PDF', 'warn') : ''
const grid = (from, items, details, cls = '') => `<div class="me-grid ${cls}">${items.map(item => card(from, item, details(item))).join('')}</div>`

function siteChips({ seen }) {
  if (!seen) return ''
  const days = Number.isFinite(seen.days) ? chip(`SSL ${seen.days} days`, seen.days < 15 ? 'warn' : '') : ''
  return `${chip(seen.up ? 'Up' : 'Down', seen.up ? 'ok' : 'bad')}${days}`
}

function cvMiniHtml(item) {
  const tpl = pickTemplate(item.template)
  const acc = pickAccent(item.accent)
  const sheet = renderCvMarkup(cvOf(data, item, { photo: profilePhotoUrl() }))
  return `<div class="me-cv-stage" role="button" tabindex="0" data-act="mePreview" aria-label="Preview ${esc(item.name)}">
    <div class="me-cv-paper">${sheet}</div>
    <span class="me-cv-badge"><i style="background:${acc.hex}"></i>${esc(tpl.label)}</span>
    <span class="me-cv-hover">${icon('eye')}Preview</span>
  </div>`
}

function projectCard(item) {
  return {
    cls: `me-proj-card ${item.hidden ? 'off' : ''}`,
    top: `<div class="me-media-wrap">${item.picture ? pictureOf('projects', item) : `<div class="me-picture none">${icon('image')}</div>`}<div class="me-media-badges">${item.source && !item.code ? chip('Private') : ''}${statusChip(item)}</div></div>`,
    body: textOf(item.about) + chipsOf(item.stack),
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
  const domain = bareLink(liveUrl || item.url || item.source)
  const picture = item.picture ? pictureOf('sites', item) : `<div class="me-picture none">${icon('globe')}</div>`
  const chrome = `<div class="me-browser-bar"><i></i><i></i><i></i><span>${esc(domain || 'Website')}</span></div>`
  return {
    cls: 'me-site-card',
    sub: domain,
    top: `<div class="me-screen">${chrome}${safeHref(link) ? `<a href="${esc(safeHref(link))}" target="_blank" rel="noopener noreferrer" title="Open">${picture}</a>` : picture}</div>`,
    body: `<div class="chips">${chips}</div>${bad ? `<p class="me-text bad" title="${esc(bad)}">${esc(bad.slice(0, PROBLEM_MAX))}</p>` : ''}${textOf(item.note)}${isFed ? `<button class="btn sm" data-act="meWire">${icon('sparkles')}Connect projects</button>` : ''}`,
    tools: `${item.source ? `<button class="btn sm primary" data-act="mePublish" ${doing ? 'disabled' : ''}>${icon('rocket')}Publish</button>${tool('meLive', liveUrl ? 'stop' : 'play', liveUrl ? 'Stop preview' : 'Live preview', `${doing ? 'disabled' : ''} data-on="${liveUrl ? '' : '1'}"`)}` : ''}${linkTool(item.url, 'external', 'Open')}${linkTool(item.admin, 'lock', 'Admin page')}${item.url ? tool('meCheck', 'pulse', 'Check now') : ''}`
  }
}

function skillMeta(group) {
  const hit = SKILL_GROUPS.find(([pattern]) => pattern.test(group))
  return hit ? { glyph: hit[1], color: hit[2] } : { glyph: 'star', color: 'var(--accent)' }
}

function skillsView(items) {
  const counts = { all: items.length, 5: 0, 4: 0, 3: 0 }
  for (const { level } of items) {
    if (level >= 5) counts[5]++
    else if (level === 4) counts[4]++
    else counts[3]++
  }
  const active = skillFilter !== 'all' && !counts[skillFilter] ? 'all' : skillFilter
  const shown = active === 'all' ? items : items.filter(({ level }) => active === '5' ? level >= 5 : active === '4' ? level === 4 : level <= 3)
  const filters = [
    ['all', 'All', counts.all],
    ['5', 'Expert', counts[5]],
    ['4', 'Strong', counts[4]],
    ['3', 'Core', counts[3]]
  ].filter(([key, , total]) => key === 'all' || total > 0)
  const bar = `<div class="me-skill-bar">
    <div class="me-skill-filters" role="group" aria-label="Filter skills by level">${filters.map(([key, label, total]) => `<button type="button" class="me-filter-pill ${active === key ? 'on' : ''}" data-act="meSkillFilter" data-level="${key}"><span>${label}</span><small>${total}</small></button>`).join('')}</div>
    <div class="me-skill-legend small muted"><span class="me-dot-5"></span>Expert<i>·</i><span class="me-dot-4"></span>Strong<i>·</i><span class="me-dot-3"></span>Core</div>
  </div>`
  const groups = Object.entries(Object.groupBy(shown, ({ group }) => group || 'Other')).toSorted((a, b) => b[1].length - a[1].length)
  const cards = groups.map(([group, list]) => {
    const { glyph, color } = skillMeta(group)
    const pills = list.toSorted((a, b) => b.level - a.level || a.name.localeCompare(b.name)).map(({ id, name, level }) => `<div class="me-skill ${level >= 5 ? 'is-top' : level === 4 ? 'is-strong' : ''}" data-kind="skills" data-id="${esc(id)}">
      <button type="button" class="me-skill-main" data-act="meEdit" title="Edit ${esc(name)} · Level ${level} of 5">
        <span class="me-skill-name">${esc(name)}</span>
        <span class="me-level" role="img" aria-label="Level ${level} of 5">${[1, 2, 3, 4, 5].map(step => `<i class="${step <= level ? 'on' : ''}"></i>`).join('')}</span>
      </button>
      <button type="button" class="me-skill-x" data-act="meRemove" title="Delete ${esc(name)}" aria-label="Delete ${esc(name)}">${icon('x')}</button>
    </div>`).join('')
    return `<section class="card me-skill-card" style="--sg-accent:${color}">
      <header class="me-skill-head">
        <span class="me-skill-ico">${icon(glyph)}</span>
        <h2>${esc(group)}</h2>
        <span class="chip">${list.length}</span>
        <button type="button" class="btn sm icon me-skill-add" data-act="meAddSkill" data-group="${esc(group)}" title="Add to ${esc(group)}" aria-label="Add to ${esc(group)}">${icon('plus')}</button>
      </header>
      <div class="me-skill-wrap">${pills}</div>
    </section>`
  }).join('')
  return `${bar}<div class="me-skill-groups">${cards}</div>`
}

const dayText = day => new Date(`${day}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

function prepChip({ prep, run: runId, readyAt }) {
  if (!prep) return ''
  const open = (inner, tone = '') => `<button class="chip me-prep ${tone}" data-act="runOpen" data-id="${esc(runId)}" title="${esc(prep.error || 'Open chat')}">${inner}</button>`
  if (prep.isActive) return open('<span class="spin sm"></span>Preparing', 'on')
  return readyAt ? '' : open(`${icon('alert')}${prep.status === 'stopped' ? 'Stopped' : 'Not ready'}`, 'warn')
}

function jobCard(item) {
  const isBusy = Boolean(item.prep?.isActive)
  const days = [['applied', item.applied], ...Object.entries(item.days || {})].filter(([, day]) => day)
  const paper = (key, act, ic, label) => item[key] ? `<button class="btn sm" data-act="${act}" data-paper="${key}">${icon(ic)}${label}</button>` : ''
  const papers = `${paper('cv', 'meJobPaper', 'file', 'CV')}${paper('letter', 'meJobPaper', 'msg', 'Letter')}${paper('guide', 'meGuide', 'book', 'Interview')}`
  return {
    cls: `me-job-card ${item.status === 'rejected' ? 'off' : ''}`,
    title: item.company,
    sub: item.role,
    chips: prepChip(item),
    body: `<select class="me-stage ${JOB_TONES[item.status] || ''}" data-job-status aria-label="Status of ${esc(nameOf('jobs', item))}">${JOB_STAGES.map(stage => `<option value="${stage}" ${stage === item.status ? 'selected' : ''}>${JOB_NAMES[stage]}</option>`).join('')}</select>
      ${days.length ? `<ol class="me-days">${days.map(([stage, day]) => `<li class="${JOB_TONES[stage] || ''}"><span>${JOB_NAMES[stage]}</span><b>${esc(dayText(day))}</b></li>`).join('')}</ol>` : ''}
      ${textOf(item.about)}${item.note ? `<div class="me-letter-snippet">${textOf(item.note)}</div>` : ''}${papers ? `<div class="me-papers">${papers}</div>` : ''}`,
    tools: `<button class="btn sm ${item.readyAt ? '' : 'primary'}" data-act="mePrepare" ${isBusy ? 'disabled' : ''}>${icon('sparkles')}${item.readyAt ? 'Prepare again' : 'Prepare'}</button>${linkTool(item.link, 'external', 'Open job')}${linkTool(item.site, 'globe', 'Company website')}`
  }
}

function jobsView(items) {
  const counts = Object.groupBy(items, ({ status }) => status)
  const active = counts[jobFilter] ? jobFilter : 'all'
  const pills = [['all', 'All', items.length], ...JOB_STAGES.filter(stage => counts[stage]).map(stage => [stage, JOB_NAMES[stage], counts[stage].length])]
  const shown = (active === 'all' ? items : counts[active]).toSorted((a, b) => (a.status === 'rejected') - (b.status === 'rejected') || b.changed - a.changed)
  return `<div class="me-skill-bar"><div class="me-skill-filters" role="group" aria-label="Filter jobs by status">${pills.map(([key, label, total]) => `<button type="button" class="me-filter-pill ${active === key ? 'on' : ''}" data-act="meJobFilter" data-stage="${key}"><span>${label}</span><small>${total}</small></button>`).join('')}</div></div>${grid('jobs', shown, jobCard, 'me-cv-grid')}`
}

const VIEWS = {
  cvs: items => grid('cvs', items, item => {
    const count = key => item[key].length || data[key].length
    return {
      cls: 'me-cv-card',
      top: cvMiniHtml(item),
      sub: item.title || data.profile.title,
      chips: oldPdf(item),
      body: chipsOf(['work', 'projects', 'skills'].map(key => `${count(key)} ${KINDS[key].label.toLowerCase()}`)),
      tools: paperTools(item)
    }
  }, 'me-cv-grid'),
  letters: items => grid('letters', items, item => ({
    cls: 'me-letter-card',
    sub: item.date,
    chips: oldPdf(item) + statusChip(item),
    body: `<div class="me-letter-snippet">${textOf(item.text)}</div>`,
    tools: `${paperTools(item)}${item.text ? tool('meCopy', 'copy', 'Copy text') : ''}${linkTool(item.link, 'external', 'Open job')}`
  })),
  jobs: jobsView,
  work: items => `<div class="me-line">${items.toSorted(newestFirst).map(item => `<div class="me-node" data-group="${esc(item.group)}">${card('work', item, {
    title: item.role,
    sub: item.place,
    chips: `${timeOf(item) ? chip(timeOf(item)) : ''}${chip(upper(item.group), WORK_TONES[item.group] || '')}`,
    body: item.points.length ? `<ul class="me-points">${item.points.map(point => `<li>${esc(point)}</li>`).join('')}</ul>` : ''
  })}</div>`).join('')}</div>`,
  skills: skillsView,
  projects: items => grid('projects', items.toSorted((a, b) => Boolean(a.hidden) - Boolean(b.hidden)), projectCard),
  sites: items => grid('sites', items, siteCard)
}

function greetingBanner(name) {
  const now = Date.now()
  const hour = new Date(now).getHours()
  const glyph = hour < 5 || hour >= 22 ? 'moon' : hour < 17 ? 'sun' : 'sparkles'
  const first = String(name || '').trim().split(/\s+/)[0]
  const line = greeting(now, 0)
  const text = !first ? line : /[?!]$/.test(line) ? `${line.slice(0, -1)}, ${first}${line.slice(-1)}` : `${line}, ${first}`
  return `<div class="me-greet">${icon(glyph)}<span>${esc(text)}</span></div>`
}

function headHtml() {
  const { profile } = data
  const links = PROFILE.filter(({ type, key }) => type === 'link' && safeHref(profile[key])).map(({ key, label }) => `<a class="chip me-chip-${key}" href="${esc(safeHref(profile[key]))}" target="_blank" rel="noopener noreferrer">${icon(key === 'github' ? 'code' : key === 'linkedin' ? 'users' : 'globe')}${label}</a>`)
  const facts = [['email', 'send'], ['phone', 'phone'], ['city', 'target']].filter(([key]) => profile[key]).map(([key, ic]) => `<button class="chip me-chip-${key}" data-act="copyText" data-text="${esc(profile[key])}" title="Copy">${icon(ic)}${esc(profile[key])}</button>`)
  const letters = (profile.name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(word => [...word][0].toUpperCase()).join('')
  const stats = Object.entries(KINDS).map(([id, { label, icon: ic }]) => `<a class="me-stat ${id === kind ? 'on' : ''}" href="#/personal/${id}" ${id === kind ? 'aria-current="page"' : ''}>${icon(ic)}<b>${data[id].length}</b><span>${esc(label)}</span></a>`).join('')
  return `<div class="me-hero-top">
      <button class="me-face" data-act="mePhoto" title="${profile.photo ? 'Change photo' : 'Add photo'}" aria-label="${profile.photo ? 'Change photo' : 'Add photo'}">${profile.photo ? `<img src="${profilePhotoUrl()}" alt="">` : letters ? esc(letters) : icon('person')}<span>${icon('camera')}</span></button>
      <div class="me-who">
        ${greetingBanner(profile.name)}
        <div class="me-name-row"><b>${esc(profile.name || 'Your profile')}</b>${profile.title ? `<span class="me-role-pill">${esc(profile.title)}</span>` : ''}</div>
        ${profile.about ? `<p class="me-bio">${esc(profile.about)}</p>` : ''}
        <div class="chips">${facts.join('')}${links.join('')}</div>
      </div>
      <div class="me-hero-act">
        <button class="btn sm" data-act="meEdit" data-kind="profile">${icon('pencil')}Edit</button>
      </div>
    </div>
    <nav class="me-stats" aria-label="Personal">${stats}</nav>`
}

function draw() {
  const host = $('#main .me-list')
  if (!host) return
  $('#main .me-head').innerHTML = headHtml()
  const items = data[kind].filter(item => match(state.ui.q, ...Object.values(item).filter(value => typeof value !== 'object' || Array.isArray(value))))
  host.innerHTML = items.length ? VIEWS[kind](items) : empty(data[kind].length ? 'search' : KINDS[kind].icon, data[kind].length ? 'Nothing found' : `No ${KINDS[kind].label === 'CVs' ? 'CVs' : KINDS[kind].label.toLowerCase()} yet`)
  fitCvMinis(host)
}

function fitCvMinis(host) {
  for (const stage of $$('.me-cv-stage', host)) {
    const paper = $('.me-cv-paper', stage)
    if (!paper) continue
    const scale = Math.max(0.24, (stage.clientWidth - 20) / 794)
    paper.style.setProperty('--mini-scale', scale.toFixed(4))
  }
}

async function load() {
  data = await api('/api/personal')
  if (currentPage() === 'personal') draw()
}

pages.personal = async (main, wanted) => {
  if (!state.personalEnabled) {
    main.innerHTML = `${top('Personal')}${empty('person', 'Personal is off')}<div class="me-off"><button class="btn primary" data-act="meTurnOn">${icon('power')}Turn on</button></div>`
    return
  }
  ensureCvStyle()
  const next = Object.hasOwn(KINDS, wanted || '') ? wanted : 'jobs'
  if (next !== kind) state.ui.q = ''
  kind = next
  data = await api('/api/personal')
  if (currentPage() !== 'personal') return
  main.innerHTML = `${top('Personal', { search: 'Search', actions: `<button class="btn" data-act="meAnalyze" title="Analyze your AION projects and runs to update your portfolio">${icon('pulse')}<span class="hide-sm">Sync work</span></button><button class="btn" data-act="meAsk" title="Ask AI">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button><button class="btn primary" data-act="meAdd">${icon('plus')}${KINDS[kind].one}</button>` })}
    <header class="card me-head"></header><div class="me-list"></div>`
  bindSearch(draw)
  draw()
  if (['projects', 'sites'].includes(kind)) api('/api/personal/sync', { method: 'POST', body: {} }).catch(error => toast(error.message, 'bad'))
}

document.addEventListener('keydown', event => {
  if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('.me-cv-stage')) {
    event.preventDefault()
    event.target.click()
  }
})

document.addEventListener('change', event => {
  const select = event.target.closest?.('[data-job-status]')
  if (!select) return
  const { id } = itemOf(select)
  busy(select, () => send('items', { kind: 'jobs', item: { id, status: select.value } }))
})

window.addEventListener('resize', () => {
  if (currentPage() === 'personal') fitCvMinis($('#main .me-list') || document)
})

function openCvPreview(cvId) {
  ensureCvStyle()
  const findCv = () => data.cvs.find(entry => entry.id === cvId)
  const item = findCv()
  if (!item) return
  let current = {
    template: pickTemplate(item.template).id,
    accent: pickAccent(item.accent).id,
    photo: CV_PHOTO_MODES.includes(item.photo) ? item.photo : 'auto'
  }
  const tplButtons = CV_TEMPLATES.map(tpl => `<button type="button" class="me-tpl-btn ${tpl.id === current.template ? 'on' : ''}" data-tpl="${tpl.id}"><b>${esc(tpl.label)}</b><span>${esc(tpl.tag)}</span></button>`).join('')
  const swatchButtons = CV_ACCENTS.map(acc => `<button type="button" class="me-swatch ${acc.id === current.accent ? 'on' : ''}" data-acc="${acc.id}" title="${esc(acc.label)}" aria-label="${esc(acc.label)}" style="--sw:${acc.hex}"></button>`).join('')
  const photoButtons = CV_PHOTO_MODES.map(mode => `<button type="button" class="me-seg-btn ${mode === current.photo ? 'on' : ''}" data-photo="${mode}">${upper(mode)}</button>`).join('')
  const body = `<div class="me-pv-bar">
      <div class="me-tpl-strip" role="group" aria-label="CV template">${tplButtons}</div>
      <div class="me-pv-opts">
        <div class="me-swatches" role="group" aria-label="Accent color">${swatchButtons}</div>
        <div class="me-seg" role="group" aria-label="Photo">${photoButtons}</div>
        <span class="me-pv-state small muted" aria-live="polite"></span>
      </div>
    </div>
    <div class="me-pv-desk"><div class="me-pv-wrap"><div class="me-pv-page"></div></div></div>`
  const footer = `<button type="button" class="btn" id="me-pv-edit">${icon('pencil')}Edit</button>
    <button type="button" class="btn" id="me-pv-open" ${item.pdf ? '' : 'hidden'}>${icon('file')}Open PDF</button>
    <button type="button" class="btn primary" id="me-pv-pdf">${icon('printer')}Make PDF</button>`
  const box = modal(item.name, body, footer)
  box.classList.add('me-modal', 'me-pv-modal')
  const pageEl = $('.me-pv-page', box)
  const wrapEl = $('.me-pv-wrap', box)
  const deskEl = $('.me-pv-desk', box)
  const stateEl = $('.me-pv-state', box)
  const openBtn = $('#me-pv-open', box)
  const pdfBtn = $('#me-pv-pdf', box)
  const editBtn = $('#me-pv-edit', box)

  const scaleSheet = () => {
    const avail = Math.max(240, deskEl.clientWidth - 36)
    const scale = Math.min(1, avail / 794)
    pageEl.style.transform = scale < 1 ? `scale(${scale.toFixed(4)})` : ''
    wrapEl.style.width = `${Math.round(794 * scale)}px`
    wrapEl.style.height = `${Math.ceil(pageEl.scrollHeight * scale)}px`
  }

  const paint = () => {
    const latest = findCv() || item
    pageEl.innerHTML = renderCvMarkup(cvOf(data, { ...latest, ...current }, { photo: profilePhotoUrl() }))
    openBtn.hidden = !latest.pdf
    if (latest.pdf) openBtn.dataset.path = latest.pdf
    requestAnimationFrame(scaleSheet)
  }

  let saving = 0
  const persist = async () => {
    const token = ++saving
    stateEl.textContent = 'Saving…'
    try {
      await api('/api/personal/items', { method: 'POST', body: { kind: 'cvs', item: { id: cvId, ...current } } })
      await load()
      if (token === saving && box.isConnected) stateEl.textContent = 'Saved'
    } catch (error) {
      if (box.isConnected) stateEl.textContent = error.message
      toast(error.message, 'bad')
    }
  }

  box.addEventListener('click', event => {
    const tplBtn = event.target.closest('[data-tpl]')
    if (tplBtn) {
      current.template = tplBtn.dataset.tpl
      for (const el of $$('[data-tpl]', box)) el.classList.toggle('on', el === tplBtn)
      paint()
      persist()
      return
    }
    const accBtn = event.target.closest('[data-acc]')
    if (accBtn) {
      current.accent = accBtn.dataset.acc
      for (const el of $$('[data-acc]', box)) el.classList.toggle('on', el === accBtn)
      paint()
      persist()
      return
    }
    const phBtn = event.target.closest('[data-photo]')
    if (phBtn) {
      current.photo = phBtn.dataset.photo
      for (const el of $$('[data-photo]', box)) el.classList.toggle('on', el === phBtn)
      paint()
      persist()
    }
  })

  openBtn.onclick = () => {
    const latest = findCv()
    if (!latest?.pdf) return
    closeLayer()
    const trigger = document.createElement('button')
    trigger.dataset.act = 'open'
    trigger.dataset.path = latest.pdf
    document.body.append(trigger)
    trigger.click()
    trigger.remove()
  }

  pdfBtn.onclick = async () => {
    pdfBtn.disabled = true
    stateEl.textContent = 'Making PDF…'
    try {
      await send('pdf', { kind: 'cvs', id: cvId })
      await load()
      toast('PDF is ready')
      if (box.isConnected) {
        stateEl.textContent = 'PDF ready'
        paint()
      }
    } finally {
      if (box.isConnected) pdfBtn.disabled = false
    }
  }

  editBtn.onclick = () => {
    const latest = findCv() || item
    closeLayer()
    openForm('cvs', latest)
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(scaleSheet) : null
  ro?.observe(deskEl)
  const observer = new MutationObserver(() => {
    if (!box.isConnected) {
      ro?.disconnect()
      observer.disconnect()
    }
  })
  observer.observe($('#layer'), { childList: true })
  paint()
}

function openLetterPreview(letterId) {
  const item = data.letters.find(entry => entry.id === letterId)
  if (!item) return
  const plain = letterPlain(item, shownProjects(data.projects))
  const body = `<div class="me-pv-desk"><article class="me-letter-sheet"><header><h3>${esc(nameOf('letters', item))}</h3>${item.date ? `<span class="small muted">${esc(item.date)}</span>` : ''}</header><div class="me-letter-body">${esc(plain)}</div></article></div>`
  const footer = `<button type="button" class="btn" id="me-lp-copy">${icon('copy')}Copy</button>
    <button type="button" class="btn primary" id="me-lp-pdf">${icon('printer')}Make PDF</button>`
  const box = modal(nameOf('letters', item), body, footer)
  box.classList.add('me-modal', 'me-pv-modal')
  $('#me-lp-copy', box).onclick = () => run(navigator.clipboard.writeText(plain), 'Copied').catch(() => {})
  $('#me-lp-pdf', box).onclick = async () => {
    const btn = $('#me-lp-pdf', box)
    btn.disabled = true
    try {
      await send('pdf', { kind: 'letters', id: letterId })
      await load()
      toast('PDF is ready')
    } finally {
      if (box.isConnected) btn.disabled = false
    }
  }
}

async function prepareJob(id) {
  await api('/api/personal/prepare', { method: 'POST', body: { id } })
  toast('AI checks the company and writes your papers')
  await load()
}

async function openGuide(id) {
  const { file, text } = await run(api(`/api/personal/notes?${new URLSearchParams({ id })}`))
  const item = data.jobs.find(entry => entry.id === id)
  const box = modal(nameOf('jobs', item), `<div class="msg md me-guide">${md(text)}</div>`, `<button class="btn" id="me-guide-copy">${icon('copy')}Copy</button><button class="btn" id="me-guide-print">${icon('printer')}Print</button><button class="btn primary" data-act="open" data-path="${esc(file)}">${icon('pencil')}Edit</button>`)
  box.classList.add('me-modal', 'me-pv-modal')
  $('#me-guide-copy', box).onclick = () => run(navigator.clipboard.writeText(text), 'Copied').catch(() => {})
  $('#me-guide-print', box).onclick = () => run(printPage(`<div class="md me-print">${md(text, { headingShift: 0 })}</div>`, file.split('/').pop().replace(/\.md$/, ''))).catch(() => {})
}

const INPUTS = {
  long: ({ key, rows = 4, hint = '' }, value) => `<textarea name="${key}" rows="${rows}" placeholder="${esc(hint)}">${esc(value)}</textarea>`,
  lines: ({ key, hint = '' }, value) => `<textarea name="${key}" rows="4" placeholder="${esc(hint)}">${esc((value || []).join('\n'))}</textarea>`,
  tags: ({ key, hint = '' }, value) => `<input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc((value || []).join(', '))}">`,
  pick: ({ key, from }, value) => `<select name="${key}"><option value="">None</option>${data[from].map(item => `<option value="${esc(item.id)}" ${item.id === value ? 'selected' : ''}>${esc(nameOf(from, item))}</option>`).join('')}</select>`,
  choice: ({ key, options, names = {} }, value) => `<select name="${key}">${options.map(option => `<option value="${option}" ${option === value ? 'selected' : ''}>${esc(names[option] || upper(option))}</option>`).join('')}</select>`,
  level: ({ key }, value) => `<input type="range" name="${key}" min="1" max="5" step="1" value="${Number(value) || 3}">`,
  date: ({ key }, value) => `<input class="input" type="date" name="${key}" value="${esc(value)}">`,
  picks: ({ key, from }, value) => data[from].length ? `<div class="me-picks">${data[from].map(item => `<label class="chip"><input type="checkbox" name="${key}" value="${esc(item.id)}" ${value?.includes(item.id) ? 'checked' : ''}><span>${esc(nameOf(from, item))}</span></label>`).join('')}</div>` : `<span class="small muted">None yet</span>`
}
INPUTS.folder = ({ key, hint = '' }, value) => `<div class="me-folder"><input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc(value)}"><button type="button" class="btn icon" data-act="meFolder" title="Choose folder" aria-label="Choose folder">${icon('folderOpen')}</button></div>`
const plainInput = ({ key, hint = '' }, value) => `<input class="input" name="${key}" placeholder="${esc(hint)}" value="${esc(value)}">`
const fieldHtml = (field, value) => `<${field.type === 'picks' ? 'div' : 'label'} data-field="${field.key}" class="field me-field ${['long', 'lines', 'picks'].includes(field.type) ? 'wide' : ''}"><span>${field.label}${field.type === 'picks' && !field.isExact ? ' <small class="muted">All when none is picked</small>' : ''}</span>${(INPUTS[field.type] || plainInput)(field, value)}</${field.type === 'picks' ? 'div' : 'label'}>`

function openForm(from, item = {}) {
  const fields = (from === 'profile' ? PROFILE : KINDS[from].fields).filter(({ isLater }) => !isLater || item.id)
  const canPrepare = from === 'jobs' && !item.id
  const box = modal(from === 'profile' ? 'Profile' : `${item.id ? 'Edit' : 'New'} ${KINDS[from].one}`, `<div class="me-form">${fields.map(field => fieldHtml(field, item[field.key])).join('')}</div><div class="me-problem" role="alert"></div>`, `${canPrepare ? `<button class="btn" id="me-save-prepare">${icon('sparkles')}Save and prepare</button>` : ''}<button class="btn primary">${icon('check')}Save</button>`)
  box.classList.add('me-modal')
  const button = $('.btn.primary', box)
  const save = async ({ andPrepare = false } = {}) => {
    if (button.disabled) return
    button.disabled = true
    const values = Object.fromEntries(fields.map(({ key, type }) => [key, type === 'picks' ? $$(`[name="${key}"]:checked`, box).map(({ value }) => value) : $(`[name="${key}"]`, box).value]))
    try {
      const saved = await api('/api/personal/items', { method: 'POST', body: { kind: from, item: { ...values, ...(item.id && { id: item.id }) } } })
      if (box.isConnected) closeLayer()
      await load()
      if (andPrepare) await prepareJob(saved.id)
    } catch (error) {
      if (!box.isConnected) return toast(error.message, 'bad')
      $('.me-problem', box).textContent = error.message
      button.disabled = false
    }
  }
  button.onclick = () => save()
  if (canPrepare) $('#me-save-prepare', box).onclick = () => save({ andPrepare: true })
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
on('meAddSkill', el => openForm('skills', { group: el.dataset.group || '' }))
on('meSkillFilter', el => {
  skillFilter = el.dataset.level || 'all'
  draw()
})
on('meJobFilter', el => {
  jobFilter = el.dataset.stage
  draw()
})
on('mePrepare', el => busy(el, () => run(prepareJob(itemOf(el).id))))
on('meGuide', el => openGuide(itemOf(el).id).catch(() => {}))
on('meJobPaper', el => {
  const { item } = itemOf(el)
  if (el.dataset.paper === 'cv') openCvPreview(item.cv)
  else openLetterPreview(item.letter)
})
on('meTurnOn', async () => {
  const saved = await run(api('/api/settings', { method: 'PUT', body: { personalEnabled: true } }), 'Personal page enabled').catch(() => null)
  if (!saved) return
  state.personalEnabled = true
  nav.route()
})
on('meAnalyze', el => busy(el, async () => {
  const out = await send('analyze', { apply: true })
  const parts = []
  if (out.addedProjects) parts.push(`${out.addedProjects} project${out.addedProjects === 1 ? '' : 's'}`)
  if (out.addedSkills) parts.push(`${out.addedSkills} skill${out.addedSkills === 1 ? '' : 's'}`)
  toast(parts.length ? `Added ${parts.join(' and ')} from your work` : `Portfolio is up to date (${out.projects} projects, ${out.runs} runs)`)
}))
on('meAsk', () => openNewRun({ prompt: ASKS[kind] }))
on('mePreview', el => {
  const { from, id } = itemOf(el)
  if (from === 'cvs') openCvPreview(id)
  else if (from === 'letters') openLetterPreview(id)
})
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
  const { item } = itemOf(el)
  return run(navigator.clipboard.writeText(letterPlain(item, shownProjects(data.projects))), 'Copied').catch(() => {})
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
