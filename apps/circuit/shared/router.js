import { isKept, releaseHand } from './hand.js'
import { copperLayers, trackLayers, fabRules, round, boardState, verifyBoard, pointToPadDistance, segmentDistance } from './core.js'
import { createObstacles, FREE, SOFT, HARD } from './obstacles.js'
import { cornerRadius, netWidth, routeRank } from './netclass.js'
import { normalizePours } from './pour.js'

const PLANE_COST = 6
const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]
]
const MAX_RIPS = 8
const FIX_TRIES = 6
const GRID_MARGIN = 0.02
const NECK = 0.85

const padSpan = pad => Math.min(pad.rw ?? pad.w, pad.rh ?? pad.h)

export function suggestTrackWidth(net, pads = [], design = {}) {
  const rules = fabRules(design)
  const wanted = netWidth(design, net)
  const own = pads.filter(pad => pad.net === net)
  const narrowest = own.length ? Math.min(...own.map(padSpan)) : Infinity
  const width = wanted > narrowest * 0.9 ? Math.max(rules.recommendedTrackWidth, round(narrowest * NECK)) : wanted
  return Math.max(rules.minTrackWidth, width)
}

class MinHeap {
  constructor() { this.nodes = []; this.scores = [] }
  get size() { return this.nodes.length }
  push(node, score) {
    let i = this.nodes.length
    this.nodes.push(node)
    this.scores.push(score)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.scores[p] <= score) break
      this.nodes[i] = this.nodes[p]
      this.scores[i] = this.scores[p]
      i = p
    }
    this.nodes[i] = node
    this.scores[i] = score
  }
  pop() {
    const top = this.nodes[0]
    const lastNode = this.nodes.pop()
    const lastScore = this.scores.pop()
    const size = this.nodes.length
    if (size) {
      let i = 0
      while (true) {
        let child = 2 * i + 1
        if (child >= size) break
        if (child + 1 < size && this.scores[child + 1] < this.scores[child]) child++
        if (this.scores[child] >= lastScore) break
        this.nodes[i] = this.nodes[child]
        this.scores[i] = this.scores[child]
        i = child
      }
      this.nodes[i] = lastNode
      this.scores[i] = lastScore
    }
    return top
  }
}

export function simplifyPoints(points) {
  const out = []
  for (const point of points) {
    const last = out.at(-1)
    if (last && Math.hypot(point[0] - last[0], point[1] - last[1]) < 1e-3) continue
    const before = out.at(-2)
    if (before) {
      const [dx1, dy1, dx2, dy2] = [last[0] - before[0], last[1] - before[1], point[0] - last[0], point[1] - last[1]]
      if (Math.abs(dx1 * dy2 - dy1 * dx2) < 1e-6 && dx1 * dx2 + dy1 * dy2 >= 0) out.pop()
    }
    out.push(point)
  }
  return out
}

export function bendOptions([ax, ay], [bx, by]) {
  const [dx, dy] = [bx - ax, by - ay]
  const diagonal = Math.min(Math.abs(dx), Math.abs(dy))
  if (diagonal < 1e-3 || Math.abs(Math.abs(dx) - Math.abs(dy)) < 1e-3) return [[]]
  const [stepX, stepY] = [Math.sign(dx) * diagonal, Math.sign(dy) * diagonal]
  return [[[round(ax + stepX), round(ay + stepY)]], [[round(bx - stepX), round(by - stepY)]]]
}

const squarePoints = points => points.flatMap((point, index) => index ? [...bendOptions(points[index - 1], point)[0], point] : [point])

