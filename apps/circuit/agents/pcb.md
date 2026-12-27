BOARD

The user edits this board too
- Tracks and vias with `hand` or `locked` belong to the user. `show` prints how many there are
- clean, polish and autoroute keep them. Never use `--all`, delete, move or redraw them unless the user asks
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
- `review` must be clean before any routing
- `render <pcb> out.png` and `render <pcb> out.png --3d` before routing. Open both. Uneven rows, tilted parts or a big empty corner next to a crowd means place again

Outline and single pads
- `outline <pcb> 60 40` for a rectangle, `outline <pcb> "0,0 60,0 60,30 40,30 40,40 0,40" --radius 2` for any shape
- `pad <pcb> --at 10,12 --shape rect --size 1.7 --drill 1 --net 5V` for a loose wire or test pad. Without `--drill` it is SMT
- Loose pads stay out of the BOM and the schematic. Use a real footprint for a part

Track width, 1oz copper
- Signals under 0.3A: 0.2 to 0.25mm
- 0.3 to 0.5A: 0.35 to 0.5mm
- 0.5 to 1A: 0.5 to 0.8mm
- 1 to 2A: 1 to 1.5mm
- 2 to 3A: 1.5 to 2.5mm
- 3 to 5A: 2.5 to 3.5mm, or a pour on both layers with vias
- One 0.3mm via per 0.5A

Fab rules
- `fab <pcb> --profile jlcpcb|jlcpcb-multi|standard|single|handmade` loads a preset, more flags change single values. `fab <pcb>` shows them. Keep the profile the user picked
- `single` is one copper layer: bottom side tracks, no vias, through hole parts on top, wire links for crossings

JLCPCB 2 layer limits
- Clearance 0.2mm, never under 0.127mm. Board edge 0.3mm
- Via 0.6mm with 0.3mm drill. Hole to hole 0.5mm. No via in pad

Route in this order
1. `pour <pcb> --layer both --net GND` first. The router then drops ground vias by itself
2. `route` for USB, clocks, crystal, RF, sense and switching nodes. Short, one layer, no vias
3. `autoroute` for the rest. It moves its own tracks when stuck and keeps yours
4. Anything left open: move parts and run `autoroute --reroute`. Do not squeeze widths or clearance
- USB and other pairs side by side, same length, ground below without a gap
- Never cut the ground under a fast or analog signal
- Give the ground pour a way around every long track on B.Cu
- Copper in one area only: `zone <pcb> add "x,y x,y x,y" --net GND`. It flows around other nets, keeps `--clearance` and drops copper thinner than `--min-width`. The smaller zone wins where two nets overlap

Multilayer, for BGA and DDR
- `layers <pcb> 4|6|8` before any copper. Through vias only, inner layers In1.Cu..
- Fab rules get finer on their own: 0.1mm clearance and track, 0.45/0.2 via. `fab <pcb>` changes them
- Pour solid GND on In1.Cu and on the layer before B.Cu: `pour <pcb> --layer In1.Cu,In4.Cu`
- The router keeps signals off inner layers with a pour when it can
- `impedance <pcb> 50` gives the track width, `tune <pcb> <class>` makes lengths equal

Real world limits, `validate` needs them. Set them on the schematic before routing, `sync` copies them
- Numbers come from the datasheet or the user. Never invent a power, current or limit
- `stackup <pcb>` shows the build. Set the real one of the fab with `--heights` and `--er` for controlled impedance
- `class <sch> usb --nets "USB_D*" --diff 90 --skew 100 --rise 4`, `class <sch> rf --nets ANT --impedance 50`
- `class <sch> spi --nets "SPI_*" --clock 20 --output 8 --setup 5`, `class <sch> bus --nets "D*" --rise 2 --skew 50`
- `class <sch> 5v --nets 5V --current 2 --drop 0.1`
- `heat <pcb> U1 --watts 0.8 --rth 35 --max 125 --min -40`, rth is junction to board. `--watts 0` for a part that stays cold
- `env <pcb> --temps -20,25,60 --air open|fan|sealed --altitude 1500`: ask the user where the board will live
- Same line for the place: `--humidity 60 --coated yes|no`, `--psd 0.04` in g²/Hz or `--sine 5` in g, both 0 when it stands still, `--mount holes|edges`
- Hold time: `--hold 1 --output-min 2` in ns on the clock class. Crosstalk: `--rise` in ns on every fast class, `--noise 5` for a stricter limit in %
- EMC: `--clock 50 --rise 1 --swing 3.3` on the clock class. It checks the board alone, cables and the case need a lab
- Humidity: `--voltage 325` on classes above 30 V, the peak value. `weight <pcb> T1 40` in grams for heavy parts
- `validate <pcb> --checks heat,emc` runs only these. Before you say done run all of them
- `validate <pcb>` runs every check at every temperature. `--temps` tries others without saving

Copper quality, `check` warns on each of these
- Only 0, 45 and 90 degree runs. Rows of parts must line up, a pad 0.1mm off makes a crooked track. Run `align` before routing
- One width per run. Change width only at a pad or where a branch leaves a wider track
- Tracks end on the pad center. A wide track never ends on a thinner one, the round end pokes out
- No tiny jogs, no turns sharper than 90 degrees
- Heavy trunks: draw them first with one width, end them on a pad, set `locked` on the track. `polish` keeps locked tracks
- A sense branch on a mains or battery trunk is a thin track from the trunk, not a thick one that shrinks on the way
- `polish <pcb>` redraws bad runs and keeps every gap

Track corners
- `style <pcb> curved|straight|mixed` sets the whole board. Router, clean and polish keep it
- curved: round corners. straight: sharp corners on 45 and 90 degree runs. mixed: power, fast and wide tracks curved, the rest straight. Wide is 0.5mm up and 1.5 times the thinnest class
- One net only: `style <pcb> straight --nets "LED_*,RESET"`. `mixed --nets` gives the net back to the board style
- straight changes corners only. Runs off 45 degrees need `polish`

Gaps
- `gap <pcb> 0.762` sets the least track to track gap for hand made boards
- `fanout <pcb> 8 --width 0.3 --gap 0.18` allows thin tracks and small gaps only near fine pitch parts. Mains isolation is never relaxed
- `class <sch> mains --isolation 6.5` keeps other nets away from mains tracks. Two classes with isolation and no side count as the same side

Isolated supplies
- Every isolated side has its own net names, supply and ground: 5V and GND, 5V_ISO1 and GND_ISO1, 5V_ISO2 and GND_ISO2. Never reuse GND across a barrier
- One class per side with its own name: `class <sch> iso1 --nets "*_ISO1" --isolation 3 --side iso1`. Router, pour, check and KiCad export keep the gap between all sides
- One pour or zone per side, with the ground of that side
- Cross only through isolated converters, optocouplers, digital isolators and safety capacitors
- Capacitors return to the ground of their own side. `review` lists supplies without a source and grounds without a gap

Mains, 110 to 240V AC
- 3mm or more between live and neutral
- 6.5mm or more between mains and low voltage, with a milled slot when space is tight
- Cross only through parts rated for reinforced isolation
- No pour under or near mains. Tell the user it needs review by a qualified person
