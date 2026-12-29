import fsp from 'node:fs/promises'
import { expand } from '../../../core/files.js'

const SETTINGS = '~/.gemini/antigravity-cli/settings.json'
const MAX_COMMAND = 2000

export const canOffer = command => typeof command === 'string' && Boolean(command.trim()) && command.length <= MAX_COMMAND && !/[\r\n]/.test(command)

async function savedPermissions() {
  const text = await fsp.readFile(expand(SETTINGS), 'utf8').catch(e => {
    if (e.code === 'ENOENT') return '{}'
    throw e
  })
  try {
    return JSON.parse(text).permissions || {}
  } catch {
    throw new Error(`${SETTINGS} is damaged, fix it before you allow a command`)
  }
}

export async function onlyThisCommand(command) {
  const permissions = await savedPermissions()
  const pattern = command.trim().replace(/[\\^$.|?*+()[\]{}]/g, '\\$&')
  return {
    permissions: {
      ...permissions,
      allow: [...(permissions.allow || []), `command(regex:${pattern})`],
      deny: [...(permissions.deny || []), `command(regex:${pattern} .+)`]
    }
  }
}
