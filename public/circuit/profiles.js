const JLCPCB = {
  minTrackWidth: 0.127,
  recommendedTrackWidth: 0.2,
  minClearance: 0.127,
  clearance: 0.2,
  minViaDrill: 0.3,
  minViaSize: 0.6,
  minAnnularRing: 0.13,
  minHoleClearance: 0.5,
  minEdgeClearance: 0.3,
  holeToPour: 0.5,
  holeToCopper: 0.25,
  viaSize: 0.6,
  viaDrill: 0.3
}

export const LAYER_COUNTS = [1, 2, 4, 6, 8]

export const PROFILES = {
  jlcpcb: { label: 'JLCPCB 2 layer', maker: 'JLCPCB', layers: [2], rules: JLCPCB },
  'jlcpcb-multi': {
    label: 'JLCPCB 4+ layer', maker: 'JLCPCB', layers: [4, 6, 8],
    rules: {
      ...JLCPCB, minTrackWidth: 0.09, recommendedTrackWidth: 0.1, minClearance: 0.09, clearance: 0.1, minViaDrill: 0.2, minViaSize: 0.4,
      minAnnularRing: 0.1, minHoleClearance: 0.2, holeToPour: 0.35, holeToCopper: 0.2, viaSize: 0.45, viaDrill: 0.2
    }
  },
  standard: {
    label: 'Standard 2 layer', maker: 'Standard', layers: [2],
    rules: { ...JLCPCB, minTrackWidth: 0.2, recommendedTrackWidth: 0.25, minClearance: 0.2, clearance: 0.25, minViaDrill: 0.4, minViaSize: 0.8, minAnnularRing: 0.2, minEdgeClearance: 0.5, viaSize: 0.8, viaDrill: 0.4 }
  },
  single: {
    label: 'Standard 1 layer', maker: 'Single layer', layers: [1],
    rules: { ...JLCPCB, minTrackWidth: 0.3, recommendedTrackWidth: 0.5, minClearance: 0.3, clearance: 0.3, minViaDrill: 0.8, minViaSize: 1.6, minAnnularRing: 0.3, minEdgeClearance: 0.5, viaSize: 1.6, viaDrill: 0.8 }
  },
  handmade: {
    label: 'Home made', maker: 'Home made', layers: [1, 2],
    rules: { ...JLCPCB, minTrackWidth: 0.5, recommendedTrackWidth: 1, minClearance: 0.4, clearance: 0.5, minViaDrill: 0.8, minViaSize: 1.8, minAnnularRing: 0.4, minHoleClearance: 0.8, minEdgeClearance: 1, viaSize: 1.8, viaDrill: 0.8 }
  }
}

export const RULE_GROUPS = [
  ['Tracks', [['recommendedTrackWidth', 'Width'], ['minTrackWidth', 'Min width'], ['clearance', 'Clearance'], ['minClearance', 'Min clearance'], ['trackGap', 'Track gap']]],
  ['Vias', [['viaSize', 'Size'], ['viaDrill', 'Drill'], ['minViaSize', 'Min size'], ['minViaDrill', 'Min drill'], ['minAnnularRing', 'Min ring']]],
  ['Board', [['minEdgeClearance', 'Edge'], ['minHoleClearance', 'Hole to hole'], ['holeToPour', 'Hole to pour']]]
]

const layerCount = pcb => Number(pcb?.layers) || 2

export const copperLayers = pcb => ['F.Cu', ...Array.from({ length: Math.max(0, layerCount(pcb) - 2) }, (_, index) => `In${index + 1}.Cu`), 'B.Cu']
export const isSingleSided = pcb => layerCount(pcb) === 1
export const trackLayers = pcb => isSingleSided(pcb) ? ['B.Cu'] : copperLayers(pcb)

const profileForLayers = count => count === 1 ? 'single' : count > 2 ? 'jlcpcb-multi' : 'jlcpcb'
export const profileOf = pcb => PROFILES[pcb?.profile] ? pcb.profile : profileForLayers(layerCount(pcb))
export const fabRules = pcb => ({ ...PROFILES[profileOf(pcb)].rules, ...pcb?.fab })

function rulesProblem(rules) {
  const bad = Object.entries(rules).find(([, value]) => !(value > 0 && value <= 50))
  if (bad) return `${bad[0]} must be above 0`
  if (rules.recommendedTrackWidth < rules.minTrackWidth) return 'Track width is below its minimum'
  if (rules.clearance < rules.minClearance) return 'Clearance is below its minimum'
  if (rules.viaSize < rules.minViaSize) return 'Via size is below its minimum'
  if (rules.viaDrill < rules.minViaDrill) return 'Via drill is below its minimum'
  if ((rules.viaSize - rules.viaDrill) / 2 < rules.minAnnularRing - 1e-6) return 'Via ring is too thin'
  return ''
}

export function setLayers(pcb, count) {
  if (!LAYER_COUNTS.includes(count)) throw new Error(`Layers are ${LAYER_COUNTS.join(', ')}`)
  const kept = copperLayers({ layers: count })
  const lost = [...pcb.tracks, ...(pcb.pours || [])].filter(item => !kept.includes(item.layer))
  if (lost.length) throw new Error(`Remove copper first on ${[...new Set(lost.map(item => item.layer))].join(', ')}`)
  pcb.layers = count
  if (pcb.profile && !PROFILES[pcb.profile].layers.includes(count)) delete pcb.profile
}

export function setRules(pcb, { profile = profileOf(pcb), layers, values = {}, trackGap } = {}) {
  const preset = PROFILES[profile]
  if (!preset) throw new Error(`Profile is one of ${Object.keys(PROFILES).join(', ')}`)
  const count = layers ?? (preset.layers.includes(layerCount(pcb)) ? layerCount(pcb) : preset.layers[0])
  if (!preset.layers.includes(count)) throw new Error(`${preset.label} has ${preset.layers.join(', ')} layers`)
  const own = Object.fromEntries(Object.entries(values).filter(([key, value]) => key in preset.rules && value !== preset.rules[key]))
  const problem = rulesProblem({ ...preset.rules, ...own })
  if (problem) throw new Error(problem)
  setLayers(pcb, count)
  pcb.profile = profile
  if (Object.keys(own).length) pcb.fab = own
  else delete pcb.fab
  if (trackGap > 0) pcb.trackGap = trackGap
  else if (trackGap === 0) delete pcb.trackGap
}
