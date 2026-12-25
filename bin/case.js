#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { atomicWrite } from '../lib/files.js'
import { buildFile, emptyCase, loadBoard, readCase, writeCase } from '../lib/enclosure/files.js'
import { exportFiles, FORMATS } from '../lib/enclosure/export.js'
import { VIEW_NAMES, renderCase } from '../lib/enclosure/render.js'
import { RULES } from '../lib/enclosure/rules.js'
import { addOpenings, needsOpening } from '../public/enclosure/board.js'
import { checkCase } from '../public/enclosure/checks.js'
import { CASE_FILE, SHAPES, SHELL_FIELDS, homeOf, labelOf, nextId, normalizeItem } from '../public/enclosure/model.js'

const HELP = `case <command>
  rules [${Object.keys(RULES).join('|')}]
  new <file.ahcase> [--board x.ahpcb | --size w,d,h | --free]
  show <file>
  board <file>                                 parts, heights, holes, connectors
  shell <file> key=value ...                   wall=3 corner=10 colors.lid=#ffffff
  openings <file>                              cut every edge port, button, LED and display
  add <file> <type> key=value ...              ${Object.keys(SHAPES).join(' ')}
  set <file> <id> key=value ...                key= clears it
  order <file> <id> <first|last|id>            run before that item
  remove <file> <id> ...
  part <file> add|set|remove <id> [name= color=#RRGGBB at=x,y,z rot=x,y,z]
  bed <file> w,d,h [--material PLA]
  check <file>
  render <file> <out.png> [--views ${VIEW_NAMES.join(',')}] [--explode] [--section y] [--no-board]
  export <file> <${FORMATS.join('|')}> <outdir>`

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  strict: false,
  options: { board: { type: 'string' }, size: { type: 'string' }, free: { type: 'boolean' }, views: { type: 'string' }, explode: { type: 'boolean' }, section: { type: 'string' }, 'no-board': { type: 'boolean' }, material: { type: 'string' } }
})
const [command, ...args] = positionals

const fix = value => Math.round(value * 100) / 100

function readValue(text) {
  if (text === 'true' || text === 'false') return text === 'true'
  if (text === 'null' || text === 'auto') return null
  if (text.trim() && Number.isFinite(Number(text))) return Number(text)
  return text
}

