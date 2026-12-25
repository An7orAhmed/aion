import { newId, round } from './core.js'
import { partBox } from './edit.js'

export const PAPERS = { A5: [148, 210], A4: [210, 297], A3: [297, 420], A2: [420, 594], A1: [594, 841], A0: [841, 1189], Letter: [215.9, 279.4], Legal: [215.9, 355.6] }
export const ORIENTATIONS = ['landscape', 'portrait']

const STEP = 2.54
const SHEET_GAP = 25.4
export const FRAME_INSET = 5
const CONTENT_MARGIN = 10
export const TITLE_CELLS = [50, 40, 16, 14]
export const TITLE_HEIGHT = 8
export const TITLE_TEXT = 2.2
const CHAR_WIDTH = 0.6
const EDGE = 0.01
const ITEM_KEYS = ['parts', 'wires', 'labels', 'texts']

export const newSheet = (id, name, extra = {}) => ({ id, name, paper: 'A4', orientation: 'landscape', x: 0, y: 0, ...extra })

export function sheetSize({ paper, orientation }) {
  const [short, long] = PAPERS[paper]
  return orientation === 'portrait' ? [short, long] : [long, short]
}

export function sheetBox(sheet) {
  const [w, h] = sheetSize(sheet)
  return [sheet.x, sheet.y, sheet.x + w, sheet.y + h]
}

const contains = ([left, top, right, bottom], x, y) => x >= left - EDGE && x <= right + EDGE && y >= top - EDGE && y <= bottom + EDGE
const distance = ([left, top, right, bottom], x, y) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom))

export const nearestSheet = (sheets, x, y) => sheets.reduce((best, sheet) => {
  const gap = distance(sheetBox(sheet), x, y)
  return !best || gap < best.gap ? { sheet, gap } : best
}, null)?.sheet

const anchorOf = item => item.points ? item.points[0] || [0, 0] : [item.x, item.y]

export function splitSheets(design) {
  const groups = new Map(design.sheets.map(sheet => [sheet.id, { sheet, parts: [], wires: [], labels: [], texts: [] }]))
  for (const key of ITEM_KEYS) {
    for (const item of design[key] || []) groups.get(nearestSheet(design.sheets, ...anchorOf(item)).id)[key].push(item)
  }
  return [...groups.values()]
}

