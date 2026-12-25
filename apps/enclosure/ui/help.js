import { esc, modal } from '../../shell/ui/core.js'

const ROWS = [
  ['Mouse', [['Drag', 'Orbit'], ['Right drag', 'Pan'], ['Wheel', 'Zoom'], ['Click', 'Select a shape or a board part'], ['Drag a selected shape', 'Move it'], ['Shift', 'Fine steps, no snap']]],
  ['View', [['1 to 6', 'Iso, front, right, back, top, under'], ['F', 'Fit'], ['X', 'Open up'], ['S', 'Section'], ['Z', 'See through'], ['G', 'Board']]],
  ['Edit', [['Arrows', 'Move 0.5 mm'], ['⌘Z ⌘⇧Z', 'Undo, redo'], ['⌘C ⌘V', 'Copy, paste'], ['⌘D', 'Duplicate'], ['Del', 'Delete'], ['Esc', 'Cancel, back to the case']]]
]

export function openCaseHelp(tools) {
  const groups = [...ROWS, ['Tools', tools.map(([, , title, key]) => [key.toUpperCase(), title.replace(/ \(.\)$/, '')])]]
  modal('Shortcuts', `<div class="cv-help">${groups.map(([title, rows]) => `<div><div class="cv-help-h">${title}</div>${rows.map(([key, text]) => `<div class="cv-help-r"><kbd>${esc(key)}</kbd><span>${esc(text)}</span></div>`).join('')}</div>`).join('')}</div>`, '')
}
