import { readFormula } from './elements.js'

const size = item => item < 0n ? -item : item
const common = (a, b) => b ? common(b, a % b) : size(a)
const simple = ([top, under]) => {
  const part = common(top, under) || 1n
  return under < 0n ? [-top / part, -under / part] : [top / part, under / part]
}
const minus = (a, b) => simple([a[0] * b[1] - b[0] * a[1], a[1] * b[1]])
const multiply = (a, b) => simple([a[0] * b[0], a[1] * b[1]])
const over = (a, b) => simple([a[0] * b[1], a[1] * b[0]])

export function balance({ reaction }) {
  const sides = reaction.split(/\s*(?:->|=>|→|=)\s*/)
  if (sides.length !== 2) throw new Error('Write it like C3H8 + O2 -> CO2 + H2O')
  const names = sides.map(side => side.split(/\s+\+\s+/).map(item => item.trim().replace(/^\d+\s+/, '')).filter(Boolean))
  const items = names.flatMap((list, side) => list.map(name => ({ name, side, ...(name === 'e^-' || name === 'e-' ? { atoms: new Map(), charge: -1 } : readFormula(name)) })))
  if (!names[0].length || !names[1].length) throw new Error('Both sides need something')
  const elements = [...new Set(items.flatMap(({ atoms }) => [...atoms.keys()]))]
  const rows = [...elements.map(element => items.map(({ atoms, side }) => BigInt(atoms.get(element) || 0) * (side ? -1n : 1n))), items.map(({ charge, side }) => BigInt(charge) * (side ? -1n : 1n))].map(row => row.map(item => [item, 1n]))
  const leads = []
  for (let col = 0; col < items.length && leads.length < rows.length; col++) {
    const at = leads.length
    const best = rows.findIndex((row, i) => i >= at && row[col][0])
    if (best < 0) continue
    ;[rows[at], rows[best]] = [rows[best], rows[at]]
    const lead = rows[at][col]
    rows[at] = rows[at].map(item => over(item, lead))
    rows.forEach((row, i) => {
      if (i !== at && row[col][0]) rows[i] = row.map((item, k) => minus(item, multiply(row[col], rows[at][k])))
    })
    leads.push(col)
  }
  const free = items.map((_, i) => i).filter(i => !leads.includes(i))
  if (!free.length) throw new Error('This cannot be balanced, something is missing on one side')
  if (free.length > 1) throw new Error('There is more than one way to balance this. Split it into single reactions')
  const counts = items.map((_, i) => i === free[0] ? [1n, 1n] : multiply([-1n, 1n], rows[leads.indexOf(i)][free[0]]))
  const under = counts.reduce((all, [, item]) => all * item / common(all, item), 1n)
  const whole = counts.map(([top, item]) => top * under / item)
  const part = whole.reduce(common)
  const amounts = whole.map(item => item / part)
  if (amounts.some(item => item <= 0n)) throw new Error('This cannot be balanced, something is missing or on the wrong side')
  const write = side => items.flatMap((item, i) => item.side === side ? [`${amounts[i] === 1n ? '' : `${amounts[i]} `}${item.name}`] : []).join(' + ')
  return { balanced: `${write(0)} -> ${write(1)}`, amounts: Object.fromEntries(items.map(({ name, side }, i) => [`${name}${side && names[0].includes(name) ? ' (right)' : ''}`, Number(amounts[i])])) }
}
