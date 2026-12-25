export const RULES = {
  large: `LARGE DESIGN (over 25 parts, or more than one supply)

Plan before drawing
- Write a block table in PLAN.md: block, parts, input nets, output nets, supply, worst current
- Write a power tree: source, regulator, rail, load current, total. A regulator must carry its loads with 30% spare
- Write a pin map for every MCU, FPGA and connector before wiring. Check boot, reset, strap and debug pins
- Fix net names first. One name per net: 3V3, not also 3.3V or VCC3V3. Bus names carry the block: ADC_SCK, FLASH_CS
- Mark open choices as highlights, do not guess

Build in this order, one block at a time
1. Power input and protection
2. Regulators
3. MCU with clock, reset, boot, debug
4. Each interface or sensor block
5. Outputs and connectors
After every block: \`check\`, \`review\`, fix, then start the next one

Over 40 parts, write one script per step (parts, schematic, placement, finish) so the design can be rebuilt

Limits of this tool
- Up to 8 copper layers with \`layers <pcb> 6\`, through vias only
- No length matching or controlled impedance. DDR and fast pairs need that review in KiCad, say so`,

  sch: `SCHEMATIC

Look, a reader must follow the circuit without asking
- One page tells one story: title over each block, equal gaps between blocks, blocks on shared rows and columns
- Signal runs left to right, supply on top, ground at the bottom. Never turn a ground or supply upside down
- Same circuit twice looks the same twice: same order, same spacing, same rotation
- Line parts up. Parts in a chain share one y, parts in a column share one x. Equal pitch in a row of capacitors
- Wires short and straight, two bends at most. Move the part before you add a bend
- Ref and value stay readable and clear of wires, pins and other text. \`valPos\` and \`refPos\` in the JSON move them, as an offset from the part
- Net names say what the signal does: FAN_ON, not NET7. Active low ends in _N
- Values in one style: 4K7, 100nF, 10uF 25V. No empty value, no part name as a value
- \`render <sch> out.png --sheet 1\` after every block and open the image. Fix what looks crowded, crooked or uneven, then render again

Layout
- Everything stays inside the paper of its sheet. \`sheet <sch>\` lists the sheets with their origin and size
- Over 25 parts: one sheet per group of blocks, \`sheet <sch> add Power --paper A4\`. Then use \`--sheet Power --at x,y\`, measured from the top left corner of that sheet
- A wire never leaves its sheet. The same net label name on two sheets joins them
- Keep the bottom right 125 x 15mm free, the title block sits there
- One titled section per block (\`texts\`), about 12 parts or less each
- Put sections on a grid, 25mm or more apart. Inputs left, main ICs center, outputs right, supplies top, ground bottom
- Draw a circuit, not a parts list. Parts that work together sit together in signal order, joined by real orthogonal wires
- Place around the main part first: divider, filter, feedback, crystal, gate resistor and pull ups beside the pin they serve, in line with it
- \`connect\` draws the wire when both pins are close on one sheet. Place parts first, 10mm or more apart, then connect
- Net labels only between sections or sheets, for supplies, ground and buses. A label on every pin is wrong
- Old sheet with only labels: \`wire <sch>\` draws the wires and keeps every net
- Never write a script that puts a stub and a label on each pin. Scripts call \`connect\` or \`wirePins\` from \`public/circuit/wire.js\`
- \`review <sch>\` lists local nets without a wire. Fix them before the next block
- No wire through a symbol, no four way crossing that should join, no text on text
- Keep every pin on the 1.27mm grid

Circuit
- Every IC supply pin gets its own 100nF to ground, plus one 1uF to 10uF per rail and IC
- Regulator input and output capacitors come from the datasheet, with voltage rating at least 1.5 times the rail
- Pull ups on I2C, open drain, reset and chip select. Fixed level on every enable, boot and address pin
- ESD part and series resistors on every connector that leaves the board
- Reverse polarity, fuse and surge protection on power inputs
- Unused inputs tied, unused outputs left open on purpose
- Diode, LED, electrolytic and MOSFET direction checked pin by pin against the datasheet
- Regulator feedback divider gives the wanted voltage, write the numbers in PLAN.md
- Flyback diode on every relay, motor and coil. Gate resistor and gate pull down on every MOSFET
- LED, base and gate resistor values are calculated, not copied
- Split analog and digital supplies with a ferrite or its own regulator, one ground net
- Test point on every rail, reset and main bus
- Put the voltage rating in the value: 10uF 25V

Net classes, set before the board
- \`class <sch> power --nets 5V,3V3,VBUS --width 0.5\`
- \`class <sch> motor --nets "MOTOR_*" --width 2 --clearance 0.3\`
- \`class <sch> usb --nets "USB_D*" --width 0.25 --priority 0\` routes first
- A class clearance larger than the pad gap of its own parts cannot be routed, keep it for high voltage parts with wide pads
- \`class <sch> pair --nets "USB_D*" --match 0.5\` warns when track lengths differ by more than 0.5mm
- Router, check and pour follow the classes. \`sync\` copies them to the board`,

  pcb: `BOARD

The user edits this board too
- Tracks and vias with \`hand\` or \`locked\` belong to the user. \`show\` prints how many there are
- clean, polish and autoroute keep them. Never use \`--all\`, delete, move or redraw them unless the user asks
- If one breaks a rule or makes a short, leave it, name the track and the spot, and offer a fix
- Read the file again before each change, the user may have edited it

Placement decides the result, spend the time here
1. Outline, mounting holes, connectors and anything the case fixes
2. Noisy power stages in one corner near the input, sensitive analog in the opposite one
3. Main ICs, turned so buses do not cross
4. Capacitors within 3mm of their pin, crystal within 5mm of the MCU
5. The rest, block by block as in the schematic
- 1.5mm between small parts, 2.5mm around ICs, 5mm around connectors
- Regulator loop of input capacitor, switch and inductor as small as possible
- Hot parts apart from each other and from sensors and electrolytics
- Parts of one kind in straight rows with equal pitch and the same rotation. Refs readable from one or two sides only
- Connectors at the edge, facing out, with the opening on the edge. Buttons, LEDs and displays where a hand or eye reaches them
- Pin 1, plus and polarity marks visible with the part mounted. Connector pins named on silkscreen
- No ref on a pad, under a part or over another ref
- \`review\` must be clean before any routing
- \`render <pcb> out.png\` and \`render <pcb> out.png --3d\` before routing. Open both. Uneven rows, tilted parts or a big empty corner next to a crowd means place again

Track width, 1oz copper
- Signals under 0.3A: 0.2 to 0.25mm
- 0.3 to 0.5A: 0.35 to 0.5mm
- 0.5 to 1A: 0.5 to 0.8mm
- 1 to 2A: 1 to 1.5mm
- 2 to 3A: 1.5 to 2.5mm
- 3 to 5A: 2.5 to 3.5mm, or a pour on both layers with vias
- One 0.3mm via per 0.5A

Fab rules
- \`fab <pcb> --profile jlcpcb|jlcpcb-multi|standard|single|handmade\` loads a preset, more flags change single values. \`fab <pcb>\` shows them. Keep the profile the user picked
- \`single\` is one copper layer: bottom side tracks, no vias, through hole parts on top, wire links for crossings

JLCPCB 2 layer limits
- Clearance 0.2mm, never under 0.127mm. Board edge 0.3mm
- Via 0.6mm with 0.3mm drill. Hole to hole 0.5mm. No via in pad

Route in this order
1. \`pour <pcb> --layer both --net GND\` first. The router then drops ground vias by itself
2. \`route\` for USB, clocks, crystal, RF, sense and switching nodes. Short, one layer, no vias
3. \`autoroute\` for the rest. It moves its own tracks when stuck and keeps yours
4. Anything left open: move parts and run \`autoroute --reroute\`. Do not squeeze widths or clearance
- USB and other pairs side by side, same length, ground below without a gap
- Never cut the ground under a fast or analog signal
- Give the ground pour a way around every long track on B.Cu
- Copper in one area only: \`zone <pcb> add "x,y x,y x,y" --net GND\`. It flows around other nets, keeps \`--clearance\` and drops copper thinner than \`--min-width\`. The smaller zone wins where two nets overlap

Multilayer, for BGA and DDR
- \`layers <pcb> 4|6|8\` before any copper. Through vias only, inner layers In1.Cu..
- Fab rules get finer on their own: 0.1mm clearance and track, 0.45/0.2 via. \`fab <pcb>\` changes them
- Pour solid GND on In1.Cu and on the layer before B.Cu: \`pour <pcb> --layer In1.Cu,In4.Cu\`
- The router keeps signals off inner layers with a pour when it can
- No length matching or impedance control, say so and review those in KiCad

Copper quality, \`check\` warns on each of these
- Only 0, 45 and 90 degree runs. Rows of parts must line up, a pad 0.1mm off makes a crooked track. Run \`align\` before routing
- One width per run. Change width only at a pad or where a branch leaves a wider track
- Tracks end on the pad center. A wide track never ends on a thinner one, the round end pokes out
- No tiny jogs, no turns sharper than 90 degrees
- Heavy trunks: draw them first with one width, end them on a pad, set \`locked\` on the track. \`polish\` keeps locked tracks
- A sense branch on a mains or battery trunk is a thin track from the trunk, not a thick one that shrinks on the way
- \`polish <pcb>\` redraws bad runs and keeps every gap

Track corners
- \`style <pcb> curved|straight|mixed\` sets the whole board. Router, clean and polish keep it
- curved: round corners. straight: sharp corners on 45 and 90 degree runs. mixed: power, fast and wide tracks curved, the rest straight. Wide is 0.5mm up and 1.5 times the thinnest class
- One net only: \`style <pcb> straight --nets "LED_*,RESET"\`. \`mixed --nets\` gives the net back to the board style
- straight changes corners only. Runs off 45 degrees need \`polish\`

Gaps
- \`gap <pcb> 0.762\` sets the least track to track gap for hand made boards
- \`fanout <pcb> 8 --width 0.3 --gap 0.18\` allows thin tracks and small gaps only near fine pitch parts. Mains isolation is never relaxed
- \`class <sch> mains --isolation 6.5\` keeps other nets away from mains tracks. Two classes with isolation and no side count as the same side

Isolated supplies
- Every isolated side has its own net names, supply and ground: 5V and GND, 5V_ISO1 and GND_ISO1, 5V_ISO2 and GND_ISO2. Never reuse GND across a barrier
- One class per side with its own name: \`class <sch> iso1 --nets "*_ISO1" --isolation 3 --side iso1\`. Router, pour, check and KiCad export keep the gap between all sides
- One pour or zone per side, with the ground of that side
- Cross only through isolated converters, optocouplers, digital isolators and safety capacitors
- Capacitors return to the ground of their own side. \`review\` lists supplies without a source and grounds without a gap

Mains, 110 to 240V AC
- 3mm or more between live and neutral
- 6.5mm or more between mains and low voltage, with a milled slot when space is tight
- Cross only through parts rated for reinforced isolation
- No pour under or near mains. Tell the user it needs review by a qualified person`,

  parts: `PARTS AND 3D

Choosing
- \`search\` first, then \`part <id>\` to compare pins with the datasheet. Never guess a pin order, SOT-23 and TO-92 parts differ by maker
- Symbol pins, footprint pads and the bought part must agree: number, name, count
- Prefer a kicad: footprint over a new one

New part with \`mkpart\`
- Symbol: \`{ kind: "symbol", prefix: "U", footprint, desc, pins: [{ num, name, x, y, type }], draw }\`. Pins on the 1.27mm grid, inputs left, outputs right, supply top, ground bottom. type is input, output, power_in, power_out, passive or no_connect, the check uses it
- Footprint: \`{ kind: "footprint", desc, pads: [{ num, x, y, w, h, shape, drill }], draw }\`. Origin in the middle, pad 1 is rect. Drill is lead plus 0.2 to 0.3mm, ring 0.3mm or more
- draw is the real body outline seen from above, the 3D size comes from it. draw shapes: \`{ t: "rect", x, y, w, h }\`, \`{ t: "circle", x, y, r }\`, \`{ t: "line", pts }\`

3D
- \`models <pcb>\` lists the shape of every part. Fix each line that needs a better shape
- The shape comes from the footprint name, so name it by its package: DIP8, SOIC8, TO220, TO126, TO92, CP_Radial_D10, C_Disc, R_Axial, PinHeader_1x4, TerminalBlock, JST_XH, Relay, Buzzer, Crystal_HC49, Heatsink, WireLink, MountingHole
- Special parts: \`import <file>.wrl\`, then \`set <pcb> <ref> --model <name>\`. Units and origin follow the KiCad package
- \`render <pcb> out.png --3d\` and open it. Size, height, direction and side must look like the real part. Connectors face out, nothing floats or cuts into another part
- The enclosure uses these heights. A wrong height gives a wrong case`,

  finish: `FINISH, in this order

1. \`clean <sch>\` then \`check <sch>\` and \`review <sch>\`
2. \`sync\`, then \`clean <pcb>\`. Use \`--dry\` to only see what would change
3. \`polish <pcb>\`, then \`check <pcb> --passes 3\` must show 0 errors, 0 unrouted and 0 copper warnings
4. \`review <pcb>\` and \`models <pcb>\`. Fix each line or tell the user why it stays
5. \`render\` every sheet, the board, and the board with \`--3d\`. Open every image and look at it like a customer would
6. \`export\` gerber, bom and kicad

clean removes duplicate copper, loose ends, one sided vias, loops and needless bends, joins split tracks and widens supply tracks where there is room. A step that adds an error or opens a net is undone. It never moves parts, and it keeps what the user drew by hand
Report real numbers from check. Never call a board ready with errors or open nets`
}

