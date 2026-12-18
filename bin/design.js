#!/usr/bin/env node
import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { searchParts, getPart, saveCustom } from '../lib/circuit/library.js'
import { readDesign, writeDesign, fillDefs, place, syncFiles, connect, removeItems, newId } from '../lib/circuit/files.js'
import { importParts } from '../lib/circuit/import.js'
import { exportDesigns } from '../lib/circuit/export.js'
import path from 'node:path'
import { check, pinsOf, schematicNets, boardState, snap, findPin, GRID, LAYERS } from '../public/circuit/core.js'

const HELP = `design <command>
  search <words> [--footprint]
  part <id> [--footprint]
  mkpart <name> <def.json>
  import <file.kicad_sym|.kicad_mod|.lbr|.json>
  export <kicad|gerber|bom> <outdir> [--sch f.ahsch] [--pcb f.ahpcb]
  show <file>
  add <file> <partId> [--at x,y] [--ref R1] [--value 1k] [--footprint id] [--rot 90]
  set <file> <ref> [--value v] [--footprint id] [--at x,y] [--rot deg] [--side F|B]
  connect <sch> <REF.PIN> <REF.PIN> [--net NAME]
  route <pcb> <REF.PAD> <REF.PAD> [--via x,y ...] [--layer F.Cu|B.Cu] [--width 0.25]
  outline <pcb> <width> <height>
  remove <file> <id or ref ...>
  highlight <file> <id or ref ...> --note text
  sync <sch> <pcb>
  check <file>`

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    footprint: { type: 'string' }, at: { type: 'string' }, ref: { type: 'string' }, value: { type: 'string' }, rot: { type: 'string' }, side: { type: 'string' },
    net: { type: 'string' }, via: { type: 'string', multiple: true }, layer: { type: 'string' }, width: { type: 'string' }, note: { type: 'string' }, sch: { type: 'string' }, pcb: { type: 'string' }
  },
  strict: false
})
const [command, ...args] = positionals

const point = text => {
  const [x, y] = String(text).split(',').map(Number)
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`Bad point ${text}, use x,y`)
  return [x, y]
}

async function edit(file, change) {
  const { design, stamp } = await readDesign(file)
  await fillDefs(design)
  const message = await change(design)
  await writeDesign(file, design, stamp)
  console.log(message || 'ok')
}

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
      const { parts } = await importParts(path.basename(file), fs.readFileSync(file, 'utf8'))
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
      fs.writeFileSync(path.join(args[1], file), text)
      console.log(file)
    }
  },
  async show() {
    const { design } = await readDesign(args[0])
    await fillDefs(design)
    for (const part of design.parts) console.log(`${part.ref} ${part.part || part.footprint} ${part.value} at ${part.x},${part.y} rot ${part.rot || 0} | ${pinsOf(design, part).map(pin => `${pin.num}${pin.name && pin.name !== pin.num ? `:${pin.name}` : ''}@${pin.x},${pin.y}`).join(' ')}`)
    for (const [net, pins] of Object.entries(design.kind === 'sch' ? schematicNets(design) : design.nets)) console.log(`net ${net}: ${pins.join(' ')}`)
    if (design.kind === 'pcb') console.log(`outline ${design.outline.w}x${design.outline.h}, unrouted ${boardState(design).ratsnest.length}`)
    for (const mark of design.highlights) console.log(`HIGHLIGHT ${mark.id} [${mark.targets.join(' ')}] ${mark.note}`)
  },
  add: () => edit(args[0], async design => {
    const [x, y] = flags.at ? point(flags.at) : [20 + (design.parts.length % 6) * 20, 20 + Math.floor(design.parts.length / 6) * 20]
    const part = await place(design, args[1], { x, y, ref: flags.ref, value: flags.value, footprint: flags.footprint, rot: Number(flags.rot) || 0 })
    return `${part.ref} added, pins: ${pinsOf(design, part).map(pin => `${pin.num}(${pin.name})`).join(' ')}`
  }),
  set: () => edit(args[0], async design => {
    const part = design.parts.find(item => item.ref === args[1])
    if (!part) throw new Error(`No part ${args[1]}`)
    if (flags.value !== undefined) part.value = flags.value
    if (flags.footprint !== undefined) part.footprint = flags.footprint
    if (flags.at) [part.x, part.y] = point(flags.at).map(value => snap(value, GRID[design.kind]))
    if (flags.rot !== undefined) part.rot = Number(flags.rot)
    if (flags.side) part.side = flags.side
    await fillDefs(design)
  }),
  connect: () => edit(args[0], design => `net ${connect(design, args[1], args[2], flags.net)}`),
  route: () => edit(args[0], design => {
    const [from, to] = [findPin(design, args[1]), findPin(design, args[2])]
    const layer = flags.layer || 'F.Cu'
    if (!LAYERS.includes(layer)) throw new Error('Layer is F.Cu or B.Cu')
    const net = Object.keys(design.nets).find(name => design.nets[name].includes(args[1])) || ''
    const id = newId(design, 't')
    design.tracks.push({ id, net, layer, width: Number(flags.width) || 0.25, points: [[from.x, from.y], ...(flags.via || []).map(point), [to.x, to.y]] })
    const issues = check(design).filter(issue => issue.level === 'error')
    return [`track ${id}`, ...issues.map(issue => issue.text)].join('\n')
  }),
  outline: () => edit(args[0], design => {
    design.outline = { ...design.outline, w: Number(args[1]), h: Number(args[2]) }
  }),
  remove: () => edit(args[0], design => removeItems(design, args.slice(1))),
  highlight: () => edit(args[0], design => {
    design.highlights.push({ id: newId(design, 'h'), targets: args.slice(1), note: flags.note || '', by: 'agent' })
  }),
  async sync() {
    const result = await syncFiles(args[0], args[1])
    console.log(`added ${result.added}${result.missing.length ? `, no footprint: ${result.missing.join(' ')}` : ''}`)
  },
  async check() {
    const { design } = await readDesign(args[0])
    const issues = check(await fillDefs(design))
    console.log(issues.map(issue => `${issue.level}: ${issue.text}`).join('\n') || 'clean')
  }
}

try {
  await (commands[command] || (() => console.log(HELP)))()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
