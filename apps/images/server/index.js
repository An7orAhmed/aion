import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { atomicWrite, backup, tilde } from '../../../core/files.js'
import { tempDir } from '../../../core/output.js'
import { IS_MAC, which } from '../../../core/platform.js'
import { generateImage } from './generate.js'

const run = promisify(execFile)
const FORMATS = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', heic: 'heic', tiff: 'tiff', tif: 'tiff', gif: 'gif' }
const MAX_SIDE = 20000
const typeOf = file => path.extname(file).slice(1).toLowerCase()

async function sips(...args) {
  if (!IS_MAC) throw new Error('Image tools work on macOS only for now')
  const { stdout } = await run('/usr/bin/sips', args).catch(error => {
    throw new Error(`The image could not be read or written: ${(error.stderr || error.message).trim().split('\n')[0]}`)
  })
  return stdout
}

async function info({ file }) {
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error(`No file ${tilde(file)}`)
  const text = await sips('-g', 'pixelWidth', '-g', 'pixelHeight', '-g', 'format', '-g', 'hasAlpha', '-g', 'dpiWidth', file)
  const facts = Object.fromEntries([...text.matchAll(/^\s+(\w+): (.+)$/gm)].map(([, key, value]) => [key, value]))
  const [width, height] = [Number(facts.pixelWidth), Number(facts.pixelHeight)]
  if (!(width > 0)) throw new Error('This is not an image')
  return { file: tilde(file), width, height, format: facts.format, dpi: Math.round(Number(facts.dpiWidth)), transparent: facts.hasAlpha === 'yes', kB: Math.round(stat.size / 102.4) / 10 }
}

async function change({ file, out, width, height, fit, rotate, quality }) {
  const format = FORMATS[typeOf(out)]
  if (!format) throw new Error(`"out" must end in ${Object.keys(FORMATS).join(', ')}`)
  if (path.resolve(file) === path.resolve(out)) throw new Error('"out" must be another file, the original stays as it is')
  for (const side of [width, height]) if (side !== undefined && !(Number.isInteger(side) && side > 0 && side <= MAX_SIDE)) throw new Error(`Sizes are whole pixels, 1 to ${MAX_SIDE}`)
  if (![0, 90, 180, 270].includes(rotate)) throw new Error('"rotate" is 0, 90, 180 or 270')
  if (!(quality >= 1 && quality <= 100)) throw new Error('"quality" is 1 to 100')
  const before = await info({ file })
  const [wide, high] = rotate % 180 ? [before.height, before.width] : [before.width, before.height]
  const dir = await tempDir('images')
  try {
    const work = path.join(dir, 'work.png')
    await sips('-s', 'format', 'png', ...(rotate ? ['-r', String(rotate)] : []), file, '--out', work)
    if (width || height) {
      const [byWidth, byHeight] = [width ? width / wide : null, height ? height / high : null]
      const scales = [byWidth, byHeight].filter(Boolean)
      const scale = fit === 'fill' ? Math.max(...scales) : Math.min(...scales)
      const [newWidth, newHeight] = fit === 'stretch' ? [width || wide, height || high] : [wide, high].map(side => Math.max(1, Math.round(side * scale)))
      await sips('-z', String(newHeight), String(newWidth), work)
      if (fit === 'fill' && width && height) await sips('-c', String(height), String(width), work)
    }
    const ready = path.join(dir, `ready.${format}`)
    await sips('-s', 'format', format, ...(format === 'jpeg' || format === 'heic' ? ['-s', 'formatOptions', String(quality)] : []), work, '--out', ready)
    const saved = await backup(out)
    await atomicWrite(out, await fsp.readFile(ready))
    return { ...await info({ file: out }), was: `${before.width} × ${before.height}, ${before.kB} kB`, ...(saved ? { backup: tilde(saved) } : {}) }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

async function qr({ text, out, size }) {
  const type = typeOf(out)
  if (!['png', 'svg'].includes(type)) throw new Error('"out" must end in .png or .svg')
  if (!Number.isInteger(size) || size < 1 || size > 50) throw new Error('"size" is 1 to 50')
  const bin = await which('qrencode')
  if (!bin) throw new Error('qrencode is missing. Ask the user to install it: brew install qrencode')
  const { stdout } = await run(bin, ['-o', '-', '-t', type.toUpperCase(), '-s', String(size), '-l', 'M', '-m', '4', '--', text], { encoding: 'buffer', maxBuffer: 20 * 1024 * 1024 }).catch(() => {
    throw new Error('The text is too long for a QR code')
  })
  const saved = await backup(out)
  await atomicWrite(out, stdout)
  return { file: tilde(out), text, ...(saved ? { backup: tilde(saved) } : {}) }
}

const generate = input => generateImage(input, { info, sips })

export const tools = { info, change, qr, generate }
