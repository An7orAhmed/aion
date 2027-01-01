import { parseValue } from './value.js'

const UNARY = new Set(['exp', 'ln', 'log', 'sqrt', 'abs', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'floor', 'ceil', 'limexp'])
const BINARY = new Set(['pow', 'min', 'max', 'atan2', 'hypot'])
const CONSTANTS = { pi: String(Math.PI), time: '$abstime', t: '$abstime' }
const SYMBOLS = ['**', '<=', '>=', '==', '!=', '&&', '||', '+', '-', '*', '/', '^', '(', ')', ',', '?', ':', '<', '>', '!']
const LEVELS = [['||'], ['&&'], ['<', '<=', '>', '>=', '==', '!='], ['+', '-'], ['*', '/']]
const PORTS = ['p', 'n', 'a', 'b']
const MAX_LENGTH = 300
const MAX_DEPTH = 40
const USUAL = 'V(a,b)'

function tokensOf(text) {
  const tokens = []
  let rest = text.trim()
  while (rest) {
    const number = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?[a-zµ]*/i.exec(rest)?.[0]
    const name = /^[a-z_][a-z0-9_]*/i.exec(rest)?.[0]
    const symbol = SYMBOLS.find(item => rest.startsWith(item))
    if (number) {
      const value = parseValue(number)
      if (value === null) throw new Error(`cannot read ${number}`)
      tokens.push({ kind: 'number', text: String(value) })
    } else if (name) tokens.push({ kind: 'name', text: name.toLowerCase() })
    else if (symbol) tokens.push({ kind: 'symbol', text: symbol === '**' ? '^' : symbol })
    else throw new Error(`cannot read ${rest[0]}`)
    rest = rest.slice((number || name || symbol).length).trimStart()
  }
  return tokens
}

function translate(text) {
  const tokens = tokensOf(text)
  let at = 0
  let depth = 0
  const isNext = wanted => tokens[at]?.kind === 'symbol' && tokens[at].text === wanted
  const eat = wanted => isNext(wanted) && Boolean(++at)
  const need = wanted => {
    if (!eat(wanted)) throw new Error(`${wanted} is missing`)
  }
  const ternary = () => {
    if (++depth > MAX_DEPTH) throw new Error('too deep')
    const condition = binary(0)
    let code = condition
    if (eat('?')) {
      const yes = ternary()
      need(':')
      code = `(${condition} ? ${yes} : ${ternary()})`
    }
    depth--
    return code
  }
  const binary = level => {
    if (level === LEVELS.length) return unary()
    let code = binary(level + 1)
    while (tokens[at]?.kind === 'symbol' && LEVELS[level].includes(tokens[at].text)) code = `(${code} ${tokens[at++].text} ${binary(level + 1)})`
    return code
  }
  const unary = () => {
    for (const sign of ['-', '+', '!']) if (eat(sign)) return `(${sign}${unary()})`
    const base = primary()
    return eat('^') ? `pow(${base}, ${unary()})` : base
  }
  const listOf = read => {
    need('(')
    const list = [read()]
    while (eat(',')) list.push(read())
    need(')')
    return list
  }
  const port = () => {
    const token = tokens[at++]
    if (token?.kind !== 'name' || !PORTS.includes(token.text)) throw new Error(`no pin ${token?.text ?? ''}`.trim())
    return token.text
  }
  const primary = () => {
    if (eat('(')) {
      const inner = ternary()
      need(')')
      return inner
    }
    const token = tokens[at++]
    if (!token) throw new Error('it is not finished')
    if (token.kind === 'number') return token.text
    if (token.kind === 'name') {
      if (token.text === 'v' && isNext('(')) {
        const ports = listOf(port)
        if (ports.length > 2) throw new Error('V takes 1 or 2 pins')
        return `V(${ports.join(', ')})`
      }
      if (UNARY.has(token.text) || BINARY.has(token.text)) {
        const list = listOf(ternary)
        const count = UNARY.has(token.text) ? 1 : 2
        if (list.length !== count) throw new Error(`${token.text} takes ${count}`)
        return `${token.text}(${list.join(', ')})`
      }
      if (Object.hasOwn(CONSTANTS, token.text)) return CONSTANTS[token.text]
    }
    throw new Error(`cannot use ${token.text}`)
  }
  const code = ternary()
  if (tokens[at]) throw new Error(`cannot use ${tokens[at].text}`)
  return code
}

export function readFormula(value) {
  const text = String(value || USUAL).trim()
  if (text.length > MAX_LENGTH) return { error: 'the formula is too long' }
  const [, kind, body] = /^(?:([vi])\s*=(?!=))?(.*)$/is.exec(text)
  try {
    return { code: translate(body), isCurrent: kind?.toLowerCase() === 'i' }
  } catch (error) {
    return { error: `"${text.slice(0, 60)}": ${error.message}, write it like V(a)*2 or I=V(a,b)/1k` }
  }
}

export const formulaModel = (name, { code, isCurrent }) => `\`include "disciplines.vams"
module ${name}(p, n, a, b);
  inout p, n, a, b;
  electrical p, n, a, b;
  analog begin
    ${isCurrent ? 'I(n, p)' : 'V(p, n)'} <+ ${code} * $simparam("sourceScaleFactor", 1);
  end
endmodule`
