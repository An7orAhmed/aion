import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { atomicWrite, backup, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'
import { makeSheet, readSheets, readSlides, readWord } from './office.js'
import { markdownHtml, pageHtml } from './page.js'

const run = promisify(execFile)
const MAX_BYTES = 200 * 1024 * 1024
const MAX_SCANNED = 20
const MIN_TEXT = 40
const IMAGE = /\.(png|jpe?g|tiff?|bmp|webp|gif)$/i
const BROWSERS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
const HINTS = { pdftotext: 'brew install poppler', pdftoppm: 'brew install poppler', tesseract: 'brew install tesseract' }

async function program(name) {
  const found = await which(name)
  if (!found) throw new Error(`${name} is missing. Ask the user to install it: ${HINTS[name]}`)
  return found
}

async function inTemp(work) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'documents-'))
  try {
    return await work(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

async function scan(image, language) {
  if (!/^[a-z_+]{3,40}$/i.test(language)) throw new Error('"language" looks like eng or eng+ben')
  const { stdout } = await run(await program('tesseract'), [image, 'stdout', '-l', language], { maxBuffer: MAX_BYTES })
  return stdout.trim()
}

async function readPdf(file, language) {
  const { stdout } = await run(await program('pdftotext'), ['-layout', '-enc', 'UTF-8', file, '-'], { maxBuffer: MAX_BYTES })
  const pages = stdout.replace(/\f$/, '').split('\f')
  if (stdout.replace(/\s/g, '').length >= MIN_TEXT) return { text: pages.join('\f') }
  return inTemp(async dir => {
    await run(await program('pdftoppm'), ['-r', '200', '-l', String(MAX_SCANNED), '-png', file, path.join(dir, 'page')])
    const images = (await fsp.readdir(dir)).sort()
    const texts = []
    for (const image of images) texts.push(await scan(path.join(dir, image), language))
    return { text: texts.join('\f'), scanned: true, ...(pages.length > MAX_SCANNED ? { note: `Only the first ${MAX_SCANNED} of ${pages.length} pages were scanned` } : {}) }
  })
}

const tableText = ({ name, rows }) => `Sheet ${name}\n${rows.map(row => row.join('\t')).join('\n')}`

async function readAny(file, language) {
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error(`No file ${tilde(file)}`)
  if (stat.size > MAX_BYTES) throw new Error('The file is above 200 MB')
  const type = path.extname(file).toLowerCase()
  if (type === '.pdf') return readPdf(file, language)
  if (IMAGE.test(file)) return { text: await scan(file, language), scanned: true }
  const bytes = await fsp.readFile(file)
  if (type === '.docx') return { text: readWord(bytes) }
  if (type === '.pptx') return { text: readSlides(bytes) }
  if (type === '.xlsx' || type === '.xlsm') return { text: readSheets(bytes).map(tableText).join('\f') }
  if (bytes.subarray(0, 8000).includes(0)) throw new Error(`Cannot read ${type || 'this'} files. Use PDF, DOCX, XLSX, PPTX, an image or text`)
  return { text: bytes.toString('utf8') }
}

async function read({ file, from, size, language }) {
  const { text, ...facts } = await readAny(file, language)
  const start = Math.max(0, from)
  const end = Math.min(text.length, start + Math.max(1, size))
  return { ...facts, pages: text.split('\f').length, characters: text.length, ...(end < text.length ? { next: `from=${end}` } : {}), text: text.slice(start, end).replaceAll('\f', '\n\n--- next page ---\n\n') }
}

async function find({ file, words, language }) {
  const { text } = await readAny(file, language)
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean)
  const hits = text.split('\f').flatMap((page, i) => page.split('\n').flatMap((line, row, lines) => wanted.every(word => line.toLowerCase().includes(word)) ? [{ page: i + 1, line: row + 1, text: lines.slice(row, row + 3).map(item => item.trim().replace(/\s{2,}/g, '  ')).join(' / ') }] : []))
  return hits.length > 40 ? [...hits.slice(0, 40), { text: `${hits.length - 40} more, use more words` }] : hits
}

async function save(out, content) {
  const old = await backup(out)
  await atomicWrite(out, content)
  return { file: tilde(out), bytes: Buffer.byteLength(content), ...(old ? { backup: tilde(old) } : {}) }
}

async function browser() {
  for (const file of BROWSERS) if (await fsp.access(file).then(() => true, () => false)) return file
  const found = await which('google-chrome') || await which('chromium') || await which('msedge')
  if (!found) throw new Error('PDF needs Chrome, Edge or Chromium. Write an .html file instead')
  return found
}

export async function pdfOf(html) {
  const bin = await browser()
  return inTemp(async dir => {
    const [source, target] = [path.join(dir, 'page.html'), path.join(dir, 'page.pdf')]
    await fsp.writeFile(source, html)
    await run(bin, ['--headless=new', '--use-mock-keychain', '--disable-gpu', '--no-first-run', '--disable-extensions', `--user-data-dir=${path.join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${target}`, pathToFileURL(source).href], { timeout: 45000 }).catch(async error => {
      if (!await fsp.stat(target).catch(() => null)) throw new Error(`The browser made no PDF: ${error.message.split('\n')[0]}`)
    })
    return fsp.readFile(target)
  })
}

async function write({ markdown, out, title }) {
  const html = pageHtml(title, markdownHtml(markdown))
  if (/\.html?$/i.test(out)) return save(out, html)
  if (/\.pdf$/i.test(out)) return save(out, await pdfOf(html))
  throw new Error('"out" must end in .pdf or .html')
}

async function sheet({ rows, out, name }) {
  if (!/\.xlsx$/i.test(out)) throw new Error('"out" must end in .xlsx')
  const isRecords = rows.length && rows.every(row => row && typeof row === 'object' && !Array.isArray(row))
  const keys = isRecords ? [...new Set(rows.flatMap(Object.keys))] : []
  const table = isRecords ? [keys, ...rows.map(row => keys.map(key => row[key]))] : rows
  if (!table.length || !table.every(Array.isArray)) throw new Error('"rows" must be a list of lists, or a list of objects')
  return { ...await save(out, makeSheet(table, name)), rows: table.length - 1 }
}

export const tools = { read, find, write, sheet }
