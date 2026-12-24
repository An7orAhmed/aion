export const TH = 0.0254
export const UNITS = ['mm', 'th']
export const TRACK_WIDTHS = {
  mm: [0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.5, 2, 3],
  th: [6, 8, 10, 12, 16, 20, 24, 30, 40, 60, 80, 120].map(value => roundMm(value * TH))
}
export const GRIDS = {
  sch: { mm: [1.27, 2.54], th: [1.27, 2.54] },
  pcb: { mm: [0.25, 0.5, 1, 1.27, 2.54], th: [5, 10, 20, 25, 50, 100].map(value => roundMm(value * TH)) }
}

const FACTORS = { '': null, mm: 1, cm: 10, um: 0.001, 'µm': 0.001, th: TH, thou: TH, mil: TH, mils: TH, in: 25.4, inch: 25.4, '"': 25.4 }

function roundMm(value) {
  return Math.round(value * 1000) / 1000
}

export const otherUnit = unit => unit === 'th' ? 'mm' : 'th'

export function formatLength(mm, unit, digits = unit === 'th' ? 1 : 3) {
  return `${Number((unit === 'th' ? mm / TH : mm).toFixed(digits))}${unit}`
}

export function parseLength(text, unit) {
  const match = /^\s*(\d+(?:[.,]\d*)?|[.,]\d+)\s*([a-zµ"]*)\s*$/i.exec(text)
  const suffix = match?.[2].toLowerCase()
  if (!match || !Object.hasOwn(FACTORS, suffix)) return null
  return roundMm(Number(match[1].replace(',', '.')) * (FACTORS[suffix] ?? FACTORS[unit]))
}

export const nearest = (list, value) => list.reduce((best, item) => Math.abs(item - value) < Math.abs(best - value) ? item : best)

export function stepValue(list, value, dir) {
  const next = dir > 0 ? list.find(item => item > value + 1e-6) : list.findLast(item => item < value - 1e-6)
  return next ?? (dir > 0 ? list[0] : list.at(-1))
}

export function boardWidths(pcb, nets = [], classOf) {
  const rows = new Map()
  const add = (width, note) => {
    if (width > 0 && !rows.has(width)) rows.set(width, note)
  }
  for (const net of nets) {
    const rule = classOf(pcb, net)
    if (rule) add(Number(rule.width), rule.name)
  }
  const counts = new Map()
  for (const { width } of pcb.tracks || []) counts.set(width, (counts.get(width) || 0) + 1)
  for (const [width, count] of [...counts].sort((a, b) => b[1] - a[1]).slice(0, 4)) add(width, `${count}×`)
  return [...rows].map(([width, note]) => ({ width, note })).sort((a, b) => a.width - b.width)
}
