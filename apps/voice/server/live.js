import { writeWav } from '../../../core/wav.js'
import { cutAtPauses, findLanguage, glance, hasSpeech, tidy } from './speech.js'
import { openBangla } from './tiny.js'

export const LIVE_RATE = 16000
const LANGUAGE_LOOKS = [1.5, 4]
const KEPT_SILENCE = LIVE_RATE

function joined(first, second) {
  const all = new Float32Array(first.length + second.length)
  all.set(first)
  all.set(second, first.length)
  return all
}

function openEnglish() {
  let open = new Float32Array(0)
  let fixed = ''
  const write = async samples => hasSpeech(samples, LIVE_RATE) ? glance(writeWav(samples, LIVE_RATE)) : ''
  return {
    async push(samples) {
      open = joined(open, samples)
      const [first, ...more] = cutAtPauses(open, LIVE_RATE)
      if (more.length) {
        fixed = tidy(`${fixed} ${await write(open.subarray(first.from, first.to))}`)
        open = open.slice(first.to)
      }
      return `${fixed} ${await write(open)}`
    },
    close() {}
  }
}

const WRITERS = { bn: openBangla, en: openEnglish }

export function openLive({ language = 'auto' } = {}) {
  let looks = language === 'auto' ? [...LANGUAGE_LOOKS] : []
  let spoken = null
  let writer = null
  let heard = new Float32Array(0)
  let isClosed = false

  const change = next => {
    writer?.close()
    spoken = next
    writer = WRITERS[next]()
  }

  async function choose(samples) {
    heard = joined(heard, samples)
    if (!writer && !hasSpeech(heard, LIVE_RATE)) {
      heard = heard.slice(-KEPT_SILENCE)
      return null
    }
    const seconds = heard.length / LIVE_RATE
    if (seconds < looks[0]) return writer && samples
    looks = looks.filter(at => at > seconds)
    const found = await findLanguage(heard)
    const all = heard
    if (!looks.length) heard = null
    if (isClosed || found === spoken) return samples
    change(found)
    return all
  }

  if (language !== 'auto') change(language)
  return {
    async push(samples) {
      const fresh = looks.length ? await choose(samples) : samples
      if (isClosed || !fresh) return { text: '', language: null }
      return { text: tidy(await writer.push(fresh)), language: spoken }
    },
    close() {
      isClosed = true
      writer?.close()
    }
  }
}
