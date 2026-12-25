import { isKept } from './hand.js'
import { copperLayers, fabRules, boardPads, boardState, pointToPadDistance, round, segmentDistance } from './core.js'
import { tessellateTrack, trackCornerRadius } from './geometry.js'
import { FREE } from './obstacles.js'
import { copperQuality, jointProblems, trackProblems } from './quality.js'
import { bendOptions, createRouter, simplifyPoints } from './router.js'
import { cornerRadius, netWidth } from './netclass.js'

const PROBLEM_COST = 6
const CLASH_COST = 60
const BEND_COST = 0.8
const TEE_COST = 1.5
const THIN_COST = 0.15
const Z_SPLITS = [0.5, 0.25, 0.75, 0.1, 0.9]
const NEAR_TARGETS = 14
const MAX_BLOCKERS = 6
const WHOLE_NET_PADS = 12
const MAX_DETOUR = 10
const EXPANSIONS = 600000

const lengthOf = points => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - points[index][0], point[1] - points[index][1]), 0)
const legsOf = points => points.slice(1).map((point, index) => [points[index], point])
const costOf = points => lengthOf(points) + (points.length - 2) * BEND_COST
const padSpan = pad => Math.min(pad.rw, pad.rh)

function footPoints([px, py], [a, b]) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const length = Math.hypot(dx, dy)
  if (length < 0.5) return []
  const [ux, uy] = [dx / length, dy / length]
  const along = (px - a[0]) * ux + (py - a[1]) * uy
  const away = Math.abs((px - a[0]) * uy - (py - a[1]) * ux)
  return [along, along - away, along + away].filter(at => at > 0.05 && at < length - 0.05).map(at => [round(a[0] + ux * at), round(a[1] + uy * at)])
}

export function patterns(a, b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]]
  const [sx, sy] = [Math.sign(dx), Math.sign(dy)]
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy))
  const straight = Math.max(Math.abs(dx), Math.abs(dy)) - diagonal
  const flat = Math.abs(dx) >= Math.abs(dy) ? [sx, 0] : [0, sy]
  const direct = bendOptions(a, b).map(middle => [a, ...middle, b])
  if (diagonal < 1e-3 || straight < 1e-3) return direct
  const shaped = Z_SPLITS.flatMap(ratio => {
    const [lead, slant] = [straight * ratio, diagonal * ratio]
    const first = [round(a[0] + flat[0] * lead), round(a[1] + flat[1] * lead)]
    const second = [round(a[0] + sx * slant), round(a[1] + sy * slant)]
    return [
      [a, first, [round(first[0] + sx * diagonal), round(first[1] + sy * diagonal)], b],
      [a, second, [round(second[0] + flat[0] * straight), round(second[1] + flat[1] * straight)], b]
    ]
  })
  return [...direct, ...shaped]
}

function meet([ax, ay], [ux, uy], [bx, by], [vx, vy]) {
  const cross = ux * vy - uy * vx
  if (Math.abs(cross) < 1e-9) return null
  const t = ((bx - ax) * vy - (by - ay) * vx) / cross
  return [ax + ux * t, ay + uy * t]
}

export function pullTaut(points, startReach, endReach) {
  if (points.length < 3) return points
  let [from, to] = [0, points.length - 1]
  while (from < to - 1 && Math.hypot(points[from + 1][0] - points[0][0], points[from + 1][1] - points[0][1]) <= startReach) from++
  while (to > from + 1 && Math.hypot(points[to - 1][0] - points.at(-1)[0], points[to - 1][1] - points.at(-1)[1]) <= endReach) to--
  const legs = legsOf(points.slice(from, to + 1)).map(([a, b]) => ({ at: a, way: [Math.sign(round(b[0] - a[0])), Math.sign(round(b[1] - a[1]))] }))
  if (legs.length < 2) return points
  legs[0].at = points[0]
  legs.at(-1).at = points.at(-1)
  const next = [points[0]]
  for (let index = 1; index < legs.length; index++) {
    const corner = meet(legs[index - 1].at, legs[index - 1].way, legs[index].at, legs[index].way)
    if (!corner) return points
    next.push(corner.map(round))
  }
  next.push(points.at(-1))
  const isForward = legsOf(next).every(([a, b], index) => (b[0] - a[0]) * legs[index].way[0] + (b[1] - a[1]) * legs[index].way[1] > -1e-6)
  return isForward ? simplifyPoints(next) : points
}

