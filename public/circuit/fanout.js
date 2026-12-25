const FINE_PITCH = 0.8
const EPS = 1e-6

export function fanoutZones(design, pads) {
  const { reach = 0 } = design.fanout || {}
  if (!(reach > 0)) return []
  const byPart = new Map()
  for (const pad of pads) if (!pad.drill) byPart.set(pad.ref, [...(byPart.get(pad.ref) || []), pad])
  const isFine = group => group.some((pad, index) => group[index + 1] && Math.hypot(pad.x - group[index + 1].x, pad.y - group[index + 1].y) < FINE_PITCH)
  return [...byPart.values()].filter(isFine).map(group => [
    Math.min(...group.map(pad => pad.x - pad.rw / 2)) - reach,
    Math.min(...group.map(pad => pad.y - pad.rh / 2)) - reach,
    Math.max(...group.map(pad => pad.x + pad.rw / 2)) + reach,
    Math.max(...group.map(pad => pad.y + pad.rh / 2)) + reach
  ])
}

export const inFanout = (zones, [x, y]) => zones.some(([x0, y0, x1, y1]) => x >= x0 - EPS && x <= x1 + EPS && y >= y0 - EPS && y <= y1 + EPS)

function outsideBox([a, b], [x0, y0, x1, y1]) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  let [from, to] = [0, 1]
  for (const [step, low, high] of [[dx, x0 - a[0], x1 - a[0]], [dy, y0 - a[1], y1 - a[1]]]) {
    if (Math.abs(step) < EPS) {
      if (low > EPS || high < -EPS) return [[a, b]]
      continue
    }
    const [enter, leave] = step > 0 ? [low / step, high / step] : [high / step, low / step]
    from = Math.max(from, enter)
    to = Math.min(to, leave)
  }
  if (from >= to) return [[a, b]]
  const at = ratio => [a[0] + dx * ratio, a[1] + dy * ratio]
  return [...(from > EPS ? [[a, at(from)]] : []), ...(to < 1 - EPS ? [[at(to), b]] : [])]
}

export const outsideFanout = (zones, segment) => zones.reduce((pieces, box) => pieces.flatMap(piece => outsideBox(piece, box)), [segment])
