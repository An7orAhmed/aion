const shapeOf = item => JSON.stringify([item.points, item.x, item.y, item.width, item.size, item.drill, item.layer, item.net])
const copperOf = design => [...(design.tracks || []), ...(design.vias || [])]

export const isKept = item => Boolean(item.locked || item.hand)

export function markHand(before, design) {
  const known = new Map(copperOf(before).map(item => [item.id, shapeOf(item)]))
  const touched = copperOf(design).filter(item => known.get(item.id) !== shapeOf(item))
  for (const item of touched) item.hand = true
  return touched.length
}

export function releaseHand(design, ids = null) {
  const held = copperOf(design).filter(item => item.hand && (!ids || ids.has(item.id)))
  for (const item of held) delete item.hand
  return held.length
}

export const handCount = design => copperOf(design).filter(item => item.hand).length

export const problemKey = issue => issue.text.replace(/ ?\([^)]*mm[^)]*\)/g, '').replace(/ \[[^\]]*\]$/, '').replace(/ ?\((?:pad |[^)]*[@×→]|connected|[^)]*->)[^)]*\)/g, '')

const breaksDesign = issue => issue.level === 'error' || issue.text.startsWith('Unrouted')

export const issueRank = ({ level, text }) => /^Track overlap| shorts pad /.test(text) ? 0 : text.startsWith('Short') ? 1 : level === 'error' ? 2 : text.startsWith('Unrouted') ? 3 : level === 'warn' ? 4 : 5

export function newProblems(before, after) {
  const known = new Set(before.filter(breaksDesign).map(problemKey))
  return after.filter(issue => breaksDesign(issue) && !known.has(problemKey(issue))).sort((a, b) => issueRank(a) - issueRank(b))
}

export function handProblems(design, issues) {
  const mine = new Set(copperOf(design).filter(isKept).map(item => item.id))
  return issues.filter(issue => issue.level === 'error' && issue.ids?.some(id => mine.has(id)))
}
