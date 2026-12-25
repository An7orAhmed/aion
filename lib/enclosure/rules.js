import { COMMON_FIELDS, SHAPES, SHELL, SHELL_FIELDS } from '../../public/enclosure/model.js'

const rangeOf = field => {
  if (field.type === 'choice') return field.options.join('|')
  if (field.type === 'list') return `${field.names ? field.names.join(',') : 'a,b'} in ${field.min}..${field.max}`
  if (field.type === 'points') return '"r,z r,z ..."'
  if (field.type === 'text') return 'text'
  return `${field.min}..${field.max}`
}
const line = (field, value) => `  ${field.key.padEnd(10)} ${field.label}: ${rangeOf(field)}${value !== undefined ? `, default ${value === null ? 'auto' : JSON.stringify(value)}` : ''}${field.auto ? ', auto allowed' : ''}`

export const RULES = {
  look: `LOOK, turn the wish of the user into a form
- Read the request, photos and sketches first. Name the form in one line before building: outline, edges, proportions, colors, one accent
- Pick the outline: rect (most products), round (sensors, hubs), board (tight fit), path (own SVG outline in mm)
- Soft look: corner 8 to 14, edge 3 to 5 round. Technical look: corner 2 to 4, edge 1 to 2 chamfer. Slim look: lower head, taper 2 to 6
- One accent is enough: a recessed panel, a groove, a vent field, a colored knob. Line up ports, text and vents on shared centers
- Proportions first: outline and height, then edges, then details. No detail saves a bad box
- Repeat few sizes: one edge radius family, one vent rib, one text height, one margin on the whole case
- Group what belongs together: ports on the back or one side, controls and display on the front or top. Leave the other faces calm
- Openings follow the port: 0.4 to 0.6 mm wider on each side, same corner style, all on one height line
- Text names every port and control, same size and baseline, engraved. No decoration without a reason
- Screws on the bottom, mirrored positions. No visible seam on the front when the split can move
- Keep even margins: text and vents 4 mm or more from edges
- Contrast base and lid with \`shell colors.base=#RRGGBB colors.lid=#RRGGBB\`
- Always look at your work: \`render <file> out.png\` and open the image. Compare it with the request, fix, render again`,

  build: `BUILD
- The case is only as good as the board model. Run \`models <pcb>\` of the circuit CLI first, a plain box may have a wrong height
- Cables need room: 15 mm behind a plug opening, 25 mm for a screw terminal
- Keep 1 mm air around parts and 3 mm over hot parts or tall capacitors
- Work in rounds: shell, look. Openings, look. Details, look. Never add ten items before a render
- Units mm. Origin is the board center (case center without a board). x right, y back, z up from the case bottom
- Faces: front (low y), back, left, right, top, bottom. On a side face at=along,height. On top or bottom at=x,y. Always world coordinates
- Start: \`new\`, then \`board\` to see parts, heights and connectors, then \`shell\`, \`openings\`, items, \`check\`, \`render\`
- An item with ref=J1 follows that part when the board changes. at is then an offset. Use it for every port, LED, button and display
- Known connectors, switches, fans and displays: \`add <file> port port=usb-c on=back at=0,8\`. \`rules fields\` lists them, compare with the datasheet and use spare= for more air
- op=cut goes through the wall unless depth is set. op=add stands out from the face, inside=true builds on the inner side
- mirror=x|y|xy copies to the other side. repeat=columns,rows,dx,dy makes a grid
- Items run in list order. Change what exists with \`set\`, do not add a second item over the first
- Own parts (knob, button cap, stand, bracket, clip): \`part <file> add knob at=60,0,0\`, then items with part=knob. Their coordinates are local, at= only moves the part in the view
- Without a case (only own parts): \`new <file> --free\`
- The user edits the same file by hand. Read it again before a change and keep their items`,

  print: `PRINT
- Walls 2.4 for normal, 1.6 for small light, 3.0 for heavy boxes. Never under 1.2
- Fit gap 0.2 for a tuned printer, 0.3 for others. Holes for shafts and buttons need 0.4 more
- Base prints floor down, lid prints roof down. Raised shapes on the lid top lift it off the bed: engrave there (depth 0.6) or accept supports
- Text: letter height 5 or more, stroke 0.5 or more
- Vents: opening 2, rib 2 or more. Slots on side walls stand upright
- Snap closes small boxes, add shell pry=14 so it can be opened. Use board screws when the board has 3 or more holes, corner screws for heavy boxes. thread=insert for boxes opened often
- Rubber feet: cylinder op=cut on=bottom d=10 depth=1 mirror=xy, away from the screws
- Mains voltage: no openings under 8 mm from live parts, vents 2 mm or less, screws not snap, print in a flame rated material, and tell the user to have it checked
- Hot parts: vents low on one side and high on the other, PETG or ABS`,

  finish: `FINISH
1. \`check\` shows 0 errors. Explain every warning you leave
2. Every connector, button, LED, display and the USB plug body can be reached. Lid and base go together without hitting a part
3. \`render\` closed, with \`--explode\`, and with \`--section 0\`, and look at each image
4. \`export <file> 3mf <outdir>\` for a colored plate, \`stl\` for one file per part
5. Tell the user: outer size, screws to buy, supports needed or not`,

  get fields() {
    return `FIELDS
shell
${SHELL_FIELDS.map(field => line(field, SHELL[field.key])).join('\n')}
  colors.base colors.lid  #RRGGBB
every item
  op cut|add, on face, part base|lid|shell|own part, ref part on the board, at, rot x,y,z (free items), mirror, repeat, inside, off, name
${COMMON_FIELDS.map(field => line(field)).join('\n')}
${Object.entries(SHAPES).map(([type, { label, fields, defaults, only }]) => `${type}: ${label}${only ? `, always ${only}` : ''}\n${fields.map(field => line(field, defaults[field.key])).join('\n')}`).join('\n')}`
  }
}

export const caseNotes = (name, cli) => `## Enclosure

\`${name}.ahcase\` is the 3D printed case, parametric JSON. The canvas reloads when it changes.

Use the CLI, \`node "${cli}"\` (run it without arguments for all commands):

1. \`rules\` first, and follow it. One part only: \`rules look|build|print|finish|fields\`
2. \`show <file>\` and \`board <file>\` before a change
3. \`shell\`, \`openings\`, \`add\`, \`set\`, \`remove\`, \`part\`
4. \`render <file> out.png\` and look at the image after every step
5. \`check <file>\`, then \`export <file> 3mf <outdir>\`
`
