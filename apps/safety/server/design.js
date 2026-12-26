import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tilde } from '../../../core/files.js'
import { runCommand } from './command.js'

const CLI = { '.ahsch': 'design.js', '.ahpcb': 'design.js', '.ahcase': 'case.js' }
const MAX_LINES = 40

export const isDesign = file => Object.hasOwn(CLI, path.extname(file).toLowerCase())

export async function design({ file }, seconds = 200) {
  if (!isDesign(file)) throw new Error('"file" must end in .ahsch, .ahpcb or .ahcase')
  if (!(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error(`No file ${tilde(file)}`)
  const bin = fileURLToPath(new URL(`../../../bin/${CLI[path.extname(file).toLowerCase()]}`, import.meta.url))
  const { code, isLate, text } = await runCommand(process.execPath, [bin, 'check', file], { seconds })
  const lines = text.split('\n').filter(Boolean)
  const errors = lines.filter(line => /^error\b/i.test(line)).length
  const isOpen = lines.some(line => /^\w+:? .*\bunrouted\b/i.test(line))
  return {
    file: tilde(file),
    result: isLate ? 'not checked' : code || errors || isOpen ? 'failed' : 'passed',
    ...(isLate ? { why: `Took longer than ${seconds} s` } : {}),
    errors,
    report: lines.slice(0, MAX_LINES),
    ...(lines.length > MAX_LINES ? { more: lines.length - MAX_LINES } : {})
  }
}
