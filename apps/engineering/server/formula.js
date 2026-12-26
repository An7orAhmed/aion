import { round, value } from './numbers.js'

const MAX_CHARS = 1000
const MAX_DEPTH = 100
const DIGITS = 10
const STEPS = 4000
const SMALLEST = 1e-12
const MAX_ANSWERS = 20
const CONSTANTS = { pi: Math.PI, e: Math.E }
const FUNCTIONS = {
  sqrt: [1, Math.sqrt], abs: [1, Math.abs], exp: [1, Math.exp], ln: [1, Math.log], log10: [1, Math.log10], log2: [1, Math.log2],
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan], asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan],
  rad: [1, x => x * Math.PI / 180], deg: [1, x => x * 180 / Math.PI], floor: [1, Math.floor], ceil: [1, Math.ceil], round: [1, Math.round],
  mod: [2, (a, b) => a - b * Math.floor(a / b)], min: [Infinity, Math.min], max: [Infinity, Math.max]
}
const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:meg|[fpnuµmkKMGT])?(?![\w.]))|([a-zA-Z_]\w*)|([-+*/^(),]))/y

function tokensOf(text) {
  if (text.length > MAX_CHARS) throw new Error(`The formula is longer than ${MAX_CHARS} characters`)
  const tokens = []
  const rest = text.trimEnd()
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < rest.length) {
    const at = TOKEN.lastIndex
    const found = TOKEN.exec(rest)
    if (!found) throw new Error(`Cannot read "${rest.slice(at, at + 12).trim()}"`)
    tokens.push(found[1] !== undefined ? { number: value(found[1]) } : found[2] !== undefined ? { name: found[2] } : { sign: found[3] })
  }
  return tokens
}

export function compile(text) {
  const tokens = tokensOf(text)
  const names = new Set()
  let [at, depth] = [0, 0]
  const isSign = sign => tokens[at]?.sign === sign
  const need = sign => {
    if (!isSign(sign)) throw new Error(`"${sign}" is missing`)
    at++
  }
  const deeper = work => {
    if (++depth > MAX_DEPTH) throw new Error('Too many brackets')
    const out = work()
    depth--
    return out
  }
  const chain = (next, signs) => {
    let left = next()
    while (signs[tokens[at]?.sign]) {
      const [work, first] = [signs[tokens[at++].sign], left]
      const second = next()
      left = known => work(first(known), second(known))
    }
    return left
  }
  const sum = () => chain(product, { '+': (a, b) => a + b, '-': (a, b) => a - b })
  const product = () => chain(signed, { '*': (a, b) => a * b, '/': (a, b) => a / b })
  const signed = () => deeper(() => {
    if (isSign('+')) return at++, signed()
    if (!isSign('-')) return power()
    at++
    const inner = signed()
    return known => -inner(known)
  })
  const power = () => {
    const base = single()
    if (!isSign('^')) return base
    at++
    const top = signed()
    return known => base(known) ** top(known)
  }
  const single = () => {
    const token = tokens[at++]
    if (!token) throw new Error('The formula ends too early')
    if (token.number !== undefined) return () => token.number
    if (token.sign === '(') {
      const inner = sum()
      need(')')
      return inner
    }
    if (token.sign) throw new Error(`"${token.sign}" is in a wrong place`)
    if (!isSign('(')) {
      if (Object.hasOwn(CONSTANTS, token.name)) return () => CONSTANTS[token.name]
      names.add(token.name)
      return known => known[token.name]
    }
    if (!Object.hasOwn(FUNCTIONS, token.name)) throw new Error(`No function ${token.name}. There are: ${Object.keys(FUNCTIONS).join(' ')}`)
    const [count, work] = FUNCTIONS[token.name]
    at++
    const inputs = [sum()]
    while (isSign(',')) at++, inputs.push(sum())
    need(')')
    if (count !== Infinity && inputs.length !== count) throw new Error(`${token.name} takes ${count} value${count > 1 ? 's' : ''}`)
    return known => work(...inputs.map(input => input(known)))
  }
  const run = sum()
  if (at < tokens.length) throw new Error('A sign is missing between two values, write 2*pi')
  return { run, names }
}

export const knownOf = values => {
  const reserved = Object.keys(values).find(name => Object.hasOwn(CONSTANTS, name))
  if (reserved) throw new Error(`"${reserved}" is a fixed value, use another letter`)
  return Object.assign(Object.create(null), Object.fromEntries(Object.entries(values).map(([name, item]) => [name, value(item)])))
}

