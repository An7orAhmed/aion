const POWER = /^(iso[_-]?)?(vcc|vdd|3v3|3\.3v|5v|12v|24v|48v|vbus|vin|vout|vbat|gnd|pgnd|agnd|dgnd|pwr|avdd|dvdd|\+\d|-\d)/i
const HIGH_CURRENT = /^(ac_|mains|line|neutral|hot|load|out_|triac|relay|motor|heater|hv|220v|230v|110v|120v)/i
const GROUND = /^([a-z]?gnd|vss|0v)|[_-]([a-z]?gnd|vss|0v)$/i
const SENSITIVE = /^(usb|d[_+-]?[pn]$|.*_(p|n)$|clk|sck|scl|mclk|xtal|osc|ant|rf|vref|sense|fb$)/i

const CURVE_WIDTH = 0.5

export const isGround = net => GROUND.test(net || '')
export const isPower = net => POWER.test(net || '') || HIGH_CURRENT.test(net || '') || GROUND.test(net || '')

const wildcards = new Map()
const wildcardOf = pattern => {
  let wildcard = wildcards.get(pattern)
  if (!wildcard) {
    wildcard = new RegExp(`^${pattern.split('*').map(piece => piece.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'i')
    wildcards.set(pattern, wildcard)
  }
  return wildcard
}

export const matchesNet = (pattern, net) => pattern.includes('*')
  ? wildcardOf(pattern).test(net)
  : pattern.toLowerCase() === net.toLowerCase()

export function classOf(design, net) {
  if (!net) return null
  for (const [name, rule] of Object.entries(design.classes || {})) if ((rule.nets || []).some(pattern => matchesNet(pattern, net))) return { name, ...rule }
  return null
}

export const netClearance = (design, net, base) => Math.max(base, Number(classOf(design, net)?.clearance) || 0)

export function createIsolation(design) {
  const known = new Map()
  const isolationOf = net => {
    if (!known.has(net)) {
      const rule = classOf(design, net)
      known.set(net, { gap: Number(rule?.isolation) || 0, side: rule?.side || '' })
    }
    return known.get(net)
  }
  return (one, other) => {
    if (!one || !other || one === other) return 0
    const [near, far] = [isolationOf(one), isolationOf(other)]
    return near.gap && far.gap && near.side === far.side ? 0 : Math.max(near.gap, far.gap)
  }
}

export const netWidth = (design, net) => Number(classOf(design, net)?.width) || (HIGH_CURRENT.test(net || '') ? 1 : POWER.test(net || '') || GROUND.test(net || '') ? 0.5 : 0.25)

const wideTrack = design => {
  const widths = Object.values(design.classes || {}).map(rule => Number(rule.width)).filter(width => width > 0)
  return widths.length ? Math.max(CURVE_WIDTH, Math.min(...widths) * 1.5) : CURVE_WIDTH
}

export function netStyle(design, net, width) {
  const own = design.netStyles?.[net] || design.trackStyle || 'curved'
  if (own !== 'mixed') return own
  return width >= wideTrack(design) || isPower(net) || SENSITIVE.test(net || '') ? 'curved' : 'straight'
}

export const cornerRadius = (design, net, width, preferred) => netStyle(design, net, width) === 'straight' ? 0 : Number(design.trackRadius) || preferred

export function routeRank(design, net) {
  const rule = classOf(design, net)
  if (Number.isFinite(rule?.priority)) return rule.priority
  if (SENSITIVE.test(net || '')) return 0
  if (isGround(net)) return 60
  return isPower(net) ? 20 : 12
}
