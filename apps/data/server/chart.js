const COLORS = ['#2468d8', '#e35f2c', '#16a06f', '#d99400', '#7048e8', '#c93b3a']
const WIDTH = 860
const HEIGHT = 460
const BOX = { left: 72, right: 24, top: 84, bottom: 56 }
const MAX_LABELS = 12

const escape = text => String(text).replace(/[&<>"]/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[mark]))

function ticks(low, high) {
  const raw = (high - low || 1) / 5
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].find(size => size * power >= raw) * power
  const first = Math.floor(low / step + 1e-9)
  return Array.from({ length: Math.ceil(high / step - 1e-9) - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)))
}

export function drawChart({ kind, title, labels, series }) {
  const names = Object.keys(series)
  if (!names.length || names.length > COLORS.length) throw new Error(`Give 1 to ${COLORS.length} series`)
  const lists = names.map(name => {
    const list = series[name]
    if (!Array.isArray(list) || list.length !== labels.length || list.some(item => item !== null && !Number.isFinite(item))) throw new Error(`"${name}" needs ${labels.length} numbers, one for each label`)
    return list
  })
  const all = lists.flat().filter(item => item !== null)
  const rows = ticks(Math.min(...all, kind === 'bar' ? 0 : Infinity), Math.max(...all, kind === 'bar' ? 0 : -Infinity))
  const [wide, tall] = [WIDTH - BOX.left - BOX.right, HEIGHT - BOX.top - BOX.bottom]
  const y = value => BOX.top + tall * (1 - (value - rows[0]) / (rows.at(-1) - rows[0]))
  const numbers = labels.map(Number)
  const isScale = kind !== 'bar' && labels.length > 1 && labels.every(label => String(label).trim() !== '') && numbers.every(Number.isFinite)
  if (kind === 'scatter' && !isScale) throw new Error('A scatter chart needs numbers as labels')
  const columns = isScale ? ticks(Math.min(...numbers), Math.max(...numbers)) : []
  const slot = wide / labels.length
  const x = i => isScale ? BOX.left + wide * (numbers[i] - columns[0]) / (columns.at(-1) - columns[0]) : BOX.left + slot * (i + 0.5)
  const every = Math.ceil(labels.length / MAX_LABELS)
  const under = (at, text) => `<text x="${at.toFixed(1)}" y="${HEIGHT - BOX.bottom + 22}" text-anchor="middle">${escape(text)}</text>`
  const width = Math.min(64, slot * 0.72) / names.length
  const marks = lists.map((list, s) => {
    const color = COLORS[s]
    if (kind === 'bar') return list.map((value, i) => value === null ? '' : `<rect x="${(x(i) + (s - names.length / 2) * width + 1).toFixed(1)}" y="${Math.min(y(value), y(0)).toFixed(1)}" width="${Math.max(1, width - 2).toFixed(1)}" height="${Math.abs(y(value) - y(0)).toFixed(1)}" rx="2" fill="${color}"><title>${escape(`${names[s]}, ${labels[i]}: ${value}`)}</title></rect>`).join('')
    const dots = list.map((value, i) => value === null ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(value).toFixed(1)}" r="${labels.length > 60 && kind === 'line' ? 1.2 : 3.5}" fill="${color}"><title>${escape(`${names[s]}, ${labels[i]}: ${value}`)}</title></circle>`).join('')
    let isPen = false
    const path = kind === 'line' ? list.map((value, i) => {
      if (value === null) return (isPen = false) || ''
      const step = `${isPen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(value).toFixed(1)}`
      isPen = true
      return step
    }).join('') : ''
    return `${path ? `<path d="${path}" fill="none" stroke="${color}" stroke-width="2.2" stroke-linejoin="round"/>` : ''}${dots}`
  })
  let left = BOX.left
  const legend = names.length < 2 ? '' : names.map((name, i) => {
    const at = left
    left += 34 + name.length * 7.5
    return `<rect x="${at}" y="52" width="12" height="12" rx="3" fill="${COLORS[i]}"/><text x="${at + 18}" y="62">${escape(name)}</text>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${HEIGHT}" font-family="system-ui, sans-serif" font-size="13" fill="#4e4d49">
<rect width="100%" height="100%" fill="#fff"/><text x="${BOX.left}" y="34" font-size="18" font-weight="600" fill="#111">${escape(title)}</text>${legend}
${rows.map(row => `<path d="M${BOX.left} ${y(row).toFixed(1)}H${WIDTH - BOX.right}" stroke="${row === 0 ? '#9a9993' : '#e7e6e2'}"/><text x="${BOX.left - 10}" y="${(y(row) + 4).toFixed(1)}" text-anchor="end">${row.toLocaleString('en-US')}</text>`).join('')}
${isScale ? columns.map(column => under(BOX.left + wide * (column - columns[0]) / (columns.at(-1) - columns[0]), column.toLocaleString('en-US', { useGrouping: false }))).join('') : labels.map((label, i) => i % every ? '' : under(x(i), label)).join('')}
${marks.join('\n')}
</svg>
`
}
