#!/usr/bin/env node
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { searchParts, getPart, saveCustom } from './server/library.js'
import { readDesign, writeDesign, fillDefs, place, syncFiles, removeItems, newId } from './server/files.js'
import { wireLabels, wirePins } from './shared/wire.js'
import { importParts } from './server/import.js'
import { exportDesigns } from './server/export.js'
import path from 'node:path'
import { PROFILES, profileOf, setLayers, setRules } from './shared/profiles.js'
import { copperLayers, trackLayers, fabRules, check, verifyBoard, pinsOf, schematicNets, boardState, snap, findPin, GRID } from './shared/core.js'
import { routeConnection, autoRoute, suggestTrackWidth } from './shared/router.js'
import { computeAllPours } from './shared/pour.js'
import { plainPours, addZone, setBoardPours, updateZone, zoneById, zonesOf } from './shared/zones.js'
import { setPartDetails } from './shared/bom.js'
import { bindPadNets, padId, padProblem } from './shared/pads.js'
import { resizeOutline, shapeOutline } from './shared/outline.js'
import { cleanDesign } from './shared/clean.js'
import { alignParts } from './shared/align.js'
import { polishBoard } from './shared/polish.js'
import { routeAndPolish } from './shared/touchup.js'
import { TRACK_STYLES, fitCorners, setTrackStyle } from './shared/trackstyle.js'
import { netStyle } from './shared/netclass.js'
import { reviewDesign } from './shared/review.js'
import { renderDesign } from './server/render.js'
import { loadModels } from '../enclosure/server/files.js'
import { VIEW_NAMES, renderBoard } from '../enclosure/server/render.js'
import { atomicWrite } from '../../core/files.js'
import { partShapes } from './shared/parts3d.js'
import { handCount, releaseHand } from './shared/hand.js'
import { listModels } from './server/models.js'
import { loadEngine } from './server/simulate.js'
import { LEFT_OUT, WIRE, isSimulated, setSim } from './shared/sim/resolve.js'
import { parseValue } from './shared/sim/value.js'
import { RULES } from './server/rules.js'
import { AIR } from './shared/heat.js'
import { environmentOf } from './shared/power.js'
import { reportLines } from './shared/report.js'
import { stackupOf, stackupProblem } from './shared/stackup.js'
import { widthFor } from './shared/fieldsolver.js'
import { tuneClass } from './shared/tune.js'
import { CHECK_IDS, validateBoard } from './shared/validate.js'
import { MOUNTS } from './shared/vibration.js'
import { PAPERS, addSheet, nearestSheet, removeSheet, sheetSize, splitSheets, updateSheet } from './shared/sheets.js'

