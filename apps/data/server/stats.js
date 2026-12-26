export const sum = list => list.reduce((total, item) => total + item, 0)
export const mean = list => sum(list) / list.length
export const variance = list => list.length < 2 ? 0 : sum(list.map(item => (item - mean(list)) ** 2)) / (list.length - 1)
export const deviation = list => {
  const middle = mean(list)
  return list.length < 2 ? 0 : Math.sqrt(sum(list.map(item => (item - middle) ** 2)) / (list.length - 1))
}
export const round = (number, digits = 6) => Number.isFinite(number) ? Number(number.toPrecision(digits)) : null

export function quantile(sorted, part) {
  const at = (sorted.length - 1) * part
  const low = Math.floor(at)
  return sorted[low] + (sorted[Math.ceil(at)] - sorted[low]) * (at - low)
}

const LANCZOS = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5]
function logGamma(x) {
  const base = x + 5.5 - (x + 0.5) * Math.log(x + 5.5)
  return -base + Math.log(2.5066282746310005 * LANCZOS.reduce((total, part, i) => total + part / (x + 1 + i), 1.000000000190015) / x)
}

function betaPart(x, a, b) {
  let c = 1
  let d = 1 / (1 - (a + b) * x / (a + 1))
  let h = d
  for (let m = 1; m < 300; m++) {
    const even = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m))
    d = 1 / (1 + even * d)
    c = 1 + even / c
    h *= d * c
    const odd = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1))
    d = 1 / (1 + odd * d)
    c = 1 + odd / c
    h *= d * c
    if (Math.abs(d * c - 1) < 1e-12) break
  }
  return h
}

function beta(x, a, b) {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const front = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? front * betaPart(x, a, b) / a : 1 - front * betaPart(1 - x, b, a) / b
}

export const chance = (t, freedom) => beta(freedom / (freedom + t * t), freedom / 2, 0.5)
