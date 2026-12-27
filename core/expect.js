const LIMIT = /^([<>]=?)\s*(-?\d+(?:\.\d+)?)$/

export const dig = (value, place) => place.split('.').reduce((at, key) => at?.[key], value)

export function fits(value, wanted) {
  const limit = LIMIT.exec(String(wanted))
  if (!limit) return String(value) === String(wanted)
  const [number, edge] = [typeof value === 'number' ? value : parseFloat(value), Number(limit[2])]
  return { '>': number > edge, '<': number < edge, '>=': number >= edge, '<=': number <= edge }[limit[1]]
}