const HELP = `design <command>
  rules [${Object.keys(RULES).join('|')}]
  search <words> [--footprint]
  part <id> [--footprint]
  mkpart <name> <def.json>
  import <file.kicad_sym|.kicad_mod|.lib|.mod|.lbr|.json|.wrl>
  export <kicad|gerber|bom> <outdir> [--sch f.ahsch] [--pcb f.ahpcb]
  show <file>
  render <file> <out.png|out.pdf> [--sheet number or name] [--layers B.Cu,F.Silk]
  render <pcb> <out.png> --3d [--views ${VIEW_NAMES.join(',')}]
  models <pcb>                                 3D shape of every part
  sheet <sch>
  sheet <sch> add [name] [--paper A4] [--portrait]
  sheet <sch> set <number or name> [--name text] [--paper A3] [--portrait|--landscape]
  sheet <sch> remove <number or name> [--force]
  add <file> <partId> [--sheet number or name] [--at x,y] [--ref R1] [--value 1k] [--footprint id] [--rot 90]
  set <file> <ref> [--value v] [--footprint id] [--sheet number or name] [--at x,y] [--rot deg] [--side F|B] [--model name|auto]
  set <sch> <ref> --sim auto|none|wire|<model> [--sim-value "IRF3205" or 12 or "sin(0 5 1k)"] [--sim-pins p=2,n=1] [--sim-set bf=120,is=1f] [--sim-firmware ../firmware/main.hex] [--same]
        what a part is in the simulation. none leaves it out, wire joins its pins, --same also sets every part with the same symbol and value
  sim [model]                                  models for --sim with their pins and values
  connect <sch> <REF.PIN> <REF.PIN> [--net NAME]
  wire <sch> [--dry]
  route <pcb> <REF.PAD> <REF.PAD> [--via x,y ...] [--layer F.Cu|B.Cu] [--width mm] [--clearance 0.2] [--radius mm] [--direct]
  autoroute <pcb> [--reroute] [--all] [--clearance 0.2] [--width mm] [--passes 2] [--time seconds] [--rough]
  layers <pcb> [1|2|4|6|8]
  fab <pcb> [--profile ${Object.keys(PROFILES).join('|')}] [--clearance mm] [--track mm] [--via size/drill] [--hole mm]
  pour <pcb> [--layer F.Cu|In1.Cu|B.Cu|both|all] [--net GND] [--clearance 0.3] [--radius 0.9] [--off]
  zone <pcb>
  zone <pcb> add "x,y x,y x,y ..." [--net GND] [--layer B.Cu] [--clearance 0.5] [--min-width 0.5] [--solid] [--gap 0.25] [--spoke 0.35] [--priority n]
  zone <pcb> set <id> ["x,y x,y x,y ..."] [same flags, --thermal]
  zone <pcb> remove <id>
  outline <pcb> <width> <height> [--radius mm]
  outline <pcb> "x,y x,y x,y ..." [--radius mm]
  pad <pcb> --at x,y [--shape circle|oval|rect] [--size 1.8 or 1,1.5] [--drill 1] [--net NAME] [--side F|B]   no --drill makes an SMT pad
  remove <file> <id or ref ...>
  highlight <file> <id or ref ...> --note text
  sync <sch> <pcb>
  class <file> <name> --nets 5V,MOTOR_* [--width mm] [--clearance mm] [--isolation mm] [--side name] [--match mm] [--priority n] [--off]
        limits for validate: [--impedance ohm] [--diff ohm] [--tolerance %] [--rise ns] [--skew ps] [--clock MHz --output ns --setup ns] [--current A] [--drop V]
        [--hold ns --output-min ns] [--swing V] [--noise %] [--voltage V, the peak]
  gap <pcb> [mm]
  fanout <pcb> [reach mm] [--width mm] [--gap mm] [--off]
  style <pcb> [curved|straight|mixed] [--nets USB_*,5V] [--radius mm] [--dry]
  align <pcb> [--limit 0.3] [--dry]
  polish <pcb> [--rounds 3] [--time seconds] [--wide GND=1.6,1 ...] [--dry] [--all]
  check <file> [--passes 2]
  validate <pcb> [--temps -20,25,60] [--checks heat,emc] [--json]
        ${CHECK_IDS.join(', ')} in every temperature setup
  env <pcb> [--temps -20,25,60] [--air ${AIR.join('|')}] [--altitude m] [--wind m/s]
        [--humidity %] [--coated yes|no] [--psd g²/Hz] [--sine g] [--mount ${MOUNTS.join('|')}]   0 g for a place that stands still
  heat <pcb> <ref> [--watts 0.5] [--rth 40] [--max 125] [--min -40] [--off]   rth is junction to board in °C/W
  weight <pcb> <ref> <grams>                     for vibration
  stackup <pcb> [--heights 0.18,1.065,0.18 --er 4.4,4.6,4.4] [--copper 0.035] [--inner 0.0152] [--off]
  impedance <pcb> <ohm> [--diff --gap 0.15] [--layer F.Cu]   track width for an impedance
  tune <pcb> <class>                             adds length to the short nets of a class
  review <file>
  clean <file> [--dry] [--all]
--all also changes the tracks the user drew by hand. Use it only when the user asks`

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    profile: { type: 'string' },
    impedance: { type: 'string' }, diff: { type: 'string' }, tolerance: { type: 'string' }, rise: { type: 'string' }, skew: { type: 'string' }, clock: { type: 'string' }, output: { type: 'string' }, setup: { type: 'string' }, current: { type: 'string' }, drop: { type: 'string' },
    hold: { type: 'string' }, 'output-min': { type: 'string' }, swing: { type: 'string' }, noise: { type: 'string' }, voltage: { type: 'string' }, checks: { type: 'string' },
    humidity: { type: 'string' }, coated: { type: 'string' }, psd: { type: 'string' }, sine: { type: 'string' }, mount: { type: 'string' },
    temps: { type: 'string' }, air: { type: 'string' }, altitude: { type: 'string' }, wind: { type: 'string' }, watts: { type: 'string' }, rth: { type: 'string' }, max: { type: 'string' }, min: { type: 'string' }, heights: { type: 'string' }, er: { type: 'string' }, copper: { type: 'string' }, inner: { type: 'string' }, json: { type: 'boolean' },
    footprint: { type: 'string' }, at: { type: 'string' }, ref: { type: 'string' }, value: { type: 'string' }, rot: { type: 'string' }, side: { type: 'string' },
    net: { type: 'string' }, via: { type: 'string', multiple: true }, layer: { type: 'string' }, width: { type: 'string' }, clearance: { type: 'string' },
    radius: { type: 'string' }, passes: { type: 'string' }, off: { type: 'boolean' }, dry: { type: 'boolean' }, nets: { type: 'string' }, shape: { type: 'string' }, size: { type: 'string' }, drill: { type: 'string' }, priority: { type: 'string' }, time: { type: 'string' },
    'min-width': { type: 'string' }, gap: { type: 'string' }, spoke: { type: 'string' }, solid: { type: 'boolean' }, thermal: { type: 'boolean' },
    sheet: { type: 'string' }, paper: { type: 'string' }, name: { type: 'string' }, portrait: { type: 'boolean' }, landscape: { type: 'boolean' }, force: { type: 'boolean' },
    isolation: { type: 'string' }, match: { type: 'string' }, rough: { type: 'boolean' }, limit: { type: 'string' }, rounds: { type: 'string' }, wide: { type: 'string', multiple: true },
    direct: { type: 'boolean' }, all: { type: 'boolean' }, model: { type: 'string' }, views: { type: 'string' }, layers: { type: 'string' }, '3d': { type: 'boolean' }, reroute: { type: 'boolean' }, sim: { type: 'string' }, 'sim-value': { type: 'string' }, 'sim-pins': { type: 'string' }, 'sim-set': { type: 'string' }, 'sim-firmware': { type: 'string' }, same: { type: 'boolean' }, note: { type: 'string' }, sch: { type: 'string' }, pcb: { type: 'string' }
  },
  strict: false
})
const [command, ...args] = positionals

