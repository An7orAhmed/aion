const setupOf = ({ air, altitude, wind }) => `${air} air${air === 'fan' ? ` ${wind}m/s` : ''}${altitude ? `, ${altitude}m high` : ''}`
const pairs = values => Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', ')

export function reportLines(out) {
  return [
    `result: ${out.result}`,
    ...out.issues.map(({ level, text }) => `${level}: ${text}`),
    ...out.missing.map(text => `not checked: ${text}`),
    `setups: ${out.environment.temps.join(', ')}°C, ${setupOf(out.environment)}`,
    ...out.impedance.map(({ net, kind, target, tolerance, setups, off, length }) => `impedance ${net} ${kind} ${target}Ω ±${tolerance}: ${setups.map(({ celsius, ohms, low, high }) => `${celsius}°C ${ohms ? `${ohms}Ω (${low} to ${high})` : 'no return path'}`).join(', ')}, ${off} of ${length}mm off`),
    ...out.timing.map(row => row.net ? `timing ${row.net} ${row.path}: ${row.mm}mm, ${row.vias} vias, ${Object.entries(row.ps).map(([celsius, ps]) => `${celsius} ${ps}ps`).join(', ')}` : `timing class ${row.class} ${row.clock}: ${row['margin ps']}ps margin, slowest ${row.slowest}`),
    ...out.heat.map(({ air, 'inside box': inside, watts, board, at, parts, rails }) => `heat at ${air}°C${inside === undefined ? '' : `, ${inside}°C inside the box`}: board ${board}°C at ${at.join()} with ${watts}W${Object.keys(parts).length ? `, parts ${pairs(parts)}` : ''}${Object.keys(rails).length ? `, tracks ${Object.entries(rails).map(([net, { rise, mV }]) => `${net}${rise === undefined ? '' : ` +${rise}°C`}${mV === undefined ? '' : ` ${mV}mV`}`).join(', ')}` : ''}`),
    `stackup: ${out.stackup.source}`,
    `never covered: ${out['not covered'].join(', ')}`
  ]
}

export const validationHints = ({ issues, missing }) => [...issues, ...missing.map(text => ({ level: 'info', text: `Not checked: ${text}`, ids: [] }))]
