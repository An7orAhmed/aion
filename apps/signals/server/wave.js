export const MAX_POINTS = 1 << 20

export function transform(real, imaginary) {
  const n = real.length
  for (let i = 1, k = 0; i < n; i++) {
    let bit = n >> 1
    for (; k & bit; bit >>= 1) k ^= bit
    k ^= bit
    if (i < k) {
      ;[real[i], real[k]] = [real[k], real[i]]
      ;[imaginary[i], imaginary[k]] = [imaginary[k], imaginary[i]]
    }
  }
  for (let size = 2; size <= n; size *= 2) {
    const half = size / 2
    const turns = Array.from({ length: half }, (_, i) => [Math.cos(2 * Math.PI * i / size), -Math.sin(2 * Math.PI * i / size)])
    for (let from = 0; from < n; from += size) {
      for (let i = 0; i < half; i++) {
        const [a, b] = [from + i, from + i + half]
        const re = real[b] * turns[i][0] - imaginary[b] * turns[i][1]
        const im = real[b] * turns[i][1] + imaginary[b] * turns[i][0]
        real[b] = real[a] - re
        imaginary[b] = imaginary[a] - im
        real[a] += re
        imaginary[a] += im
      }
    }
  }
}

function sections(kind, order, cutoff, rate) {
  const k = Math.tan(Math.PI * cutoff / rate)
  const out = Array.from({ length: Math.floor(order / 2) }, (_, i) => {
    const damp = 2 * Math.sin(Math.PI * (2 * i + 1) / (2 * order))
    const under = 1 + damp * k + k * k
    const top = kind === 'low' ? [k * k, 2 * k * k, k * k] : [1, -2, 1]
    return { b: top.map(item => item / under), a: [2 * (k * k - 1) / under, (1 - damp * k + k * k) / under] }
  })
  if (order % 2) out.push({ b: (kind === 'low' ? [k, k, 0] : [1, -1, 0]).map(item => item / (1 + k)), a: [(k - 1) / (k + 1), 0] })
  return out
}

function pass(list, parts) {
  const out = Float64Array.from(list)
  for (const { b, a } of parts) {
    const settled = out[0] * (b[0] + b[1] + b[2]) / (1 + a[0] + a[1])
    let [z1, z2] = [settled - b[0] * out[0], b[2] * out[0] - a[1] * settled]
    for (let i = 0; i < out.length; i++) {
      const x = out[i]
      const y = b[0] * x + z1
      z1 = b[1] * x - a[0] * y + z2
      z2 = b[2] * x - a[1] * y
      out[i] = y
    }
  }
  return out
}

export function clean(list, { kind, order, cutoff, rate, live }) {
  const parts = sections(kind, order, cutoff, rate)
  if (live) return pass(list, parts)
  const edge = Math.min(list.length - 1, Math.ceil(3 * order * rate / cutoff))
  const last = list.length - 1
  const padded = Float64Array.from({ length: list.length + 2 * edge }, (_, i) => i < edge ? 2 * list[0] - list[edge - i] : i > last + edge ? 2 * list[last] - list[2 * last + edge - i] : list[i - edge])
  const once = pass(padded, parts).reverse()
  return pass(once, parts).reverse().slice(edge, edge + list.length)
}
