import { fill, instructions } from '../../../core/instructions.js'
import { COMMON_FIELDS, SHAPES, SHELL, SHELL_FIELDS } from '../shared/model.js'

const rangeOf = field => {
  if (field.type === 'choice') return field.options.join('|')
  if (field.type === 'list') return `${field.names ? field.names.join(',') : 'a,b'} in ${field.min}..${field.max}`
  if (field.type === 'points') return '"r,z r,z ..."'
  if (field.type === 'text') return 'text'
  return `${field.min}..${field.max}`
}
const line = (field, value) => `  ${field.key.padEnd(10)} ${field.label}: ${rangeOf(field)}${value !== undefined ? `, default ${value === null ? 'auto' : JSON.stringify(value)}` : ''}${field.auto ? ', auto allowed' : ''}`

export const RULES = {
  ...Object.fromEntries(['look', 'build', 'print', 'finish'].map(name => [name, instructions('enclosure', name)])),

  get fields() {
    return `FIELDS
shell
${SHELL_FIELDS.map(field => line(field, SHELL[field.key])).join('\n')}
  colors.base colors.lid  #RRGGBB
every item
  op cut|add, on face, part base|lid|shell|own part, ref part on the board, at, rot x,y,z (free items), mirror, repeat, inside, off, name
  types marked + cap print a loose part too, color=#RRGGBB sets it
${COMMON_FIELDS.map(field => line(field)).join('\n')}
${Object.entries(SHAPES).map(([type, { label, fields, defaults, only, loose }]) => `${type}: ${label}${only ? `, always ${only}` : ''}${loose ? ' + cap' : ''}\n${fields.map(field => line(field, defaults[field.key])).join('\n')}`).join('\n')}`
  }
}

export const caseNotes = (name, cli) => `${fill(instructions('enclosure', 'project'), { name, cli })}\n`
