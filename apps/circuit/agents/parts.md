PARTS AND 3D

Choosing
- `search` first, then `part <id>` to compare pins with the datasheet. Never guess a pin order, SOT-23 and TO-92 parts differ by maker
- Symbol pins, footprint pads and the bought part must agree: number, name, count
- Prefer a kicad: footprint over a new one

New part with `mkpart`
- `rules new` is the list for a part that also works in the simulation and on the live 3D board. Follow all of it
- Symbol: `{ kind: "symbol", prefix: "U", footprint, desc, pins: [{ num, name, x, y, type }], draw }`. Pins on the 1.27mm grid, inputs left, outputs right, supply top, ground bottom. type is input, output, power_in, power_out, passive or no_connect, the check uses it
- Footprint: `{ kind: "footprint", desc, pads: [{ num, x, y, w, h, shape, drill }], draw }`. Origin in the middle, pad 1 is rect. Drill is lead plus 0.2 to 0.3mm, ring 0.3mm or more
- draw is the real body outline seen from above, the 3D size comes from it. draw shapes: `{ t: "rect", x, y, w, h }`, `{ t: "circle", x, y, r }`, `{ t: "line", pts }`

3D
- `models <pcb>` lists the shape of every part. Fix each line that needs a better shape
- The shape comes from the footprint name, so name it by its package: DIP8, SOIC8, TO220, TO126, TO92, CP_Radial_D10, C_Disc, R_Axial, PinHeader_1x4, TerminalBlock, JST_XH, Relay, Buzzer, Crystal_HC49, Heatsink, WireLink, MountingHole
- Special parts: `import <file>.wrl`, then `set <pcb> <ref> --model <name>`. Units and origin follow the KiCad package
- `render <pcb> out.png --3d` and open it. Size, height, direction and side must look like the real part. Connectors face out, nothing floats or cuts into another part
- The enclosure uses these heights. A wrong height gives a wrong case
