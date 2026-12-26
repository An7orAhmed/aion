const MARKER = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> |#{1,6} )?/
const LINE_KINDS = {
  list: { own: /^\s*[-*+] (?!\[[ xX]\] )/, make: () => '- ' },
  ordered: { own: /^\s*\d+[.)] /, make: i => `${i + 1}. ` },
  task: { own: /^\s*[-*+] \[[ xX]\] /, make: () => '- [ ] ' },
  quote: { own: /^\s*> /, make: () => '> ' }
}
const LIST_LINE = /^(\s*)([-*+]|\d+[.)]|>)( \[[ xX]\])?\s+/
const TASK_LINE = /^((?:\s*>)*\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s)/
const FENCE = /^(?:\s*>)*\s*(?:(?:[-*+]|\d+[.)])\s+)?(```|~~~)/
const TABLE = '| Name | Value |\n| --- | --- |\n|  |  |\n'

const lineStart = (value, at) => at ? value.lastIndexOf('\n', at - 1) + 1 : 0
const lineEnd = (value, at) => {
  const end = value.indexOf('\n', at)
  return end === -1 ? value.length : end
}

function selectedLines({ value, start, end }) {
  const from = lineStart(value, start)
  const to = lineEnd(value, end > start && value[end - 1] === '\n' ? end - 1 : end)
  return { from, to, lines: value.slice(from, to).split('\n') }
}

function replaceLines(state, change) {
  const { from, to, lines } = selectedLines(state)
  const text = lines.map(change).join('\n')
  const caret = Math.max(from, state.start + text.length - (to - from))
  return { from, to, text, select: state.start === state.end ? [caret, caret] : [from, from + text.length] }
}

export function toggleMark({ value, start, end }, mark) {
  const size = mark.length
  const picked = value.slice(start, end)
  if (start >= size && value.slice(start - size, start) === mark && value.slice(end, end + size) === mark) {
    return { from: start - size, to: end + size, text: picked, select: [start - size, end - size] }
  }
  if (picked.length > size * 2 && picked.startsWith(mark) && picked.endsWith(mark)) {
    return { from: start, to: end, text: picked.slice(size, -size), select: [start, end - size * 2] }
  }
  return { from: start, to: end, text: mark + picked + mark, select: [start + size, end + size] }
}

export function toggleLines(state, kind) {
  const { own, make } = LINE_KINDS[kind]
  const { lines } = selectedLines(state)
  const isOn = lines.some(line => line.trim()) && lines.every(line => !line.trim() || own.test(line))
  let count = 0
  return replaceLines(state, line => {
    if (!line.trim() && lines.length > 1) return line
    return line.replace(MARKER, (_, indent) => indent + (isOn ? '' : make(count++)))
  })
}

export function cycleHeading(state) {
  const { lines } = selectedLines(state)
  const level = (lines[0].match(/^(#{1,6}) /)?.[1].length || 0) + 1
  return replaceLines(state, line => line.replace(/^(#{1,6} )?/, level > 3 ? '' : `${'#'.repeat(level)} `))
}

export function insertCode(state) {
  const { value, start, end } = state
  const picked = value.slice(start, end)
  if (!picked.includes('\n')) return toggleMark(state, '`')
  return { from: start, to: end, text: `\`\`\`\n${picked.replace(/\n$/, '')}\n\`\`\`\n`, select: [start + 3, start + 3] }
}

export function insertLink({ value, start, end }) {
  const picked = value.slice(start, end)
  if (/^https?:\/\/\S+$/.test(picked)) return { from: start, to: end, text: `[](${picked})`, select: [start + 1, start + 1] }
  const urlAt = start + picked.length + 3
  return { from: start, to: end, text: `[${picked}](https://)`, select: picked ? [urlAt, urlAt + 8] : [start + 1, start + 1] }
}

export function insertTable({ value, end }) {
  const at = lineEnd(value, end)
  const before = !value.slice(0, at).trim() ? '' : value.slice(lineStart(value, at), at) ? '\n\n' : '\n'
  const cell = at + before.length + 2
  return { from: at, to: at, text: before + TABLE, select: [cell, cell + 4] }
}

export function continueList({ value, start, end }) {
  if (start !== end) return null
  const from = lineStart(value, start)
  const [marker, indent, bullet, task] = value.slice(from, start).match(LIST_LINE) || []
  if (!marker) return null
  if (start - from === marker.length && lineEnd(value, start) === start) return { from, to: start, text: '', select: [from, from] }
  const next = /^\d/.test(bullet) ? `${parseInt(bullet, 10) + 1}${bullet.at(-1)}` : bullet
  const text = `\n${indent}${next}${task ? ' [ ]' : ''} `
  return { from: start, to: start, text, select: [start + text.length, start + text.length] }
}

export function indentList(state, outdent) {
  const { lines } = selectedLines(state)
  if (!outdent && lines.length === 1 && !LIST_LINE.test(lines[0])) return null
  return replaceLines(state, line => outdent ? line.replace(/^(\t| {1,2})/, '') : line && `  ${line}`)
}

export function toggleTask(value, index) {
  let seen = 0
  let fence = ''
  let at = 0
  for (const line of value.split('\n')) {
    const mark = line.match(FENCE)?.[1]
    if (mark && (!fence || fence === mark)) fence = fence ? '' : mark
    const task = !fence && line.match(TASK_LINE)
    if (task && seen++ === index) {
      const from = at + task[1].length
      return { from, to: from + 1, text: task[2] === ' ' ? 'x' : ' ', select: [from + 1, from + 1] }
    }
    at += line.length + 1
  }
  return null
}