function boxOfItem(design, key, item) {
  if (key === 'parts') return partBox(design, item)
  if (key === 'labels') return [item.x, item.y, item.x, item.y]
  if (key === 'texts') {
    const size = item.size || 1.8
    const half = String(item.text ?? '').length * size * CHAR_WIDTH / 2
    return [item.x - half, item.y - size, item.x + half, item.y]
  }
  const [xs, ys] = [0, 1].map(axis => item.points.map(point => point[axis]))
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function contentBounds(design, group) {
  return ITEM_KEYS.flatMap(key => (group[key] || []).filter(item => !item.points || item.points.length).map(item => boxOfItem(design, key, item)))
    .reduce((all, box) => all ? [Math.min(all[0], box[0]), Math.min(all[1], box[1]), Math.max(all[2], box[2]), Math.max(all[3], box[3])] : box, null)
}

function fittedSheet(design) {
  const sheet = newSheet('s1', 'Sheet 1')
  const bounds = contentBounds(design, design)
  if (!bounds) return sheet
  const originOf = low => low < 0 ? round(Math.floor((low - CONTENT_MARGIN) / STEP) * STEP) : 0
  Object.assign(sheet, { x: originOf(bounds[0]), y: originOf(bounds[1]) })
  const sizes = ['A4', 'A3', 'A2', 'A1', 'A0'].flatMap(paper => ORIENTATIONS.map(orientation => ({ paper, orientation })))
  const roomy = sizes.find(size => {
    const [w, h] = sheetSize(size)
    return bounds[2] - sheet.x + CONTENT_MARGIN <= w && bounds[3] - sheet.y + CONTENT_MARGIN <= h
  })
  return { ...sheet, ...(roomy || { paper: 'A0' }) }
}

const rightOf = sheet => round(sheet.x + Math.ceil((sheetSize(sheet)[0] + SHEET_GAP) / STEP) * STEP)

export function normalizeSheets(design) {
  const given = (Array.isArray(design.sheets) ? design.sheets : []).filter(sheet => sheet && typeof sheet === 'object')
  if (!given.length) return [fittedSheet(design)]
  const sheets = []
  const used = new Set()
  given.forEach((source, index) => {
    const known = /^[\w-]+$/.test(source.id || '') && !used.has(source.id)
    let number = index + 1
    while (!known && (used.has(`s${number}`) || given.some(other => other.id === `s${number}`))) number++
    const sheet = {
      ...source,
      id: known ? source.id : `s${number}`,
      name: String(source.name || '').trim() || `Sheet ${index + 1}`,
      paper: Object.hasOwn(PAPERS, source.paper) ? source.paper : 'A4',
      orientation: ORIENTATIONS.includes(source.orientation) ? source.orientation : 'landscape'
    }
    if (!Number.isFinite(sheet.x)) sheet.x = sheets.length ? Math.max(...sheets.map(rightOf)) : 0
    if (!Number.isFinite(sheet.y)) sheet.y = sheets[0]?.y ?? 0
    used.add(sheet.id)
    sheets.push(sheet)
  })
  return sheets
}

export function shifted(items, dx, dy) {
  return items.map(item => item.points
    ? { ...item, points: item.points.map(([x, y]) => [round(x + dx), round(y + dy)]) }
    : { ...item, x: round(item.x + dx), y: round(item.y + dy) })
}

export function editSheets(design, edit) {
  const groups = new Map(splitSheets(design).map(group => [group.sheet.id, group]))
  const next = edit(design.sheets.map(sheet => ({ ...sheet })))
  if (!next.length) throw new Error('Keep at least one sheet')
  for (const sheet of next) {
    const before = groups.get(sheet.id)
    if (!before) continue
    const [w, h] = sheetSize(sheet)
    const [oldW, oldH] = sheetSize(before.sheet)
    const bounds = w < oldW || h < oldH ? contentBounds(design, before) : null
    if (bounds && (bounds[2] - before.sheet.x > w || bounds[3] - before.sheet.y > h)) throw new Error(`${before.sheet.name} does not fit ${sheet.paper} ${sheet.orientation}`)
  }
  let { x } = design.sheets[0]
  const { y } = design.sheets[0]
  const items = Object.fromEntries(ITEM_KEYS.map(key => [key, []]))
  for (const sheet of next) {
    const group = groups.get(sheet.id)
    if (group) for (const key of ITEM_KEYS) items[key].push(...shifted(group[key], x - group.sheet.x, y - group.sheet.y))
    Object.assign(sheet, { x, y })
    x = rightOf(sheet)
  }
  Object.assign(design, items, { sheets: next })
}

export function addSheet(design, options = {}) {
  const { paper, orientation } = design.sheets.at(-1)
  const names = new Set(design.sheets.map(sheet => sheet.name))
  let number = design.sheets.length + 1
  while (names.has(`Sheet ${number}`)) number++
  const sheet = newSheet(newId(design, 's'), `Sheet ${number}`, { paper, orientation, ...options })
  editSheets(design, sheets => [...sheets, sheet])
  return design.sheets.at(-1)
}

export function moveSheet(design, id, by) {
  editSheets(design, sheets => {
    const from = sheets.findIndex(sheet => sheet.id === id)
    const to = Math.max(0, Math.min(sheets.length - 1, from + by))
    sheets.splice(to, 0, ...sheets.splice(from, 1))
    return sheets
  })
}

export const removeSheet = (design, id) => editSheets(design, sheets => sheets.filter(sheet => sheet.id !== id))

export const updateSheet = (design, id, values) => editSheets(design, sheets => sheets.map(sheet => sheet.id === id ? { ...sheet, ...values } : sheet))

export function sheetIssues(design) {
  const issues = []
  const warn = (text, ids) => issues.push({ level: 'warn', text, ids })
  const boxes = (design.sheets || []).map(sheet => ({ sheet, box: sheetBox(sheet) }))
  if (!boxes.length) return issues
  const holder = (x, y) => boxes.find(({ box }) => contains(box, x, y))?.sheet
  for (const part of design.parts) {
    const [left, top, right, bottom] = partBox(design, part)
    const home = holder(part.x, part.y)
    if (!home || !contains(sheetBox(home), left, top) || !contains(sheetBox(home), right, bottom)) warn(`${part.ref} is outside the paper`, [part.id])
  }
  for (const wire of design.wires) {
    const homes = new Set(wire.points.map(point => holder(...point)?.id))
    if (homes.has(undefined)) warn(`Wire ${wire.id} is outside the paper`, [wire.id])
    else if (homes.size > 1) warn(`Wire ${wire.id} crosses sheets, use a net label on each`, [wire.id])
  }
  for (const label of design.labels) if (!holder(label.x, label.y)) warn(`Label ${label.name} is outside the paper`, [label.id])
  for (const note of design.texts || []) if (!holder(note.x, note.y)) warn(`Text "${note.text}" is outside the paper`, [note.id])
  return issues
}

const fitText = (text, width) => {
  const limit = Math.floor((width - 2) / (TITLE_TEXT * CHAR_WIDTH))
  const chars = [...String(text)]
  return chars.length > limit ? `${chars.slice(0, limit - 1).join('')}…` : chars.join('')
}

export function sheetFrame(sheet, index, total, title) {
  const [left, top, right, bottom] = sheetBox(sheet)
  const [innerLeft, innerTop, innerRight, innerBottom] = [left + FRAME_INSET, top + FRAME_INSET, right - FRAME_INSET, bottom - FRAME_INSET]
  const blockTop = innerBottom - TITLE_HEIGHT
  const lines = [[[innerLeft, innerTop], [innerRight, innerTop], [innerRight, innerBottom], [innerLeft, innerBottom], [innerLeft, innerTop]]]
  const texts = []
  let x = innerRight - TITLE_CELLS.reduce((sum, width) => sum + width, 0)
  lines.push([[x, blockTop], [innerRight, blockTop]])
  ;[title, sheet.name, sheet.paper, `${index + 1} / ${total}`].forEach((text, cell) => {
    lines.push([[x, blockTop], [x, innerBottom]])
    texts.push({ x: x + TITLE_CELLS[cell] / 2, y: blockTop + TITLE_HEIGHT / 2 + TITLE_TEXT * 0.3, text: fitText(text, TITLE_CELLS[cell]), size: TITLE_TEXT })
    x += TITLE_CELLS[cell]
  })
  return { lines, texts }
}
