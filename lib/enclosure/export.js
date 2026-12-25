import path from 'node:path'
import { buildFile } from './files.js'
import { forPrint, plate, toStl } from '../../public/enclosure/mesh.js'
import { toThreeMf } from '../../public/enclosure/threemf.js'

export const FORMATS = ['3mf', 'stl']

export async function exportFiles(file, doc, formats) {
  const name = path.basename(file, '.ahcase')
  const { built } = await buildFile(file, doc)
  try {
    const failed = built.issues.find(issue => issue.level === 'error')
    if (failed) throw Object.assign(new Error(`Fix first: ${failed.id ? `${failed.id} ` : ''}${failed.text}`), { status: 400 })
    const prints = built.parts.filter(part => !part.off).map(forPrint)
    if (!prints.length) throw Object.assign(new Error('Nothing to print yet'), { status: 400 })
    const files = {}
    if (formats.includes('3mf')) files[`${name}.3mf`] = Buffer.from(await toThreeMf(plate(prints, doc.print.bed), name))
    if (formats.includes('stl')) for (const print of prints) files[`${name}-${print.id}.stl`] = Buffer.from(toStl(print))
    return files
  } finally {
    built.free()
  }
}