const SIM_FLAGS = ['sim', 'sim-value', 'sim-pins', 'sim-set', 'sim-firmware']
const pairs = (text, read = value => value) => Object.fromEntries(String(text || '').split(',').filter(Boolean).map(item => {
  const at = item.indexOf('=')
  const value = at > 0 ? read(item.slice(at + 1).trim()) : null
  if (value === null || value === '') throw new Error(`Cannot read "${item}", write name=value`)
  return [item.slice(0, at).trim(), value]
}))
function simulateAs(design, part) {
  if (design.kind !== 'sch') throw new Error('Only a part in a schematic has a simulation model')
  const { models } = loadEngine()
  const wanted = flags.sim === 'auto' ? undefined : flags.sim ?? part.sim?.model
  const sim = { model: wanted, value: flags['sim-value'], pins: pairs(flags['sim-pins']), params: pairs(flags['sim-set'], parseValue), firmware: flags['sim-firmware'] ?? part.sim?.firmware }
  const parts = flags.same ? design.parts.filter(other => other.part === part.part && other.value === part.value) : [part]
  for (const item of parts) setSim(item, pinsOf(design, item), models, structuredClone(sim))
  return `${parts.map(({ ref }) => ref).join(' ')}: ${part.sim ? JSON.stringify(part.sim) : 'auto'}`
}

const numbers = text => String(text).split(',').map(Number)
const given = (names, read = Number) => Object.fromEntries(names.filter(name => flags[name] !== undefined).map(name => [name, read(flags[name])]))
const needBoard = design => {
  if (design.kind !== 'pcb') throw new Error('This works on a board')
}

