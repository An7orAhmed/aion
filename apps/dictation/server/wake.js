import crypto from 'node:crypto'
import { createInterface } from 'node:readline'
import { getSettings, setWake } from '../../../core/settings.js'
import { broadcast } from '../../../core/ws.js'
import { writeWav } from '../../../core/wav.js'
import { openHelper } from '../../desktop/server/helper.js'
import { glance, hasSpeech, hear } from '../../voice/server/speech.js'
import { withEnglish } from '../shared/english.js'
import { PROMPT, couldBeCall, isCalled, orderOf } from '../shared/wake.js'
import { isOwner } from './owner.js'

const RATE = 16000
const AGAIN_MS = [1000, 5000, 30000, 60000]
const STEADY_MS = 60 * 1000
const TAKE_MS = 5000
const REST_MS = 15 * 1000
const REST_TAIL_MS = 3000
let link = null
let wanted = null
let turn = 0
let failures = 0
let again = null
let problem = ''
let microphone = ''
let restUntil = 0
const orders = new Map()

const watchers = new Set()
export function watchWake(fn) {
  watchers.add(fn)
  return () => watchers.delete(fn)
}
function show(state, more = {}) {
  broadcast({ type: 'wake', state, ...more })
  for (const fn of watchers) fn({ state, ...more })
}
const say = message => link?.write(`${JSON.stringify(message)}\n`)

function readSound(text) {
  const bytes = Buffer.from(text, 'base64')
  const samples = Float32Array.from({ length: bytes.length >> 1 }, (_, i) => bytes.readInt16LE(i * 2) / 32768)
  return { samples, wav: writeWav(samples, RATE) }
}

async function callIn({ samples, wav }) {
  const heard = hasSpeech(samples, RATE) ? await glance(wav, PROMPT) : ''
  if (!isCalled(heard)) return null
  const { wakeOwnerOnly } = await getSettings()
  const [plain, isMine] = await Promise.all([glance(wav), wakeOwnerOnly ? isOwner(wav) : true])
  return isMine && couldBeCall(plain) ? { hasOrder: Boolean(orderOf(heard)) } : null
}

function hand(text) {
  const id = crypto.randomUUID()
  orders.set(id, setTimeout(() => {
    orders.delete(id)
    say({ op: 'sorry' })
  }, TAKE_MS))
  show('heard', { id, text })
}

export function takeOrder(id) {
  const timer = orders.get(id)
  clearTimeout(timer)
  return { ok: orders.delete(id) }
}

export function restWake(isTeaching) {
  restUntil = Date.now() + (isTeaching ? REST_MS : REST_TAIL_MS)
  return { ok: true }
}

function createTalk() {
  let isAnswer = false
  const askMore = () => {
    isAnswer = true
    show('listening')
    say({ op: 'next' })
  }
  return {
    drop: ({ event, id }) => {
      isAnswer = false
      if (event === 'head') say({ op: 'skip', id })
      else show('over')
    },
    head: async ({ id, sound, isOver }) => {
      isAnswer = false
      const call = await callIn(readSound(sound)).catch(error => {
        problem = error.message
        return null
      })
      if (!call) return say({ op: 'skip', id })
      if (isOver && !call.hasOrder) return askMore()
      show('listening')
      say({ op: 'woke', id })
    },
    none: async () => {
      isAnswer = false
      show('over')
    },
    said: async ({ sound }) => {
      const wasAnswer = isAnswer
      isAnswer = false
      try {
        show('writing')
        const { samples, wav } = readSound(sound)
        const { dictationLanguage, wakeOwnerOnly } = await getSettings()
        if (wasAnswer && (!hasSpeech(samples, RATE) || (wakeOwnerOnly && !await isOwner(wav)))) return show('over')
        const { text, language } = await hear(wav, { language: dictationLanguage })
        const order = wasAnswer ? text : orderOf(text)
        if (order) return hand(language === 'bn' ? withEnglish(order) : order)
        if (wasAnswer) return show('over')
        askMore()
      } catch (error) {
        show('over', { problem: error.message })
      }
    }
  }
}

function follow(socket, mine) {
  const startedAt = Date.now()
  const talk = createTalk()
  link = socket
  let line = Promise.resolve()
  createInterface({ input: socket }).on('line', text => {
    const { event, ...more } = JSON.parse(text)
    if (event === 'ready') [problem, microphone] = ['', more.microphone]
    if (event === 'problem') problem = more.text
    if (event === 'stop') {
      setWake({ wakeEnabled: false }).then(() => broadcast({ type: 'wake', state: 'off' })).catch(console.error)
      return stopWake()
    }
    if (!['head', 'none', 'said'].includes(event)) return
    const isResting = Date.now() < restUntil
    line = line.then(() => isResting ? talk.drop({ event, ...more }) : talk[event](more)).catch(console.error)
  }).on('error', () => {})
  socket.on('error', () => {}).on('close', () => {
    if (mine !== turn) return
    link = null
    show('over')
    retry(Date.now() - startedAt > STEADY_MS)
  })
}

function retry(wasSteady) {
  failures = wasSteady ? 0 : failures + 1
  again = setTimeout(connect, AGAIN_MS[Math.min(failures, AGAIN_MS.length) - 1] ?? AGAIN_MS[0])
  again.unref()
}

async function connect() {
  const mine = ++turn
  try {
    const socket = await openHelper('listen', wanted)
    if (mine !== turn) return socket.destroy()
    follow(socket, mine)
  } catch (error) {
    if (mine !== turn) return
    problem = error.message
    retry(false)
  }
}

export function startWake(name = '') {
  stopWake()
  wanted = name
  problem = ''
  return connect()
}

export function stopWake() {
  turn++
  if (link) show('over')
  clearTimeout(again)
  link?.destroy()
  link = null
  wanted = null
  microphone = ''
  failures = 0
}

export const wakeState = () => ({ problem, microphone: link ? microphone : '' })
