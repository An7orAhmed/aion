import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { exists } from '../../../core/files.js'
import { computeAllPours } from '../../circuit/shared/pour.js'
import { boardPads } from '../../circuit/shared/core.js'
import { MASKS, boardFrame, buildBoard } from '../../circuit/shared/board3d.js'
import { BOARD_THICKNESS } from '../../circuit/shared/mesh3d.js'
import { buildParts } from '../../circuit/shared/parts3d.js'
import { outlinePolygon, tessellateTrack, trackCornerRadius } from '../../circuit/shared/geometry.js'
import { buildFile, loadBoard, readCase } from '../../enclosure/server/files.js'
import { boardCenter } from '../../enclosure/shared/board.js'
import { meshOf, moveMesh, rgbOf, shadeMesh } from '../../enclosure/shared/mesh.js'
import { partsDir } from './clean.js'

const WORDS = 12
const BIG = /^(U|M|J|BT|LCD|DS|AE|SW)\d/
const MOST_NAMED = 24
const LAYERS = { F: 'F.Cu', B: 'B.Cu' }
const KEPT = /"@@design:([\da-f]{32})@@"/g

const upright = (x, y, z) => [x, z, -y]
const linear = value => value ** 2.2

function listOf12(vertices) {
  const out = []
  for (let i = 0; i < vertices.length; i += WORDS) out.push(...upright(vertices[i], vertices[i + 1], vertices[i + 2]), ...upright(vertices[i + 3], vertices[i + 4], vertices[i + 5]), -1, -1, linear(vertices[i + 6]), linear(vertices[i + 7]), linear(vertices[i + 8]))
  return out
}

const pack = list => {
  const data = Float32Array.from(list)
  return Buffer.from(data.buffer).toString('base64')
}

function skinOf(pcb, { pads, pours }, frame, side, mask) {
  const layer = LAYERS[side]
  const points = ring => `M${ring.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`
  const copper = pours.filter(({ pour }) => pour.layer === layer).flatMap(({ rings }) => rings).map(points).join('')
  const tracks = pcb.tracks.filter(track => track.layer === layer).map(track => `<path d="M${tessellateTrack(track.points, trackCornerRadius(track), 0.02).map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}" stroke-width="${track.width}"/>`).join('')
  const shown = pads.filter(pad => pad.layers.includes(layer))
  const plate = (extra, color) => `<g fill="${color}">${shown.map(({ x, y, rw, rh, shape }) => `<rect x="${x - rw / 2 - extra}" y="${y - rh / 2 - extra}" width="${rw + extra * 2}" height="${rh + extra * 2}" rx="${shape === 'rect' ? 0.05 : Math.min(rw, rh) / 2 + extra}"/>`).join('')}</g>`
  const dots = pcb.vias.map(({ x, y, size, drill }) => `<circle cx="${x}" cy="${y}" r="${size / 2}" fill="${mask.track}"/><circle cx="${x}" cy="${y}" r="${drill / 2}" fill="#0a0c0e"/>`).join('')
  const wide = Math.min(4096, Math.round(frame.w * 40))
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${wide}" height="${Math.round(wide * frame.h / frame.w)}" viewBox="${frame.x} ${frame.y} ${frame.w} ${frame.h}"><rect x="${frame.x}" y="${frame.y}" width="${frame.w}" height="${frame.h}" fill="${mask.base}"/><path d="${copper}" fill="${mask.pour}" fill-rule="evenodd"/><g fill="none" stroke="${mask.track}" stroke-linecap="round" stroke-linejoin="round">${tracks}</g>${dots}${plate(0.06, mask.gap)}${plate(0, '#e3b45a')}</svg>`
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
}

function volumeOf(list) {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < list.length; i += 11) for (let axis = 0; axis < 3; axis++) {
    low[axis] = Math.min(low[axis], list[i + axis])
    high[axis] = Math.max(high[axis], list[i + axis])
  }
  return high.reduce((volume, value, axis) => volume * (value - low[axis]), 1)
}

const mixed = (a, b) => `#${[1, 3, 5].map(at => Math.round((parseInt(a.slice(at, at + 2), 16) * 0.6 + parseInt(b.slice(at, at + 2), 16) * 0.4)).toString(16).padStart(2, '0')).join('')}`

