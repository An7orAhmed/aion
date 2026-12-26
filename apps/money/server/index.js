import { round } from '../../data/server/stats.js'
import { add, remove, report } from './book.js'

const MAX_MONTHS = 1200
const cents = number => Math.round((number + Number.EPSILON) * 100) / 100
const percent = share => `${round(share * 100, 4)} %`
const above = (values, least = 0) => {
  for (const [name, number] of Object.entries(values)) if (!Number.isFinite(number) || number < least) throw new Error(`"${name}" must be ${least} or more`)
}

function payOff(amount, monthlyRate, payment) {
  let [left, months, interest] = [amount, 0, 0]
  while (left > 0.005 && months < MAX_MONTHS) {
    const cost = left * monthlyRate
    interest += cost
    left += cost - Math.min(payment, left + cost)
    months++
  }
  return { months, interest }
}

function loan({ amount, rate, months, extra }) {
  above({ rate, extra })
  above({ amount, months }, 0.01)
  if (!Number.isInteger(months) || months > MAX_MONTHS) throw new Error(`"months" is a whole number up to ${MAX_MONTHS}`)
  const monthlyRate = rate / 1200
  const payment = monthlyRate ? amount * monthlyRate / (1 - (1 + monthlyRate) ** -months) : amount / months
  const plan = { months, interest: payment * months - amount }
  const faster = extra ? payOff(amount, monthlyRate, payment + extra) : null
  return {
    monthly: cents(payment + extra), months: (faster || plan).months, interest: cents((faster || plan).interest), 'paid in total': cents(amount + (faster || plan).interest),
    ...(faster ? { 'interest saved': cents(plan.interest - faster.interest), 'months saved': months - faster.months } : {})
  }
}

function price({ cost, price: wanted, margin, fixed, fee }) {
  above({ cost, fixed, fee })
  if ((wanted === undefined) === (margin === undefined)) throw new Error('Give one of "price" or "margin"')
  if (margin !== undefined && !(margin + fee < 100)) throw new Error('"margin" and "fee" together must be below 100')
  const amount = wanted ?? cost / (1 - (margin + fee) / 100)
  above({ price: amount }, 0.01)
  const profit = amount * (1 - fee / 100) - cost
  return {
    price: cents(amount), profit: cents(profit), margin: percent(profit / amount), ...(cost ? { markup: percent(amount / cost - 1) } : {}),
    'break even': profit > 0 ? Math.ceil(fixed / profit - 1e-9) : 'never, each piece loses money'
  }
}

const valueNow = (flows, rate) => flows.reduce((sum, flow, year) => sum + flow / (1 + rate) ** year, 0)

function yearlyReturn(flows) {
  if (!flows.some(flow => flow < 0) || !flows.some(flow => flow > 0)) return null
  let [low, high] = [-0.99, 10]
  if (valueNow(flows, low) * valueNow(flows, high) > 0) return null
  const sign = Math.sign(valueNow(flows, low))
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2
    if (Math.sign(valueNow(flows, middle)) === sign) low = middle
    else high = middle
  }
  return low
}

function invest({ flows, rate }) {
  if (flows.length < 2) throw new Error('"flows" needs two years or more')
  if (!(rate > -100)) throw new Error('"rate" must be above -100')
  const found = yearlyReturn(flows)
  let sum = 0
  const back = flows.findIndex(flow => (sum += flow) >= 0)
  const turns = flows.filter((flow, i) => i && Math.sign(flow) * Math.sign(flows[i - 1]) < 0).length
  const npv = cents(valueNow(flows, rate / 100))
  return { npv, irr: found === null ? 'none' : percent(found), 'paid back after': back < 0 ? 'never' : back, 'worth it': npv > 0, ...(turns > 1 ? { check: 'The sign changes more than once, trust npv and not irr' } : {}) }
}

function tax({ income, slabs }) {
  above({ income })
  let [left, total] = [income, 0]
  const parts = []
  slabs.forEach(({ size, rate }, i) => {
    if (!(rate >= 0 && rate <= 100) || size !== undefined && !(size > 0)) throw new Error(`Slab ${i + 1} needs a rate from 0 to 100, and a size above 0`)
    const part = Math.min(left, size ?? Infinity)
    left -= part
    total += part * rate / 100
    if (part) parts.push({ part: cents(part), rate: `${rate} %`, tax: cents(part * rate / 100) })
  })
  if (left > 0) throw new Error('The slabs are too small for this income. Leave the size out of the last one')
  return { tax: cents(total), average: income ? percent(total / income) : '0 %', left: cents(income - total), parts, note: 'Check the slabs, free amounts and rebates of your year' }
}

export const tools = { add, report, remove, loan, price, invest, tax }
