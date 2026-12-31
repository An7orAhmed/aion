import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { IS_MAC } from '../../../core/platform.js'
import { readSheets, readSlides, readWord } from './office.js'

const run = promisify(execFile)
const MAX_BYTES = 50 * 1024 * 1024
const MAX_ROWS = 1000
const MAX_COLUMNS = 60
const MAX_CHARS = 500000
const SPREADSHEET = new Set(['.xlsx', '.xlsm'])

export function readCells(text, mark) {
  const rows = [[]]
  let cell = ''
  let isQuoted = false
  const endCell = () => {
    rows.at(-1).push(cell)
    cell = ''
  }
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (isQuoted) {
      if (char !== '"') cell += char
      else if (text[i + 1] === '"') cell += text[++i]
      else isQuoted = false
    } else if (char === '"' && !cell) isQuoted = true
    else if (char === mark) endCell()
    else if (char === '\n') {
      endCell()
      rows.push([])
    } else if (char !== '\r') cell += char
  }
  if (cell || rows.at(-1).length) endCell()
  return rows.filter(row => row.length > 1 || row[0])
}

const markOf = (type, text) => {
  if (type === '.tsv') return '\t'
  const [head] = text.split('\n', 1)
  return [',', ';', '\t'].reduce((best, mark) => head.split(mark).length > head.split(best).length ? mark : best)
}

const trimSheet = ({ name, rows }) => ({ name, total: rows.length, rows: rows.slice(0, MAX_ROWS).map(row => row.slice(0, MAX_COLUMNS)) })
const textView = text => ({ text: text.slice(0, MAX_CHARS), isCut: text.length > MAX_CHARS })

async function oldText(file) {
  if (!IS_MAC) throw new Error('This format has no preview on this computer')
  const { stdout } = await run('/usr/bin/textutil', ['-convert', 'txt', '-stdout', '-encoding', 'UTF-8', file], { maxBuffer: MAX_BYTES, timeout: 30000 })
  return stdout
}

export async function showDocument({ file }) {
  const { size } = await fsp.stat(file)
  if (size > MAX_BYTES) throw new Error('Too large for a preview')
  const type = path.extname(file).toLowerCase()
  if (['.doc', '.rtf', '.odt'].includes(type)) return textView(await oldText(file))
  const bytes = await fsp.readFile(file)
  if (type === '.docx') return { ...textView(readWord(bytes)), isMarkdown: true }
  if (type === '.pptx') return { slides: readSlides(bytes).split('\f').map(slide => slide.split('\n').slice(1)) }
  if (SPREADSHEET.has(type)) return { sheets: readSheets(bytes).map(trimSheet) }
  const text = bytes.toString('utf8').replace(/^\ufeff/, '')
  return { sheets: [trimSheet({ name: '', rows: readCells(text, markOf(type, text)) })] }
}