export const projectNotes = (name, cli) => `# ${name}: circuit project

Design files are JSON: \`${name}.ahsch\` (schematic), \`${name}.ahpcb\` (board). The canvas reloads when they change.

Use the CLI, \`node "${cli}"\` (run it without arguments for all commands):

1. \`rules\` first, and follow it. It always prints the current design rules. One part only: \`rules large|sch|pcb|parts|finish\`
2. \`show <file>\`. Read every HIGHLIGHT line, it is the user pointing at things. Tracks with \`hand\` are the user's own, keep them
3. \`search <words>\` before adding, never guess part ids or pin numbers
4. Schematic: \`sheet\`, \`add\`, \`connect\`, \`set\`, \`class\`, \`check\`, \`review\`
5. Board: \`sync\`, \`set --at\`, \`review\`, \`pour\`, \`zone\`, \`route\`, \`autoroute\`, \`style\`, \`clean\`, \`check\`
6. Part from other software: \`import <file>\` takes KiCad .kicad_sym .kicad_mod .lib .mod, Eagle or Fusion .lbr, EasyEDA .json and 3D .wrl, saved for all projects
7. Part missing: write its JSON and \`mkpart\`, it is saved for all projects. Take pins and pads from the datasheet
8. Finish: \`export kicad|gerber|bom <outdir> --sch f --pcb f\`

Look at your work: \`render <file> out.png\` after every block, \`--3d\` for the board. Open the image, fix, render again. \`models\` lists the 3D shapes.

Done means: check 0 errors and 0 unrouted, review clean or explained, images look tidy. Report the real numbers.

\`versions/\` holds saved older versions. Never edit it, work on the files in this folder.

Edit JSON directly only for what the CLI cannot do. Units are mm, y points down.
`
