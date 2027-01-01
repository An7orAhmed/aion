export function createSampler(limit, random = Math.random) {
  let stride = 0
  let kept = []
  let before = null
  const thin = list => {
    if (list.length <= limit) return list
    const size = list.length / limit
    return Array.from({ length: limit }, (_, index) => {
      const group = list.slice(Math.floor(index * size), Math.floor((index + 1) * size))
      const weight = group.reduce((sum, item) => sum + item.weight, 0)
      let left = random() * weight
      const picked = group.find(item => (left -= item.weight) <= 0) || group.at(-1)
      return { row: picked.row, weight }
    })
  }
  return {
    reset(size) {
      stride = size
      kept = []
      before = null
    },
    add(rows) {
      for (let at = 0; at + stride <= rows.length; at += stride) {
        const time = rows[at]
        if (before !== null && time > before) kept.push({ row: rows.subarray(at, at + stride), weight: time - before })
        before = time
      }
      if (kept.length > limit * 8) kept = thin(kept)
    },
    take() {
      const list = thin(kept)
      kept = []
      const rows = new Float64Array(list.length * stride)
      list.forEach(({ row }, index) => rows.set(row, index * stride))
      return { rows, weights: Float64Array.from(list, ({ weight }) => weight), stride }
    }
  }
}
