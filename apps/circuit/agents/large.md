LARGE DESIGN (over 25 parts, or more than one supply)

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
After every block: `check`, `review`, fix, then start the next one

Over 40 parts, write one script per step (parts, schematic, placement, finish) so the design can be rebuilt

Limits of this tool
- Up to 8 copper layers with `layers <pcb> 6`, through vias only
- `validate` covers impedance, delay, skew, heat and voltage drop. It does not cover crosstalk, EMC, hold time or eye diagrams, say so for DDR and links over 1 Gbit/s
