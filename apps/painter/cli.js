#!/usr/bin/env node
import fs from 'node:fs'
import { cleanSketch, sketchSvg } from './ui/model.js'
import { SYMBOL_GROUPS } from './ui/symbols.js'
import { atomicWrite } from '../../core/files.js'

const USAGE = `sketch <shapes.json> <out.svg>
shapes.json: {"paper": "white|dark|none", "shapes": [...]}, drawn in order, y points down
  rect ellipse triangle diamond   x y w h, fill none|soft|solid
  line arrow                      x1 y1 x2 y2
  text                            x y w h text size, x y is the top left corner
  symbol                          x y w h name
Every shape takes color #rrggbb and width (line thickness)
Symbols
${SYMBOL_GROUPS.map(({ label, names }) => `  ${label}: ${names.join(' ')}`).join('\n')}`

async function draw(source, target) {
  if (!target.endsWith('.svg')) throw new Error('Output ends with .svg')
  const raw = JSON.parse(fs.readFileSync(source, 'utf8'))
  const sketch = cleanSketch(raw)
  if (!sketch) throw new Error('Needs a "shapes" list')
  const skipped = raw.shapes.length - sketch.shapes.length
  if (skipped) throw new Error(`${skipped} shapes are not valid, nothing written`)
  const { svg, width, height } = sketchSvg(sketch.shapes, { paper: sketch.paper })
  await atomicWrite(target, svg)
  console.log(`${target}: ${sketch.shapes.length} shapes, ${width} x ${height}`)
}

const [source, target] = process.argv.slice(2)
if (!target) console.log(USAGE)
else await draw(source, target).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