export function createRouter(pcb, pads, { step, clearance, viaSize, viaDrill, viaCost = 8, bendCost = 0.35, bias = 1.08 }) {
  const { x: ox = 0, y: oy = 0, w = 60, h = 40 } = pcb.outline || {}
  const cols = Math.max(8, Math.ceil(w / step) + 1)
  const rows = Math.max(8, Math.ceil(h / step) + 1)
  const plane = cols * rows
  const layerNames = copperLayers(pcb)
  const depth = layerNames.length
  const usable = new Set(trackLayers(pcb))
  const layerOf = index => (index / plane) | 0
  const pouredNames = new Set(normalizePours(pcb).map(pour => pour.layer))
  const layerCost = layerNames.map(name => name.startsWith('In') && pouredNames.has(name) ? PLANE_COST : 1)
  const obstacles = createObstacles(pcb, pads, clearance)
  const [score, parent, stamp, closed] = [new Float32Array(plane * depth), new Int32Array(plane * depth), new Int32Array(plane * depth), new Int32Array(plane * depth)]
  const [trackMemo, trackStamp, viaMemo, viaStamp] = [new Uint8Array(plane * depth), new Int32Array(plane * depth), new Uint8Array(plane), new Int32Array(plane)]
  let search = 0

  const pointAt = index => {
    const cell = index % plane
    return [round(ox + (cell % cols) * step), round(oy + Math.floor(cell / cols) * step)]
  }
  const near = ([x, y], reach) => {
    const cells = []
    for (let gy = Math.max(0, Math.ceil((y - reach - oy) / step)); gy <= Math.min(rows - 1, Math.floor((y + reach - oy) / step)); gy++) {
      for (let gx = Math.max(0, Math.ceil((x - reach - ox) / step)); gx <= Math.min(cols - 1, Math.floor((x + reach - ox) / step)); gx++) cells.push(gy * cols + gx)
    }
    return cells
  }

  const accessPoints = (pad, width, layers, options) => {
    const access = new Map()
    const [hx, hy] = [(pad.rw ?? pad.w) / 2, (pad.rh ?? pad.h) / 2]
    const center = [pad.x, pad.y]
    const add = (layer, cell, stub, length) => {
      const index = layer * plane + cell
      if (!access.has(index) || access.get(index).length > length) access.set(index, { stub, length })
    }
    for (const name of layers) if (usable.has(name)) {
      const layer = layerNames.indexOf(name)
      for (const cell of near(center, Math.max(hx, hy))) {
        const point = pointAt(cell)
        if (pointToPadDistance(point, pad) > 1e-6 || obstacles.trackLevel(center, point, layer, width, pad.net, options) !== FREE) continue
        add(layer, cell, [center], Math.hypot(point[0] - pad.x, point[1] - pad.y) / step)
      }
      const exits = [[1, 0, hx], [-1, 0, hx], [0, 1, hy], [0, -1, hy]].filter(([, , reach]) => Math.max(hx, hy) / Math.min(hx, hy) < 1.3 || reach === Math.max(hx, hy))
      for (const [dx, dy, reach] of exits) for (const extra of [0.05, 0.2, 0.4, 0.7]) {
        const exit = [round(pad.x + dx * (reach + extra)), round(pad.y + dy * (reach + extra))]
        if (obstacles.trackLevel(center, exit, layer, width, pad.net, options) !== FREE) break
        for (const cell of near(exit, step)) {
          const point = pointAt(cell)
          const ahead = (point[0] - exit[0]) * dx + (point[1] - exit[1]) * dy
          if (ahead < -1e-6 || obstacles.trackLevel(exit, point, layer, width, pad.net, options) !== FREE) continue
          add(layer, cell, [center, exit], (reach + extra + Math.hypot(point[0] - exit[0], point[1] - exit[1])) / step)
        }
      }
    }
    return access
  }

  const findPath = ({ starts, goals, isGoal, net, width, canRip, ripCost, banned, allowSwitch = true, maxExpansions }) => {
    search++
    const heap = new MinHeap()
    const options = { canRip, margin: GRID_MARGIN }
    const trackAt = index => {
      if (trackStamp[index] !== search) {
        trackStamp[index] = search
        const point = pointAt(index)
        trackMemo[index] = banned?.has(index) ? HARD : obstacles.trackLevel(point, point, layerOf(index), width, net, options)
      }
      return trackMemo[index]
    }
    const viaAt = cell => {
      if (viaStamp[cell] !== search) {
        viaStamp[cell] = search
        viaMemo[cell] = banned?.has(-1 - cell) ? HARD : obstacles.viaLevel(pointAt(cell), viaSize, viaDrill, net, options)
      }
      return viaMemo[cell]
    }
    let [gx0, gy0, gx1, gy1] = [Infinity, Infinity, -Infinity, -Infinity]
    if (goals) for (const index of goals.keys()) {
      const [gx, gy] = [index % plane % cols, Math.floor(index % plane / cols)]
      gx0 = Math.min(gx0, gx)
      gx1 = Math.max(gx1, gx)
      gy0 = Math.min(gy0, gy)
      gy1 = Math.max(gy1, gy)
    }
    const estimate = (gx, gy) => {
      if (!goals) return 0
      const [dx, dy] = [Math.max(gx0 - gx, 0, gx - gx1), Math.max(gy0 - gy, 0, gy - gy1)]
      return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
    }
    const visit = (index, cost, from, gx, gy) => {
      if (closed[index] === search || (stamp[index] === search && score[index] <= cost)) return
      stamp[index] = search
      score[index] = cost
      parent[index] = from
      heap.push(index, cost + estimate(gx, gy))
    }
    for (const [index, { length }] of starts) visit(index, length || 0, -1, index % plane % cols, Math.floor(index % plane / cols))

    for (let expansions = 0; heap.size && expansions < maxExpansions;) {
      const current = heap.pop()
      if (closed[current] === search) continue
      closed[current] = search
      expansions++
      const layer = layerOf(current)
      const cell = current - layer * plane
      if (goals?.has(current) || isGoal?.(current, cell, viaAt)) {
        const path = []
        for (let index = current; index >= 0; index = parent[index]) path.push(index)
        return path.reverse()
      }
      const [gx, gy] = [cell % cols, Math.floor(cell / cols)]
      const from = parent[current]
      let [lastDx, lastDy] = [0, 0]
      if (from >= 0 && layerOf(from) === layer) [lastDx, lastDy] = [gx - (from % plane) % cols, gy - Math.floor(from % plane / cols)]
      for (const [dx, dy, length] of DIRS) {
        const [nx, ny] = [gx + dx, gy + dy]
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || (lastDx || lastDy) && dx * lastDx + dy * lastDy < 0) continue
        const next = layer * plane + ny * cols + nx
        if (closed[next] === search) continue
        const level = trackAt(next)
        if (level === HARD) continue
        let cost = layerCost[layer] * length * (layer % 2 ? dy ? 1 : bias : dx ? 1 : bias)
        if ((lastDx || lastDy) && (dx !== lastDx || dy !== lastDy)) cost += dx * lastDx + dy * lastDy ? bendCost : bendCost * 3
        if (level === SOFT) cost += ripCost
        visit(next, score[current] + cost, current, nx, ny)
      }
      if (!allowSwitch || usable.size < 2) continue
      const via = viaAt(cell)
      if (via === HARD) continue
      for (let target = 0; target < depth; target++) {
        const other = target * plane + cell
        if (target === layer || closed[other] === search || trackAt(other) === HARD) continue
        visit(other, score[current] + viaCost + (via === SOFT ? ripCost * 4 : 0), current, gx, gy)
      }
    }
    return null
  }

  const build = (path, starts, goals, net, width, preferredRadius) => {
    const runs = []
    const vias = []
    let run = { layer: layerOf(path[0]), points: [...(starts.get(path[0])?.stub || [])] }
    path.forEach((index, position) => {
      const layer = layerOf(index)
      if (layer !== run.layer) {
        const at = pointAt(path[position - 1])
        vias.push({ x: at[0], y: at[1], size: viaSize, drill: viaDrill, net })
        runs.push(run)
        run = { layer, points: [at] }
      }
      run.points.push(pointAt(index))
    })
    run.points.push(...[...(goals?.get(path.at(-1))?.stub || [])].reverse())
    runs.push(run)
    return {
      vias,
      tracks: runs.map(({ layer, points }) => ({ layer: layerNames[layer], net, width, radius: preferredRadius, points: simplifyPoints(squarePoints(points)) })).filter(track => track.points.length > 1)
    }
  }

  const connect = ({ net, width, starts, goals, isGoal, radius, canRip, ripCost, allowSwitch, maxExpansions = plane * depth }) => {
    const banned = new Set()
    for (let attempt = 0; attempt < FIX_TRIES; attempt++) {
      const path = findPath({ starts, goals, isGoal, net, width, canRip, ripCost, banned, allowSwitch, maxExpansions })
      if (!path) return null
      const result = build(path, starts, goals, net, width, radius)
      const hits = new Set()
      const options = { canRip, hits }
      let clean = true
      for (const track of result.tracks) {
        const layer = layerNames.indexOf(track.layer)
        for (let index = 1; index < track.points.length; index++) {
          const [a, b] = [track.points[index - 1], track.points[index]]
          if (obstacles.trackLevel(a, b, layer, width, net, options) !== HARD) continue
          clean = false
          for (const node of path) if ((node >= plane ? 1 : 0) === layer && segmentDistance(pointAt(node), a, b) < 1e-3 && !goals?.has(node)) {
            const [px, py] = pointAt(node)
            const exact = obstacles.trackLevel([px, py], [px, py], layer, width, net, { canRip, margin: step * 0.2 })
            if (exact === HARD) banned.add(node)
          }
        }
      }
      for (const via of result.vias) if (obstacles.viaLevel([via.x, via.y], viaSize, viaDrill, net, options) === HARD) {
        clean = false
        for (const node of path) if (segmentDistance(pointAt(node), [via.x, via.y], [via.x, via.y]) < 1e-3) banned.add(-1 - node % plane)
      }
      if (clean) {
        for (const track of result.tracks) track.radius = obstacles.safeRadius(track.points, layerNames.indexOf(track.layer), width, net, radius, { canRip: null, skip: undefined })
        return { ...result, hits, path }
      }
      if (!banned.size) return null
    }
    return null
  }

  return { plane, step, obstacles, accessPoints, connect, pointAt }
}

