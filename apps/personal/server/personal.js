import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, backup, httpError, tilde } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { clean, fieldsOf } from '../shared/clean.js'
import { FILE_KINDS, FILE_TYPES, KINDS, nameOf } from '../shared/fields.js'
import { cvOf } from './cv.js'

const MOST_ITEMS = 1000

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

export function createPersonal({ file, folder, call, tell = () => {}, now = Date.now }) {
  const store = createStore(file, { profile: {} })
  const change = async work => {
    const result = await store.change(work)
    tell()
    return result
  }
  const update = (kind, id, facts) => change(data => Object.assign(find(data, kind, id), facts))

  async function look({ kind } = {}) {
    const data = await store.load()
    const all = { profile: data.profile || {}, ...Object.fromEntries(Object.keys(KINDS).map(key => [key, data[key] || []])) }
    if (!kind) return all
    if (!fieldsOf(kind)) throw httpError(400, 'Unknown kind')
    return { [kind]: all[kind] }
  }

  async function save({ kind, item } = {}) {
    if (!fieldsOf(kind)) checked(kind, item)
    return change(data => {
      if (kind === 'profile') return (data.profile = checked(kind, item, data.profile))
      if (item?.id) return Object.assign(find(data, kind, item.id), checked(kind, item, find(data, kind, item.id)), { changed: now() })
      const list = listIn(data, kind)
      if (list.length >= MOST_ITEMS) throw httpError(409, `${MOST_ITEMS} are the most`)
      const made = { id: crypto.randomBytes(6).toString('hex'), ...checked(kind, item), changed: now() }
      list.push(made)
      return made
    })
  }

  async function remove({ kind, id } = {}) {
    find(await store.load(), kind, id)
    await backup(file)
    return change(data => {
      const list = listIn(data, kind)
      list.splice(list.indexOf(find(data, kind, id)), 1)
      for (const { key } of KINDS.cvs.fields.filter(({ from }) => from === kind)) for (const cv of listIn(data, 'cvs')) cv[key] = (cv[key] || []).filter(pick => pick !== id)
      return { removed: id }
    })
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
    if (kind === 'cvs') await call('papers', 'cv', { ...cvOf(data, item), out })
    else await call('documents', 'write', { markdown: item.text, title: nameOf(kind, item), out })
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
    const { up, status, ms, problem, certificate } = await call('network', 'site', { url })
    return update('sites', id, { seen: { up, status, ms, problem, days: certificate?.['days left'], at: now() } })
  }

  return { look, save, remove, pdf, attach, check }
}
