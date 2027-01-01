import { Worker } from 'node:worker_threads'
import { speechFile } from './models.js'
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

export async function hearBangla(sounds, rate) {
  if (rate !== RATE) throw new Error('Bangla needs a recording with 16000 samples a second')
  const files = { engine: speechFile('banglaEngine'), model: speechFile('bangla'), pauses: speechFile('banglaPauses') }
  const worker = new Worker(new URL('./tiny-worker.js', import.meta.url), { workerData: { files, language: 'bn', sounds: sounds.map(withRoom) } })
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('This takes longer than 4 minutes. Cut the file into parts with video.change')), WAIT_MS)
      worker.once('message', resolve)
      worker.once('error', error => reject(new Error(`The Bangla speech engine failed: ${error.message.slice(0, 200)}`)))
      worker.once('exit', () => reject(new Error('The Bangla speech engine stopped')))
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}
