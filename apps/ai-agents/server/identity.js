import { KNOWLEDGE_DIR, LESSONS_DIR } from '../../../core/data.js'
import { tilde } from '../../../core/files.js'
import { fill, instructions } from '../../../core/instructions.js'

export const PERSONA = instructions('ai-agents', 'persona')
export const RUN_PERSONA = `${PERSONA}\n\n${fill(instructions('ai-agents', 'learning'), { knowledge: tilde(KNOWLEDGE_DIR), lessons: tilde(LESSONS_DIR) })}`

export const withPersona = (prompt, persona = PERSONA) => `${prompt}\n\n<platform_identity>\n${persona}\n</platform_identity>`
