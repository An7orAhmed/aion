import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, isSecret, tilde } from '../../../core/files.js'
import { checkWorld } from '../shared/world/spec.js'
import { checkFlat } from '../shared/flat/spec.js'
import { flatStyle } from '../shared/flat/style.js'
import { keepDesign } from './designs.js'
import { withSaved } from './library3d.js'
import { readModel } from './models.js'

const DIR = new URL('../shared/world/', import.meta.url)
const FLAT_DIR = new URL('../shared/flat/', import.meta.url)
const MODULES = ['math', 'looks', 'kit', 'spec', 'timeline', 'camera', 'mesh', 'effects', 'shaders', 'render', 'stage']
const PICTURES = /\.(png|jpe?g|webp|gif|svg)$/i
const START = `async function aionWorld(input, canvas) {
  const stage = aion.stage = await openStage(input.world, { ...input, canvas, width: innerWidth, height: innerHeight })
  const tags = stage.labelsAt(0).map(({ text, side }) => {
    const tag = Object.assign(document.createElement('div'), { className: 'aion-tag ' + side, textContent: text })
    document.body.append(tag)
    return tag
  })
  let crowded = []
  aion.labelNotes = () => crowded
  aion.draw = (time, samples) => {
    stage.draw(time, samples)
    crowded = []
    stage.labelsAt(time).forEach(({ text, side, x, y, shown }, i) => {
      const [wide, tall] = [tags[i].offsetWidth, tags[i].offsetHeight]
      const gap = innerHeight / 45 * 2.6
      const [dx, dy] = side === 'up' ? [-wide / 2, -tall - gap] : [side === 'left' ? -wide - gap : gap, -tall / 2]
      const edge = innerWidth * 0.02
      const left = Math.min(innerWidth - wide - edge, Math.max(edge, x * innerWidth + dx))
      tags[i].style.transform = 'translate(' + left + 'px,' + (y * innerHeight + dy) + 'px)'
      tags[i].style.opacity = shown
      if (shown > 0.5 && Math.abs(left - x * innerWidth - dx) > wide * 0.15) crowded.push('label "' + text + '" has no room on the ' + side + ' and covers its own part, use another side or aim the camera at the part')
    })
  }
}`

const wrapped = (name, text) => {
  const exported = [...text.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm)].map(([, found]) => found)
  const body = text.replace(/^import (\{[^}]+\}) from '\.{1,2}\/(?:world\/)?(\w+)\.js'$/gm, 'const $1 = parts.$2').replace(/^export /gm, '')
  return `parts.${name} = (() => {\n${body}\nreturn { ${exported.join(', ')} }\n})()`
}
let code
const engine = () => (code ||= Promise.all(MODULES.map(async name => wrapped(name, await fsp.readFile(new URL(`${name}.js`, DIR), 'utf8')))).then(parts => {
  const joined = `const aionWorld = (() => {\nconst parts = {}\n${parts.join('\n')}\nconst { openStage } = parts.stage\n${START}\nreturn aionWorld\n})()`
  return joined.replaceAll('</', '<\\/')
}))

let flatCode
const flatEngine = () => (flatCode ||= Promise.all([...['math', 'looks', 'kit', 'spec'].map(name => [name, DIR]), ['play', FLAT_DIR]].map(async ([name, dir]) => wrapped(name, await fsp.readFile(new URL(`${name}.js`, dir), 'utf8')))).then(parts => `const aionFlat = input => {
  const parts = {}
  ${parts.join('\n')}
  const flat = parts.play.openFlat(input, document.getElementById('aion-flat'))
  aion.drawFlat = flat.draw
  aion.flatNotes = flat.notes
}`.replaceAll('</', '<\\/')))

const NEEDS_FLAT = ['layers', 'fx', 'back']
export async function flatPage(scene, { seconds, cues = [], cutOut, beat, seed, font, where, pictureOf }) {
  if (!cutOut && !scene.cut && !NEEDS_FLAT.some(key => scene[key] !== undefined)) return null
  const { problems, files } = checkFlat(scene, { lines: cues.length, seconds })
  problems.push(...badFiles(files))
  if (problems.length) throw new Error(`${where}: ${problems.join('; ')}`)
  const pictures = Object.fromEntries(await Promise.all(files.map(async ({ file }) => [file, await pictureOf(expand(file))])))
  return { code: await flatEngine(), style: flatStyle(font), input: { layers: scene.layers, back: scene.back, fx: scene.fx, cutIn: scene.cut, cutOut, beat, seconds, cues, pictures, seed } }
}

const badFiles = files => files.flatMap(({ where: at, kind, file }) => {
  if (!path.isAbsolute(expand(file))) return [`${at}: "${file}" needs a full path`]
  if (isSecret(expand(file))) return [`${at}: ${file} may not be read`]
  return kind === 'picture' && !PICTURES.test(file) ? [`${at}: "picture" must be png, jpg, webp, gif or svg`] : []
})

export async function worldPage(given, { seconds, cues = [], hasWords = false, where = 'World', pictureOf, kept = new Map() }) {
  const world = await withSaved(given)
  const { problems, files } = checkWorld(world, { lines: cues.length })
  problems.push(...badFiles(files))
  if (problems.length) throw new Error(`${where}: ${problems.join('; ')}`)
  const load = async (kind, read) => Object.fromEntries(await Promise.all([...new Set(files.filter(item => item.kind === kind).map(({ file }) => file))].map(async file => [file, await read(expand(file)).catch(error => {
    throw new Error(`${where}: ${tilde(file)}: ${error.message}`)
  })])))
  const designOf = (key, file, mask) => {
    if (!kept.has(key)) kept.set(key, keepDesign(expand(file), mask))
    return kept.get(key)
  }
  const designs = Object.fromEntries(await Promise.all([...new Map(files.filter(({ kind }) => kind === 'design').map(item => [`${item.file}|${item.mask}`, item])).entries()].map(async ([key, { file, mask }]) => [key, await designOf(key, file, mask).catch(error => {
    throw new Error(`${where}: ${tilde(file)}: ${error.message}`)
  })])))
  const [models, pictures] = await Promise.all([load('model', readModel), load('picture', pictureOf)])
  return { code: await engine(), input: { world, seconds, cues, hasWords, models, pictures, designs } }
}
