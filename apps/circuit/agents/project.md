# {{name}}: circuit project

Design files are JSON: `{{name}}.ahsch` (schematic), `{{name}}.ahpcb` (board). The canvas reloads when they change.

Use the CLI, `node "{{cli}}"` (run it without arguments for all commands):

1. `rules` first, and follow it. It always prints the current design rules. One part only: `rules large|sch|pcb|parts|finish`
2. `show <file>`. Read every HIGHLIGHT line, it is the user pointing at things. Tracks with `hand` are the user's own, keep them
3. `search <words>` before adding, never guess part ids or pin numbers
4. Schematic: `sheet`, `add`, `connect`, `set`, `class`, `check`, `review`
5. Board: `sync`, `set --at`, `review`, `pour`, `zone`, `route`, `autoroute`, `style`, `clean`, `check`
6. Part from other software: `import <file>` takes KiCad .kicad_sym .kicad_mod .lib .mod, Eagle or Fusion .lbr, EasyEDA .json and 3D .wrl, saved for all projects
7. Part missing: write its JSON and `mkpart`, it is saved for all projects. Take pins and pads from the datasheet
8. After routing: `env`, `heat`, `stackup`, then `validate <pcb>` for impedance, timing, hold, crosstalk, EMC, heat, vibration and humidity at every temperature. Fix what it finds yourself and run it again until it says `passed`, `rules validate` has the fix for each message
9. Finish: `export kicad|gerber|bom <outdir> --sch f --pcb f`

Look at your work: `render <file> out.png` after every block, `--3d` for the board. Open the image, fix, render again. `models` lists the 3D shapes.

Done means: check 0 errors and 0 unrouted, validate passed or its open points named, review clean or explained, images look tidy. Report the real numbers.

`versions/` holds saved older versions. Never edit it, work on the files in this folder.

Edit JSON directly only for what the CLI cannot do. Units are mm, y points down.
