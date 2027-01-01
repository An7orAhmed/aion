import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, backup, httpError, tilde } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { clean, fieldsOf } from '../shared/clean.js'
import { FILE_KINDS, FILE_TYPES, KINDS, nameOf } from '../shared/fields.js'
import { letterText } from '../shared/letter.js'
import { bestPicks, shownProjects } from '../shared/picks.js'
import { analyzeWork, skillKey } from './analyze.js'
import { cvOf } from './cv.js'
import { LETTER_STATUS, createJobs, stageOf } from './jobs.js'
import { createPictures, stampOf } from './pictures.js'
import { createPortfolio } from './portfolio.js'
import * as github from './repo.js'
import { checkSource, createSites } from './site.js'

const MOST_ITEMS = 1000
const PHOTO = 'photo'
const JPEG = Buffer.from([0xff, 0xd8, 0xff])

const fileName = text => String(text).replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 100) || 'File'
const listIn = (data, kind) => (data[kind] ??= [])

function checked(kind, input, before) {
  try {
    return clean(kind, input, before)
  } catch (error) {
    throw httpError(400, error.message)
  }
}

function find(data, kind, id) {
  if (!Object.hasOwn(KINDS, kind)) throw httpError(400, 'Unknown kind')
  const item = listIn(data, kind).find(entry => entry.id === id)
  if (!item) throw httpError(404, `This ${KINDS[kind].one} is gone`)
  return item
}

const newId = () => crypto.randomBytes(6).toString('hex')

