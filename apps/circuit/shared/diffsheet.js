import { round, schematicNets, pinsOf } from './core.js'
import { diffTexts, lengthOf, pairUp, sameData, samePlace, splitCopper } from './diff.js'
import { sheetBox } from './sheets.js'

const MIN_LENGTH = 0.05

const turn = part => (((part.rot || 0) % 360) + 360) % 360

function partNotes(old, part) {
  const distance = Math.hypot(part.x - old.x, part.y - old.y)
  const drawn = [
    old.ref !== part.ref && `${old.ref} → ${part.ref}`,
    !samePlace(old, part) && `moved ${round(distance)}mm`,
    turn(old) !== turn(part) && `${turn(old)}° → ${turn(part)}°`,
    Boolean(old.mirror) !== Boolean(part.mirror) && 'mirrored',
    old.part !== part.part && `${old.part} → ${part.part}`
  ].filter(Boolean)
  const details = [
    (old.value || '') !== (part.value || '') && `${old.value || 'no value'} → ${part.value || 'no value'}`,
    (old.footprint || '') !== (part.footprint || '') && `${old.footprint || 'no footprint'} → ${part.footprint || 'no footprint'}`,
    (!sameData(old.refPos, part.refPos) || !sameData(old.valPos, part.valPos)) && 'label'
  ].filter(Boolean)
  return { notes: [...drawn, ...details], reshaped: drawn.length > 0 }
}

function diffParts(before, after) {
  const byRef = pairUp(before.parts, after.parts, (old, part) => old.ref === part.ref)
  const renamed = pairUp(byRef.removed, byRef.added, (old, part) => old.part === part.part && samePlace(old, part))
  const pairs = [...byRef.pairs, ...renamed.pairs]
  const row = (type, part, detail, extra) => ({ type, what: 'part', label: part.ref, detail, at: [part.x, part.y], part, ...extra })
  return {
    pairs,
    rows: [
      ...renamed.added.map(part => row('added', part, part.value || part.part)),
      ...renamed.removed.map(part => row('removed', part, part.value || part.part)),
      ...pairs.flatMap(([old, part]) => {
        const { notes, reshaped } = partNotes(old, part)
        return notes.length ? [row('changed', part, notes.join(' · '), { old, reshaped })] : []
      })
    ]
  }
}

const isAuto = net => /^N\d+$/.test(net)
const netOfPins = nets => new Map(Object.entries(nets).flatMap(([net, pins]) => pins.map(pin => [pin, net])))

function autoTwins(oldNets, newNets, rename) {
  const now = netOfPins(newNets)
  return new Map(Object.entries(oldNets).filter(([net]) => isAuto(net)).map(([net, pins]) => {
    const votes = new Map()
    for (const pin of pins) {
      const target = now.get(rename(pin))
      if (target && isAuto(target)) votes.set(target, (votes.get(target) || 0) + 1)
    }
    return [net, [...votes].sort((one, other) => other[1] - one[1])[0]?.[0]]
  }))
}

function diffNets(before, after, pairs) {
  const newRef = new Map(pairs.map(([old, part]) => [old.ref, part.ref]))
  const rename = pin => {
    const at = pin.indexOf('.')
    return newRef.has(pin.slice(0, at)) ? `${newRef.get(pin.slice(0, at))}${pin.slice(at)}` : ''
  }
  const [oldNets, newNets] = [schematicNets(before), schematicNets(after)]
  const twins = autoTwins(oldNets, newNets, rename)
  const was = new Map([...netOfPins(oldNets)].map(([pin, net]) => [rename(pin), net]))
  const now = netOfPins(newNets)
  const groups = new Map()
  for (const part of pairs.map(([, item]) => item)) for (const pin of pinsOf(after, part)) {
    const [from, to] = [was.get(pin.key) || '', now.get(pin.key) || '']
    if (from === to && !isAuto(from) || from && twins.get(from) === to) continue
    const key = JSON.stringify([from, to])
    if (!groups.has(key)) groups.set(key, { from, to, pins: [] })
    groups.get(key).pins.push(pin)
  }
  return [...groups.values()].map(({ from, to, pins }) => ({
    type: 'changed', what: 'net', label: from === to ? `${to} regrouped` : `${from || 'open'} → ${to || 'open'}`, detail: pins.map(pin => pin.key).join(' '), at: [pins[0].x, pins[0].y],
    pads: pins.map(({ x, y }) => ({ x, y, rw: 1.4, rh: 1.4 }))
  }))
}

const wirePiece = wire => ({ layer: '', width: 1, segs: wire.points.slice(1).map((b, index) => ({ a: wire.points[index], b })).filter(({ a, b }) => a[0] !== b[0] || a[1] !== b[1]) })

function diffWires(before, after) {
  const [old, now] = [before.map(wirePiece), after.map(wirePiece)]
  const rows = (type, pieces, others) => splitCopper(pieces, others, true).open.filter(({ segs }) => lengthOf(segs) >= MIN_LENGTH)
    .map(({ segs }) => ({ type, what: 'wire', label: 'Wire', detail: `${round(lengthOf(segs))}mm`, at: segs[0].a, piece: { width: 0.35, segs } }))
  return [...rows('added', now, old), ...rows('removed', old, now)]
}

function diffPages(before, after) {
  const { pairs, added, removed } = pairUp(before, after, (old, sheet) => old.id === sheet.id)
  const row = (type, sheet, detail = sheet.paper) => {
    const [x0, y0, x1, y1] = sheetBox(sheet)
    return { type, what: 'sheet', label: sheet.name, detail, at: [(x0 + x1) / 2, (y0 + y1) / 2], box: [x0, y0, x1, y1] }
  }
  const describe = (old, sheet) => [old.name !== sheet.name && `was ${old.name}`, (old.paper !== sheet.paper || old.orientation !== sheet.orientation) && `${old.paper} ${old.orientation} → ${sheet.paper} ${sheet.orientation}`].filter(Boolean).join(' · ')
  return [
    ...added.map(sheet => row('added', sheet)),
    ...removed.map(sheet => row('removed', sheet)),
    ...pairs.filter(([old, sheet]) => describe(old, sheet)).map(([old, sheet]) => row('changed', sheet, describe(old, sheet)))
  ]
}

export function diffSheets(before, after) {
  const { rows, pairs } = diffParts(before, after)
  return [
    ...diffPages(before.sheets, after.sheets),
    ...rows,
    ...diffNets(before, after, pairs),
    ...diffTexts(before.labels, after.labels, 'label', 'name'),
    ...diffTexts(before.texts || [], after.texts || []),
    ...diffWires(before.wires, after.wires)
  ]
}
