const FITS = [
  { name: 'usb-c-receptacle', match: /usb_?c_receptacle(?!.*vertical)/i, row: 3.9 },
  { name: 'hdmi-a-receptacle', match: /hdmi_a(?!.*vertical)/i, row: 4.6 }
]

const SHELL = [0.68, 0.69, 0.7, 0.9, 0.34]

const cache = new Map()

export const modelOf = name => cache.get(name)
export const primeModel = (name, mesh) => cache.set(name, mesh)

export const modelFor = (def, footprint = '', own = '') => {
  if (own) return { name: own }
  if (def?.model) return { name: def.model }
  return FITS.find(fit => fit.match.test(footprint)) || null
}

export async function loadModels(names) {
  const missing = [...new Set(names)].filter(name => /^[a-z0-9_-]+$/i.test(name) && !cache.has(name))
  await Promise.all(missing.map(async name => {
    const mesh = await fetch(name.startsWith('my-') ? `/api/circuit/model?name=${name}` : `/apps/circuit/library/models/${name}.json`).then(res => res.ok ? res.json() : null).catch(() => null)
    cache.set(name, mesh)
  }))
  return missing.length > 0
}

const middle = (pads, key) => pads.reduce((sum, pad) => sum + pad[key], 0) / (pads.length || 1)

export function fitModel(builder, pads, row) {
  if (!row) return builder
  const signals = pads.filter(pad => !pad.drill)
  const shell = pads.filter(pad => pad.drill)
  if (!signals.length || !shell.length) return builder
  const [sx, sy] = [middle(signals, 'x'), middle(signals, 'y')]
  const [dx, dy] = [sx - middle(shell, 'x'), sy - middle(shell, 'y')]
  const sideways = Math.abs(dx) > Math.abs(dy)
  const angle = sideways ? (dx < 0 ? -Math.PI / 2 : Math.PI / 2) : (dy < 0 ? 0 : Math.PI)
  return builder.turn(sx + Math.sin(angle) * -row, sy + Math.cos(angle) * row, angle)
}

export function pushModel(builder, mesh) {
  for (const { color, pos, norm, index } of mesh.groups) {
    const material = Math.min(...color) < 0.15 ? [...color, 0, 0.6] : Math.max(...color) < 0.4 ? SHELL : [...color, 0.9, 0.32]
    for (const vertex of index) {
      const at = vertex * 3
      builder.vertex(builder.point(pos[at] / 100, -pos[at + 1] / 100, pos[at + 2] / 100), builder.direction([norm[at] / 100, -norm[at + 1] / 100, norm[at + 2] / 100]), material)
    }
  }
}
