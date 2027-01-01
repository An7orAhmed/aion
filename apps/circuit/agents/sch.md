SCHEMATIC
A part that is not in the library: `rules new` first

Look, a reader must follow the circuit without asking
- One page tells one story: title over each block, equal gaps between blocks, blocks on shared rows and columns
- Signal runs left to right, supply on top, ground at the bottom. Never turn a ground or supply upside down
- Same circuit twice looks the same twice: same order, same spacing, same rotation
- Line parts up. Parts in a chain share one y, parts in a column share one x. Equal pitch in a row of capacitors
- Wires short and straight, two bends at most. Move the part before you add a bend
- Ref and value stay readable and clear of wires, pins and other text. `valPos` and `refPos` in the JSON move them, as an offset from the part
- Net names say what the signal does: FAN_ON, not NET7. Active low ends in _N
- Values in one style: 4K7, 100nF, 10uF 25V. No empty value, no part name as a value
- `render <sch> out.png --sheet 1` after every block and open the image. Fix what looks crowded, crooked or uneven, then render again

Layout
- Everything stays inside the paper of its sheet. `sheet <sch>` lists the sheets with their origin and size
- Over 25 parts: one sheet per group of blocks, `sheet <sch> add Power --paper A4`. Then use `--sheet Power --at x,y`, measured from the top left corner of that sheet
- A wire never leaves its sheet. The same net label name on two sheets joins them
- Keep the bottom right 125 x 15mm free, the title block sits there
- One titled section per block (`texts`), about 12 parts or less each
- Put sections on a grid, 25mm or more apart. Inputs left, main ICs center, outputs right, supplies top, ground bottom
- Draw a circuit, not a parts list. Parts that work together sit together in signal order, joined by real orthogonal wires
- Place around the main part first: divider, filter, feedback, crystal, gate resistor and pull ups beside the pin they serve, in line with it
- `connect` draws the wire when both pins are close on one sheet. Place parts first, 10mm or more apart, then connect
- Net labels only between sections or sheets, for supplies, ground and buses. A label on every pin is wrong
- Old sheet with only labels: `wire <sch>` draws the wires and keeps every net
- Never write a script that puts a stub and a label on each pin. Scripts call `connect` or `wirePins` from `apps/circuit/shared/wire.js`
- `review <sch>` lists local nets without a wire. Fix them before the next block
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
- `class <sch> power --nets 5V,3V3,VBUS --width 0.5`
- `class <sch> motor --nets "MOTOR_*" --width 2 --clearance 0.3`
- `class <sch> usb --nets "USB_D*" --width 0.25 --priority 0` routes first
- A class clearance larger than the pad gap of its own parts cannot be routed, keep it for high voltage parts with wide pads
- `class <sch> pair --nets "USB_D*" --match 0.5` warns when track lengths differ by more than 0.5mm
- Router, check and pour follow the classes. `sync` copies them to the board
