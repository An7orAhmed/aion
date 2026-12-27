import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { fetchJson, withQuery } from '../../../core/web.js'

const SKY = { 0: 'clear', 1: 'mostly clear', 2: 'some clouds', 3: 'cloudy', 45: 'fog', 48: 'icy fog', 51: 'light drizzle', 53: 'drizzle', 55: 'strong drizzle', 56: 'icy drizzle', 57: 'icy drizzle', 61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'icy rain', 67: 'icy rain', 71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'heavy showers', 85: 'snow showers', 86: 'snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with hail' }
const AIR = [[50, 'good'], [100, 'moderate'], [150, 'unhealthy for sensitive people'], [200, 'unhealthy'], [300, 'very unhealthy'], [Infinity, 'dangerous']]
const EARTH_KM = 6371
const COORDINATES = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/
const store = createStore(path.join(DATA_DIR, 'cache', 'currency.json'), {})
const round = (number, digits = 1) => Number(number.toFixed(digits))

async function find(place) {
  const [, latitude, longitude] = (COORDINATES.exec(place) || []).map(Number)
  if (latitude !== undefined) {
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('Coordinates are latitude, longitude')
    return { name: place.trim(), latitude, longitude }
  }
  const [name, ...hints] = place.split(',').map(part => part.trim())
  const { results = [] } = await fetchJson(withQuery('https://geocoding-api.open-meteo.com/v1/search', { name, count: hints.length ? 20 : 1 }))
  const text = item => [item.country, item.country_code, item.admin1, item.admin2].join(' ').toLowerCase()
  const found = results.find(item => hints.every(hint => text(item).includes(hint.toLowerCase())))
  if (!found) throw Object.assign(new Error(`No place "${place}". Try the English name, or latitude,longitude`), { status: 404 })
  return { name: [found.name, found.admin1, found.country].filter(Boolean).join(', '), latitude: found.latitude, longitude: found.longitude }
}

async function weather({ place, days }) {
  if (!Number.isInteger(days) || days < 1 || days > 16) throw new Error('"days" is 1 to 16')
  const { name, latitude, longitude } = await find(place)
  const { current, daily, timezone } = await fetchJson(withQuery('https://api.open-meteo.com/v1/forecast', { latitude, longitude, current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation', daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,sunrise,sunset', timezone: 'auto', forecast_days: days }))
  return {
    place: name, zone: timezone,
    now: { time: current.time, sky: SKY[current.weather_code] || 'unknown', temperature: current.temperature_2m, 'feels like': current.apparent_temperature, 'humidity %': current.relative_humidity_2m, 'wind km/h': current.wind_speed_10m, 'rain mm': current.precipitation },
    days: daily.time.map((day, i) => ({ day, sky: SKY[daily.weather_code[i]] || 'unknown', low: daily.temperature_2m_min[i], high: daily.temperature_2m_max[i], 'rain mm': daily.precipitation_sum[i], 'rain chance %': daily.precipitation_probability_max[i], 'wind km/h': daily.wind_speed_10m_max[i], sunrise: daily.sunrise[i].slice(11), sunset: daily.sunset[i].slice(11) })),
    source: 'open-meteo.com'
  }
}

async function air({ place }) {
  const { name, latitude, longitude } = await find(place)
  const { current } = await fetchJson(withQuery('https://air-quality-api.open-meteo.com/v1/air-quality', { latitude, longitude, current: 'us_aqi,pm2_5,pm10,ozone,nitrogen_dioxide', timezone: 'auto' }))
  return { place: name, time: current.time, aqi: current.us_aqi, level: AIR.find(([limit]) => current.us_aqi <= limit)[1], 'pm2.5 µg/m³': current.pm2_5, 'pm10 µg/m³': current.pm10, 'ozone µg/m³': current.ozone, 'NO2 µg/m³': current.nitrogen_dioxide, source: 'open-meteo.com, a model and not a sensor on the street' }
}

async function ratesOf(code) {
  const saved = (await store.load())[code]
  if (saved?.next > Date.now()) return saved
  const data = await fetchJson(`https://open.er-api.com/v6/latest/${code}`)
  if (data.result !== 'success') throw new Error(`No currency ${code}`)
  const fresh = { rates: data.rates, at: data.time_last_update_unix * 1000, next: data.time_next_update_unix * 1000 }
  await store.change(all => void (all[code] = fresh))
  return fresh
}

async function currency({ amount, from, to }) {
  const [base, ...wanted] = [from, ...to].map(code => String(code).trim().toUpperCase())
  if (![base, ...wanted].every(code => /^[A-Z]{3}$/.test(code))) throw new Error('A currency has three letters, like USD or BDT')
  const { rates, at } = await ratesOf(base)
  const missing = wanted.filter(code => !rates[code])
  if (missing.length) throw new Error(`No currency ${missing.join(', ')}`)
  return { amount, from: base, ...Object.fromEntries(wanted.map(code => [code, Number((amount * rates[code]).toPrecision(8))])), 'rate of': new Date(at).toISOString().slice(0, 10), source: 'exchangerate-api.com, middle rate. A bank or card gives less' }
}

const radians = degrees => degrees * Math.PI / 180
function straight(a, b) {
  const [north, east] = [radians(b.latitude - a.latitude), radians(b.longitude - a.longitude)]
  const part = Math.sin(north / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(east / 2) ** 2
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(part)))
}

async function distance({ from, to }) {
  const [start, end] = await Promise.all([find(from), find(to)])
  const road = await fetchJson(`https://router.project-osrm.org/route/v1/driving/${start.longitude},${start.latitude};${end.longitude},${end.latitude}?overview=false`).then(({ routes }) => routes?.[0], () => null)
  return { from: start.name, to: end.name, 'straight km': round(straight(start, end)), ...(road ? { 'road km': round(road.distance / 1000), 'drive without traffic': `${Math.floor(road.duration / 3600)} h ${Math.round(road.duration % 3600 / 60)} min`, source: 'OpenStreetMap, OSRM' } : { note: 'No road way found' }) }
}

export const tools = { weather, air, currency, distance }
