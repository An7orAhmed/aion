const I32 = 0x7f
const SAID_AT = 16
const EVENTS_AT = 4096
const FREE_AT = 8192
const PAGES = 256
const UNREACHABLE = 0x00

const number = value => {
  const bytes = []
  do {
    bytes.push((value & 127) | (value > 127 ? 128 : 0))
    value >>>= 7
  } while (value)
  return bytes
}
const signed = value => [...number(value).slice(0, -1), ...(number(value).at(-1) & 64 ? [number(value).at(-1) | 128, 0] : [number(value).at(-1)])]
const text = value => [...number(Buffer.byteLength(value)), ...Buffer.from(value)]
const list = items => [...number(items.length), ...items.flat()]
const section = (id, bytes) => [id, ...number(bytes.length), ...bytes]
const constant = value => [0x41, ...signed(value)]

const functions = {
  tinyasr_alloc: [1, 1, [0x23, 0, 0x23, 0, 0x20, 0, 0x6a, ...constant(16), 0x6a, 0x41, 0x70, 0x71, 0x24, 0]],
  tinyasr_dealloc: [2, 0, []],
  tinyasr_load: [6, 1, constant(1)],
  tinyasr_file_new: [5, 1, [...constant(SAID_AT), 0x24, 1, ...constant(1)]],
  tinyasr_file_push: [3, 0, []],
  tinyasr_file_finish: [1, 0, []],
  tinyasr_file_next: [1, 1, [0x23, 1, ...constant(0), 0x24, 1]],
  tinyasr_file_free: [1, 0, []],
  tinyasr_session_new: [7, 1, constant(1)],
  tinyasr_session_push: [3, 1, constant(EVENTS_AT)]
}

export function fakeWasm(said, { size = 0, asks = 'now', isBroken = false } = {}) {
  const words = said.split(' ').map(word => ({ text: word, start: 0, end: 1 }))
  const events = [{ type: 'commit', words: words.slice(0, 1) }, { type: 'partial', open: words.slice(1), tail: [] }]
  const all = Object.entries(functions)
  const bodyOf = (name, code) => [0, ...(isBroken && /_push$/.test(name) ? [UNREACHABLE] : code), 0x0b]
  const bytes = [
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, list([[0x60, 0, 1, 0x7c], ...all.map(([, [takes, gives]]) => [0x60, ...list(Array(takes).fill([I32])), ...list(Array(gives).fill([I32]))])])),
    ...section(2, list([[...text('env'), ...text(asks), 0, 0]])),
    ...section(3, list(all.map((_, i) => number(i + 1)))),
    ...section(5, [1, 0, ...number(PAGES)]),
    ...section(6, list([FREE_AT, 0].map(value => [I32, 1, ...constant(value), 0x0b]))),
    ...section(7, list([[...text('memory'), 2, 0], ...all.map(([name], i) => [...text(name), 0, ...number(i + 1)])])),
    ...section(10, list(all.map(([name, [, , code]]) => {
      const body = bodyOf(name, code)
      return [...number(body.length), ...body]
    }))),
    ...section(11, list([[SAID_AT, words], [EVENTS_AT, events]].map(([at, value]) => [0, ...constant(at), 0x0b, ...text(`${JSON.stringify(value)}\0`)])))
  ]
  const spare = size - bytes.length - 6
  if (spare < 1) return Buffer.from(bytes)
  const length = [0, 7, 14, 21, 28].map((shift, i) => ((spare >>> shift) & 127) | (i < 4 ? 128 : 0))
  return Buffer.concat([Buffer.from([...bytes, 0, ...length]), Buffer.alloc(spare)])
}
