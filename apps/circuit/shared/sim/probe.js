import { GROUND } from './netlist.js'

export const SOURCES = new Set(['vsource', 'isource', 'battery', 'solar_cell', 'bsource', 'clock', 'vcvs', 'vccs', 'cccs', 'ccvs', 'power'])
export const STORES = new Set(['capacitor', 'inductor', 'coupled_inductors', 'crystal'])

export function createProbe({ netlist, links, owners, nets }, layout) {
  const nodeColumns = new Map(layout.names.slice(0, layout.nodeCount).map((name, index) => [name, 1 + index]))
  const nodesOf = new Map(netlist.instances.map(({ name, nodes }) => [name, nodes]))
  const models = new Map(netlist.instances.map(({ name, model }) => [name, model]))
  const terminals = []
  const devices = []
  let column = 1 + layout.names.length
  for (const { name, ports, outputs } of layout.devices) {
    const pins = links[name]
    const ends = ports.map((port, index) => ({ port, current: column + index, volts: nodeColumns.get(nodesOf.get(name)[index]) ?? -1 }))
    if (pins) for (const { port, current } of ends) for (const key of pins[port] || []) terminals.push({ key, column: current, share: 1 / pins[port].length })
    const model = models.get(name)
    if (owners[name]) devices.push({ name, id: owners[name], model, isSource: SOURCES.has(model), hasHeat: !SOURCES.has(model) && !STORES.has(model), ends })
    column += ports.length + outputs.length
  }
  const voltsAt = (row, at) => at < 0 ? 0 : row[at]
  return {
    terminals,
    devices,
    columnOf: net => nodeColumns.get(nets[net]),
    netVolts: (row, net) => nets[net] === GROUND ? 0 : nodeColumns.has(nets[net]) ? row[nodeColumns.get(nets[net])] : NaN,
    pinCurrents(row) {
      const found = new Map()
      for (const { key, column: at, share } of terminals) found.set(key, (found.get(key) || 0) + row[at] * share)
      return found
    },
    wattsOf: (row, { ends }) => ends.reduce((sum, { current, volts }) => sum + voltsAt(row, volts) * row[current], 0),
    amps: (row, { ends }) => Math.max(0, ...ends.map(({ current }) => Math.abs(row[current])))
  }
}