export function calc({ expression, values }) {
  const { run, names } = compile(expression)
  const known = knownOf(values)
  const missing = [...names].filter(name => !(name in known))
  if (missing.length) throw new Error(`Give a value for ${missing.join(', ')} in "values"`)
  const out = run(known)
  if (!Number.isFinite(out)) throw new Error('No real answer: a division by zero, a root of a negative number or too large')
  return { value: round(out, DIGITS) }
}

function samples(from, to) {
  const even = Array.from({ length: STEPS + 1 }, (_, i) => from + (to - from) * i / STEPS)
  const top = Math.log10(Math.max(Math.abs(from), Math.abs(to)))
  const low = Math.log10(SMALLEST)
  const small = Array.from({ length: STEPS }, (_, i) => 10 ** (low + (top - low) * i / STEPS))
  return [...new Set([...even, 0, ...small, ...small.map(x => -x)])].filter(x => x >= from && x <= to).sort((a, b) => a - b)
}

function halve(f, low, high) {
  let [a, b, fa] = [low, high, f(low)]
  for (let i = 0; i < 200; i++) {
    const middle = (a + b) / 2
    if (middle === a || middle === b) break
    const fm = f(middle)
    if (fm === 0) return middle
    if (Math.sign(fm) === Math.sign(fa)) [a, fa] = [middle, fm]
    else b = middle
  }
  return Math.abs(f(a)) < Math.abs(f(b)) ? a : b
}

function lowest(f, low, high) {
  let [a, b] = [low, high]
  for (let i = 0; i < 200; i++) {
    const [one, two] = [a + (b - a) / 3, b - (b - a) / 3]
    if (Math.abs(f(one)) < Math.abs(f(two))) b = two
    else a = one
  }
  return (a + b) / 2
}

export function solve({ equation, values, from, to }) {
  const sides = equation.split('=')
  if (sides.length !== 2) throw new Error('Write one = in the equation, like 2*x + 1 = 7')
  if (!(from < to)) throw new Error('"from" must be below "to"')
  const [left, right] = sides.map(compile)
  const known = knownOf(values)
  const unknown = [...new Set([...left.names, ...right.names])].filter(name => !(name in known))
  if (unknown.length !== 1) throw new Error(`There must be one unknown, found ${unknown.join(', ') || 'none'}. Give the others in "values"`)
  const [name] = unknown
  const at = x => Object.assign(Object.create(null), known, { [name]: x })
  const f = x => left.run(at(x)) - right.run(at(x))
  const sizeAt = x => Math.max(Math.abs(left.run(at(x))), Math.abs(right.run(at(x))))
  const points = samples(from, to).map(x => ({ x, y: f(x) })).filter(({ y }) => Number.isFinite(y))
  const found = []
  points.forEach(({ x, y }, i) => {
    if (y === 0) return found.push(x)
    const [before, after] = [points[i - 1], points[i + 1]]
    if (!after) return
    if (y * after.y < 0) {
      const root = halve(f, x, after.x)
      if (Math.abs(f(root)) <= Math.min(Math.abs(y), Math.abs(after.y))) found.push(root)
    } else if (before && before.y * y > 0 && y * after.y > 0 && Math.abs(y) < Math.abs(before.y) && Math.abs(y) <= Math.abs(after.y)) {
      const root = lowest(f, before.x, after.x)
      if (Math.abs(f(root)) <= 1e-12 * Math.max(Math.abs(before.y), Math.abs(after.y)) && Math.abs(f(root)) <= 1e-12 * Math.max(1, sizeAt(root))) found.push(root)
    }
  })
  const answers = []
  for (const root of found) {
    const near = answers.at(-1)
    if (near === undefined || Math.abs(root - near) > 1e-6 * Math.max(Math.abs(root), Math.abs(near))) answers.push(root)
  }
  return {
    unknown: name,
    answers: answers.slice(0, MAX_ANSWERS).map(root => round(root, DIGITS)),
    ...(answers.length > MAX_ANSWERS ? { more: answers.length - MAX_ANSWERS } : {}),
    note: answers.length ? `Searched from ${from} to ${to}` : `No answer found from ${from} to ${to}. Try closer limits`
  }
}
