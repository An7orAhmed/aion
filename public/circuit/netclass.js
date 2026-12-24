const POWER = /^(vcc|vdd|3v3|3\.3v|5v|12v|24v|48v|vbus|vin|vout|vbat|gnd|pgnd|agnd|dgnd|pwr|avdd|dvdd|\+\d|-\d)/i
const HIGH_CURRENT = /^(ac_|mains|line|neutral|hot|load|out_|triac|relay|motor|heater|hv|220v|230v|110v|120v)/i
const GROUND = /^([apd]?gnd|vss|0v)/i
const SENSITIVE = /^(usb|d[_+-]?[pn]$|.*_(p|n)$|clk|sck|scl|mclk|xtal|osc|ant|rf|vref|sense|fb$)/i

export const isGround = net => GROUND.test(net || '')
export const isPower = net => POWER.test(net || '') || HIGH_CURRENT.test(net || '') || GROUND.test(net || '')

const matches = (pattern, net) => pattern.includes('*')
  ? new RegExp(`^${pattern.split('*').map(piece => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i').test(net)
  : pattern.toLowerCase() === net.toLowerCase()

export function classOf(design, net) {
  if (!net) return null
  for (const [name, rule] of Object.entries(design.classes || {})) if ((rule.nets || []).some(pattern => matches(pattern, net))) return { name, ...rule }
  return null
}

export const netClearance = (design, net, base) => Math.max(base, Number(classOf(design, net)?.clearance) || 0)

export const netWidth = (design, net) => Number(classOf(design, net)?.width) || (HIGH_CURRENT.test(net || '') ? 1 : POWER.test(net || '') || GROUND.test(net || '') ? 0.5 : 0.25)

export function routeRank(design, net) {
  const rule = classOf(design, net)
  if (Number.isFinite(rule?.priority)) return rule.priority
  if (SENSITIVE.test(net || '')) return 0
  if (isGround(net)) return 60
  return isPower(net) ? 20 : 12
}
