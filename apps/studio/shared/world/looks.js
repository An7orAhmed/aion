const look = (rough, metal = 0, more = {}) => ({ rough, metal, ...more })

export const PATTERNS = ['plain', 'wood', 'marble', 'concrete', 'brushed', 'fabric', 'grass', 'water', 'tiles', 'checker', 'leather', 'brick', 'flakes', 'sand', 'grid', 'bark', 'holo']

export const MATERIALS = {
  plastic: look(0.32),
  matte: look(0.75),
  satin: look(0.45),
  gloss: look(0.3, 0, { coat: 1 }),
  clay: look(0.85, 0, { bump: 0.15, pattern: 'sand' }),
  rubber: look(0.9, 0, { color: '#22252a' }),
  ceramic: look(0.35, 0, { coat: 0.9, color: '#f3efe8' }),
  steel: look(0.28, 1, { color: '#c3c7cc' }),
  chrome: look(0.05, 1, { color: '#e8ebee' }),
  aluminium: look(0.38, 1, { color: '#cfd2d6', pattern: 'brushed' }),
  brushed: look(0.36, 1, { color: '#b9bdc3', pattern: 'brushed' }),
  gold: look(0.2, 1, { color: '#f2b84b' }),
  copper: look(0.26, 1, { color: '#e08a5f' }),
  iron: look(0.55, 1, { color: '#5f6368', pattern: 'sand', bump: 0.2 }),
  carpaint: look(0.35, 0.35, { coat: 1, pattern: 'flakes', color: '#c1121f' }),
  glass: look(0.04, 0, { glass: 1, color: '#eef7f8' }),
  frosted: look(0.4, 0, { glass: 1, color: '#eef4f6' }),
  water: look(0.05, 0, { pattern: 'water', bump: 0.5, color: '#0b4a5e' }),
  ice: look(0.12, 0, { glass: 1, pattern: 'marble', bump: 0.2, color: '#cfeefa' }),
  wood: look(0.5, 0, { pattern: 'wood', bump: 0.25, color: '#b07a45' }),
  darkwood: look(0.42, 0, { pattern: 'wood', bump: 0.25, coat: 0.3, color: '#5b3822' }),
  bark: look(0.92, 0, { pattern: 'bark', bump: 1, color: '#6a4a32' }),
  marble: look(0.18, 0, { pattern: 'marble', coat: 0.5, color: '#f1eee9' }),
  concrete: look(0.85, 0, { pattern: 'concrete', bump: 0.2, color: '#a5a5a1' }),
  stone: look(0.9, 0, { pattern: 'concrete', bump: 0.9, color: '#8b8881' }),
  brick: look(0.88, 0, { pattern: 'brick', bump: 0.9, color: '#a5482f' }),
  tiles: look(0.16, 0, { pattern: 'tiles', bump: 0.6, color: '#dfe5e8' }),
  checker: look(0.25, 0, { pattern: 'checker', color: '#e6e6e6' }),
  grid: look(0.5, 0, { pattern: 'grid', color: '#1a2233' }),
  fabric: look(0.95, 0, { pattern: 'fabric', bump: 0.7, soft: 0.5 }),
  leather: look(0.5, 0, { pattern: 'leather', bump: 0.5, color: '#5e3621' }),
  skin: look(0.52, 0, { soft: 0.6, color: '#c98d68' }),
  wax: look(0.4, 0, { soft: 0.8 }),
  leaves: look(0.7, 0, { soft: 0.7, pattern: 'grass', bump: 0.6, color: '#4d7a35' }),
  grass: look(0.95, 0, { soft: 0.5, pattern: 'grass', bump: 0.8, color: '#5f7a38' }),
  sand: look(0.95, 0, { pattern: 'sand', bump: 0.3, color: '#d8b983' }),
  snow: look(0.8, 0, { pattern: 'sand', bump: 0.4, soft: 0.5, color: '#f2f6fb' }),
  asphalt: look(0.92, 0, { pattern: 'sand', bump: 0.7, color: '#3a3c40' }),
  paper: look(0.9, 0, { soft: 0.3, color: '#f7f3e9' }),
  hologram: look(0.4, 0, { pattern: 'holo', glow: 0.5, color: '#49d6ff' }),
  neon: look(0.4, 0, { glow: 6 }),
  glow: look(0.5, 0, { glow: 2.5 }),
  screen: look(0.12, 0, { glow: 1.1, coat: 0.4 })
}

