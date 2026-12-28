import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { sameName } from '../../myvoice/shared/voices.js'
import { hub } from './hub.js'
import { titleOf } from './board.js'
import { listVoices } from './acting.js'

const MAX_ROLES = 12
const MAX_WAIT_S = 90
const TEXT = { role: 40, about: 80 }
const idOf = name => `cast-${crypto.createHash('sha1').update(name.normalize('NFC').toLowerCase()).digest('hex').slice(0, 12)}`
const short = (value, most) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, most)

export function readRoles(roles, voices) {
  const list = roles.map(item => typeof item === 'string' ? { role: item } : item || {}).map(({ role, about, language, suggest }) => ({
    role: short(role, TEXT.role), about: short(about, TEXT.about),
    language: ['bn', 'en'].includes(language) ? language : '',
    suggest: voices.find(({ name, ready }) => ready && sameName(name, String(suggest ?? '')))?.name || ''
  }))
  if (!list.length || list.length > MAX_ROLES || list.some(({ role }) => !role)) throw new Error(`"roles" is 1 to ${MAX_ROLES} speakers, like [{"role":"Storyteller","about":"calm guide","language":"bn","suggest":"Me"}]`)
  if (new Set(list.map(({ role }) => role.toLowerCase())).size !== list.length) throw new Error('Every speaker needs an own name')
  return list
}

export function readChoice(answers, roles) {
  const chosen = answers.map(({ value }) => value?.cast).filter(cast => cast && typeof cast === 'object').at(-1)
  return chosen && roles.every(({ role }) => typeof chosen[role] === 'string') ? Object.fromEntries(roles.map(({ role }) => [role, `[voice ${chosen[role]}]`])) : null
}

export async function cast({ name, roles, wait }, { run } = {}) {
  const id = idOf(path.parse(name).name)
  const voices = await listVoices()
  const wanted = readRoles(roles, voices)
  const key = JSON.stringify(wanted)
  const old = await hub('GET', 'meta', { id }).catch(() => null)
  if (old?.data?.key === key) await hub('POST', 'send', { id, run, open: true })
  else {
    if (old) await hub('POST', 'delete', { id })
    await hub('POST', 'show', { id, view: 'cast', title: `${titleOf(path.parse(name).name)} voices`, data: { key, roles: wanted }, run, width: 760, height: 640 })
  }
  const seconds = Math.min(MAX_WAIT_S, Math.max(0, wait))
  const { answers } = await hub('GET', 'read', { id, wait: seconds }, (seconds + 15) * 1000)
  const chosen = readChoice(answers, wanted)
  if (!chosen) return { chosen: null, note: 'The user has not chosen yet. The window stays open' }
  await hub('POST', 'delete', { id })
  return { chosen, note: 'Put these tags before the lines of each speaker' }
}
