import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { withPage } from '../../../core/browser.js'
import { atomicWrite, httpError } from '../../../core/files.js'
import { icon } from '../../shell/ui/icons.js'

const SIZE = { width: 1280, height: 720 }
const LOOK = 1
const AI_SECONDS = 180
const SHOT_SECONDS = 100
const ID = /^([\da-f]{12}|photo)$/
const ICONS = [[/pcb|kicad|proteus|circuit|electronic/i, 'microchip'], [/firmware|platformio|arduino|esp|zephyr|stm32|^c$|^c\+\+$|assembly/i, 'cpu'], [/flutter|android|react native|expo|swift|dart|kotlin/i, 'phone'], [/3d case/i, 'box'], [/kaggle|jupyter/i, 'brain'], [/next|react|vue|astro|svelte|nuxt|html|css|php/i, 'globe'], [/python|go|rust|node|django|fastapi/i, 'terminal']]

const escapeHtml = text => String(text ?? '').replace(/[&<>"']/g, mark => `&#${mark.charCodeAt(0)};`)
const hash = text => crypto.createHash('sha1').update(text).digest()
const iconFor = stack => ICONS.find(([words]) => stack.some(item => words.test(item)))?.[1] || 'code'

export const stampOf = ({ name, about, stack = [], link }) => hash(JSON.stringify([LOOK, name, about, stack, link])).toString('hex').slice(0, 12)

export function coverHtml({ name, about, stack = [] }, shot) {
  const hue = hash(name)[0] * 360 / 256
  const size = name.length > 34 ? 54 : name.length > 18 ? 68 : 88
  const mark = icon(iconFor(stack))
  const side = shot ? `<div class="window"><div class="bar"><i></i><i></i><i></i></div><img src="data:image/png;base64,${shot.toString('base64')}"></div>` : `<div class="mark">${mark}</div>`
  return `<!doctype html><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; }
    body { position: relative; display: flex; align-items: center; width: 1280px; height: 720px; overflow: hidden; background: radial-gradient(circle at 82% 45%, hsl(${hue} 75% 38%), transparent 58%), radial-gradient(circle at 5% 100%, hsl(${hue + 50} 70% 26%), transparent 50%), hsl(${hue} 45% 9%); color: #fff; font-family: -apple-system, "Helvetica Neue", sans-serif; }
    body::before { content: ""; position: absolute; inset: 0; background: linear-gradient(#ffffff0d 1px, transparent 1px) 0 0 / 64px 64px, linear-gradient(90deg, #ffffff0d 1px, transparent 1px) 0 0 / 64px 64px; }
    .text { position: relative; width: 660px; padding-left: 72px; }
    h1 { display: -webkit-box; overflow: hidden; font-size: ${size}px; font-weight: 800; line-height: 1.08; letter-spacing: -.025em; overflow-wrap: anywhere; -webkit-line-clamp: 3; -webkit-box-orient: vertical; padding-bottom: 6px; }
    p { display: -webkit-box; margin-top: 22px; overflow: hidden; color: #ffffffc4; font-size: 27px; line-height: 1.42; -webkit-line-clamp: 3; -webkit-box-orient: vertical; }
    .tags { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 32px; }
    .tags span { padding: 9px 20px; border-radius: 99px; background: #ffffff1f; font-size: 22px; font-weight: 600; }
    .mark { position: absolute; right: 110px; display: grid; place-items: center; width: 370px; height: 370px; border: 2px solid #ffffff38; border-radius: 84px; background: linear-gradient(145deg, #ffffff36, #ffffff0a); box-shadow: 0 40px 100px #0008; transform: rotate(-6deg); }
    .mark svg { width: 200px; height: 200px; fill: none; stroke: #fff; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
    .window { position: absolute; left: 740px; width: 760px; overflow: hidden; border-radius: 18px; background: #1d2129; box-shadow: 0 40px 110px #000a; }
    .bar { display: flex; gap: 9px; padding: 15px 18px; }
    .bar i { width: 13px; height: 13px; border-radius: 50%; background: #ffffff45; }
    img { display: block; width: 100%; height: 475px; object-fit: cover; object-position: top left; }
  </style><div class="text"><h1>${escapeHtml(name)}</h1>${about ? `<p>${escapeHtml(about)}</p>` : ''}${stack.length ? `<div class="tags">${stack.slice(0, 4).map(item => `<span>${escapeHtml(item)}</span>`).join('')}</div>` : ''}</div>${side}`
}

const drawCover = html => withPage(SIZE, async page => {
  await page.write(html)
  await page.settle()
  return page.shot({ type: 'jpeg', quality: 0.9 })
})

export const promptFor = ({ name, about, stack = [] }) => [
  `Portfolio cover picture for the product "${name.slice(0, 80)}".`,
  about && `What it is: ${about.slice(0, 400)}`,
  stack.length && `Made with: ${stack.slice(0, 6).join(', ')}.`,
  `Dark dramatic background, bright accent color, the product as one crisp main subject with rim light on the right, headline "${name.slice(0, 40)}" in large bold letters on the left. No other text, no logos of other brands, no people.`
].filter(Boolean).join('\n')

export function createPictures({ dir, call, draw = drawCover }) {
  const fileOf = id => {
    if (!ID.test(id)) throw httpError(400, 'Bad id')
    return path.join(dir, `${id}.jpg`)
  }

  async function shoot(url) {
    const out = path.join(dir, `shot-${crypto.randomBytes(6).toString('hex')}.png`)
    try {
      await call('network', 'shot', { url, out, ...SIZE }, SHOT_SECONDS)
      return await fsp.readFile(out)
    } finally {
      await fsp.rm(out, { force: true })
    }
  }

  async function cover(item) {
    const shot = item.link ? await shoot(item.link).catch(() => null) : null
    await atomicWrite(fileOf(item.id), await draw(coverHtml(item, shot)))
  }

  const paint = item => call('images', 'generate', { prompt: promptFor(item), out: fileOf(item.id), ratio: '16:9', ...SIZE }, AI_SECONDS)
  const site = async (id, url) => atomicWrite(fileOf(id), await shoot(url))
  const read = id => fsp.readFile(fileOf(id)).catch(error => {
    throw error.code === 'ENOENT' ? httpError(404, 'No picture yet') : error
  })
  const put = (id, bytes) => atomicWrite(fileOf(id), bytes)
  const drop = id => fsp.rm(fileOf(id), { force: true })

  return { cover, paint, site, read, put, drop }
}
