const setupOf = ({ air, altitude, wind }) => `${air} air${air === 'fan' ? ` ${wind}m/s` : ''}${altitude ? `, ${altitude}m high` : ''}`
const pairs = values => Object.entries(values).map(([name, value]) => `${name} ${value}`).join(', ')

export function reportLines(out) {
  return [
    `result: ${out.result}`,
    ...out.issues.map(({ level, text }) => `${level}: ${text}`),
    ...out.missing.map(text => `not checked: ${text}`),
    `checks: ${pairs(out.checks)}`,
    `setups: ${out.environment.temps.join(', ')}°C, ${setupOf(out.environment)}`,
    ...(out.impedance || []).map(({ net, kind, target, tolerance, setups, off, length }) => `impedance ${net} ${kind} ${target}Ω ±${tolerance}: ${setups.map(({ celsius, ohms, low, high }) => `${celsius}°C ${ohms ? `${ohms}Ω (${low} to ${high})` : 'no return path'}`).join(', ')}, ${off} of ${length}mm off`),
    ...(out.timing || []).map(row => row.net ? `timing ${row.net} ${row.path}: ${row.mm}mm, ${row.vias} vias, ${Object.entries(row.ps).map(([celsius, ps]) => `${celsius} ${ps}ps`).join(', ')}` : `timing class ${row.class} ${row.clock}: ${row['margin ps']}ps margin, slowest ${row.slowest}`),
    ...(out.hold || []).map(row => `hold ${row.class}: ${row.data} after ${row.clock}, ${Object.entries(row['margin ps']).map(([celsius, ps]) => `${celsius} ${ps}ps`).join(', ')} left`),
    ...(out.crosstalk || []).map(({ net, percent, from, length, assumed }) => `crosstalk ${net}: ${percent}% of the swing from ${from.join(' ')}, ${length}mm side by side${assumed ? `, assumed ${assumed}` : ''}`),
    ...(out.emc || []).map(row => `emission ${row.net}: ${row['uV/m']}µV/m at ${row.MHz}MHz in 3m, class B limit ${row.limit}, ${row['margin dB']}dB margin`),
    ...(out.vibration ? [`vibration: ${Object.entries(out.vibration.Hz).map(([celsius, hertz]) => `${celsius} ${hertz}Hz`).join(', ')} on ${out.vibration.supports}, moves ${out.vibration.mm}mm at ${out.vibration.g}g, ${out.vibration.closest.map(item => `${item.part} ${item['use %']}%`).join(', ')} of the limit`] : []),
    ...(out.humidity?.humidity === undefined ? [] : [`humidity ${out.humidity.humidity}%${out.humidity.dew === null ? '' : `: dew starts at ${out.humidity.dew}°C in 25°C air`}, ${out.humidity.coated ? 'coated' : 'not coated'}`]),
    ...(out.heat || []).map(({ air, 'inside box': inside, watts, board, at, parts, rails }) => `heat at ${air}°C${inside === undefined ? '' : `, ${inside}°C inside the box`}: board ${board}°C at ${at.join()} with ${watts}W${Object.keys(parts).length ? `, parts ${pairs(parts)}` : ''}${Object.keys(rails).length ? `, tracks ${Object.entries(rails).map(([net, { rise, mV }]) => `${net}${rise === undefined ? '' : ` +${rise}°C`}${mV === undefined ? '' : ` ${mV}mV`}`).join(', ')}` : ''}`),
    `stackup: ${out.stackup.source}`,
    `never covered: ${out['not covered'].join(', ')}`
  ]
}

export const validationHints = ({ issues, missing }) => [...issues, ...missing.map(text => ({ level: 'info', text: `Not checked: ${text}`, ids: [] }))]