const radiusFor = (pcb, net, width, wanted) => wanted ?? cornerRadius(pcb, net, width, Math.max(0.5, Math.min(2, width * 1.5)))

export function routeConnection(pcb, fromPad, toPad, options = {}) {
  const rules = fabRules(pcb)
  const pads = options.pads || boardState(pcb).pads
  const net = options.net ?? fromPad.net ?? toPad.net ?? ''
  const clearance = Math.max(rules.minClearance, options.clearance ?? rules.clearance)
  const width = Math.max(rules.minTrackWidth, options.width ?? suggestTrackWidth(net, [fromPad, toPad].map(pad => ({ ...pad, net })), pcb))
  const router = createRouter(pcb, pads, { step: options.step ?? (copperLayers(pcb).length > 2 ? 0.2 : 0.25), clearance, viaSize: options.viaSize ?? rules.viaSize, viaDrill: options.viaDrill ?? rules.viaDrill, viaCost: options.viaCost })
  const only = options.layer && copperLayers(pcb).includes(options.layer) ? options.layer : null
  const layersOf = (pad, strict) => only && pad.layers.includes(only) && strict ? [only] : pad.layers
  const starts = router.accessPoints({ ...fromPad, net }, width, layersOf(fromPad, true), {})
  const goals = router.accessPoints({ ...toPad, net }, width, layersOf(toPad, options.allowSwitch === false), {})
  if (!starts.size || !goals.size) return null
  const found = router.connect({ net, width, starts, goals, radius: radiusFor(pcb, net, width, options.radius), allowSwitch: options.allowSwitch !== false })
  return found && { tracks: found.tracks, vias: found.vias }
}