export function polishBoard(pcb, { clearance = fabRules(pcb).clearance, step = 0.2, rounds = 4, widths = {}, timeMs = 300000, log = () => {} } = {}) {
  const deadline = Date.now() + timeMs
  const pads = boardPads(pcb)
  const router = createRouter(pcb, pads, { step, clearance, viaSize: fabRules(pcb).viaSize, viaDrill: fabRules(pcb).viaDrill, bendCost: BEND_COST / step / 2, bias: 1 })
  const { obstacles } = router
  const viaNets = new Set((pcb.vias || []).map(via => via.net))
  const byNet = new Map()
  for (const track of pcb.tracks) byNet.set(track.net, [...(byNet.get(track.net) || []), track])
  const used = new Set(pcb.tracks.map(track => track.id))
  const padsOf = new Map()
  for (const pad of pads) if (pad.net) padsOf.set(pad.net, [...(padsOf.get(pad.net) || []), pad])
  let counter = 0
  const freshId = () => {
    do counter++
    while (used.has(`t${counter}`))
    used.add(`t${counter}`)
    return `t${counter}`
  }

  const layerFor = net => {
    const layers = new Set((byNet.get(net) || []).map(track => track.layer))
    return layers.size === 1 && !viaNets.has(net) ? [...layers][0] : null
  }
  const drop = (net, tracks) => {
    for (const track of byNet.get(net) || []) if (!isKept(track)) obstacles.remove(track.id)
    for (const track of tracks) if (!isKept(track)) obstacles.addTrack(track)
    byNet.set(net, tracks)
  }
  const scoreOf = (net, tracks) => {
    const own = padsOf.get(net) || []
    const problems = tracks.reduce((sum, track) => sum + trackProblems(track, own).length, 0) + jointProblems(tracks, own).length
    const wanted = widthsFor(net)[0]
    const clashes = tracks.filter(track => hasClash(net, [track])).length
    const open = clustersOf(net, tracks.find(track => track)?.layer || 'B.Cu', tracks).length - 1
    return (clashes + Math.max(0, open)) * CLASH_COST + problems * PROBLEM_COST + tracks.reduce((sum, track) => sum + costOf(track.points) + Math.max(0, wanted - track.width) * lengthOf(track.points) * THIN_COST, 0)
  }
  const widthsFor = net => widths[net] || [netWidth(pcb, net)]

  const clustersOf = (net, layer, tracks = byNet.get(net) || []) => {
    const own = padsOf.get(net) || []
    const state = boardState({ ...pcb, parts: pcb.parts.filter(part => own.some(pad => pad.ref === part.ref)), nets: { [net]: pcb.nets[net] || [] }, tracks, vias: [], pours: [], pour: null })
    const groups = new Map()
    for (const pad of own) {
      const root = state.groups.find(`pad:${pad.key}`)
      if (!groups.has(root)) groups.set(root, { pads: [], tracks: [] })
      groups.get(root).pads.push(pad)
    }
    for (const track of tracks) groups.get(state.groups.find(track.id))?.tracks.push(track)
    return [...groups.values()].filter(group => group.pads.some(pad => pad.layers.includes(layer)))
  }

  const fits = (points, layer, width, net) => obstacles.pathLevel(points, copperLayers(pcb).indexOf(layer), width, net, {}) === FREE

  const patternRoute = (group, others, layer, width, net) => {
    const own = padsOf.get(net) || []
    let best = null
    const consider = (points, extra, host) => {
      if (host && [points[0], points.at(-1)].some(end => own.some(pad => pointToPadDistance(end, pad) <= 1e-6 && Math.hypot(end[0] - pad.x, end[1] - pad.y) > 0.1))) return
      const path = simplifyPoints(points)
      if (path.length < 2) return
      const cost = costOf(path) + extra
      if (best && cost >= best.cost) return
      const size = host ? Math.min(width, host.width) : width
      if (fits(path, layer, size, net)) best = { points: path, cost, width: size }
    }
    const targets = others.flatMap(other => other.pads.map(pad => [pad.x, pad.y]))
    const hosts = others.flatMap(other => other.tracks)
    for (const pad of group.pads) {
      const from = [pad.x, pad.y]
      const near = targets.map(at => [Math.hypot(at[0] - from[0], at[1] - from[1]), at]).sort((a, b) => a[0] - b[0]).slice(0, NEAR_TARGETS)
      for (const [distance, at] of near) if (!best || distance < best.cost) for (const path of patterns(from, at)) consider(path, 0)
      for (const host of hosts) for (const leg of legsOf(host.points)) {
        if (best && segmentDistance(from, leg[0], leg[1]) + TEE_COST >= best.cost) continue
        for (const foot of footPoints(from, leg)) for (const path of patterns(from, foot).slice(0, 2)) consider(path, TEE_COST, host)
      }
    }
    for (const host of group.tracks) for (const [distance, at] of targets.map(target => [Math.min(...legsOf(host.points).map(([a, b]) => segmentDistance(target, a, b))), target])) {
      if (best && distance + TEE_COST >= best.cost) continue
      for (const leg of legsOf(host.points)) for (const foot of footPoints(at, leg)) for (const path of patterns(foot, at).slice(0, 2)) consider(path, TEE_COST, host)
    }
    return best
  }

  const cellsOn = (tracks, reach) => {
    const cells = new Map()
    const { x: ox = 0, y: oy = 0, w } = pcb.outline
    const cols = Math.max(8, Math.ceil(w / step) + 1)
    for (const track of tracks) for (const [a, b] of legsOf(track.points)) {
      const [x0, x1, y0, y1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])]
      for (let gy = Math.max(0, Math.ceil((y0 - reach - oy) / step)); gy * step + oy <= y1 + reach; gy++) for (let gx = Math.max(0, Math.ceil((x0 - reach - ox) / step)); gx * step + ox <= x1 + reach; gx++) {
        const point = [round(ox + gx * step), round(oy + gy * step)]
        if (segmentDistance(point, a, b) <= reach) cells.set(copperLayers(pcb).indexOf(track.layer) * router.plane + gy * cols + gx, { stub: [], length: TEE_COST / step, host: track })
      }
    }
    return cells
  }

  const mazeRoute = (group, others, layer, width, net, access = {}) => {
    const nodes = list => {
      const all = cellsOn(list.flatMap(item => item.tracks), step * 0.72)
      for (const pad of list.flatMap(item => item.pads)) if (pad.layers.includes(layer)) for (const [index, entry] of router.accessPoints(pad, width, [layer], access)) all.set(index, { ...entry, pad })
      return all
    }
    const [starts, goals] = [nodes([group]), nodes(others)]
    if (!starts.size || !goals.size) return null
    const found = router.connect({ net, width, starts, goals, radius: 0.5, allowSwitch: false, maxExpansions: EXPANSIONS, ...access })
    if (!found?.tracks.length) return null
    const [start, goal] = [starts.get(found.path[0]), goals.get(found.path.at(-1))]
    let { points } = found.tracks[0]
    const snapTo = (point, entry) => {
      if (!entry.host) return point
      const [leg] = legsOf(entry.host.points).sort((a, b) => segmentDistance(point, ...a) - segmentDistance(point, ...b))
      const [[ax, ay], [bx, by]] = leg
      const ratio = Math.max(0, Math.min(1, ((point[0] - ax) * (bx - ax) + (point[1] - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)))
      const at = [round(ax + (bx - ax) * ratio), round(ay + (by - ay) * ratio)]
      const home = (padsOf.get(net) || []).find(pad => pointToPadDistance(at, pad) <= 1e-6)
      return home ? [home.x, home.y] : at
    }
    const reach = entry => entry.pad ? padSpan(entry.pad) / 2 : step
    points = simplifyPoints([snapTo(points[0], start), ...points.slice(entrySkip(start), points.length - entrySkip(goal)), snapTo(points.at(-1), goal)])
    const size = Math.min(width, start.host?.width ?? width, goal.host?.width ?? width)
    if (!access.canRip) for (const option of [pullTaut(points, reach(start), reach(goal)), pullTaut(points, reach(start), 0.01), pullTaut(points, 0.01, reach(goal))]) {
      if (option === points || !fits(option, layer, size, net)) continue
      points = option
      break
    }
    return { points, width: size, cost: costOf(points), hits: found.hits }
  }

  const shorten = (points, layer, width, net) => {
    let best = points
    for (let again = true; again;) {
      again = false
      for (let from = 0; from < best.length - 2 && !again; from++) for (let to = best.length - 1; to > from + 1 && !again; to--) {
        for (const option of patterns(best[from], best[to])) {
          const next = simplifyPoints([...best.slice(0, from), ...option, ...best.slice(to + 1)])
          if (costOf(next) >= costOf(best) - 0.02 || sharp(next) > sharp(best) || !fits(option, layer, width, net)) continue
          best = next
          again = true
          break
        }
      }
    }
    return best
  }

  const buildNet = (net, layer) => {
    for (let guard = 0; guard < 400; guard++) {
      const groups = clustersOf(net, layer)
      if (groups.length < 2) return true
      let choice = null
      for (const width of widthsFor(net)) {
        for (const group of groups) {
          const found = patternRoute(group, groups.filter(other => other !== group), layer, width, net)
          if (found && (!choice || found.cost < choice.cost)) choice = found
        }
        if (choice && choice.cost < 30) break
        const [smallest] = [...groups].sort((a, b) => a.pads.length + a.tracks.length - b.pads.length - b.tracks.length)
        const maze = mazeRoute(smallest, groups.filter(other => other !== smallest), layer, width, net)
        if (maze && (!choice || maze.cost < choice.cost)) choice = maze
        if (choice) break
      }
      if (!choice) return false
      const points = shorten(choice.points, layer, choice.width, net)
      const track = { id: freshId(), layer, net, width: choice.width, points }
      track.radius = obstacles.safeRadius(points, copperLayers(pcb).indexOf(layer), track.width, net, cornerRadius(pcb, net, track.width, Math.max(0.5, Math.min(2, track.width * 1.4))))
      obstacles.addTrack(track)
      byNet.get(net).push(track)
    }
    return false
  }

  const hasClash = (net, tracks) => tracks.some(track => !isKept(track) && !fits(tessellateTrack(track.points, trackCornerRadius(track), 0.02), track.layer, track.width, net))

  const problemsOf = net => {
    const [tracks, own] = [byNet.get(net), padsOf.get(net) || []]
    const bad = new Set(tracks.filter(track => !isKept(track) && (hasClash(net, [track]) || trackProblems(track, own).length)))
    for (const { ids } of jointProblems(tracks, own)) for (const track of tracks) if (ids.includes(track.id) && !isKept(track)) bad.add(track)
    return bad
  }

  const chainOf = (net, seed) => {
    const own = padsOf.get(net) || []
    const loose = byNet.get(net).filter(track => !isKept(track))
    const chain = new Set([seed])
    const meets = (one, other) => [one.points[0], one.points.at(-1)].some(end => !own.some(pad => pointToPadDistance(end, pad) <= 1e-6) && legsOf(other.points).some(([a, b]) => segmentDistance(end, a, b) <= other.width / 2))
    for (const track of chain) for (const other of loose) if (!chain.has(other) && (meets(track, other) || meets(other, track))) chain.add(other)
    return chain
  }

  const liftTracks = (net, chain) => {
    for (const track of chain) obstacles.remove(track.id)
    byNet.set(net, byNet.get(net).filter(track => !chain.has(track)))
  }

  const attempt = (chains, orders) => {
    const before = new Map([...chains.keys()].map(net => [net, byNet.get(net)]))
    const layers = new Map([...chains.keys()].map(net => [net, layerFor(net)]))
    const total = () => [...before.keys()].reduce((sum, net) => sum + scoreOf(net, byNet.get(net)), 0)
    const score = total()
    const copper = () => [...before.keys()].reduce((sum, net) => sum + byNet.get(net).reduce((length, track) => length + lengthOf(track.points), 0), 0)
    const limit = [...before.keys()].every(net => !byNet.get(net).some(track => hasClash(net, [track]))) ? copper() + MAX_DETOUR : Infinity
    for (const order of orders) {
      for (const [net, chain] of chains) liftTracks(net, chain)
      if (order.every(net => buildNet(net, layers.get(net))) && copper() <= limit && total() < score - 0.05) return true
      for (const net of before.keys()) drop(net, [])
      for (const [net, tracks] of before) drop(net, tracks)
    }
    return false
  }

  const blockersOf = (net, chain) => {
    const layer = layerFor(net)
    const before = byNet.get(net)
    const owners = new Map([...byNet].flatMap(([name, tracks]) => name === net || !layerFor(name) ? [] : tracks.filter(track => !isKept(track)).map(track => [track.id, { name, track }])))
    const hits = new Set()
    liftTracks(net, chain)
    for (let guard = 0; guard < 40; guard++) {
      const groups = clustersOf(net, layer).sort((a, b) => a.pads.length - b.pads.length)
      if (groups.length < 2) break
      const width = widthsFor(net).at(-1)
      const found = mazeRoute(groups[0], groups.slice(1), layer, width, net, { canRip: owner => owners.has(owner), ripCost: 4 / step })
      if (!found) break
      for (const owner of found.hits) hits.add(owners.get(owner))
      byNet.get(net).push({ id: freshId(), layer, net, width, points: found.points })
    }
    drop(net, before)
    return [...hits]
  }

  const redrawTogether = (net, chain) => {
    const chains = new Map([[net, chain]])
    for (const { name, track } of blockersOf(net, chain)) chains.set(name, new Set([...(chains.get(name) || []), ...chainOf(name, track)]))
    const others = [...chains.keys()].slice(1)
    if (!others.length || others.length > MAX_BLOCKERS) return false
    return attempt(chains, [[net, ...others], [...others, net]])
  }

  const total = () => copperQuality({ ...pcb, tracks: [...byNet.values()].flat() }, pads).length
  const start = total()
  const history = [start]
  const nets = [...byNet.keys()].filter(net => net && layerFor(net) && padsOf.has(net)).sort((a, b) => padsOf.get(a).length - padsOf.get(b).length)
  const fixNet = net => {
    let fixed = 0
    const tried = new Set()
    for (let bad = problemsOf(net); Date.now() < deadline; bad = problemsOf(net)) {
      const seed = [...bad].find(track => !tried.has(track.id))
      if (!seed) break
      tried.add(seed.id)
      const chain = chainOf(net, seed)
      const done = attempt(new Map([[net, chain]]), [[net]]) || attempt(new Map([[net, new Set([seed])]]), [[net]]) || redrawTogether(net, chain)
      if (done) fixed++
    }
    return fixed
  }
  for (let round = 0; round < rounds && Date.now() < deadline; round++) {
    let changed = 0
    for (const net of nets) {
      if (Date.now() > deadline || !problemsOf(net).size) continue
      const whole = new Set(byNet.get(net).filter(track => !isKept(track)))
      changed += padsOf.get(net).length <= WHOLE_NET_PADS && attempt(new Map([[net, whole]]), [[net]]) ? 1 : 0
      changed += fixNet(net)
    }
    history.push(total())
    log(`round ${round + 1}: ${changed} redrawn, ${history.at(-1)} problems`)
    if (!changed) break
  }
  for (const net of nets) {
    const own = padsOf.get(net)
    const flaws = () => byNet.get(net).reduce((sum, track) => sum + trackProblems(track, own).length, 0) + jointProblems(byNet.get(net), own).length
    for (const width of widthsFor(net).slice(0, -1)) for (const track of byNet.get(net)) {
      if (isKept(track) || track.width >= width || !fits(tessellateTrack(track.points, trackCornerRadius(track), 0.02), track.layer, width, net)) continue
      const [old, count] = [track.width, flaws()]
      track.width = width
      if (flaws() > count) track.width = old
      else {
        obstacles.remove(track.id)
        obstacles.addTrack(track)
      }
    }
  }
  pcb.tracks = [...byNet.values()].flat()
  return { before: start, after: total(), history }
}

const entrySkip = entry => entry.host ? 0 : 1

const sharp = points => legsOf(points).filter(([a, b], index, legs) => {
  const next = legs[index + 1]?.[1]
  return next && (b[0] - a[0]) * (next[0] - b[0]) + (b[1] - a[1]) * (next[1] - b[1]) < -1e-6
}).length
