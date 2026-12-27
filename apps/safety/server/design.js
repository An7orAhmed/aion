import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tilde } from '../../../core/files.js'
import { runCommand } from './command.js'

const CLI = { '.ahsch': 'design.js', '.ahpcb': 'design.js', '.ahcase': 'case.js' }
const MAX_LINES = 40
const RESULT = /^result: (passed|failed|not checked)$/

async function validated(bin, file, seconds) {
  if (seconds < 1) return { state: 'not checked', lines: ['not checked: no time left for validate'] }
  const { code, isLate, text } = await runCommand(process.execPath, [bin, 'validate', file], { seconds })
  const lines = text.split('\n').filter(Boolean)
  if (isLate) return { state: 'not checked', lines: ['not checked: validate took too long'] }
  return { state: code ? 'failed' : RESULT.exec(lines[0])?.[1] || 'failed', lines: code ? lines : lines.slice(1) }
}

export const isDesign = file => Object.hasOwn(CLI, path.extname(file).toLowerCase())

export async function design({ file }, seconds = 200) {
  if (!isDesign(file)) throw new Error('"file" must end in .ahsch, .ahpcb or .ahcase')
  if (!(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error(`No file ${tilde(file)}`)
  const bin = fileURLToPath(new URL(`../../../bin/${CLI[path.extname(file).toLowerCase()]}`, import.meta.url))
  const start = Date.now()
  const { code, isLate, text } = await runCommand(process.execPath, [bin, 'check', file], { seconds })
  const lines = text.split('\n').filter(Boolean)
  const errors = lines.filter(line => /^error\b/i.test(line)).length
  const isOpen = lines.some(line => /^\w+:? .*\bunrouted\b/i.test(line))
  const rules = isLate ? 'not checked' : code || errors || isOpen ? 'failed' : 'passed'
  const real = rules === 'passed' && /\.ahpcb$/i.test(file) ? await validated(bin, file, seconds - (Date.now() - start) / 1000) : null
  if (real) lines.push(...real.lines)
  return {
    file: tilde(file),
    result: real?.state || rules,
    ...(isLate ? { why: `Took longer than ${seconds} s` } : {}),
    errors: errors + (real?.lines.filter(line => line.startsWith('error')).length || 0),
    report: lines.slice(0, MAX_LINES),
    ...(lines.length > MAX_LINES ? { more: lines.length - MAX_LINES } : {})
  }
}
