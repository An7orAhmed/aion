const SOURCE = 'pad:'
const PATTERN = /^pad:(smd|tht)-(circle|oval|rect)-(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/
const PAD_PIN = /^PAD\d+\.1$/
const AUTO_NET = /^N\d+$/
const SIZE_LIMITS = [0.1, 25]
const NUM = '1'

export const PAD_KINDS = { tht: 'Through hole', smd: 'SMT' }
export const PAD_SHAPES = { circle: 'Circle', oval: 'Oval', rect: 'Rectangle' }
export const PAD_DEFAULT = { kind: 'tht', shape: 'circle', w: 1.8, h: 1.8, drill: 1 }

const through = (shape, w, h, drill) => ({ kind: 'tht', shape, w, h, drill })
const surface = (shape, w, h) => ({ kind: 'smd', shape, w, h })
export const PAD_PRESETS = [
  through('circle', 1.6, 1.6, 0.8), through('circle', 1.8, 1.8, 1), through('circle', 2.5, 2.5, 1.2), through('circle', 4, 4, 2),
  through('oval', 1.6, 2.4, 0.8), through('oval', 2, 3.2, 1),
  through('rect', 1.7, 1.7, 1), through('rect', 2.5, 2.5, 1.2),
  surface('circle', 1, 1), surface('circle', 2, 2),
  surface('oval', 0.6, 1.5), surface('oval', 1.2, 2.4),
  surface('rect', 0.6, 1.5), surface('rect', 1, 1.5), surface('rect', 2, 3)
]

export const isPad = part => String(part.footprint || '').startsWith(SOURCE)
export const silkRef = part => isPad(part) ? '' : part.ref
export const padId = ({ kind, shape, w, h, drill }) => `${SOURCE}${kind}-${shape}-${w}x${h}${kind === 'tht' ? `-${drill}` : ''}`

export function padSpec(id) {
  const match = PATTERN.exec(id || '')
  if (!match) return null
  const [, kind, shape, w, h, drill] = match
  const spec = { kind, shape, w: Number(w), h: Number(h), ...(kind === 'tht' && { drill: Number(drill) }) }
  return padProblem(spec) ? null : spec
}

export function padProblem({ kind, shape, w, h, drill }) {
  if (!Object.hasOwn(PAD_KINDS, kind) || !Object.hasOwn(PAD_SHAPES, shape)) return 'Unknown pad type'
  const [low, high] = SIZE_LIMITS
  if (![w, h].every(side => side >= low && side <= high)) return `Pad size is ${low} to ${high} mm`
  if (shape === 'circle' && w !== h) return 'A circle has one diameter'
  if (kind === 'tht' && !(drill >= low)) return `The hole is ${low} mm or more`
  return kind === 'tht' && drill >= Math.min(w, h) ? 'The hole must be smaller than the pad' : ''
}

export function padDef(id) {
  const spec = padSpec(id)
  if (!spec) return null
  const { kind, shape, w, h, drill } = spec
  return {
    kind: 'footprint', name: id.slice(SOURCE.length), prefix: 'PAD', desc: `${PAD_KINDS[kind]} pad`, draw: [],
    pads: [{ num: NUM, name: NUM, x: 0, y: 0, w, h, shape, ...(drill && { drill }) }]
  }
}

export function bindPadNets(pcb) {
  const pads = pcb.parts.filter(isPad)
  const others = new Set(pcb.parts.filter(part => !isPad(part)).map(part => part.ref))
  const own = new Set(pads.map(part => `${part.ref}.${NUM}`))
  const isStale = pin => own.has(pin) || (PAD_PIN.test(pin) && !others.has(pin.slice(0, pin.indexOf('.'))))
  for (const [net, pins] of Object.entries(pcb.nets || {})) {
    if (!pins.some(isStale)) continue
    pcb.nets[net] = pins.filter(pin => !isStale(pin))
    if (!pcb.nets[net].length) delete pcb.nets[net]
  }
  for (const part of pads) if (part.net) {
    pcb.nets ||= {}
    pcb.nets[part.net] = [...(Object.hasOwn(pcb.nets, part.net) ? pcb.nets[part.net] : []), `${part.ref}.${NUM}`]
  }
}

export function followNets(pcb, nets) {
  for (const part of pcb.parts.filter(isPad)) {
    if (!part.net || !AUTO_NET.test(part.net)) continue
    const pins = pcb.nets[part.net] || []
    part.net = Object.keys(nets).find(net => nets[net].some(pin => pins.includes(pin))) || ''
  }
}
