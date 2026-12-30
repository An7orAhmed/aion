import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { HOME, atomicWrite, backup, tilde } from '../../../core/files.js'
import { tempDir } from '../../../core/output.js'
import { ENV_PATH, childEnv, which } from '../../../core/platform.js'

const OUT_FORMATS = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg' }
const IMAGE_PATH = /(\/[^\s"'`<>|)\]]+\.(?:png|jpe?g|webp))/gi
const CAPACITY = /503|UNAVAILABLE|No capacity|rate.?limit|overloaded/i
const MAX_SIDE = 20000
const CALL_MS = 150000
const RETRY_MS = 3000
const MODEL = 'gemini-4-neon-low'
const IMAGE_MODEL = 'gemini-nano-banana-3'

const typeOf = file => path.extname(file).slice(1).toLowerCase()

function parseAgyOutput(stdout) {
  const line = stdout.split('\n').map(item => item.trim()).filter(item => item.startsWith('{')).pop()
  if (!line) return { response: stdout.trim(), conversationId: '' }
  try {
    const parsed = JSON.parse(line)
    return { response: String(parsed.response || ''), conversationId: String(parsed.conversation_id || '') }
  } catch {
    return { response: stdout.trim(), conversationId: '' }
  }
}

async function findImageInBrain(conversationId) {
  if (!conversationId) return null
  const dir = path.join(HOME, '.gemini', 'antigravity-cli', 'brain', conversationId)
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = await Promise.all(entries.filter(entry => entry.isFile() && /\.(png|jpe?g|webp)$/i.test(entry.name)).map(async ({ name }) => {
    const full = path.join(dir, name)
    const stat = await fsp.stat(full).catch(() => null)
    return stat && stat.size > 0 ? { full, mtime: stat.mtimeMs } : null
  }))
  return files.filter(Boolean).sort((a, b) => b.mtime - a.mtime)[0]?.full || null
}

async function findGeneratedFile({ response, conversationId }) {
  for (const [, match] of response.matchAll(IMAGE_PATH)) {
    const stat = await fsp.stat(match).catch(() => null)
    if (stat?.isFile() && stat.size > 0) return match
  }
  return findImageInBrain(conversationId)
}

function buildPrompt({ prompt, ratio, reference }) {
  const lines = [
    'Use the image-generator subagent (Gemini Nano Banana 3 / Pro) to generate one image.',
    `Aspect ratio: ${ratio}.`,
    ...(reference ? [`Style/composition reference image path: ${reference}`] : []),
    `Image prompt: ${prompt}`,
    'Return ONLY the absolute saved image file path on a single line. Do not explain.'
  ]
  return lines.join('\n')
}

function runAgy(bin, taskPrompt, cwd) {
  return new Promise((resolve, reject) => {
    const args = ['--output-format', 'json', '--dangerously-skip-permissions', '--disable-slash-commands', '--model', MODEL, `--print=${taskPrompt}`]
    const child = spawn(bin, args, { cwd, env: childEnv({ PATH: ENV_PATH }), stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), CALL_MS)
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000) })
    child.on('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', code => {
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
}

async function invokeNanoBanana(bin, taskPrompt, cwd) {
  let lastError = 'Image generation failed'
  for (let attempt = 0; attempt < 2; attempt++) {
    const { code, stdout, stderr } = await runAgy(bin, taskPrompt, cwd)
    const parsed = parseAgyOutput(stdout)
    const file = await findGeneratedFile(parsed)
    if (file) return file
    const detail = (parsed.response || stderr || `agy exited with code ${code}`).trim().split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)
    lastError = detail || lastError
    if (attempt === 0 && CAPACITY.test(`${stdout}\n${stderr}`)) {
      await sleep(RETRY_MS)
      continue
    }
    break
  }
  throw new Error(lastError)
}

export async function generateImage({ prompt, out, ratio = '16:9', width, height, reference }, { info, sips }) {
  const cleanPrompt = String(prompt || '').trim()
  if (!cleanPrompt) throw new Error('"prompt" must not be empty')
  const format = OUT_FORMATS[typeOf(out)]
  if (!format) throw new Error(`"out" must end in ${Object.keys(OUT_FORMATS).join(', ')}`)
  for (const side of [width, height]) if (side !== undefined && !(Number.isInteger(side) && side > 0 && side <= MAX_SIDE)) throw new Error(`Sizes are whole pixels, 1 to ${MAX_SIDE}`)
  if (reference) {
    const refStat = await fsp.stat(reference).catch(() => null)
    if (!refStat?.isFile()) throw new Error(`No reference image ${tilde(reference)}`)
  }
  const bin = await which('agy')
  if (!bin) throw new Error('Antigravity CLI (agy) is not installed')
  const dir = await tempDir('images-gen')
  try {
    const rawFile = await invokeNanoBanana(bin, buildPrompt({ prompt: cleanPrompt, ratio, reference }), dir)
    const needsConvert = OUT_FORMATS[typeOf(rawFile)] !== format || Boolean(width || height)
    let bytes
    if (needsConvert) {
      const work = path.join(dir, 'work.png')
      await sips('-s', 'format', 'png', rawFile, '--out', work)
      if (width || height) {
        const before = await info({ file: work })
        const [byWidth, byHeight] = [width ? width / before.width : null, height ? height / before.height : null]
        const scale = Math.max(...[byWidth, byHeight].filter(Boolean))
        const [newWidth, newHeight] = [before.width, before.height].map(side => Math.max(1, Math.round(side * scale)))
        await sips('-z', String(newHeight), String(newWidth), work)
        if (width && height) await sips('-c', String(height), String(width), work)
      }
      const ready = path.join(dir, `ready.${format}`)
      await sips('-s', 'format', format, ...(format === 'jpeg' ? ['-s', 'formatOptions', '90'] : []), work, '--out', ready)
      bytes = await fsp.readFile(ready)
    } else {
      bytes = await fsp.readFile(rawFile)
    }
    const saved = await backup(out)
    await atomicWrite(out, bytes)
    const details = fs.existsSync(out) ? await info({ file: out }) : { file: tilde(out) }
    return { ...details, model: IMAGE_MODEL, ratio, ...(saved ? { backup: tilde(saved) } : {}) }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}
