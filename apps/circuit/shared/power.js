import { AIR, ENVIRONMENT, boardHeat, copperOhms, trackRise, viaOhms } from './heat.js'
import { classOf, isGround, isPower } from './netclass.js'
import { longestPath, netGraph } from './paths.js'
import { MOUNTS } from './vibration.js'

const CHIP = /^(U|IC|Q|VR|MOD|M)\d/i
const BOARD_LIMIT = 130
const BOARD_WARM = 105
const TRACK_RISE = 20
const TIGHT = 10
const SHORT = 2
const SELF_HEAT = 20

const show = value => Math.round(value * 10) / 10
const lengthOf = ({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1])

export function environmentOf(pcb) {
  const own = { ...ENVIRONMENT, ...pcb.environment }
  const problem = environmentProblem(own)
  if (problem) throw new Error(problem)
  return { ...own, temps: [...new Set(own.temps)].sort((a, b) => a - b), isSet: Boolean(pcb.environment) }
}

export function environmentProblem({ temps, air, altitude, wind, humidity, psd, sine, mount }) {
  if (!Array.isArray(temps) || !temps.length || temps.length > 8 || !temps.every(value => Number.isFinite(value) && value >= -60 && value <= 150)) return 'Give 1 to 8 temperatures from -60 to 150, like -20,25,60'
  if (!AIR.includes(air)) return `Air is ${AIR.join(', ')}`
  if (!(altitude >= 0 && altitude <= 9000)) return 'Altitude is 0 to 9000 m'
  if (!(wind > 0 && wind <= 20)) return 'Wind is above 0 to 20 m/s'
  if (humidity !== undefined && !(humidity >= 0 && humidity <= 100)) return 'Humidity is 0 to 100 %'
  if (psd !== undefined && !(psd >= 0 && psd <= 10)) return 'Random vibration is 0 to 10 g²/Hz'
  if (sine !== undefined && !(sine >= 0 && sine <= 100)) return 'Sine vibration is 0 to 100 g'
  if (mount !== undefined && !MOUNTS.includes(mount)) return `Mount is ${MOUNTS.join(', ')}`
  return ''
}

const resistance = (stackup, celsius) => {
  const thickness = Object.fromEntries(stackup.layers.map(({ name, t }) => [name, t]))
  return piece => piece.via ? viaOhms(stackup.gaps[piece.gap].h, piece.drill) : copperOhms(lengthOf(piece), piece.width, thickness[piece.layer], celsius)
}

function partSources(pcb, pads) {
  return pcb.parts.filter(part => part.heat?.watts > 0).map(part => ({
    ref: part.ref,
    power: part.heat.watts,
    areas: pads.filter(pad => pad.ref === part.ref).map(pad => ({ ...pad, layer: part.side === 'B' ? 'B.Cu' : 'F.Cu' }))
  }))
}

function trackSources(rails, celsius) {
  return rails.flatMap(({ amps, path, ohms }) => (path?.pieces || []).filter(piece => !piece.via).map(piece => ({
    power: amps ** 2 * ohms(celsius)(piece),
    areas: [{ x: (piece.from[0] + piece.to[0]) / 2, y: (piece.from[1] + piece.to[1]) / 2, rw: Math.max(piece.width, Math.abs(piece.from[0] - piece.to[0])), rh: Math.max(piece.width, Math.abs(piece.from[1] - piece.to[1])), layer: piece.layer }]
  })))
}