function spanningJobs(pads, nets, groupOf) {
  const byKey = new Map(pads.map(pad => [pad.key, pad]))
  const jobs = []
  for (const [net, keys] of Object.entries(nets || {})) {
    const members = keys.map(key => byKey.get(key)).filter(Boolean)
    const edges = []
    for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) edges.push([Math.hypot(members[i].x - members[j].x, members[i].y - members[j].y), members[i], members[j]])
    edges.sort((a, b) => a[0] - b[0])
    const roots = new Map(members.map(pad => [groupOf(pad), groupOf(pad)]))
    const find = root => {
      while (roots.get(root) !== root) root = roots.get(root)
      return root
    }
    for (const [distance, from, to] of edges) {
      const [a, b] = [find(groupOf(from)), find(groupOf(to))]
      if (a === b) continue
      roots.set(a, b)
      jobs.push({ net, from, to, distance })
    }
  }
  return jobs
}

export function autoRoute(pcb, options = {}) {
  const rules = fabRules(pcb)
  const clearance = Math.max(rules.minClearance, options.clearance ?? rules.clearance)
  const verifyPasses = Math.max(2, options.verifyPasses ?? 2)
  const deadline = Date.now() + (options.timeMs ?? 60000)
  if (options.all) releaseHand(pcb)
  if (options.reroute) {
    pcb.tracks = (pcb.tracks || []).filter(isKept)
    pcb.vias = (pcb.vias || []).filter(isKept)
  }
  pcb.tracks ||= []
  pcb.vias ||= []
  const pads = boardState(pcb).pads
  const router = createRouter(pcb, pads, { step: options.step ?? (copperLayers(pcb).length > 2 ? 0.2 : 0.25), clearance, viaSize: options.viaSize ?? rules.viaSize, viaDrill: options.viaDrill ?? rules.viaDrill })
  const { obstacles } = router
  const used = new Set([...pcb.tracks, ...pcb.vias].map(item => item.id))
  let counter = 0
  const freshId = prefix => {
    do counter++
    while (used.has(`${prefix}${counter}`))
    return `${prefix}${counter}`
  }
  const pouredLayers = new Map()
  for (const pour of normalizePours(pcb)) pouredLayers.set(pour.net, [...(pouredLayers.get(pour.net) || []), pour.layer])

  const committed = new Set()
  let trustPlane = true
  const canRip = owner => typeof owner === 'object' && owner.rips < MAX_RIPS
  const uncommit = (job, dropped) => {
    if (!committed.delete(job)) return
    obstacles.remove(job)
    job.rips++
    dropped.push(job)
    for (const other of [...committed]) if (other.hosts?.has(job)) uncommit(other, dropped)
  }
  const copperOf = job => {
    const nodes = new Map()
    for (const index of job.path || []) if (!nodes.has(index)) nodes.set(index, { stub: [], length: 0, host: job })
    return nodes
  }
  const clusterOf = (net, pad, baseGroup) => {
    const jobs = [...committed].filter(job => job.net === net)
    const seen = new Set([baseGroup(pad)])
    const inside = new Set()
    for (let grew = true; grew;) {
      grew = false
      for (const job of jobs) if (!inside.has(job)) {
        const ends = [job.from, job.to].filter(Boolean).map(baseGroup)
        if (job.stitch && trustPlane) ends.push(`plane:${net}`)
        if (!ends.some(end => seen.has(end))) continue
        ends.forEach(end => seen.add(end))
        inside.add(job)
        grew = true
      }
    }
    return { seen, jobs: inside }
  }
  const commit = (job, found) => {
    Object.assign(job, { tracks: found.tracks, vias: found.vias, path: found.path, hosts: found.hosts || new Set() })
    for (const track of job.tracks) obstacles.addTrack(track, job)
    for (const via of job.vias) obstacles.addVia(via, job)
    committed.add(job)
  }
  const widthsFor = job => {
    const wanted = options.width ?? netWidth(pcb, job.net)
    const ends = [job.from, job.to].filter(Boolean)
    const fits = Math.max(rules.recommendedTrackWidth, round(Math.min(wanted, ...ends.map(pad => padSpan(pad) * NECK))))
    return [...new Set([fits, rules.recommendedTrackWidth])]
  }

  const settle = (job, dropped) => {
    const base = job.group
    const cluster = job.to && clusterOf(job.net, job.from, base)
    if (cluster?.seen.has(base(job.to))) return true
    const target = job.to && clusterOf(job.net, job.to, base)
    for (const width of widthsFor(job)) for (const soft of [false, true]) {
      const access = { canRip: soft ? canRip : undefined }
      const starts = router.accessPoints(job.from, width, job.from.layers, access)
      if (!starts.size) continue
      const goals = job.to ? router.accessPoints(job.to, width, job.to.layers, access) : null
      if (goals) for (const host of target.jobs) for (const [index, entry] of copperOf(host)) if (!goals.has(index)) goals.set(index, entry)
      if (goals && !goals.size) continue
      const side = job.from.layers[0]
      const plane = job.stitch && pouredLayers.get(job.net).some(layer => layer !== side)
      const found = router.connect({
        net: job.net, width, starts, goals, radius: radiusFor(pcb, job.net, width, options.radius),
        canRip: soft ? canRip : undefined, ripCost: 3 * (1 + job.rips),
        isGoal: plane ? (index, cell, viaAt) => viaAt(cell) === FREE : undefined,
        allowSwitch: !job.stitch, maxExpansions: job.stitch ? 1500 : undefined
      })
      if (!found) continue
      if (job.stitch) {
        const [x, y] = router.pointAt(found.path.at(-1))
        found.vias.push({ x, y, size: options.viaSize ?? rules.viaSize, drill: options.viaDrill ?? rules.viaDrill, net: job.net })
      }
      const host = goals?.get(found.path.at(-1))?.host
      if (host && !found.hits.has(host)) found.hosts = new Set([host])
      for (const owner of found.hits) uncommit(owner, dropped)
      if (host && !committed.has(host)) {
        dropped.push(job)
        return true
      }
      commit(job, found)
      job.narrow = width < (options.width ?? netWidth(pcb, job.net)) - 1e-6 && job.stitch !== true ? width : 0
      return true
    }
    return false
  }

  const run = jobs => {
    const queue = [...jobs].sort((a, b) => a.rank - b.rank)
    while (queue.length && Date.now() < deadline) {
      const job = queue.shift()
      const dropped = []
      settle(job, dropped)
      queue.unshift(...dropped.filter((item, index) => dropped.indexOf(item) === index && !queue.includes(item)))
    }
  }

  const makeJobs = state => {
    const group = pad => state.groups.find(`pad:${pad.key}`)
    return spanningJobs(pads, pcb.nets, group).map(job => ({ ...job, group, rips: 0, rank: routeRank(pcb, job.net) + job.distance }))
  }
  const kept = { tracks: [...pcb.tracks], vias: [...pcb.vias] }
  const write = () => {
    counter = 0
    pcb.tracks = [...kept.tracks]
    pcb.vias = [...kept.vias]
    for (const job of committed) {
      for (const track of splitAtJoints(job, committed)) pcb.tracks.push({ id: freshId('t'), ...track })
      for (const via of job.vias) pcb.vias.push({ id: freshId('v'), ...via })
    }
  }

  const start = boardState(pcb, { pours: true })
  const stitchFor = (pad, state) => {
    const layers = pouredLayers.get(pad.net)
    if (!layers || pad.drill || trackLayers(pcb).length < 2 || !layers.some(layer => !pad.layers.includes(layer))) return []
    if (kept.vias.some(via => via.net === pad.net && Math.hypot(via.x - pad.x, via.y - pad.y) < 1.3)) return []
    return [{ net: pad.net, from: pad, to: null, stitch: true, distance: 0, rips: 0, rank: -10, group: item => state.groups.find(`pad:${item.key}`) }]
  }
  const first = makeJobs(start).filter(job => !pouredLayers.has(job.net))
  run([...pads.flatMap(pad => stitchFor(pad, start)), ...first])
  let lastOpen = Infinity
  write()
  for (let round = 0; round < 6 && Date.now() < deadline; round++) {
    const state = boardState(pcb, { pours: true })
    const open = makeJobs(state)
    if (!open.length || open.length >= lastOpen && round > 2) break
    lastOpen = open.length
    trustPlane = false
    const stitched = new Set([...committed].filter(job => job.stitch).map(job => job.from.key))
    const again = open.filter(job => pouredLayers.has(job.net)).flatMap(job => [job.from, job.to]).flatMap(pad => stitchFor(pad, state))
      .filter((job, index, list) => !stitched.has(job.from.key) && list.findIndex(other => other.from.key === job.from.key) === index)
    run([...again, ...open])
    write()
  }

  const verification = verifyBoard(pcb, { passes: verifyPasses, clearance })
  const left = makeJobs(boardState(pcb, { pours: true }))
  return {
    routed: committed.size,
    failed: left.map(job => `${job.net}: ${job.from.key} -> ${job.to.key}`),
    narrowed: [...new Set([...committed].filter(job => job.narrow).map(job => `${job.net} ${job.narrow}mm at ${job.from.key}`))],
    timedOut: Date.now() > deadline,
    verification: verification.summary
  }
}

function splitAtJoints(job, committed) {
  const joints = []
  for (const other of committed) if (other.hosts?.has(job)) {
    const track = other.tracks.at(-1)
    if (track) joints.push({ layer: track.layer, at: track.points.at(-1) })
  }
  if (!joints.length) return job.tracks
  return job.tracks.flatMap(track => {
    let pieces = [track.points]
    for (const { layer, at } of joints) if (layer === track.layer) pieces = pieces.flatMap(points => {
      const index = points.findIndex((point, position) => position && segmentDistance(at, points[position - 1], point) < 1e-3)
      if (index < 1) return [points]
      const [head, tail] = [simplifyPoints([...points.slice(0, index), at]), simplifyPoints([at, ...points.slice(index)])]
      return head.length > 1 && tail.length > 1 ? [head, tail] : [points]
    })
    return pieces.map(points => ({ ...track, points }))
  })
}
