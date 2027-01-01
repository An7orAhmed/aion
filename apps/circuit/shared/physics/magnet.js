const SCALE = 1e-4
const NEAR = 0.05

export function fieldAt([px, py, pz], segments, currents) {
  let [bx, by, bz] = [0, 0, 0]
  for (let index = 0; index < currents.length; index++) {
    const amps = currents[index]
    if (!amps) continue
    const at = index * 6
    const [ax, ay, az] = [segments[at], segments[at + 1], segments[at + 2]]
    const [dx, dy, dz] = [segments[at + 3] - ax, segments[at + 4] - ay, segments[at + 5] - az]
    const length = Math.sqrt(dx * dx + dy * dy + dz * dz)
    if (!length) continue
    const [rx, ry, rz] = [px - ax, py - ay, pz - az]
    const [cx, cy, cz] = [dy * rz - dz * ry, dz * rx - dx * rz, dx * ry - dy * rx]
    const away = Math.max((cx * cx + cy * cy + cz * cz) / (length * length), NEAR * NEAR)
    const along = (rx * dx + ry * dy + rz * dz) / length
    const rest = length - along
    const gain = amps * (along / Math.sqrt(along * along + away) + rest / Math.sqrt(rest * rest + away)) / (away * length)
    bx += gain * cx
    by += gain * cy
    bz += gain * cz
  }
  return [bx * SCALE, by * SCALE, bz * SCALE]
}
