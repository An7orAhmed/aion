export function solveAll(matrix, sides, message = 'No single answer for these values') {
  const n = matrix.length
  const rows = matrix.map((row, i) => [...row, ...sides[i]])
  const largest = Math.max(...matrix.flat().map(Math.abs))
  for (let col = 0; col < n; col++) {
    let best = col
    for (let row = col + 1; row < n; row++) if (Math.abs(rows[row][col]) > Math.abs(rows[best][col])) best = row
    if (!(Math.abs(rows[best][col]) > largest * 1e-13)) throw new Error(message)
    ;[rows[col], rows[best]] = [rows[best], rows[col]]
    for (let row = 0; row < n; row++) {
      if (row === col || !rows[row][col]) continue
      const factor = rows[row][col] / rows[col][col]
      for (let k = col; k < rows[row].length; k++) rows[row][k] -= factor * rows[col][k]
    }
  }
  return rows.map((row, i) => row.slice(n).map(item => item / row[i]))
}

export const solveOne = (matrix, side, message) => solveAll(matrix, side.map(item => [item]), message).map(([item]) => item)
export const inverse = (matrix, message) => solveAll(matrix, matrix.map((_, i) => matrix.map((__, k) => Number(i === k))), message)
export const times = (a, b) => a.map(row => b[0].map((_, col) => row.reduce((total, item, k) => total + item * b[k][col], 0)))
export const dot = (a, b) => a.reduce((total, item, i) => total + item * b[i], 0)

export function randomFrom(seed) {
  let state = Math.round(seed) >>> 0
  return () => {
    state = (state + 0x6D2B79F5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}
