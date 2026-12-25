## Enclosure

`{{name}}.ahcase` is the 3D printed case, parametric JSON. The canvas reloads when it changes.

Use the CLI, `node "{{cli}}"` (run it without arguments for all commands):

1. `rules` first, and follow it. One part only: `rules look|build|print|finish|fields`
2. `show <file>` and `board <file>` before a change
3. `shell`, `openings`, `add`, `set`, `remove`, `part`
4. `render <file> out.png` and look at the image after every step
5. `check <file>`, then `export <file> 3mf <outdir>`
