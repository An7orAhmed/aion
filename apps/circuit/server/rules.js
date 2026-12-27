import { fill, instructions } from '../../../core/instructions.js'

export const RULES = Object.fromEntries(['large', 'sch', 'pcb', 'parts', 'validate', 'finish'].map(name => [name, instructions('circuit', name)]))

export const projectNotes = (name, cli) => `${fill(instructions('circuit', 'project'), { name, cli })}\n`
