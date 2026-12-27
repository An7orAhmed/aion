FINISH, in this order

1. `clean <sch>` then `check <sch>` and `review <sch>`
2. `sync`, then `clean <pcb>`. Use `--dry` to only see what would change
3. `polish <pcb>`, then `check <pcb> --passes 3` must show 0 errors, 0 unrouted and 0 copper warnings
4. `validate <pcb>` must say `passed`. `failed`: fix and run again. `not checked`: get the missing numbers from the datasheet or ask the user, and report what stays open
5. `review <pcb>` and `models <pcb>`. Fix each line or tell the user why it stays
6. `render` every sheet, the board, and the board with `--3d`. Open every image and look at it like a customer would
7. `export` gerber, bom and kicad

clean removes duplicate copper, loose ends, one sided vias, loops and needless bends, joins split tracks and widens supply tracks where there is room. A step that adds an error or opens a net is undone. It never moves parts, and it keeps what the user drew by hand
Report real numbers from check. Never call a board ready with errors or open nets, or with a `validate` that failed. It is a calculation, a first board still needs to be measured