const point = text => {
  const [x, y] = String(text).split(',').map(Number)
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad point ${text}, use x,y`)
  return [x, y]
}

function sheetOf(design, wanted) {
  if (design.kind !== 'sch') throw new Error('Only a schematic has sheets')
  const sheet = design.sheets.find(item => item.name.toLowerCase() === String(wanted).toLowerCase()) || design.sheets[Number(wanted) - 1]
  if (!sheet) throw new Error(`No sheet ${wanted}, there are: ${design.sheets.map((item, index) => `${index + 1} ${item.name}`).join(', ')}`)
  return sheet
}

function onSheet(design, [x, y]) {
  if (flags.sheet === undefined) return [x, y]
  const sheet = sheetOf(design, flags.sheet)
  return [sheet.x + x, sheet.y + y]
}

function paperFlags() {
  if (flags.paper !== undefined && !Object.hasOwn(PAPERS, flags.paper)) throw new Error(`Paper is ${Object.keys(PAPERS).join(', ')}`)
  const orientation = flags.portrait ? 'portrait' : flags.landscape ? 'landscape' : ''
  return { ...(flags.paper && { paper: flags.paper }), ...(orientation && { orientation }) }
}

const sheetLine = (sheet, index, parts) => `sheet ${index + 1} "${sheet.name}" ${sheet.paper} ${sheet.orientation} origin ${sheet.x},${sheet.y} size ${sheetSize(sheet).join('x')} parts ${parts}`
const sheetList = design => splitSheets(design).map(({ sheet, parts }, index) => sheetLine(sheet, index, parts.length)).join('\n')

async function edit(file, change) {
  const { design, stamp } = await readDesign(file)
  await fillDefs(design)
  const message = await change(design)
  await writeDesign(file, design, stamp)
  console.log(message || 'ok')
}

const LIMITS = ['impedance', 'diff', 'tolerance', 'rise', 'skew', 'clock', 'output', 'setup', 'current', 'drop', 'hold', 'output-min', 'swing', 'noise', 'voltage']
const ANY_SIGN = ['priority', 'hold', 'output-min']
const problemsIn = design => check(design).filter(issue => issue.level === 'error' || issue.text.startsWith('Unrouted')).length

const commands = {
  async search() {
    const kind = process.argv.includes('--footprint') ? 'footprint' : 'symbol'
    for (const item of await searchParts([...args, typeof flags.footprint === 'string' ? flags.footprint : ''].join(' '), kind)) console.log(`${item.id}  ${item.desc}`)
  },
  async part() {
    const def = await getPart(args[0] || flags.footprint, flags.footprint ? 'footprint' : undefined)
    if (!def) throw new Error('Part not found')
    console.log(JSON.stringify(def))
  },
  async mkpart() {
    console.log((await saveCustom(args[0], JSON.parse(fs.readFileSync(args[1], 'utf8')))).id)
  },
  async import() {
    for (const file of args) {
      const { parts, model } = await importParts(path.basename(file), fs.readFileSync(file, 'utf8'))
      if (model) console.log(`${model} model, pick it in the part dialog of the board`)
      for (const part of parts) console.log(`${part.id} ${part.kind}`)
    }
  },
  async export() {
    const load = async file => file ? fillDefs((await readDesign(file)).design) : null
    const [sch, pcb] = [await load(flags.sch), await load(flags.pcb)]
    const name = path.basename(flags.sch || flags.pcb || '').replace(/\.ah(sch|pcb)$/, '')
    const made = exportDesigns({ sch, pcb, format: args[0], name })
    fs.mkdirSync(args[1], { recursive: true })
    for (const [file, text] of Object.entries(made)) {
      fs.mkdirSync(path.dirname(path.join(args[1], file)), { recursive: true })
      fs.writeFileSync(path.join(args[1], file), text)
      console.log(file)
    }
  },
  async render() {
    const [file, out = ''] = args
    if (!(flags['3d'] ? /\.png$/i : /\.(png|pdf)$/i).test(out)) throw new Error(`Give an output ${flags['3d'] ? '.png' : '.png or .pdf'}`)
    const { design } = await readDesign(file)
    await fillDefs(design)
    if (!flags['3d']) {
      const files = await renderDesign(design, path.resolve(out), { sheet: flags.sheet === undefined ? null : sheetOf(design, flags.sheet), layers: flags.layers?.split(',') })
      return console.log(files.join('\n'))
    }
    if (design.kind !== 'pcb') throw new Error('Only a board has a 3D view')
    const views = flags.views ? flags.views.split(',') : undefined
    const unknown = views?.find(view => !VIEW_NAMES.includes(view))
    if (unknown) throw new Error(`No view ${unknown}, there are: ${VIEW_NAMES.join(' ')}`)
    await loadModels(design)
    await atomicWrite(path.resolve(out), renderBoard(design, { views }))
    console.log(path.resolve(out))
  },
  async models() {
    const { design } = await readDesign(args[0])
    if (design.kind !== 'pcb') throw new Error('Only a board has 3D parts')
    await fillDefs(design)
    await loadModels(design)
    console.log(partShapes(design).map(({ part, shape, isPlain }) => `${part.ref} ${part.footprint}: ${shape}${isPlain ? ', needs a better shape' : ''}`).join('\n'))
    console.log(`own models: ${(await listModels()).join(' ') || 'none'}`)
  },
  async show() {
    const { design } = await readDesign(args[0])
    await fillDefs(design)
    if (design.kind === 'sch') console.log(sheetList(design))
    if (design.kind === 'pcb' && handCount(design)) console.log(`${handCount(design)} tracks and vias drawn by the user, keep them`)
    const place = part => design.kind === 'sch' && design.sheets.length > 1 ? ` on "${nearestSheet(design.sheets, part.x, part.y).name}"` : ''
    for (const part of design.parts) console.log(`${part.ref} ${part.part || part.footprint} ${part.value} at ${part.x},${part.y}${place(part)} rot ${part.rot || 0} | ${pinsOf(design, part).map(pin => `${pin.num}${pin.name && pin.name !== pin.num ? `:${pin.name}` : ''}@${pin.x},${pin.y}`).join(' ')}`)
    for (const [net, pins] of Object.entries(design.kind === 'sch' ? schematicNets(design) : design.nets)) console.log(`net ${net}: ${pins.join(' ')}`)
    if (design.kind === 'pcb') console.log(`outline ${design.outline.w}x${design.outline.h}, unrouted ${boardState(design).ratsnest.length}`)
    for (const mark of design.highlights) console.log(`HIGHLIGHT ${mark.id} [${mark.targets.join(' ')}] ${mark.note}`)
  },
  async sheet() {
    const [file, action, target] = args
    if (!action) {
      const { design } = await readDesign(file)
      if (design.kind !== 'sch') throw new Error('Only a schematic has sheets')
      return console.log(sheetList(await fillDefs(design)))
    }
    await edit(file, design => {
      if (design.kind !== 'sch') throw new Error('Only a schematic has sheets')
      if (action === 'add') addSheet(design, { ...paperFlags(), ...(target && { name: target }) })
      else if (action === 'set') updateSheet(design, sheetOf(design, target).id, { ...paperFlags(), ...(flags.name && { name: flags.name }) })
      else if (action === 'remove') {
        const sheet = sheetOf(design, target)
        const { parts, wires, labels, texts } = splitSheets(design).find(group => group.sheet.id === sheet.id)
        const count = parts.length + wires.length + labels.length + texts.length
        if (count && !flags.force) throw new Error(`${sheet.name} holds ${count} items, add --force to delete them too`)
        removeSheet(design, sheet.id)
      } else throw new Error('Use sheet add, set or remove')
      return sheetList(design)
    })
  },
  add: () => edit(args[0], async design => {
    const [x, y] = onSheet(design, flags.at ? point(flags.at) : [20 + (design.parts.length % 6) * 20, 20 + Math.floor(design.parts.length / 6) * 20])
    const part = await place(design, args[1], { x, y, ref: flags.ref, value: flags.value, footprint: flags.footprint, rot: Number(flags.rot) || 0 })
    return `${part.ref} added, pins: ${pinsOf(design, part).map(pin => `${pin.num}(${pin.name})`).join(' ')}`
  }),
  set: () => edit(args[0], async design => {
    const part = design.parts.find(item => item.ref === args[1])
    if (!part) throw new Error(`No part ${args[1]}`)
    setPartDetails(part, { ...(flags.value !== undefined && { value: flags.value }), ...(flags.footprint !== undefined && { footprint: flags.footprint }) })
    if (flags.at) [part.x, part.y] = onSheet(design, point(flags.at)).map(value => snap(value, GRID[design.kind]))
    if (flags.rot !== undefined) part.rot = Number(flags.rot)
    if (flags.side) part.side = flags.side
    if (flags.model === 'auto') delete part.model
    else if (flags.model) {
      const known = await listModels()
      if (!known.includes(flags.model)) throw new Error(`No model ${flags.model}, there are: ${known.join(' ') || 'none, import a .wrl first'}`)
      part.model = flags.model
    }
    await fillDefs(design)
    if (SIM_FLAGS.some(name => flags[name] !== undefined)) return simulateAs(design, part)
  }),
  sim() {
    const { models } = loadEngine()
    const known = Object.values(models).filter(isSimulated)
    if (!args[0]) return console.log(`${[LEFT_OUT, WIRE, ...known.map(({ name }) => name)].join(' ')}`)
    const model = known.find(({ name }) => name === args[0])
    if (!model) throw new Error(`No model ${args[0]}`)
    console.log(`pins ${model.ports.join(' ')}`)
    for (const { name, default: usual, attrs } of model.params) console.log(`${name} ${usual ?? ''}${attrs.units ? ` ${attrs.units}` : ''} ${attrs.desc || ''}${attrs.kit_options ? ` 0=${attrs.kit_options.split('|').map((option, index) => index ? `${index}=${option}` : option).join(' ')}` : ''}`)
  },
  connect: () => edit(args[0], design => {
    const { net, wired } = wirePins(design, args[1], args[2], flags.net)
    return `net ${net} ${wired ? 'wired' : 'joined by labels'}`
  }),
  route: () => edit(args[0], design => {
    const [from, to] = [findPin(design, args[1]), findPin(design, args[2])]
    const layer = flags.layer || null
    if (layer && !trackLayers(design).includes(layer)) throw new Error(`Layer is one of ${trackLayers(design).join(', ')}`)
    const net = Object.keys(design.nets).find(name => design.nets[name].includes(args[1])) || ''
    const state = boardState(design)
    const fromPad = state.pads.find(p => p.key === from.key) || { ...from, layers: copperLayers(design) }
    const toPad = state.pads.find(p => p.key === to.key) || { ...to, layers: copperLayers(design) }
    const width = Number(flags.width) || suggestTrackWidth(net, [fromPad, toPad].map(pad => ({ ...pad, net })), design)
    const clearance = Number(flags.clearance) || fabRules(design).clearance
    if (flags.direct || flags.via?.length) {
      const id = newId(design, 't')
      const track = { id, net, layer: layer || trackLayers(design)[0], width, points: [[from.x, from.y], ...(flags.via || []).map(point), [to.x, to.y]] }
      design.tracks.push(track)
      if (flags.radius !== undefined) track.radius = Math.max(0, Number(flags.radius) || 0)
      else fitCorners(design, [track], { clearance })
      const issues = check(design).filter(issue => issue.level === 'error')
      return [`track ${id} (${width}mm)`, ...issues.map(issue => issue.text)].join('\n')
    }
    const res = routeConnection(design, fromPad, toPad, { net, layer, width, clearance, radius: flags.radius !== undefined ? Number(flags.radius) : undefined, pads: state.pads })
    if (!res) throw new Error(`No collision-free route found between ${args[1]} and ${args[2]} (width ${width}mm, clearance ${clearance}mm)`)
    const ids = []
    for (const t of res.tracks) {
      const id = newId(design, 't')
      design.tracks.push({ id, ...t })
      ids.push(id)
    }
    for (const v of res.vias) design.vias.push({ id: newId(design, 'v'), ...v })
    const issues = check(design).filter(issue => issue.level === 'error')
    return [`routed ${ids.join(', ')} (${width}mm${res.vias.length ? `, ${res.vias.length} via` : ''})`, ...issues.map(issue => issue.text)].join('\n')
  }),
  async wire() {
    const { design, stamp } = await readDesign(args[0])
    if (design.kind !== 'sch') throw new Error('Only a schematic has wires')
    const { wired, left } = wireLabels(await fillDefs(design))
    if (wired.length && !flags.dry) await writeDesign(args[0], design, stamp)
    console.log([`${wired.length} nets wired${flags.dry ? ', dry run, nothing saved' : ''}`, ...(left.length ? [`no room, kept as labels: ${left.join(' ')}`] : [])].join('\n'))
  },
  autoroute: () => edit(args[0], design => {
    const passes = Number(flags.passes) || 2
    const res = (flags.rough ? autoRoute : routeAndPolish)(design, {
      reroute: Boolean(flags.reroute),
      all: Boolean(flags.all),
      clearance: Number(flags.clearance) || fabRules(design).clearance,
      width: flags.width ? Number(flags.width) : undefined,
      timeMs: (Number(flags.time) || 120) * 1000,
      verifyPasses: passes
    })
    const { issues, summary } = verifyBoard(design, { passes })
    const errs = issues.filter(i => i.level === 'error')
    return [
      `routed ${res.routed}, failed ${res.failed.length}, shorts ${summary.shorts}, errors ${errs.length} (${summary.passes} passes · ${summary.algorithms.length} algorithms)`,
      ...(res.polish ? [res.polish.kept ? `polished, copper flaws ${res.polish.flaws.join(' to ')}` : 'polish skipped, it would add errors'] : []),
      ...(res.timedOut ? ['time ran out, use --time for more'] : []),
      ...res.failed.map(f => `failed: ${f}`),
      ...res.narrowed.map(text => `narrowed: ${text}`),
      ...errs.slice(0, 20).map(e => `error: ${e.text}`)
    ].join('\n')
  }),
  layers: () => edit(args[0], design => {
    if (design.kind !== 'pcb') throw new Error('Only a board has layers')
    if (!args[1]) return trackLayers(design).join(' ')
    setLayers(design, Number(args[1]))
    return `${trackLayers(design).join(' ')} | ${JSON.stringify(fabRules(design))}`
  }),
  fab: () => edit(args[0], design => {
    if (design.kind !== 'pcb') throw new Error('Only a board has fab rules')
    if (flags.profile) setRules(design, { profile: flags.profile })
    const [size, drill] = String(flags.via || '').split('/').map(Number)
    const values = { clearance: Number(flags.clearance), minClearance: Number(flags.clearance), minTrackWidth: Number(flags.track), recommendedTrackWidth: Number(flags.track), viaSize: size, minViaSize: size, viaDrill: drill, minViaDrill: drill, minHoleClearance: Number(flags.hole) }
    const set = Object.entries(values).filter(([, value]) => value > 0)
    if (set.length) design.fab = { ...design.fab, ...Object.fromEntries(set) }
    return `${profileOf(design)} | ${trackLayers(design).join(' ')} | ${JSON.stringify(fabRules(design))}`
  }),
  pour: () => edit(args[0], design => {
    if (flags.off) {
      setBoardPours(design, [])
      return 'pours removed, zones stay'
    }
    const layerArg = flags.layer || 'both'
    const layers = layerArg === 'both' ? ['F.Cu', 'B.Cu'] : layerArg === 'all' ? trackLayers(design) : layerArg.split(',')
    for (const l of layers) if (!trackLayers(design).includes(l)) throw new Error(`Layer is ${trackLayers(design).join(', ')}, both or all`)
    const net = flags.net || 'GND'
    const clearance = Math.max(0.2, Number(flags.clearance) || (copperLayers(design).length > 2 ? 0.2 : 0.3))
    const cornerRadius = Math.max(0, Number(flags.radius ?? 0.9))
    setBoardPours(design, layers, { net, clearance, cornerRadius, removeIslands: true })
    const computed = computeAllPours(design, boardState(design).pads, { step: 0.25 })
    return computed.map(p => `pour ${p.pour.layer} (${p.pour.net}): ${p.stats.areaMm2}mm², ${p.stats.rings} rounded rings, ${p.stats.islandsRemoved} dead-copper cells removed`).join('\n')
  }),
  async zone() {
    const [file, action, ...rest] = args
    const report = design => {
      const zones = new Set(zonesOf(design).map(zone => zone.id))
      return computeAllPours(design, boardState(design).pads, { step: 0.25 }).filter(({ pour }) => zones.has(pour.id))
        .map(({ pour, stats }) => `${pour.id} ${pour.layer} ${pour.net} ${stats.areaMm2}mm² clearance ${pour.clearance} min width ${pour.minWidth} ${pour.thermalRelief ? 'thermal' : 'solid'} | ${pour.points.map(corner => corner.join()).join(' ')}`).join('\n') || 'no zones'
    }
    if (!action) return console.log(report(await fillDefs((await readDesign(file)).design)))
    const corners = text => text.trim().split(/\s+/).map(point)
    const connection = flags.solid ? false : flags.thermal ? true : undefined
    const settings = { net: flags.net, layer: flags.layer, clearance: flags.clearance, minWidth: flags['min-width'], thermalGap: flags.gap, spokeWidth: flags.spoke, thermalRelief: connection, ...(flags.priority !== undefined && { priority: Number(flags.priority) }) }
    return edit(file, design => {
      if (flags.layer && !trackLayers(design).includes(flags.layer)) throw new Error(`Layer is one of ${trackLayers(design).join(', ')}`)
      if (design.kind !== 'pcb') throw new Error('Only a board has zones')
      if (action === 'add') addZone(design, corners(rest.join(' ')), { ...settings, layer: flags.layer || 'B.Cu' })
      else if (action === 'set') updateZone(design, rest[0], { ...settings, ...(rest[1] && { points: corners(rest.slice(1).join(' ')) }) })
      else if (action === 'remove') {
        if (!zoneById(design, rest[0])) throw new Error(`No zone ${rest[0]}`)
        design.pours = design.pours.filter(pour => pour.id !== rest[0])
      } else throw new Error('Use zone add, set or remove')
      return report(design)
    })
  },
  outline: () => edit(args[0], design => {
    const radius = flags.radius === undefined ? design.outline.radius : Number(flags.radius)
    const isShape = String(args[1]).includes(',')
    design.outline = isShape
      ? shapeOutline({ ...design.outline, ...(radius !== undefined && { radius }) }, args.slice(1).join(' ').trim().split(/\s+/).map(point))
      : resizeOutline(design.outline, Number(args[1]), Number(args[2]), radius)
    return `outline ${design.outline.w}x${design.outline.h}`
  }),
  pad: () => edit(args[0], async design => {
    if (design.kind !== 'pcb') throw new Error('Only a board has pads')
    if (!flags.at) throw new Error('Give the place, like --at 10,12')
    const [w, h = w] = String(flags.size || '1.8').split(',').map(Number)
    const spec = { kind: flags.drill ? 'tht' : 'smd', shape: flags.shape || 'circle', w, h, ...(flags.drill && { drill: Number(flags.drill) }) }
    const problem = padProblem(spec)
    if (problem) throw new Error(problem)
    const [x, y] = point(flags.at)
    const part = await place(design, padId(spec), { x, y, ref: flags.ref, rot: Number(flags.rot) || 0 })
    Object.assign(part, { x, y, side: flags.side || (trackLayers(design).includes('F.Cu') || flags.drill ? 'F' : 'B'), ...(flags.net && { net: flags.net }) })
    bindPadNets(design)
    return `${part.ref} added`
  }),
  remove: () => edit(args[0], design => removeItems(design, args.slice(1))),
  highlight: () => edit(args[0], design => {
    design.highlights.push({ id: newId(design, 'h'), targets: args.slice(1), note: flags.note || '', by: 'agent' })
  }),
  rules() {
    if (args[0] && !RULES[args[0]]) throw new Error(`Rules are ${Object.keys(RULES).join(', ')}`)
    console.log(args[0] ? RULES[args[0]] : Object.values(RULES).join('\n\n'))
  },
  class: () => edit(args[0], design => {
    const name = args[1]
    if (!name) {
      const list = Object.entries(design.classes || {}).map(([id, rule]) => `${id} ${JSON.stringify(rule)}`)
      return list.join('\n') || 'no classes'
    }
    design.classes ||= {}
    if (flags.off) {
      delete design.classes[name]
      return `${name} removed`
    }
    const rule = { ...design.classes[name] }
    if (flags.nets) rule.nets = flags.nets.split(',').map(net => net.trim()).filter(Boolean)
    for (const key of ['width', 'clearance', 'isolation', 'match', 'priority', ...LIMITS]) {
      if (flags[key] === undefined) continue
      const value = Number(flags[key])
      if (!Number.isFinite(value) || (!ANY_SIGN.includes(key) && (value < 0 || (value === 0 && !['output', 'setup'].includes(key))))) throw new Error(`Bad ${key} ${flags[key]}`)
      rule[key] = value
    }
    if (flags.side !== undefined) {
      if (flags.side) rule.side = flags.side
      else delete rule.side
    }
    if (!rule.nets?.length) throw new Error('Give the nets, like --nets 5V,3V3')
    design.classes[name] = rule
    return `${name} ${JSON.stringify(rule)}`
  }),
  gap: () => edit(args[0], design => {
    if (args[1] === undefined) return `track gap ${design.trackGap || 'not set'}`
    const value = Number(args[1])
    if (!Number.isFinite(value) || value < 0) throw new Error(`Bad gap ${args[1]}`)
    if (value) design.trackGap = value
    else delete design.trackGap
    return `track gap ${value || 'removed'}`
  }),
  fanout: () => edit(args[0], design => {
    if (design.kind !== 'pcb') throw new Error('Only a board has a fanout')
    if (flags.off !== undefined) delete design.fanout
    else if (args[1] !== undefined) {
      const next = { reach: Number(args[1]), width: Number(flags.width ?? design.fanout?.width ?? fabRules(design).minTrackWidth), gap: Number(flags.gap ?? design.fanout?.gap ?? fabRules(design).minClearance) }
      const bad = Object.entries(next).find(([, value]) => !(value > 0))
      if (bad) throw new Error(`Bad ${bad[0]} ${bad[1]}`)
      design.fanout = next
    }
    const { reach, width, gap } = design.fanout || {}
    return reach ? `fanout ${reach}mm around fine pitch parts, track ${width}mm, gap ${gap}mm` : 'fanout not set'
  }),
  async style() {
    const [file, style] = args
    const { design, stamp } = await readDesign(file)
    if (design.kind !== 'pcb') throw new Error('Only a board has a track style')
    await fillDefs(design)
    if (!style) {
      const groups = Object.fromEntries(['curved', 'straight'].map(name => [name, [...new Set(design.tracks.filter(track => netStyle(design, track.net, track.width) === name).map(track => track.net || 'no net'))]]))
      return console.log([`style ${design.trackStyle || 'curved'}, choices: ${TRACK_STYLES.join(', ')}`, ...Object.entries(groups).map(([name, nets]) => `${name}: ${nets.join(' ') || 'none'}`)].join('\n'))
    }
    const nets = flags.nets?.split(',').map(net => net.trim()).filter(Boolean)
    const before = problemsIn(design)
    const { changed, curved, straight, limited } = setTrackStyle(design, style, { nets, radius: flags.radius === undefined ? undefined : Number(flags.radius) })
    const after = problemsIn(design)
    if (after > before) throw new Error(`Not saved, errors and open nets would go from ${before} to ${after}`)
    if (!flags.dry) await writeDesign(file, design, stamp)
    console.log([
      `${nets ? nets.join(', ') : 'board'} ${style}: ${changed} tracks changed, ${curved} with curves, ${straight} with straight corners`,
      ...(limited.length ? [`no room for the wanted corner: ${limited.join(' ')}`] : []),
      `errors and open nets ${before} to ${after}${flags.dry ? ', dry run, nothing saved' : ''}`
    ].join('\n'))
  },
  async align() {
    const { design, stamp } = await readDesign(args[0])
    if (design.kind !== 'pcb') throw new Error('Only a board can be aligned')
    const moved = alignParts(await fillDefs(design), { limit: Number(flags.limit) || 0.3 })
    if (moved.length && !flags.dry) await writeDesign(args[0], design, stamp)
    console.log([`${moved.length} parts moved${flags.dry ? ', dry run, nothing saved' : ''}`, ...moved.map(({ ref, dx, dy }) => `${ref} ${dx},${dy}`)].join('\n'))
  },
  async polish() {
    const { design, stamp } = await readDesign(args[0])
    if (design.kind !== 'pcb') throw new Error('Only a board can be polished')
    const widths = Object.fromEntries((flags.wide || []).map(text => {
      const [net, sizes = ''] = text.split('=')
      const list = sizes.split(',').map(Number)
      if (!design.nets[net] || !list.every(size => size > 0)) throw new Error(`Bad --wide ${text}, use GND=1.6,1`)
      return [net, list.sort((a, b) => b - a)]
    }))
    const errorsOf = () => problemsIn(design)
    await fillDefs(design)
    if (flags.all) releaseHand(design)
    const start = errorsOf()
    const { before, after } = polishBoard(design, { widths, rounds: Number(flags.rounds) || 3, timeMs: (Number(flags.time) || 120) * 1000, log: console.log })
    const end = errorsOf()
    if (end > start) throw new Error(`Not saved, errors and open nets would go from ${start} to ${end}`)
    if (!flags.dry) await writeDesign(args[0], design, stamp)
    console.log(`copper flaws ${before} to ${after}, errors and open nets ${start} to ${end}${flags.dry ? ', dry run, nothing saved' : ''}`)
  },
  async review() {
    const { design } = await readDesign(args[0])
    const found = reviewDesign(await fillDefs(design))
    console.log(found.length ? found.join('\n') : 'layout clean')
  },
  async clean() {
    const { design, stamp } = await readDesign(args[0])
    const { steps, before, after, start, score, kept, broken } = cleanDesign(await fillDefs(design), { all: Boolean(flags.all) })
    const totals = values => Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', ')
    const mine = [...(kept ? [`${kept} locked or drawn by the user, kept`] : []), ...(broken || []).map(issue => `error in kept copper, tell the user: ${issue.text}`)]
    if (!steps.length && !flags.all) return console.log(['already clean', ...mine].join('\n'))
    if (!flags.dry) await writeDesign(args[0], design, stamp)
    console.log([
      ...steps.map(step => step.undone ? `${step.name}: skipped, it would break the design` : `${step.name}: ${step.count}`),
      `before: ${totals(before)}`,
      `after: ${totals(after)}`,
      ...(score ? [`errors ${start.errors} to ${score.errors}, unrouted ${start.open} to ${score.open}`] : []),
      ...mine,
      ...(flags.dry ? ['dry run, nothing saved'] : [])
    ].join('\n'))
  },
  async sync() {
    const result = await syncFiles(args[0], args[1])
    console.log(`added ${result.added}${result.missing.length ? `, no footprint: ${result.missing.join(' ')}` : ''}`)
  },
  env: () => edit(args[0], design => {
    needBoard(design)
    if (flags.coated !== undefined && !['yes', 'no'].includes(flags.coated)) throw new Error('Use --coated yes or no')
    const next = { ...design.environment, ...given(['temps'], numbers), ...given(['air', 'mount'], String), ...given(['altitude', 'wind', 'humidity', 'psd', 'sine']), ...given(['coated'], value => value === 'yes') }
    const { isSet, ...full } = environmentOf({ environment: next })
    if (Object.keys(next).length) design.environment = full
    return `${isSet && design.environment ? '' : 'not set, usual values: '}${JSON.stringify(full)}`
  }),
  heat: () => edit(args[0], design => {
    needBoard(design)
    const part = design.parts.find(item => item.ref === args[1])
    if (!part) throw new Error(`No part ${args[1]}`)
    if (flags.off) delete part.heat
    const next = given(['watts', 'rth', 'max', 'min'])
    const bad = Object.entries(next).find(([key, value]) => !Number.isFinite(value) || (['watts', 'rth'].includes(key) && value < 0))
    if (bad) throw new Error(`Bad ${bad[0]} ${flags[bad[0]]}`)
    if (Object.keys(next).length) part.heat = { ...part.heat, ...next }
    return `${part.ref} ${part.heat ? JSON.stringify(part.heat) : 'no heat numbers'}`
  }),
  weight: () => edit(args[0], design => {
    needBoard(design)
    const [part, grams] = [design.parts.find(item => item.ref === args[1]), Number(args[2])]
    if (!part) throw new Error(`No part ${args[1]}`)
    if (!(grams > 0)) throw new Error('Give the weight in grams, above 0')
    part.grams = grams
    return `${part.ref} ${grams}g`
  }),
  stackup: () => edit(args[0], design => {
    needBoard(design)
    if (flags.off) delete design.stackup
    const next = { ...design.stackup, ...given(['heights', 'er'], numbers), ...given(['copper', 'inner']) }
    const problem = stackupProblem(Number(design.layers) || 2, next)
    if (problem) throw new Error(problem)
    if (Object.keys(next).length) design.stackup = next
    const { layers, gaps, source, height } = stackupOf(design)
    return [`${source}, ${height.toFixed(2)}mm`, ...layers.flatMap(({ name, t }, index) => [`${name} copper ${t}mm`, ...(gaps[index] && index < layers.length - 1 ? [`  board ${gaps[index].h}mm er ${gaps[index].er}`] : [])])].join('\n')
  }),
  async impedance() {
    const { design } = await readDesign(args[0])
    needBoard(design)
    const ohms = Number(args[1])
    const gap = Number(flags.gap)
    const isPair = process.argv.includes('--diff')
    if (!(ohms > 0) || (isPair && !(gap > 0))) throw new Error('Use impedance <pcb> 50, or impedance <pcb> 90 --gap 0.15 --diff')
    const stackup = stackupOf(design)
    const layer = flags.layer || 'F.Cu'
    const index = stackup.layers.findIndex(({ name }) => name === layer)
    if (index < 0 || stackup.layers.length < 2 || Number(design.layers) === 1) throw new Error(`Needs a ground plane next to the track, layers are ${trackLayers(design).join(', ')}`)
    const side = gapIndex => stackup.gaps[gapIndex] ? { ...stackup.gaps[gapIndex], plane: true } : null
    const [up, down] = [side(index - 1), side(index)]
    const width = widthFor(ohms, { copper: stackup.layers[index].t, below: down || up, above: down ? up : null, mask: stackup.mask, ...(isPair && { pair: gap }) })
    console.log(width ? `${width.toFixed(3)}mm for ${ohms}Ω on ${layer}, ground on the next layer, no pour closer than ${(3 * (down || up).h).toFixed(2)}mm beside it (${stackup.source})` : `No width from 0.05 to 8mm gives ${ohms}Ω on ${layer}`)
  },
  tune: () => edit(args[0], design => {
    needBoard(design)
    return tuneClass(design, args[1]).map(({ net, from, to, ok }) => `${net} ${from.toFixed(2)} to ${to.toFixed(2)}mm${ok ? '' : ', no room, move parts apart or route it again'}`).join('\n')
  }),
  async validate() {
    const { design } = await readDesign(args[0])
    await fillDefs(design)
    if (flags.temps) design.environment = { ...design.environment, temps: numbers(flags.temps) }
    const out = validateBoard(design, flags.checks ? { checks: flags.checks.split(',') } : {})
    console.log(flags.json ? JSON.stringify(out) : [...reportLines(out), ...(out.result === 'passed' ? [] : ['next: fix this yourself and run validate again, see rules validate'])].join('\n'))
  },
  async check() {
    const { design } = await readDesign(args[0])
    const passes = Number(flags.passes) || 2
    const { issues, summary } = verifyBoard(await fillDefs(design), { passes })
    if (!issues.length) {
      console.log(`clean (verified ${summary.passes} passes · ${summary.algorithms.length} algorithms: ${summary.algorithms.join(', ')})`)
    } else {
      console.log(issues.map(issue => `${issue.level}: ${issue.text}`).join('\n'))
    }
  }
}

try {
  await (commands[command] || (() => console.log(HELP)))()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
