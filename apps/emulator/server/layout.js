import { canTap, lineOf } from './screen.js'

const SHARE = 0.25
const MOST = 40
const area = ([, , width, height]) => width * height
const shared = ([ax, ay, aw, ah], [bx, by, bw, bh]) => Math.max(0, Math.min(ax + aw, bx + bw) - Math.max(ax, bx)) * Math.max(0, Math.min(ay + ah, by + bh) - Math.max(ay, by))
const holds = ([ax, ay, aw, ah], [bx, by, bw, bh]) => bx >= ax - 1 && by >= ay - 1 && bx + bw <= ax + aw + 1 && by + bh <= ay + ah + 1

export function layoutProblems({ items, size, problems = [] }, smallest) {
  const shown = items.filter(({ box, away }) => !away && area(box) > 0)
  const parts = shown.filter(canTap)
  const say = (item, text) => `${item.id} ${lineOf(item)}: ${text}`
  const found = [...problems]
  for (const item of parts) {
    const [x, , width, height] = item.box
    if (!item.label && !item.hint) found.push(say(item, 'has no name for screen readers'))
    if (!item.isInline && Math.min(width, height) < smallest) found.push(say(item, `is ${width}x${height}, too small to touch, use ${smallest}`))
    if (item.kind !== 'row' && (x < -1 || x + width > size.width + 1)) found.push(say(item, 'is cut off at the side'))
  }
  parts.forEach((one, i) => parts.slice(i + 1).forEach(two => {
    if (holds(one.box, two.box) || holds(two.box, one.box)) return
    if (shared(one.box, two.box) > SHARE * Math.min(area(one.box), area(two.box))) found.push(say(one, `overlaps ${two.id} ${lineOf(two)}`))
  }))
  return found.length > MOST ? [...found.slice(0, MOST), `${found.length - MOST} more`] : found
}
