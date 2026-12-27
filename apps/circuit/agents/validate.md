VALIDATE AND FIX, run it yourself after every routing or change of a board. Do not wait until the user asks

1. Set the place with `env`, ask the user once where the board will live. Take limits, power and weight from datasheets
2. `validate <pcb>`, all checks
3. `not checked`: find the number in the datasheet, set it, run again. Ask the user only for what no datasheet has
4. `failed` or a warning: fix the board yourself with the table, worst first, one kind at a time
5. After each fix `check <pcb>` and then `validate <pcb> --checks <the one you fixed>`. A fix that adds an error is taken back
6. When all are fixed run the full `validate <pcb>` again, one fix can break another
7. Stop when it says `passed`, or after 5 rounds without progress. Then tell the user what is left, why, and what you suggest

| Says | Fix, the first one that fits |
|---|---|
| Impedance | the width it names with `class --width`, route the net again. No return path: solid GND on the next layer, no split under the track |
| Skew | `tune <pcb> <class>`, then `check` |
| Timing | shorter path, parts closer, slower clock only when the user agrees |
| Hold | longer data track or shorter clock track |
| Crosstalk | wider gap with `class --clearance`, shorter parallel run, GND between, other layer. Over each other: cross at 90° |
| EMC loop, no ground | GND pour under the whole track, no split. Layer change: GND via within 3mm. Edge: move the track 1mm in |
| EMC over the limit | shorter clock track, closer ground, series resistor of 22 to 47Ω at the source on the schematic |
| Current, Drop | wider track with `class --width`, a pour, shorter path, more vias |
| Heat | copper pour and thermal vias under the part, more room between hot parts, heatsink |
| Cold | a part for that temperature, ask the user |
| Vibration | mounting hole near the part, move big or heavy parts to a hole or edge, thicker board |
| Humidity | tell the user it needs coating or a dry case. Set `--coated yes` only when the user says so |
| Spacing | more gap with `class --isolation`, a slot is not seen by this check |

Never do this to get a pass
- Change a limit, power, current, voltage, rise time, temperature or place that is right
- Leave out a check with `--checks` and call the board passed
- Invent a number that is missing
- Move parts with a fixed place or tracks the user drew by hand without asking
Report: the result of the last full run, what you changed, and what is still open
