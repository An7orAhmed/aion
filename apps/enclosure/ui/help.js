import { esc, modal } from '../../shell/ui/core.js'

const ROWS = [
  ['Mouse', [['Drag', 'Orbit'], ['Right drag', 'Pan'], ['Wheel', 'Zoom'], ['Click', 'Select a shape or a board part'], ['Drag a colored arrow', 'Move on one axis'], ['Drag a ring', 'Turn 15°'], ['Drag a field name', 'Change the number'], ['Shift', 'Fine steps, no snap']]],
  ['View', [['Axis ball', 'Click to look, drag to orbit'], ['D', 'Dimensions, click one to type'], ['1 to 6', 'Iso, front, right, back, top, under'], ['F', 'Fit'], ['X', 'Open up'], ['S', 'Section'], ['Z', 'See through'], ['G', 'Board']]],
  ['Edit', [['I', 'Parts library'], ['W', 'Move'], ['Q', 'Turn'], ['Arrows', 'Move 0.5 mm'], ['PgUp PgDn', 'Move up, down'], ['⌘Z ⌘⇧Z', 'Undo, redo'], ['⌘C ⌘V', 'Copy, paste'], ['⌘D', 'Duplicate'], ['Del', 'Delete'], ['Esc', 'Cancel, back to the case']]]
]

export function openCaseHelp(tools) {
  const groups = [...ROWS, ['Tools', tools.map(([, , title, key]) => [key.toUpperCase(), title.replace(/ \(.\)$/, '')])]]
  modal('Shortcuts', `<div class="cv-help">${groups.map(([title, rows]) => `<div><div class="cv-help-h">${title}</div>${rows.map(([key, text]) => `<div class="cv-help-r"><kbd>${esc(key)}</kbd><span>${esc(text)}</span></div>`).join('')}</div>`).join('')}</div>`, '')
}
