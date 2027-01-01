import fs from 'node:fs'
import { parentPort, workerData } from 'node:worker_threads'
import { gunzipSync } from 'node:zlib'

const ERROR_BYTES = 512
const MOST_BYTES = 128 * 1024 * 1024
const { files, language, sounds } = workerData

const { exports: engine } = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(files.engine)), { env: { now: () => performance.now() / 1000 } })

function put(bytes) {
  const at = engine.tinyasr_alloc(bytes.byteLength)
  new Uint8Array(engine.memory.buffer).set(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), at)
  return at
}
function textAt(at) {
  const memory = new Uint8Array(engine.memory.buffer)
  return Buffer.from(memory.slice(at, memory.indexOf(0, at))).toString('utf8')
}
function withBytes(bytes, use) {
  const at = put(bytes)
  try {
    return use(at, bytes.byteLength)
  } finally {
    engine.tinyasr_dealloc(at, bytes.byteLength)
  }
}

const problem = put(new Uint8Array(ERROR_BYTES))
const spoken = put(Buffer.from(`${language}\0`))
const unpack = file => gunzipSync(fs.readFileSync(file), { maxOutputLength: MOST_BYTES })
const need = handle => {
  if (!handle) throw new Error(textAt(problem))
  return handle
}
const model = withBytes(unpack(files.model), (...speech) => withBytes(unpack(files.pauses), (...pauses) => need(engine.tinyasr_load(...speech, ...pauses, problem, ERROR_BYTES))))

const textOf = words => words.map(({ text, join }, i) => i && !join ? ` ${text}` : text).join('')

function hear(sound) {
  const listener = need(engine.tinyasr_file_new(model, spoken, 0, problem, ERROR_BYTES))
  const words = []
  const collect = () => {
    for (let at = engine.tinyasr_file_next(listener); at; at = engine.tinyasr_file_next(listener)) words.push(...JSON.parse(textAt(at)))
  }
  withBytes(sound, at => engine.tinyasr_file_push(listener, at, sound.length))
  collect()
  engine.tinyasr_file_finish(listener)
  collect()
  engine.tinyasr_file_free(listener)
  return textOf(words)
}

function openSession() {
  const session = need(engine.tinyasr_session_new(model, spoken, 0, 0, 0, problem, ERROR_BYTES))
  const sure = []
  let open = []
  return sound => {
    const events = JSON.parse(textAt(withBytes(sound, at => engine.tinyasr_session_push(session, at, sound.length))))
    for (const { type, words, open: now = [], tail = [] } of events) {
      if (type === 'commit') sure.push(...words)
      if (type === 'commit' || type === 'partial') open = [...now, ...tail]
    }
    return textOf([...sure, ...open])
  }
}

if (sounds) parentPort.postMessage(sounds.map(hear))
else {
  const write = openSession()
  parentPort.on('message', sound => parentPort.postMessage(write(sound)))
}