export function checkPower(pcb, pads, { stackup, pours }, environment) {
  const [issues, missing] = [[], []]
  const layers = stackup.layers.map(({ name }) => name)
  const nets = [...new Set((pcb.tracks || []).map(track => track.net).filter(Boolean))]
  const silent = nets.filter(net => isPower(net) && !isGround(net) && !(classOf(pcb, net)?.current > 0))
  if (silent.length) missing.push(`Supply nets without a current: ${silent.join(' ')}. Set --current on their class`)
  const ohms = celsius => resistance(stackup, celsius)
  const rails = nets.filter(net => classOf(pcb, net)?.current > 0).map(net => {
    const rule = classOf(pcb, net)
    const graph = netGraph(pcb, net, pads, layers)
    const { worst, isOpen } = longestPath(graph, ohms(20))
    if (rule.drop > 0 && (isOpen || !worst)) missing.push(`${net} runs through a pour, its voltage drop is not complete`)
    return { net, rule, amps: rule.current, path: worst, ohms, graph }
  })
  const chips = pcb.parts.filter(part => CHIP.test(part.ref) || part.heat)
  const cold = chips.filter(part => part.heat?.watts === undefined).map(part => part.ref)
  if (cold.length) missing.push(`Parts without heat numbers: ${cold.join(' ')}. Use heat <pcb> U1 --watts 0.5 --rth 40 --max 125`)
  const blind = chips.filter(({ heat }) => heat?.watts > 0 && !(heat.rth >= 0 && heat.max))
  if (blind.length) missing.push(`Chip temperature needs --rth and --max: ${blind.map(part => part.ref).join(' ')}`)
  const sources = partSources(pcb, pads)
  const setups = environment.temps.map(celsius => {
    const heat = boardHeat({ pcb, pads, pours, stackup, environment, celsius, sources: [...sources, ...trackSources(rails, celsius + SELF_HEAT)] })
    return {
      celsius, heat,
      parts: chips.filter(part => part.heat).map(part => ({ ref: part.ref, id: part.id, ...part.heat, board: part.heat.watts > 0 ? heat.under(part.ref) : heat.onLayer(part.side === 'B' ? 'B.Cu' : 'F.Cu', [part.x, part.y]), get chip() { return this.board + this.watts * (this.rth || 0) } })),
      rails: rails.map(({ net, rule, amps, path, graph }) => {
        const hot = graph.segments.map(segment => {
          const index = layers.indexOf(segment.layer)
          const rise = trackRise(amps, segment.width, stackup.layers[index].t, index > 0 && index < layers.length - 1)
          return { ...segment, rise, celsius: heat.onLayer(segment.layer, segment.from) + rise }
        })
        const long = hot.filter(({ width }) => hot.filter(item => item.width <= width).reduce((sum, item) => sum + lengthOf(item), 0) > SHORT)
        const worst = long.reduce((bad, item) => !bad || item.celsius > bad.celsius ? item : bad, null)
        return { net, rule, amps, worst, volts: path ? amps * path.pieces.reduce((sum, piece) => sum + ohms(celsius + SELF_HEAT)(piece), 0) : null, path }
      })
    }
  })
  const report = (level, text, ids = []) => issues.push({ level, text, ids })
  const hottest = setups.at(-1)
  if (hottest.heat.max > BOARD_WARM) report(hottest.heat.max > BOARD_LIMIT ? 'error' : 'warn', `Heat: board reaches ${show(hottest.heat.max)}°C at ${hottest.heat.at.map(show).join()} in ${hottest.celsius}°C air, FR4 limit ${BOARD_LIMIT}°C, add copper and vias`)
  for (const part of hottest.parts) if (part.max && part.chip > part.max - TIGHT) report(part.chip > part.max ? 'error' : 'warn', `Heat ${part.ref}: ${show(part.chip)}°C in ${hottest.celsius}°C air, limit ${part.max}°C`, [part.id])
  for (const part of setups[0].parts) if (part.min !== undefined && setups[0].celsius < part.min) report('error', `Cold ${part.ref}: air is ${setups[0].celsius}°C, limit ${part.min}°C`, [part.id])
  for (const { net, rule, amps, worst, volts, path } of hottest.rails) {
    if (worst && (worst.rise > TRACK_RISE || worst.celsius > BOARD_WARM)) report(worst.celsius > BOARD_LIMIT ? 'error' : 'warn', `Current ${net}: ${worst.width}mm track on ${worst.layer} heats up ${worst.rise > 200 ? 'over 200' : show(worst.rise)}°C with ${amps}A in ${hottest.celsius}°C air, make it wider`, [worst.id])
    if (rule.drop > 0 && volts > rule.drop) report('error', `Drop ${net}: ${Math.round(volts * 1000)}mV from ${path.from} to ${path.to} with ${amps}A, limit ${Math.round(rule.drop * 1000)}mV`, [...new Set(path.pieces.map(piece => piece.id).filter(Boolean))])
  }
  return {
    issues, missing,
    rows: setups.map(({ celsius, heat, parts, rails: list }) => ({
      air: celsius, ...(environment.air === 'sealed' && { 'inside box': show(heat.ambient) }), watts: Math.round(heat.power * 1000) / 1000, board: show(heat.max), at: heat.at.map(show),
      parts: Object.fromEntries(parts.map(part => [part.ref, show(part.chip)])),
      rails: Object.fromEntries(list.map(({ net, worst, volts }) => [net, { ...(worst && { rise: show(worst.rise) }), ...(volts !== null && { mV: Math.round(volts * 1e4) / 10 }) }]))
    }))
  }
}
