import { fill, instructions } from '../../../core/instructions.js'

export const RULES = Object.fromEntries(['large', 'sch', 'pcb', 'parts', 'new', 'validate', 'finish'].map(name => [name, instructions('circuit', name === 'new' ? 'new-parts' : name)]))

export const projectNotes = (name, cli) => `${fill(instructions('circuit', 'project'), { name, cli })}\n`
