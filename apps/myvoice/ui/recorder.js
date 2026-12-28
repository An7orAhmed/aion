const CAPTURE = new URL('./capture.js', import.meta.url)
const RAW = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
const HEADER = 44
const ALIASES = new Set(['default', 'communications'])
const PROBLEMS = { NotAllowedError: 'Allow the microphone in System Settings, Privacy', NotFoundError: 'No microphone found', OverconstrainedError: 'This microphone is gone, choose another' }

export function wavOf(chunks, rate) {
  const size = chunks.reduce((sum, { length }) => sum + length, 0)
  const view = new DataView(new ArrayBuffer(HEADER + size * 2))
  const word = (at, text) => [...text].forEach((mark, i) => view.setUint8(at + i, mark.charCodeAt(0)))
  word(0, 'RIFF')
  view.setUint32(4, view.byteLength - 8, true)
  word(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  word(36, 'data')
  view.setUint32(40, size * 2, true)
  let at = HEADER
  for (const chunk of chunks) for (const value of chunk) {
    view.setInt16(at, Math.max(-1, Math.min(1, value)) * 32767, true)
    at += 2
  }
  return new Blob([view], { type: 'audio/wav' })
}

export async function listMicrophones() {
  const devices = await navigator.mediaDevices?.enumerateDevices?.() ?? []
  return devices.filter(({ kind, label, deviceId }) => kind === 'audioinput' && label && !ALIASES.has(deviceId)).map(({ deviceId, label }) => ({ id: deviceId, label }))
}

export const findMicrophone = (list, wanted) => wanted && (list.find(({ id }) => id === wanted.id) || list.find(({ label }) => label === wanted.label))

const listen = id => navigator.mediaDevices.getUserMedia({ audio: { ...RAW, ...(id ? { deviceId: { exact: id } } : {}) } }).catch(error => {
  throw new Error(PROBLEMS[error.name] || error.message)
})
const silence = stream => stream.getTracks().forEach(track => track.stop())

async function streamOf(wanted) {
  const known = findMicrophone(await listMicrophones(), wanted)
  const stream = await listen(known?.id)
  if (known || !wanted) return stream
  const found = findMicrophone(await listMicrophones(), wanted)
  if (!found || found.id === stream.getAudioTracks()[0].getSettings().deviceId) return stream
  silence(stream)
  return listen(found.id)
}

export async function openMicrophone({ wanted, onLevel, onLost }) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('No microphone here. Update the AION app, or open localhost:9999 in Safari')
  const stream = await streamOf(wanted)
  const context = new AudioContext()
  let chunks = null
  const close = async () => {
    silence(stream)
    if (context.state !== 'closed') await context.close()
  }
  try {
    await context.audioWorklet.addModule(CAPTURE)
    await context.resume()
  } catch (error) {
    await close()
    throw error
  }
  const node = new AudioWorkletNode(context, 'capture', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' })
  node.port.onmessage = ({ data }) => {
    chunks?.push(data)
    onLevel(data.reduce((most, value) => Math.max(most, Math.abs(value)), 0))
  }
  context.createMediaStreamSource(stream).connect(node)
  stream.getAudioTracks()[0].addEventListener('ended', onLost)
  return {
    start: () => (chunks = []),
    stop() {
      const sound = wavOf(chunks || [], context.sampleRate)
      chunks = null
      return sound
    },
    close
  }
}