function assign(target, pairs, allowed = null) {
  for (const entry of pairs) {
    const at = entry.indexOf('=')
    if (at < 1) throw new Error(`Write key=value, not ${entry}`)
    const [key, text] = [entry.slice(0, at), entry.slice(at + 1)]
    if (allowed && !allowed.includes(key)) throw new Error(`No field ${key}, there are: ${allowed.join(' ')}`)
    if (key.startsWith('colors.')) {
      if (!/^#[0-9a-f]{6}$/i.test(text)) throw new Error('Colors look like #3d4450')
      target.colors = { ...target.colors, [key.slice(7)]: text }
    } else if (text === '') delete target[key]
    else target[key] = ['text', 'path', 'name', 'ref', 'file', 'points'].includes(key) ? text : readValue(text)
  }
  return target
}

const itemKeys = type => ['op', 'on', 'part', 'ref', 'at', 'rot', 'mirror', 'repeat', 'inside', 'off', 'name', 'turn', 'margin', 'depth', ...SHAPES[type].fields.map(field => field.key)]
const itemLine = item => {
  const { id, type, op, off, ...rest } = item
  return `${id} ${op} ${type} on ${homeOf(item)}${off ? ' OFF' : ''}: ${Object.entries(rest).map(([key, value]) => `${key}=${typeof value === 'string' && value.length > 60 ? `${value.slice(0, 60)}...` : value}`).join(' ')}`
}
const findItem = (doc, id) => doc.items.find(item => item.id === id) || (() => { throw new Error(`No item ${id}, there are: ${doc.items.map(item => item.id).join(' ') || 'none'}`) })()

async function inspect(file, doc) {
  const { built, board } = await buildFile(file, doc)
  const report = checkCase(built, doc, board)
  const { layout } = built
  const size = layout && [layout.bounds[2] - layout.bounds[0], layout.bounds[3] - layout.bounds[1], layout.height].map(fix)
  const facts = layout && { size, floor: doc.shell.floor, boardZ: fix(layout.boardZ), boardTop: fix(layout.boardTop), split: fix(layout.split), x: [layout.bounds[0], layout.bounds[2]].map(fix), y: [layout.bounds[1], layout.bounds[3]].map(fix) }
  built.free()
  return { ...report, facts }
}

const issueLines = issues => issues.map(({ level, id, text }) => `${level.toUpperCase()} ${id ? `${id}: ` : ''}${text}`)

async function edit(file, change) {
  const { doc, stamp } = await readCase(file)
  const message = await change(doc)
  await writeCase(file, doc, stamp)
  const { issues, facts } = await inspect(file, (await readCase(file)).doc)
  console.log([message || 'ok', facts ? `size ${facts.size.join(' x ')}` : '', ...issueLines(issues)].filter(Boolean).join('\n'))
}

const commands = {
  rules() {
    const [name] = args
    if (name && !RULES[name]) throw new Error(`Rules: ${Object.keys(RULES).join(', ')}`)
    console.log(name ? RULES[name] : Object.values(RULES).join('\n\n'))
  },
  async new() {
    const [file] = args
    if (!CASE_FILE.test(file || '')) throw new Error('File ends with .ahcase')
    if (fs.existsSync(file)) throw new Error(`${file} already exists`)
    const doc = emptyCase(flags.board ? { file: path.basename(flags.board) } : null)
    if (flags.free) doc.shell = null
    if (flags.size) doc.shell.inside = flags.size
    if (flags.board) {
      const { board } = await loadBoard(path.dirname(file), doc)
      addOpenings(doc, board)
    }
    await writeCase(file, doc)
    await commands.show()
  },
  async show() {
    const [file] = args
    const { doc } = await readCase(file)
    const { issues, stats, hardware, facts } = await inspect(file, doc)
    console.log([
      `board ${doc.board ? doc.board.file || doc.board.size.join('x') : 'none'}`,
      facts ? `outer ${facts.size.join(' x ')}, x ${facts.x.join('..')}, y ${facts.y.join('..')}, floor ${facts.floor}, board z ${facts.boardZ} to ${facts.boardTop}, split z ${facts.split}` : 'no case, own parts only',
      doc.shell ? `shell ${Object.entries(doc.shell).filter(([key]) => key !== 'colors').map(([key, value]) => `${key}=${value ?? 'auto'}`).join(' ')} colors ${doc.shell.colors.base} ${doc.shell.colors.lid}` : '',
      ...doc.parts.map(part => `part ${part.id} "${part.name}" ${part.color} at ${part.at}`),
      ...doc.items.map(itemLine),
      ...stats.map(({ name, size, grams }) => `print ${name} ${size.join(' x ')} mm, up to ${Math.round(grams)} g ${doc.print.material}`),
      ...hardware.map(({ count, name, use }) => `buy ${count} ${name} for the ${use}`),
      ...issueLines(issues)
    ].filter(Boolean).join('\n'))
  },
  async board() {
    const { doc } = await readCase(args[0])
    const { board } = await loadBoard(path.dirname(args[0]), doc)
    if (!board) throw new Error('This case has no board')
    const opened = new Set(doc.items.map(item => item.ref))
    console.log([
      `board ${board.w} x ${board.h} x ${board.t}, center is 0,0`,
      ...board.holes.map(hole => `hole ${hole.ref} at ${fix(hole.x)},${fix(hole.y)} drill ${hole.d}`),
      ...board.parts.map(part => `${part.ref} ${part.value} ${part.side === 'B' ? 'under' : 'top'} ${part.kind || 'part'} x ${fix(part.min[0])}..${fix(part.max[0])} y ${fix(part.min[1])}..${fix(part.max[1])} height ${fix(part.side === 'B' ? -part.min[2] : part.max[2] - board.t)}${needsOpening(part) ? `, ${part.face} edge ${fix(part.gap)} away${opened.has(part.ref) ? ', open' : ', NEEDS OPENING'}` : ''}`)
    ].join('\n'))
  },
  shell: () => edit(args[0], doc => {
    if (!doc.shell) throw new Error('This file has no case, only own parts')
    assign(doc.shell, args.slice(1), [...SHELL_FIELDS.map(field => field.key), 'colors.base', 'colors.lid'])
  }),
  openings: () => edit(args[0], async doc => {
    const { board } = await loadBoard(path.dirname(args[0]), doc)
    if (!board) throw new Error('This case has no board')
    return addOpenings(doc, board).map(itemLine).join('\n') || 'Every port is open already'
  }),
  add: () => edit(args[0], doc => {
    const type = args[1]
    if (!SHAPES[type]) throw new Error(`Types: ${Object.keys(SHAPES).join(' ')}`)
    const item = normalizeItem({ ...assign({}, args.slice(2), itemKeys(type)), id: nextId(doc.items, type), type }, doc.parts)
    doc.items.push(item)
    return itemLine(item)
  }),
  set: () => edit(args[0], doc => {
    const item = findItem(doc, args[1])
    const next = normalizeItem(assign({ ...item }, args.slice(2), itemKeys(item.type)), doc.parts)
    doc.items[doc.items.indexOf(item)] = next
    return itemLine(next)
  }),
  order: () => edit(args[0], doc => {
    const item = findItem(doc, args[1])
    const rest = doc.items.filter(other => other !== item)
    const at = args[2] === 'first' ? 0 : args[2] === 'last' ? rest.length : rest.indexOf(findItem(doc, args[2]))
    doc.items = [...rest.slice(0, at), item, ...rest.slice(at)]
    return doc.items.map(other => other.id).join(' ')
  }),
  remove: () => edit(args[0], doc => {
    const gone = args.slice(1).map(id => findItem(doc, id))
    doc.items = doc.items.filter(item => !gone.includes(item))
    return `removed ${gone.map(item => `${item.id} ${labelOf(item)}`).join(', ')}`
  }),
  part: () => edit(args[0], doc => {
    const [, action, id, ...pairs] = args
    const part = doc.parts.find(entry => entry.id === id)
    if (action === 'add') {
      if (part) throw new Error(`${id} exists already`)
      doc.parts.push(assign({ id }, pairs, ['name', 'color', 'at', 'rot', 'off']))
      return `part ${id}`
    }
    if (!part) throw new Error(`No part ${id}`)
    if (action === 'set') assign(part, pairs, ['name', 'color', 'at', 'rot', 'off'])
    else if (action === 'remove') {
      doc.parts = doc.parts.filter(entry => entry !== part)
      doc.items = doc.items.filter(item => item.part !== id)
    } else throw new Error('Use add, set or remove')
  }),
  bed: () => edit(args[0], doc => {
    if (args[1]) doc.print.bed = args[1]
    if (flags.material) doc.print.material = flags.material
  }),
  async check() {
    const { issues } = await inspect(args[0], (await readCase(args[0])).doc)
    const errors = issues.filter(issue => issue.level === 'error').length
    console.log([...issueLines(issues), `${errors} errors, ${issues.filter(issue => issue.level === 'warn').length} warnings`].join('\n'))
    if (errors) process.exitCode = 1
  },
  async render() {
    const [file, out] = args
    if (!/\.png$/i.test(out || '')) throw new Error('Give an output .png')
    const views = flags.views ? flags.views.split(',') : ['iso', 'back', 'under', 'front']
    const unknown = views.find(view => !VIEW_NAMES.includes(view))
    if (unknown) throw new Error(`No view ${unknown}, there are: ${VIEW_NAMES.join(' ')}`)
    const { doc } = await readCase(file)
    const { built, pcb } = await buildFile(file, doc)
    const image = renderCase(built, { pcb, views, explode: flags.explode ? 1 : 0, section: flags.section === undefined ? null : Number(flags.section) || 0, hideBoard: flags['no-board'] })
    built.free()
    await atomicWrite(path.resolve(out), image)
    console.log(`${path.resolve(out)} ${views.join(' | ')}`)
  },
  async export() {
    const [file, list = '', out] = args
    const formats = list.split(',')
    if (!out || formats.some(format => !FORMATS.includes(format))) throw new Error(`Use export <file> <${FORMATS.join('|')}> <outdir>`)
    const { doc } = await readCase(file)
    const files = await exportFiles(file, doc, formats)
    for (const [name, bytes] of Object.entries(files)) {
      await atomicWrite(path.join(out, name), bytes)
      console.log(path.join(out, name))
    }
  }
}

try {
  if (!commands[command]) console.log(HELP)
  else {
    if (!['rules'].includes(command) && !args[0]) throw new Error('Give a .ahcase file')
    await commands[command]()
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
