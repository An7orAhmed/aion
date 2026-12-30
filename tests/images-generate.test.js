import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const { tools: images } = await import('../apps/images/server/index.js')
const { checkTool, findTools, toolInfo } = await import('../core/tools.js')

const SAMPLE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVR42mP8z8AARAAA//8DAAD//wMBAAAB', 'base64')
const FAKE_BIN = inHome('bin')
const OLD_PATH = process.env.PATH

function writeFakeAgy(script) {
  fs.mkdirSync(FAKE_BIN, { recursive: true })
  const file = path.join(FAKE_BIN, 'agy')
  fs.writeFileSync(file, `#!/usr/bin/env node\n${script}`, { mode: 0o755 })
  return file
}

async function withFakePath(dir, work) {
  process.env.PATH = dir ? `${dir}:${OLD_PATH}` : ''
  try {
    return await work()
  } finally {
    process.env.PATH = OLD_PATH
  }
}

test('images.generate is registered and discoverable', async () => {
  const found = await findTools('generate ai image thumbnail nano banana')
  assert.ok(found.some(({ id }) => id === 'images.generate'))
  const spec = await toolInfo('images.generate')
  assert.equal(spec.kind, 'act')
  const checked = await checkTool('images.generate', { prompt: 'Test thumbnail', out: '~/Public/AION/Files/test.png' })
  assert.equal(checked.ratio, '16:9')
})

test('images.generate produces, converts, resizes and retries cleanly', async () => {
  const srcPng = inHome('nano-src.png')
  fs.writeFileSync(srcPng, SAMPLE_PNG)
  const refFile = inHome('ref.png')
  fs.writeFileSync(refFile, SAMPLE_PNG)
  const argsLog = inHome('agy-args.txt')

  writeFakeAgy(`
    const fs = require('node:fs')
    fs.writeFileSync(${JSON.stringify(argsLog)}, JSON.stringify(process.argv.slice(2)))
    console.log(JSON.stringify({ conversation_id: 'conv-1', status: 'SUCCESS', response: ${JSON.stringify(srcPng)} }))
  `)

  await withFakePath(FAKE_BIN, async () => {
    const outPng = inHome('out/thumb.png')
    const made = await images.generate({ prompt: 'Bold battery thumbnail', out: outPng, ratio: '16:9', reference: refFile })
    assert.equal(made.model, 'gemini-nano-banana-3')
    assert.equal(made.ratio, '16:9')
    assert.equal(made.width, 4)
    assert.equal(made.height, 4)
    assert.ok(fs.existsSync(outPng))
    const seenArgs = fs.readFileSync(argsLog, 'utf8')
    assert.ok(seenArgs.includes('image-generator'))
    assert.ok(seenArgs.includes(refFile))

    const outJpg = inHome('out/thumb.jpg')
    const converted = await images.generate({ prompt: 'Converted thumbnail', out: outJpg, ratio: '16:9', width: 32, height: 18 })
    assert.equal(converted.format, 'jpeg')
    assert.equal(converted.width, 32)
    assert.equal(converted.height, 18)
  })

  const brainDir = inHome('.gemini/antigravity-cli/brain/conv-brain')
  fs.mkdirSync(brainDir, { recursive: true })
  fs.writeFileSync(path.join(brainDir, 'generated_123.png'), SAMPLE_PNG)
  writeFakeAgy(`
    console.log(JSON.stringify({ conversation_id: 'conv-brain', status: 'SUCCESS', response: 'Image created successfully.' }))
  `)

  await withFakePath(FAKE_BIN, async () => {
    const outBrain = inHome('out/from-brain.png')
    const made = await images.generate({ prompt: 'Brain fallback test', out: outBrain, ratio: '1:1' })
    assert.equal(made.width, 4)
    assert.ok(fs.existsSync(outBrain))
  })

  const triesFile = inHome('tries.txt')
  writeFakeAgy(`
    const fs = require('node:fs')
    const n = fs.existsSync(${JSON.stringify(triesFile)}) ? Number(fs.readFileSync(${JSON.stringify(triesFile)}, 'utf8')) : 0
    fs.writeFileSync(${JSON.stringify(triesFile)}, String(n + 1))
    if (n === 0) {
      console.log(JSON.stringify({ conversation_id: 'conv-retry', status: 'SUCCESS', response: 'HTTP 503 UNAVAILABLE: No capacity available for model gemini-nano-banana-3' }))
    } else {
      console.log(JSON.stringify({ conversation_id: 'conv-retry', status: 'SUCCESS', response: ${JSON.stringify(srcPng)} }))
    }
  `)

  await withFakePath(FAKE_BIN, async () => {
    const outRetry = inHome('out/retried.png')
    const made = await images.generate({ prompt: 'Retry test', out: outRetry, ratio: '16:9' })
    assert.equal(made.width, 4)
    assert.equal(fs.readFileSync(triesFile, 'utf8'), '2')
  })
})

test('images.generate validates inputs and preserves existing files on failure', async () => {
  await assert.rejects(images.generate({ prompt: '   ', out: inHome('a.png') }), /empty/)
  await assert.rejects(images.generate({ prompt: 'Hi', out: inHome('a.bmp') }), /png, jpg, jpeg/)
  await assert.rejects(images.generate({ prompt: 'Hi', out: inHome('a.png'), width: 0 }), /whole pixels/)
  await assert.rejects(images.generate({ prompt: 'Hi', out: inHome('a.png'), reference: inHome('missing.png') }), /No reference/)

  await withFakePath('', async () => {
    await assert.rejects(images.generate({ prompt: 'Hi', out: inHome('a.png') }), /not installed/)
  })

  const existing = inHome('keep.png')
  fs.writeFileSync(existing, SAMPLE_PNG)
  writeFakeAgy(`
    console.log(JSON.stringify({ conversation_id: 'conv-fail', status: 'SUCCESS', response: 'Could not generate image' }))
  `)
  await withFakePath(FAKE_BIN, async () => {
    await assert.rejects(images.generate({ prompt: 'Fail test', out: existing }), /Could not generate/)
  })
  assert.deepEqual(fs.readFileSync(existing), SAMPLE_PNG)
})
