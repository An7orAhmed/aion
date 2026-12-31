import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { atomicWrite, backup, exists, expand, isSecret, tilde } from '../../../core/files.js'
import { tempDir } from '../../../core/output.js'
import { withPage } from '../../../core/browser.js'
import { which } from '../../../core/platform.js'
import { makeSheet, readSheets, readSlides, readWord } from './office.js'
import { showDocument } from './show.js'
import { markdownHtml, pageHtml } from './page.js'

const run = promisify(execFile)
const MAX_BYTES = 200 * 1024 * 1024
const MAX_SCANNED = 20
const MIN_TEXT = 40
const SCREEN = { width: 1000, height: 1400 }
const MAX_PAGES = 200
const IMAGE = /\.(png|jpe?g|tiff?|bmp|webp|gif)$/i
const HINTS = { pdfinfo: 'brew install poppler', pdfunite: 'brew install poppler', pdfseparate: 'brew install poppler', pdftotext: 'brew install poppler', pdftoppm: 'brew install poppler', tesseract: 'brew install tesseract' }

async function program(name) {
  const found = await which(name)
  if (!found) throw new Error(`${name} is missing. Ask the user to install it: ${HINTS[name]}`)
  return found
}

async function inTemp(work) {
  const dir = await tempDir('documents')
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

export const pdfOf = html => inTemp(async dir => {
  const target = path.join(dir, 'page.pdf')
  await withPage(SCREEN, async page => {
    await page.write(html)
    await page.settle()
    await page.pdf(target)
  })
  return fsp.readFile(target)
})

async function write({ markdown, out, title }) {
  return savePage(pageHtml(title, markdownHtml(markdown)), out)
}

export async function savePage(html, out) {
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

const isNewPdf = out => {
  if (!/\.pdf$/i.test(out)) throw new Error('"out" must end in .pdf')
  if (exists(out)) throw new Error('"out" is there already, give another name')
}

async function pdfFile(name) {
  const file = expand(String(name))
  if (!path.isAbsolute(file) || isSecret(file)) throw new Error(`${name}: give the full path, or start with ~`)
  if (!/\.pdf$/i.test(file) || !(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error(`${name} is not a PDF file`)
  return file
}

async function pageCount(file) {
  const { stdout } = await run(await program('pdfinfo'), [file]).catch(error => {
    throw new Error(`${tilde(file)} could not be read: ${(error.stderr || error.message).trim().split('\n')[0]}`)
  })
  return Number(stdout.match(/^Pages:\s+(\d+)/m)?.[1]) || 0
}

async function unite(files, out) {
  await inTemp(async dir => {
    const ready = path.join(dir, 'ready.pdf')
    await run(await program('pdfunite'), [...files, ready])
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.copyFile(ready, out, fsp.constants.COPYFILE_EXCL)
  })
  return { file: tilde(out), pages: await pageCount(out) }
}

async function join({ files, out }) {
  isNewPdf(out)
  if (files.length < 2 || files.length > MAX_PAGES) throw new Error(`"files" is 2 to ${MAX_PAGES} PDF files`)
  return unite(await Promise.all(files.map(pdfFile)), out)
}

async function pages({ file, pages: wanted, out }) {
  isNewPdf(out)
  const source = await pdfFile(file)
  const count = await pageCount(source)
  const list = String(wanted).split(',').flatMap(part => {
    const [, first, last = first] = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part) || (() => { throw new Error('"pages" is like 1-3,7') })()
    const [from, to] = [Number(first), Number(last)]
    if (from < 1 || to < from || to > count) throw new Error(`${part.trim()} does not fit, the file has ${count} pages`)
    return Array.from({ length: to - from + 1 }, (_, i) => from + i)
  })
  if (list.length > MAX_PAGES) throw new Error(`Up to ${MAX_PAGES} pages at once`)
  return inTemp(async dir => {
    const bin = await program('pdfseparate')
    for (const page of new Set(list)) await run(bin, ['-f', String(page), '-l', String(page), source, path.join(dir, 'p%d.pdf')])
    return unite(list.map(page => path.join(dir, `p${page}.pdf`)), out)
  })
}

export const tools = { read, find, write, sheet, join, pages }
export const views = { show: showDocument }
