import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { atomicWrite } from '../files.js'
import { PCB_DEFAULTS, PCB_PRESETS, SCH_DEFAULTS, boardArt, layoutBoard, layoutSheets, printForms, printLayers } from '../../public/circuit/print.js'
import { boardFrame } from '../../public/circuit/board3d.js'
import { renderPdf } from '../../public/circuit/pdf.js'

const run = promisify(execFile)
const PNG_WIDTH = 2400

async function pdfOf(source, layout, options, name) {
  const blob = await renderPdf(printForms(source, options, name), layout, name)
  return Buffer.from(await blob.arrayBuffer())
}

async function toPng(pdf) {
  if (process.platform !== 'darwin') throw new Error('PNG works on macOS only, use a .pdf name')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'design-render-'))
  try {
    const file = path.join(dir, 'page.pdf')
    await fsp.writeFile(file, pdf)
    await run('qlmanage', ['-t', '-s', String(PNG_WIDTH), '-o', dir, file], { timeout: 30000 })
    return await fsp.readFile(`${file}.png`)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

function pagesOf(design, name, { sheet, layers }) {
  if (design.kind === 'sch') {
    const ids = sheet ? [sheet.id] : design.sheets.map(item => item.id)
    const options = { ...SCH_DEFAULTS, sheets: ids }
    return { source: design, options, layouts: ids.map(id => layoutSheets(design.sheets, { ...options, sheets: [id] }, name)), whole: layoutSheets(design.sheets, options, name) }
  }
  const known = printLayers(design).map(([id]) => id)
  const bad = layers?.find(layer => !known.includes(layer))
  if (bad) throw new Error(`No layer ${bad}, there are: ${known.join(' ')}`)
  const options = { ...PCB_DEFAULTS, ...PCB_PRESETS.review, ...(layers && { overlay: false }), layers: layers || PCB_PRESETS.review.layers.filter(layer => known.includes(layer)) }
  const source = boardArt(design)
  const layout = layoutBoard(boardFrame(design.outline), options, name)
  return { source, options, layouts: [layout], whole: layout }
}

export async function renderDesign(design, out, picks = {}) {
  const name = path.basename(out).replace(/\.\w+$/, '')
  const { source, options, layouts, whole } = pagesOf(design, name, picks)
  if (/\.pdf$/i.test(out)) {
    await atomicWrite(out, await pdfOf(source, whole, options, name))
    return [out]
  }
  const files = layouts.map((_, index) => layouts.length > 1 ? out.replace(/\.png$/i, `-${index + 1}.png`) : out)
  await Promise.all(layouts.map(async (layout, index) => atomicWrite(files[index], await toPng(await pdfOf(source, layout, options, name)))))
  return files
}