export function createPersonal({ file, folder, call, route, draw, repo = github, homeProjects = async () => [], homeRuns = async () => [], startRun, tell = () => {}, now = Date.now }) {
  const store = createStore(file, { profile: {} })
  const change = async work => {
    const result = await store.change(work)
    tell()
    return result
  }
  const update = (kind, id, facts) => change(data => Object.assign(find(data, kind, id), facts))

  const pictures = createPictures({ dir: path.join(path.dirname(file), 'pictures'), call, draw })
  const portfolio = createPortfolio({ load: store.load, change: store.change, make: (data, item) => place(data, 'projects', item), projects: homeProjects, repo, now })
  const sites = createSites({
    find: async id => find(await store.load(), 'sites', id),
    update: (id, facts) => update('sites', id, facts),
    projects: async () => (await store.load()).projects,
    call, route, pictures, tell
  })
  const jobs = createJobs({ store, change, find, place, checked, folder, runs: homeRuns, startRun, makePdf: input => pdf(input), tell, now })
  let following = null
  let isAgain = false
  let hasOldPdfs = false

  function place(data, kind, item) {
    const list = listIn(data, kind)
    if (list.length >= MOST_ITEMS) throw httpError(409, `${MOST_ITEMS} are the most`)
    const made = { id: newId(), ...item, changed: now() }
    list.push(made)
    return made
  }

  async function drawCovers() {
    for (const item of shownProjects((await store.load()).projects)) {
      const stamp = stampOf(item)
      if (item.picture?.by === 'ai' || item.picture?.stamp === stamp) continue
      await pictures.cover(item)
      await update('projects', item.id, { picture: { at: now(), by: 'aion', stamp } }).catch(() => pictures.drop(item.id))
    }
  }

  async function feedSites() {
    for (const { id, source } of (await store.load()).sites || []) {
      if (source) await sites.feed(id).catch(error => update('sites', id, { feedProblem: error.message }))
    }
  }

  async function renewPdfs() {
    const data = await store.load()
    const letters = (data.letters || []).filter(({ status }) => status === 'draft')
    const sentCvs = new Set((data.jobs || []).filter(({ status }) => status !== 'saved').map(({ cv }) => cv))
    for (const [kind, list] of [['cvs', (data.cvs || []).filter(({ id }) => !sentCvs.has(id))], ['letters', letters]]) {
      for (const { id, pdf: made, pdfAt, changed } of list) if (made && changed > pdfAt) await pdf({ kind, id })
    }
  }

  function follow({ pdfs = false } = {}) {
    hasOldPdfs ||= pdfs
    if (following) {
      isAgain = true
      return following
    }
    following = (async () => {
      do {
        isAgain = false
        const steps = [...(hasOldPdfs ? [renewPdfs] : []), drawCovers, feedSites]
        hasOldPdfs = false
        for (const step of steps) await step().catch(error => console.error(`Personal: ${error.message}`))
      } while (isAgain)
    })().finally(() => (following = null))
    return following
  }

  async function sync(input) {
    const result = await portfolio.sync(input)
    if (result.isChanged) tell()
    follow({ pdfs: result.isChanged })
    return { added: result.added.length }
  }

  async function add(input) {
    const { id, name, code } = await portfolio.add(input)
    tell()
    follow({ pdfs: true })
    return { id, name, code }
  }

  async function show(input) {
    const { id, hidden } = await portfolio.show(input)
    tell()
    follow()
    return { id, shown: !hidden }
  }

  async function paint({ id, ai } = {}) {
    const item = find(await store.load(), 'projects', id)
    if (ai) await pictures.paint(item)
    else await pictures.cover(item)
    const { picture } = await update('projects', id, { picture: { at: now(), by: ai ? 'ai' : 'aion', stamp: stampOf(item) } })
    follow()
    return picture
  }

  async function setPhoto(bytes) {
    if (!bytes.subarray(0, JPEG.length).equals(JPEG)) throw httpError(400, 'The photo is not a JPEG')
    await pictures.put(PHOTO, bytes)
    return change(data => ((data.profile ??= {}).photo = { at: now() }))
  }

  async function dropPhoto() {
    await change(data => void delete data.profile?.photo)
    await pictures.drop(PHOTO)
    return { removed: PHOTO }
  }

  async function picture({ kind, id }) {
    if (kind === 'profile') return pictures.read(PHOTO)
    if (!['projects', 'sites'].includes(kind)) throw httpError(400, 'Only a project or website has a picture')
    find(await store.load(), kind, id)
    return pictures.read(id)
  }

  async function analyze({ apply = true } = {}) {
    const synced = await sync()
    const [list, runs, data] = await Promise.all([homeProjects(), homeRuns(), store.load()])
    const report = await analyzeWork({ projects: list, runs, skills: data.skills || [], skippedSkills: data.skippedSkills || [] })
    let addedSkills = []
    if (apply) {
      await change(state => {
        if (report.newSkills.length) {
          for (const skill of report.newSkills) {
            const made = place(state, 'skills', checked('skills', skill))
            addedSkills.push(made.name)
          }
        }
        state.analysis = { at: now(), projects: report.projects, runs: report.runs, addedProjects: synced.added, addedSkills: addedSkills.length }
      })
      if (addedSkills.length) follow({ pdfs: true })
    }
    return {
      projects: report.projects,
      runs: report.runs,
      addedProjects: synced.added,
      addedSkills: addedSkills.length,
      skills: apply ? addedSkills : report.newSkills.map(({ name }) => name),
      activeProjects: report.activeProjects
    }
  }

  async function look({ kind } = {}) {
    const data = await store.load()
    const all = { profile: data.profile || {}, ...Object.fromEntries(Object.keys(KINDS).map(key => [key, data[key] || []])) }
    if (!kind || kind === 'jobs') all.jobs = await jobs.withRuns(all.jobs)
    if (!kind) return { ...all, ...(data.analysis && { analysis: data.analysis }), now: sites.state() }
    if (!fieldsOf(kind)) throw httpError(400, 'Unknown kind')
    return { [kind]: all[kind] }
  }

  async function save({ kind, item } = {}) {
    if (!fieldsOf(kind)) checked(kind, item)
    if (kind === 'sites' && item?.source) item = { ...item, source: await checkSource(item.source) }
    const saved = await change(data => {
      if (kind === 'profile') return (data.profile = { ...checked(kind, item, data.profile), ...(data.profile?.photo && { photo: data.profile.photo }) })
      const before = item?.id ? find(data, kind, item.id) : null
      const made = checked(kind, item, before || undefined)
      if (kind === 'jobs') {
        if (made.cv) find(data, 'cvs', made.cv)
        const letter = made.letter && find(data, 'letters', made.letter)
        Object.assign(made, stageOf(made, before || {}, now()))
        if (letter && (made.status !== (before?.status || 'saved') || made.applied !== (before?.applied || ''))) Object.assign(letter, { status: LETTER_STATUS[made.status], date: made.applied })
      }
      if (before) return Object.assign(before, made, { changed: now() })
      if (kind === 'skills') data.skippedSkills = (data.skippedSkills || []).filter(key => key !== skillKey(made.name))
      if (kind === 'letters' && !Object.hasOwn(item, 'projects')) made.projects = bestPicks(data.projects)
      return place(data, kind, made)
    })
    if (['projects', 'sites'].includes(kind)) follow()
    return saved
  }

  async function remove({ kind, id } = {}) {
    find(await store.load(), kind, id)
    await backup(file)
    const result = await change(data => {
      const list = listIn(data, kind)
      const item = find(data, kind, id)
      list.splice(list.indexOf(item), 1)
      if (item.source && kind === 'projects') data.skipped = [...new Set([...(data.skipped || []), item.source, item.code?.toLowerCase()].filter(Boolean))]
      if (kind === 'skills') data.skippedSkills = [...new Set([...(data.skippedSkills || []), skillKey(item.name)].filter(Boolean))]
      for (const user of FILE_KINDS) for (const { key } of KINDS[user].fields.filter(({ from }) => from === kind)) for (const paper of listIn(data, user)) paper[key] = (paper[key] || []).filter(pick => pick !== id)
      for (const { key } of KINDS.jobs.fields.filter(({ type, from }) => type === 'pick' && from === kind)) for (const job of listIn(data, 'jobs')) if (job[key] === id) job[key] = ''
      return { removed: id }
    })
    if (kind === 'sites') await sites.close({ id })
    if (['projects', 'sites'].includes(kind)) {
      await pictures.drop(id)
      follow()
    }
    return result
  }

  function placeFor(data, kind, item) {
    const base = other => fileName([data.profile?.name, kind === 'cvs' ? 'CV' : 'Cover letter', nameOf(kind, other)].filter(Boolean).join(' '))
    const isTaken = listIn(data, kind).some(other => other !== item && base(other).toLowerCase() === base(item).toLowerCase())
    return path.join(folder(), `${base(item)}${isTaken ? ` ${item.id.slice(0, 4)}` : ''}.pdf`)
  }

  async function pdf({ kind, id } = {}) {
    if (!FILE_KINDS.includes(kind)) throw httpError(400, 'Only a CV or a cover letter becomes a PDF')
    const data = await store.load()
    const item = find(data, kind, id)
    if (!data.profile?.name) throw httpError(409, 'Fill in the profile first')
    if (kind === 'letters' && !item.text) throw httpError(409, 'The letter is empty')
    const out = placeFor(data, kind, item)
    await fsp.mkdir(path.dirname(out), { recursive: true })
    if (kind === 'cvs') {
      const photoBytes = data.profile?.photo && item.photo !== 'hide' ? await pictures.read(PHOTO).catch(() => null) : null
      const photo = photoBytes ? `data:image/jpeg;base64,${photoBytes.toString('base64')}` : ''
      await call('papers', 'cv', { ...cvOf(data, item, { photo }), out })
    }
    else await call('documents', 'write', { markdown: letterText(item, shownProjects(data.projects)), title: nameOf(kind, item), out })
    await update(kind, id, { pdf: tilde(out), pdfAt: now() })
    return { file: tilde(out) }
  }

  async function attach({ kind, id, name, bytes }) {
    if (!FILE_KINDS.includes(kind)) throw httpError(400, 'Only a CV or a cover letter has a file')
    const clear = fileName(path.basename(String(name || '')))
    const type = path.extname(clear).toLowerCase()
    if (!FILE_TYPES.includes(type)) throw httpError(400, `Use ${FILE_TYPES.join(', ')}`)
    if (!bytes.length) throw httpError(400, 'The file is empty')
    find(await store.load(), kind, id)
    const stem = clear.slice(0, -type.length)
    const nameAt = turn => path.join(folder(), `${stem}${turn > 1 ? ` ${turn}` : ''}${type}`)
    let turn = 1
    while (fs.existsSync(nameAt(turn))) turn++
    await atomicWrite(nameAt(turn), bytes)
    return update(kind, id, { file: tilde(nameAt(turn)) })
  }

  async function check({ id } = {}) {
    const { url } = find(await store.load(), 'sites', id)
    if (!url) throw httpError(409, 'This website has no address yet')
    const { up, status, ms, problem, certificate } = await call('network', 'site', { url })
    const isDrawn = up && !sites.state()[id]?.url && await pictures.site(id, url).then(() => true, () => false)
    return update('sites', id, { seen: { up, status, ms, problem, days: certificate?.['days left'], at: now() }, ...(isDrawn ? { picture: { at: now() } } : {}) })
  }

  return { look, save, remove, pack: jobs.pack, prepare: jobs.prepare, notes: jobs.notes, onRun: jobs.onRun, pdf, attach, check, sync, analyze, add, show, paint, picture, setPhoto, dropPhoto, sources: portfolio.sources, open: sites.open, close: sites.close, publish: sites.publish, stop: sites.stopAll, settled: () => following }
}
