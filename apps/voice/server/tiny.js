import { Worker } from 'node:worker_threads'
import { hasModel, speechFile } from './models.js'
import { WAIT_MS } from './programs.js'

const RATE = 16000
const SHORT = 5 * RATE
const ROOM = RATE / 2

export function withRoom(sound) {
  if (sound.length >= SHORT) return sound
  const roomy = new Float32Array(sound.length + ROOM * 2)
  roomy.set(sound, ROOM)
  return roomy
}

function startWorker(sounds) {
  if (!hasModel('bangla')) throw new Error('Bangla is not installed. Press Repair at Speak to AION in Settings')
  const files = { engine: speechFile('banglaEngine'), model: speechFile('bangla'), pauses: speechFile('banglaPauses') }
  return new Worker(new URL('./tiny-worker.js', import.meta.url), { workerData: { files, language: 'bn', sounds } })
}
const failed = error => new Error(`The Bangla speech engine failed: ${error.message.slice(0, 200)}`)
const stopped = () => new Error('The Bangla speech engine stopped')

export async function hearBangla(sounds, rate) {
  if (rate !== RATE) throw new Error('Bangla needs a recording with 16000 samples a second')
  const worker = startWorker(sounds.map(withRoom))
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('This takes longer than 4 minutes. Cut the file into parts with video.change')), WAIT_MS)
      worker.once('message', resolve)
      worker.once('error', error => reject(failed(error)))
      worker.once('exit', () => reject(stopped()))
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

export function openBangla() {
  const worker = startWorker()
  let waiting = null
  let problem = null
  const settle = (how, value) => {
    const turn = waiting
    waiting = null
    turn?.[how](value)
  }
  const fail = error => {
    problem ||= error
    settle('reject', problem)
  }
  worker.on('message', text => settle('resolve', text)).on('error', error => fail(failed(error))).on('exit', () => fail(stopped()))
  return {
    push: samples => new Promise((resolve, reject) => {
      if (problem) return reject(problem)
      waiting = { resolve, reject }
      worker.postMessage(samples)
    }),
    close: () => worker.terminate()
  }
}
