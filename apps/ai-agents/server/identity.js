import crypto from 'node:crypto'
import { readActiveManifests } from '../../../core/apps.js'
import { KNOWLEDGE_DIR, LESSONS_DIR, ROOT_DIR } from '../../../core/data.js'
import { tilde } from '../../../core/files.js'
import { PORT } from '../../../core/http.js'
import { outputState } from '../../../core/output.js'
import { allTools } from '../../../core/tools.js'
import { fill, findInstructions, instructions } from '../../../core/instructions.js'

const appLine = ({ name, does }) => `- ${name}${does ? `: ${does}` : ''}`

function appGuide(app, tools) {
  const abilities = findInstructions(app.id, 'abilities')
  const names = tools.filter(tool => tool.app.id === app.id).map(({ id }) => id)
  return [appLine(app), abilities.replace(/^(?=.)/gm, '  '), names.length ? `  - Tools: ${names.join(' ')}` : ''].filter(Boolean).join('\n')
}

const builtInApps = async () => (await readActiveManifests()).filter(app => app.id !== 'shell' && !app.internal)

export async function persona() {
  return `${instructions('ai-agents', 'persona')}\n\nBuilt in apps:\n${(await builtInApps()).map(appLine).join('\n')}`
}

export async function runPersona() {
  const tools = await allTools()
  const text = [
    instructions('ai-agents', 'persona'),
    instructions('ai-agents', 'learning'),
    instructions('ai-agents', 'tools'),
    instructions('ai-agents', 'projects'),
    `Built in apps. API paths are on http://localhost:{{port}}, every call except GET needs the header \`x-aion: 1\` and a JSON body:\n${(await builtInApps()).map(app => appGuide(app, tools)).join('\n')}`
  ].join('\n\n')
  return fill(text, { ...outputState().folders, knowledge: tilde(KNOWLEDGE_DIR), lessons: tilde(LESSONS_DIR), root: ROOT_DIR, port: PORT })
}

export const personaKey = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12)

export const withPersona = (prompt, text) => `${prompt}\n\n<platform_identity>\n${text}\n</platform_identity>`
