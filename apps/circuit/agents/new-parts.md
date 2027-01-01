NEW PART, so it works in the sheet, in the simulation and on the live 3D board
A part is done when all seven fit. `node --test tests/sim-rules.test.js tests/sim-blocks.test.js` fails when one is missing

1. Symbol: pins with the number and name of the datasheet, on the 1.27mm grid. `prefix` by kind, and J or P for a plug: the supply current enters the board at plugs
2. Footprint: pad numbers equal to the pin numbers. Name it by its package, like R_0805, SOT-23 or TO-220, the 3D shape and the power a resistor may burn come from the name
3. Model: an engine model that fits, `design.js sim` lists them. Ready part: one line in `shared/sim/models.js`, own part of a project: `set <sch> <ref> --sim`. Every port needs a pin, other pin names go into `aliases`
4. New model: `native/sim/library/models/<name>.vams`, then `npm run sim` and `npm run sim:test`
   - What the user works by hand is a parameter with `kit_live`: `momentary` for a button, `toggle` for a switch, `slider` from 0 to 100 for a knob, light or sensor, and `desc` as its name. Then it can be used on the symbol and on the 3D part without more code
   - What the user sees or hears is an output: `glow`, `glow_r`, `glow_g`, `glow_b`, `light`, `state`, `angle`, `rpm`, `sound`. A `color` parameter tints the glow
   - A supply pin is a port named `vcc` or `vdd`, the pin states read high and low from it
   - Port currents add up to zero, or the currents in the copper are wrong
   - Warn with `over rating` when a limit of the datasheet is passed
5. Energy: a model that gives power goes into `SOURCES` in `shared/sim/probe.js`, one that only stores it into `STORES`. Every other model turns its volts times amps into heat on the board
6. Heat: `heat <pcb> <ref> --watts --rth --max` with the numbers of the datasheet. Without `rth` the live board shows only the temperature of the board under the part, without `max` it cannot warn
7. Display: a face in `ui/screens.js` and its size in `ui/simsheet.js`, like the other displays

Check it: a small sheet with a known answer, calculated by hand, and compare with `circuit.simulate`. Then `board=<name>.ahpcb` for the heat, and press Simulate in the 3D view once: dots run, the part warms, its control works

LIVE BOARD, what is behind the colors
- Voltage, Current, Drop, Resistance, Heat, Magnetic, Harmonics, each with its scale. Mouse over copper or a part gives the values, a click on a problem goes there
- Copper is a network of the real tracks, vias and areas. Heat is the temperature after it has settled, not the warm up. Magnetic is the field of the currents, 1 to 30 mm above the board
- Not in it: resistance inside capacitors and coils, stray field of coils, cores and motors, radio waves, parts without a model. Light of an LED counts as heat, package ratings are typical values. Say so, and measure the first real board
