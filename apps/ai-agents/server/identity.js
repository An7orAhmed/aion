import crypto from 'node:crypto'
import { readManifests } from '../../../core/apps.js'
import { KNOWLEDGE_DIR, LESSONS_DIR, ROOT_DIR } from '../../../core/data.js'
import { tilde } from '../../../core/files.js'
import { PORT } from '../../../core/http.js'
import { fill, findInstructions, instructions } from '../../../core/instructions.js'

const appLine = ({ name, does }) => `- ${name}${does ? `: ${does}` : ''}`

function appGuide(app) {
  const abilities = findInstructions(app.id, 'abilities')
  return abilities ? `${appLine(app)}\n${abilities.replace(/^/gm, '  ')}` : appLine(app)
}

const builtInApps = async () => (await readManifests()).filter(app => app.id !== 'shell')

export async function persona() {
  return `${instructions('ai-agents', 'persona')}\n\nBuilt in apps:\n${(await builtInApps()).map(appLine).join('\n')}`
}

export async function runPersona() {
  const text = [
    instructions('ai-agents', 'persona'),
    instructions('ai-agents', 'learning'),
    instructions('ai-agents', 'projects'),
    `Built in apps. API paths are on http://localhost:{{port}}, every call except GET needs the header \`x-aion: 1\` and a JSON body:\n${(await builtInApps()).map(appGuide).join('\n')}`
  ].join('\n\n')
  return fill(text, { knowledge: tilde(KNOWLEDGE_DIR), lessons: tilde(LESSONS_DIR), root: ROOT_DIR, port: PORT })
}

export const personaKey = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)

export const withPersona = (prompt, text) => `${prompt}\n\n<platform_identity>\n${text}\n</platform_identity>`
