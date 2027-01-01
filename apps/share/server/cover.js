import fs from 'node:fs'
import { isTall } from '../../../core/videoshape.js'

const TYPES = ['.jpg', '.png', '.jpeg']

export async function coverOf(video) {
  const name = video.replace(/\.[^.]+$/, '')
  const order = await isTall(video) ? [`${name}-9x16`, name] : [name]
  return order.flatMap(base => TYPES.map(type => base + type)).find(file => fs.existsSync(file)) || null
}
