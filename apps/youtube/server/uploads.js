import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { atomicWrite, expand, httpError, isSecret, readJson, tilde } from '../../../core/files.js'
import { currentPlace } from '../../../core/output.js'
import { creditsOf, readDetails } from './details.js'
import { lost, sendFile, sendPicture } from './send.js'

const VIDEOS = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska' }
const PICTURES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }
const MAX_PICTURE = 2 * 1024 * 1024
const KEEP = 100
const rest = (ms, signal) => sleep(ms, undefined, { signal })

async function readFileInfo(given, types, what) {
  const file = path.resolve(expand(String(given || '')))
  const type = types[path.extname(file).toLowerCase()]
  if (!type || isSecret(file)) throw httpError(400, `The ${what} must be ${Object.keys(types).map(ext => ext.slice(1)).join(', ')}`)
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile() || !stat.size) throw httpError(404, `The ${what} was not found`)
  return { file, type, size: stat.size, mtime: stat.mtimeMs }
}

const show = ({ id, file, size, details, status, sent, video, problem, at }) => ({
  id,
  file: tilde(file),
  title: details.snippet.title,
  privacy: details.status.privacyStatus,
  status,
  percent: status === 'done' ? 100 : Math.floor(sent / size * 100),
  at,
  ...(video ? { url: `https://youtu.be/${video}`, edit: `https://studio.youtube.com/video/${video}/edit` } : {}),
  ...(problem ? { problem } : {})
})

export function createUploads({ file: store, auth, onChange = () => {}, pause = rest }) {
  const items = new Map()
  const running = new Map()
  let saving = Promise.resolve()

  const ready = readJson(store, []).then(saved => {
    for (const item of saved) items.set(item.id, item.status === 'sending' ? { ...item, status: 'paused' } : item)
  })

  const save = () => {
    const list = [...items.values()].slice(-KEEP)
    saving = saving.catch(() => {}).then(() => atomicWrite(store, JSON.stringify(list, null, 2), { mode: 0o600 }))
    return saving
  }

  const change = (item, next) => {
    Object.assign(item, next)
    onChange(show(item))
  }

  async function addPicture(item) {
    if (!item.picture) return ''
    return sendPicture({ ...item.picture, video: item.video, token: auth.token }).then(() => '', error => `The picture was not taken: ${error.message}`)
  }

  async function send(item, signal) {
    item.file = currentPlace(item.file)
    if (item.picture) item.picture.picture = currentPlace(item.picture.picture)
    const stat = await fsp.stat(item.file).catch(() => null)
    if (stat?.size !== item.size || stat.mtimeMs !== item.mtime) throw lost('The video changed or is gone, upload it again')
    const video = await sendFile({
      ...item,
      token: auth.token,
      signal,
      pause,
      onSession: session => {
        item.session = session
        return save()
      },
      onProgress: sent => change(item, { sent })
    })
    item.video = video.id
    const got = video.status?.privacyStatus
    if (got) item.details.status.privacyStatus = got
    change(item, { status: 'done', sent: item.size, session: null, problem: await addPicture(item) })
  }

  function launch(item) {
    const control = new AbortController()
    running.set(item.id, control)
    change(item, { status: 'sending', problem: '' })
    send(item, control.signal).catch(error => {
      const problem = control.signal.aborted ? '' : error.message
      change(item, { status: error.extra?.isFinal ? 'failed' : 'paused', problem })
    }).finally(() => {
      running.delete(item.id)
      return save()
    }).catch(console.error)
  }

  const find = id => {
    const item = items.get(String(id))
    if (!item) throw httpError(404, 'This upload is not known')
    return item
  }

  async function start({ file, picture, ...given }) {
    await ready
    const video = await readFileInfo(file, VIDEOS, 'video')
    const face = picture ? await readFileInfo(picture, PICTURES, 'picture') : null
    if (face?.size > MAX_PICTURE) throw httpError(400, 'The picture is larger than 2 MB')
    const details = readDetails(given, await creditsOf(video.file))
    await auth.token()
    const open = [...items.values()].find(item => item.file === video.file && ['sending', 'paused'].includes(item.status))
    if (open) throw httpError(409, `This video is already ${open.status === 'paused' ? 'paused, go on or remove it' : 'on its way'}`)
    const item = { id: crypto.randomBytes(5).toString('hex'), ...video, details, picture: face && { picture: face.file, type: face.type }, status: 'sending', sent: 0, session: null, at: Date.now() }
    items.set(item.id, item)
    launch(item)
    save().catch(console.error)
    return show(item)
  }

  async function resume(id) {
    await ready
    const item = find(id)
    if (item.status !== 'paused' || running.has(item.id)) throw httpError(409, `This upload is ${item.status}`)
    launch(item)
    return show(item)
  }

  async function stop(id) {
    await ready
    const item = find(id)
    running.get(item.id)?.abort()
    return show(item)
  }

  async function remove(id) {
    await ready
    const item = find(id)
    if (running.has(item.id)) throw httpError(409, 'Stop the upload first')
    items.delete(item.id)
    await save()
    return { ok: true }
  }

  const list = async () => {
    await ready
    return [...items.values()].reverse().map(show)
  }

  return { start, resume, stop, remove, list }
}
