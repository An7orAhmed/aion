import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { httpError, tilde } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { IS_MAC } from '../../../core/platform.js'

const run = promisify(execFile)
const EDGE = 8

async function widthOf(file) {
  const { stdout } = await run('sips', ['-g', 'pixelWidth', file])
  return Number(stdout.match(/pixelWidth: (\d+)/)[1])
}

export async function takePicture({ driver, screen }, { of, sharp }) {
  const item = of ? await screen.inTurn(async () => {
    const { id } = await screen.find(of)
    await screen.reveal(id)
    return screen.pick(await screen.read(), id)
  }) : null
  const scale = sharp || item ? 2 : 1
  const { data, type } = await driver.picture({ scale })
  const dir = path.join(placeOf('temp'), 'emulator')
  await fsp.mkdir(dir, { recursive: true })
  const file = path.join(dir, `${driver.id}-${Date.now()}.${type.split('/')[1].replace('jpeg', 'jpg')}`)
  await fsp.writeFile(file, data)
  const { width, height } = driver.size
  if (!IS_MAC) {
    if (item) throw httpError(424, 'A picture of one part needs a Mac')
    return { file: tilde(file), ...driver.size }
  }
  if (!item) {
    await run('sips', ['-z', String(height * scale), String(width * scale), file])
    return { file: tilde(file), width: width * scale, height: height * scale }
  }
  const ratio = await widthOf(file) / width
  const [x, y, w, h] = item.box
  const [left, top] = [Math.max(0, x - EDGE), Math.max(0, y - EDGE)]
  const [right, bottom] = [Math.min(width, x + w + EDGE), Math.min(height, y + h + EDGE)]
  if (right <= left || bottom <= top) throw httpError(409, 'This part is not on the screen')
  const pixels = value => String(Math.round(value * ratio))
  await run('sips', ['--cropToHeightWidth', pixels(bottom - top), pixels(right - left), '--cropOffset', pixels(top), pixels(left), file])
  return { file: tilde(file), width: Number(pixels(right - left)), height: Number(pixels(bottom - top)) }
}
