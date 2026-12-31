import { toast, shortPath } from './core.js'
import { subscribe, isReadSince, ACTIVE } from './live.js'
import { agentName } from './shared.js'
import { addNotice, dropNotices, openTarget, seeNotice, seenAt, markSeen } from './notices.js'
import { prefs } from './prefs.js'

const FINAL = { done: ['Done', 'ok', 'onDone'], failed: ['Failed', 'bad', 'onFailed'], attention: ['Needs attention', 'bad', 'onFailed'], stopped: ['Stopped', 'bad', 'onStopped'], asking: ['Needs you', 'ok', 'onDone'] }
const ICONS = { done: 'check', failed: 'alert', attention: 'eye', stopped: 'stop', asking: 'msg' }
const last = new Map()
const asking = new Map()
let audio = null

function unlockAudio() {
  audio ||= new (window.AudioContext || window.webkitAudioContext)()
  if (audio.state === 'suspended') audio.resume()
}

function unlock() {
  unlockAudio()
  if (prefs().system && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission()
}

export function askPermission() {
  if (!('Notification' in window)) return Promise.resolve('unsupported')
  return Notification.requestPermission()
}
document.addEventListener('pointerdown', unlock, { once: true, capture: true })
document.addEventListener('keydown', unlock, { once: true, capture: true })

function tone(freq, start, length, gain) {
  const osc = audio.createOscillator()
  const amp = audio.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, start)
  amp.gain.setValueAtTime(0.0001, start)
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * prefs().volume * 1.6), start + 0.008)
  amp.gain.exponentialRampToValueAtTime(0.0001, start + length)
  osc.connect(amp).connect(audio.destination)
  osc.start(start)
  osc.stop(start + length + 0.05)
}

export function tung(ok = true) {
  unlockAudio()
  if (!audio || audio.state !== 'running') return
  const t = audio.currentTime
  const base = ok ? 880 : 392
  tone(base, t, 1.4, 0.32)
  tone(base * 2.76, t, 0.5, 0.08)
  tone(base * 5.4, t, 0.18, 0.03)
  if (!ok) tone(base * 0.75, t + 0.22, 1.2, 0.26)
}

function record({ target, title, body, status, at = Date.now(), mark = at }) {
  const [label, kind, pref] = FINAL[status]
  if (!prefs()[pref] || (status !== 'asking' && isReadSince(target.id, at))) return
  const key = `${target.id}:${status}:${mark}`
  addNotice({ key, title: `${label} · ${title}`, body, kind: status === 'asking' ? 'ask' : kind, icon: ICONS[status], target, at })
  return key
}

function notify(event) {
  const { target, title, body, status } = event
  const [label, kind, pref] = FINAL[status]
  const p = prefs()
  const key = record(event)
  markSeen()
  if (!p[pref]) return
  if (p.sound) tung(kind === 'ok')
  const away = document.hidden || !document.hasFocus()
  if (away && p.system && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(`${label} · ${title}`, { body, tag: target.id, icon: '/favicon.svg' })
    n.onclick = () => {
      window.focus()
      seeNotice(key)
      openTarget(target)
      n.close()
    }
    return
  }
  toast(`${label} · ${title}`, kind, null, () => seeNotice(key))
}

function track(id, status, onFinal) {
  const prev = last.get(id)
  last.set(id, status)
  if (prev && (ACTIVE.has(prev) || prev === 'running') && FINAL[status]) onFinal()
}

const runEvent = (r, status = r.status) => ({ target: { type: 'run', id: r.id }, title: r.title, body: `${agentName(r.agent)} · ${shortPath(r.project)}`, status, at: r.endedAt || undefined })
const procEvent = p => ({ target: { type: 'proc', id: p.id }, title: `${p.name} · ${p.label}`, body: p.cmd, status: p.status, at: p.endedAt || undefined })

function recordMissed(runs, procs) {
  const since = seenAt()
  const isMissed = item => since && FINAL[item.status] && item.endedAt > since
  if (prefs().fromRuns) runs.filter(isMissed).forEach(r => record(runEvent(r)))
  if (prefs().fromTasks) procs.filter(isMissed).forEach(p => record(procEvent(p)))
  markSeen()
}

const askKey = (r, ask) => `${r.id}:asking:${ask.id}`
const recordAsks = r => prefs().fromRuns && r.asks?.forEach(({ id }) => record({ ...runEvent(r, 'asking'), at: Date.now(), mark: id }))

function dropAnswered(runs, isOurs = () => true) {
  const waiting = new Set(runs.flatMap(r => (r.asks || []).map(ask => askKey(r, ask))))
  dropNotices(n => n.kind === 'ask' && n.target?.type === 'run' && isOurs(n.target.id) && !waiting.has(n.key))
}

subscribe('hello', ({ runs = [], procs = [] }) => {
  dropAnswered(runs)
  for (const r of runs) {
    last.set(r.id, r.status)
    asking.set(r.id, r.asks?.length || 0)
    recordAsks(r)
  }
  for (const p of procs) last.set(p.id, p.status)
  recordMissed(runs, procs)
})

subscribe('run.update', ({ run: r }) => track(r.id, r.status, () => {
  if (prefs().fromRuns) notify(runEvent(r))
}))

subscribe('run.update', ({ run: r }) => {
  const count = r.asks?.length || 0
  const prev = asking.get(r.id) || 0
  asking.set(r.id, count)
  if (count !== prev) {
    dropAnswered([r], id => id === r.id)
    recordAsks(r)
  }
  if (count > prev && prefs().fromRuns) notify({ ...runEvent(r, 'asking'), at: Date.now(), mark: r.asks.at(-1).id })
})

subscribe('proc.update', ({ proc: p }) => track(p.id, p.status, () => {
  if (prefs().fromTasks) notify(procEvent(p))
}))
