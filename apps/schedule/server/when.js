import { httpError } from '../../../core/files.js'

const MIN = 60 * 1000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const YEARS_MS = 5 * 366 * DAY
const MORNING = [9, 0]
const NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const HELP = 'Write the time like: in 20 minutes, 15:00, tomorrow 9:00, monday 10:00 or 2027-01-05 07:30'
const SPAN = /^(\d+)\s*(m|min|mins|minutes?|h|hours?|d|days?)$/
const spanOf = text => {
  const found = SPAN.exec(text)
  return found && Number(found[1]) * { m: MIN, h: HOUR, d: DAY }[found[2][0]]
}
const bad = (text = HELP) => {
  throw httpError(400, text)
}

function clockOf(text) {
  if (!text) return MORNING
  const [, hour, minute = '0', half] = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(text) || bad()
  if (!half && !text.includes(':')) bad()
  let [h, m] = [Number(hour), Number(minute)]
  if (m > 59 || (half ? h < 1 || h > 12 : h > 23)) bad()
  if (half) h = h % 12 + (half === 'pm' ? 12 : 0)
  return [h, m]
}

export function readWhen(input, now) {
  const text = String(input || '').trim().toLowerCase().replace(/\s+/g, ' ')
  const base = new Date(now)
  const on = (days, [h, m]) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days, h, m).getTime()
  const date = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](.+))?$/.exec(text)
  const [first, ...rest] = text.split(' ')
  let at
  if (!text) bad()
  if (first === 'in') {
    const span = spanOf(rest.join(' '))
    if (!span) bad()
    at = now + span
  } else if (date) {
    const [year, month, day] = date.slice(1, 4).map(Number)
    const found = new Date(year, month - 1, day, ...clockOf(date[4]))
    if (found.getMonth() !== month - 1 || found.getDate() !== day) bad('There is no such date')
    at = found.getTime()
  } else if (first === 'today' || first === 'tomorrow') {
    at = on(first === 'today' ? 0 : 1, clockOf(rest.join(' ')))
  } else if (NAMES.includes(first)) {
    const clock = clockOf(rest.join(' '))
    const days = (NAMES.indexOf(first) - base.getDay() + 7) % 7
    at = on(days, clock)
    if (at <= now) at = on(days + 7, clock)
  } else {
    const clock = clockOf(text)
    at = on(0, clock)
    if (at <= now) at = on(1, clock)
  }
  if (at <= now) bad('This time is already over')
  if (at - now > YEARS_MS) bad('This is more than 5 years away')
  return at
}

export function readEvery(input) {
  const text = String(input || '').trim().toLowerCase().replace(/^every /, '').replace(/^(minute|hour)$/, '1 $1')
  if (['day', 'weekday', 'week', 'month'].includes(text)) return { unit: text }
  const span = spanOf(text)
  if (!span || span > 366 * DAY) bad('"every" is like 15 minutes, 2 hours, day, weekday, week or month')
  return span % DAY ? { span } : { unit: 'day', step: span / DAY }
}

const isWorkday = time => ![0, 6].includes(new Date(time).getDay())

export function nextRun({ span, unit, step = 1 }, from, after) {
  if (span) return from + (Math.floor(Math.max(0, after - from) / span) + 1) * span
  const start = new Date(from)
  const clock = [start.getHours(), start.getMinutes()]
  const slot = n => {
    if (unit !== 'month') return new Date(start.getFullYear(), start.getMonth(), start.getDate() + n * (unit === 'week' ? 7 : step), ...clock).getTime()
    const last = new Date(start.getFullYear(), start.getMonth() + n + 1, 0).getDate()
    return new Date(start.getFullYear(), start.getMonth() + n, Math.min(start.getDate(), last), ...clock).getTime()
  }
  const length = unit === 'month' ? 31 * DAY : (unit === 'week' ? 7 : step) * DAY
  let n = Math.max(1, Math.floor((after - from) / length) - 1)
  while (slot(n) <= after || unit === 'weekday' && !isWorkday(slot(n))) n++
  return slot(n)
}

const show = (zone, at) => new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'short' }).format(at)

export function timeIn(place, now) {
  const wanted = String(place || '').trim().toLowerCase().replace(/\s+/g, '_')
  const zones = Intl.supportedValuesOf('timeZone')
  const zone = zones.find(item => item.toLowerCase() === wanted) || zones.find(item => item.toLowerCase().split('/').at(-1) === wanted)
  const own = () => {
    try {
      return wanted && new Intl.DateTimeFormat('en', { timeZone: wanted }).resolvedOptions().timeZone
    } catch {
      return null
    }
  }
  const found = zone || own()
  if (!found) throw httpError(404, `No place ${place}. Use a large city near it, or a zone like Asia/Tokyo`)
  return { place: found, time: show(found, now), day: new Intl.DateTimeFormat('en', { timeZone: found, weekday: 'long' }).format(now), here: show(undefined, now) }
}