const box = (dir, size, power, color = '#ffffff') => ({ dir, size, power, color })

export const LIGHTS = {
  studio: { side: -38, height: 48, power: 2.3, color: '#fff3e6', soft: 0.16, low: '#8b8f96', high: '#dfe5ee', sky: 0.62, boxes: [box([-0.8, 0.5, 0.45], [0.3, 0.9], 5), box([0.95, 0.25, 0.1], [0.14, 1.1], 4, '#dcebff'), box([0.1, 1, -0.2], [0.9, 0.3], 3)], floor: { color: '#d9dce1', material: 'satin' }, back: '#e9ecf0' },
  soft: { side: -25, height: 62, power: 1.25, color: '#fff7ef', soft: 0.4, low: '#b9bcc2', high: '#f4f6fa', sky: 0.95, boxes: [box([-0.5, 0.8, 0.5], [0.8, 0.8], 2.6), box([0.9, 0.3, -0.1], [0.3, 1], 2)], floor: { color: '#eceff2', material: 'matte' }, back: '#f4f6f8' },
  dramatic: { side: -68, height: 34, power: 3, color: '#ffe2c2', soft: 0.09, low: '#07080b', high: '#1b222e', sky: 0.4, boxes: [box([-0.95, 0.3, 0.1], [0.12, 1.1], 7, '#ffe8d2'), box([0.9, 0.35, -0.45], [0.1, 1.2], 9, '#a9cdff')], floor: { color: '#1c1f26', material: 'plastic' }, back: '#0b0d12', rim: 3 },
  product: { side: -30, height: 58, power: 1.7, color: '#ffffff', soft: 0.22, low: '#0e1015', high: '#3a4250', sky: 0.5, boxes: [box([-0.95, 0.2, 0.35], [0.16, 1.5], 9), box([0.95, 0.2, 0.3], [0.16, 1.5], 9, '#e4efff'), box([0, 1, 0.1], [1.1, 0.25], 6)], floor: { color: '#14171d', material: 'gloss' }, back: '#10131a', rim: 4 },
  day: { side: -40, height: 50, power: 3.6, color: '#fff1d8', soft: 0.035, low: '#c4dcee', high: '#2f7fe0', sky: 0.8, sun: 1, clouds: 0.55, boxes: [], floor: { material: 'grass' } },
  overcast: { side: -30, height: 65, power: 0.7, color: '#f4f7ff', soft: 0.5, low: '#c3cbd3', high: '#9daab8', sky: 1.1, clouds: 1, boxes: [], floor: { color: '#8b9089', material: 'concrete' } },
  sunset: { side: -72, height: 12, power: 3.6, color: '#ffab66', soft: 0.05, low: '#f0a883', high: '#43589c', sky: 0.75, sun: 1, clouds: 0.5, boxes: [], floor: { material: 'grass', color: '#6b7040' } },
  night: { side: 48, height: 46, power: 0.75, color: '#a9c4ff', soft: 0.06, low: '#16213c', high: '#050914', sky: 0.6, stars: 1, moon: 1, boxes: [], floor: { color: '#232a38', material: 'asphalt' } },
  neon: { side: -50, height: 40, power: 0.55, color: '#8fa8ff', soft: 0.2, low: '#120b22', high: '#0a0d1e', sky: 0.7, boxes: [box([-0.95, 0.2, 0.2], [0.14, 1.3], 9, '#ff2fa0'), box([0.95, 0.25, 0.1], [0.14, 1.3], 9, '#20d5ff')], floor: { color: '#10121c', material: 'gloss' }, back: '#0b0a18', pair: ['#ff2fa0', '#20d5ff'] },
  space: { side: -62, height: 24, power: 4, color: '#fff8ee', soft: 0.01, low: '#020308', high: '#04060f', sky: 0.35, stars: 1, boxes: [box([0.9, 0.2, -0.5], [0.12, 0.9], 3, '#7fa8ff')], floor: null }
}

export const GRADES = { clean: [1, 1.04, 0], film: [1.12, 0.94, 0.12], warm: [1.04, 1.04, 0.5], cool: [1.04, 1, -0.5], vivid: [1.06, 1.28, 0], mono: [1.12, 0, 0] }

export function colorOf(text) {
  const hex = text.slice(1)
  const full = hex.length === 3 ? [...hex].map(char => char + char).join('') : hex
  return [0, 2, 4].map(i => (parseInt(full.slice(i, i + 2), 16) / 255) ** 2.2)
}