function boardOf(pcb, middle, wanted) {
  const frame = boardFrame(pcb.outline)
  const { faces, walls } = buildBoard(pcb, frame, outlinePolygon(frame))
  const pads = boardPads(pcb)
  const pours = computeAllPours(pcb, pads)
  const { mask: base, copper, dot } = MASKS[wanted] || MASKS.green
  const mask = { base, pour: mixed(base, copper), track: copper, gap: base, dot }
  const sides = { F: [], B: [] }
  for (let i = 0; i < faces.length; i += 6) sides[faces[i + 3] > 0 ? 'F' : 'B'].push(...upright(faces[i], faces[i + 1], faces[i + 2] + middle), 0, faces[i + 3], 0, faces[i + 4], 1 - faces[i + 5], 1, 1, 1)
  const lift = vertices => Array.from(vertices, (value, i) => i % WORDS === 2 ? value + middle : value)
  const toBoard = boardCenter(pcb)
  const bodies = pcb.parts.map(part => ({ ref: part.ref, vertices: buildParts({ ...pcb, parts: [part] }, toBoard).vertices }))
    .filter(({ vertices }) => vertices.length)
    .map(({ ref, vertices }) => ({ ref, list: listOf12(lift(vertices)) }))
    .map(body => ({ ...body, isBig: BIG.test(body.ref), volume: volumeOf(body.list) }))
    .sort((one, other) => other.isBig - one.isBig || other.volume - one.volume)
  const named = bodies.slice(0, MOST_NAMED).map(({ ref, list }) => ({ name: ref, list, material: 'satin' }))
  const small = []
  for (const { list } of bodies.slice(MOST_NAMED)) for (const value of list) small.push(value)
  return { name: 'board', isBoard: true, parts: [
    { name: 'front', list: sides.F, material: 'gloss', picture: skinOf(pcb, { pads, pours }, frame, 'F', mask) },
    { name: 'back', list: sides.B, material: 'gloss', picture: skinOf(pcb, { pads, pours }, frame, 'B', mask) },
    { name: 'edge', list: listOf12(lift(walls)), material: 'satin' },
    ...named, ...(small.length ? [{ name: 'chips', list: small, material: 'satin' }] : [])
  ].filter(({ list }) => list.length) }
}

const packed = ({ list, parts, ...rest }) => ({ ...rest, ...(parts ? { parts: parts.map(packed) } : { data: pack(list) }) })

export async function readDesign(file, mask) {
  if (path.extname(file) === '.ahpcb') {
    const { pcb } = await loadBoard(path.dirname(file), { board: { file: path.basename(file) } })
    return [packed(boardOf(pcb, 0, mask))]
  }
  const { doc } = await readCase(file)
  const { built, pcb } = await buildFile(file, doc)
  try {
    const cases = built.parts.filter(part => !part.off).map(part => ({ name: part.id, material: 'satin', list: listOf12(shadeMesh(moveMesh(meshOf(part.solid), part.matrix), rgbOf(part.color), () => 0).vertices) }))
    return [...cases, ...(pcb ? [boardOf(pcb, built.layout.boardZ + BOARD_THICKNESS / 2, mask)] : [])].map(packed)
  } finally {
    built.free()
  }
}

export async function keepDesign(file, mask) {
  const text = JSON.stringify(await readDesign(file, mask)).replaceAll('<', '\\u003c')
  const id = crypto.createHash('sha256').update(text).digest('hex').slice(0, 32)
  const kept = path.join(partsDir(), `${id}.design`)
  if (!exists(kept)) {
    const fresh = `${kept}.${crypto.randomUUID()}.new`
    await fsp.mkdir(partsDir(), { recursive: true })
    await fsp.writeFile(fresh, text)
    await fsp.rename(fresh, kept)
  }
  return `@@design:${id}@@`
}

export async function withDesigns(html) {
  const ids = [...new Set([...html.matchAll(KEPT)].map(([, id]) => id))]
  const texts = new Map(await Promise.all(ids.map(async id => [id, await fsp.readFile(path.join(partsDir(), `${id}.design`), 'utf8')])))
  return ids.length ? html.replace(KEPT, (_, id) => texts.get(id)) : html
}
