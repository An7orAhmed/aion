import { tessellateTrack, trackCornerRadius } from './geometry.js'
import { matchesNet } from './netclass.js'

const mm = value => `${Math.round(value * 100) / 100}mm`
const pathLength = points => points.slice(1).reduce((sum, [x, y], index) => sum + Math.hypot(x - points[index][0], y - points[index][1]), 0)

export function netLengths(pcb) {
  const lengths = new Map()
  for (const track of pcb.tracks || []) if (track.net) lengths.set(track.net, (lengths.get(track.net) || 0) + pathLength(tessellateTrack(track.points, trackCornerRadius(track))))
  return lengths
}

export function lengthIssues(pcb) {
  const groups = Object.entries(pcb.classes || {}).filter(([, rule]) => rule.match > 0)
  if (!groups.length) return []
  const lengths = netLengths(pcb)
  return groups.flatMap(([name, { nets = [], match }]) => {
    const group = [...lengths].filter(([net]) => nets.some(pattern => matchesNet(pattern, net))).sort((one, other) => one[1] - other[1])
    if (group.length < 2) return []
    const [shortNet, short] = group[0]
    const [longNet, long] = group.at(-1)
    if (long - short <= match) return []
    const ids = pcb.tracks.filter(track => track.net === shortNet || track.net === longNet).map(track => track.id)
    return [{ level: 'warn', text: `Length ${name}: ${longNet} ${mm(long)}, ${shortNet} ${mm(short)}, ${mm(long - short)} apart, limit ${mm(match)}`, ids }]
  })
}
