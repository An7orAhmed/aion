import { savePage, tools as documents } from '../../documents/server/index.js'
import { escapeHtml, pageHtml } from '../../documents/server/page.js'
import { CV_ACCENT_IDS, CV_PHOTO_MODES, CV_TEMPLATE_IDS, renderCvDocument, safePhotoSrc } from '../shared/cv-templates.js'
import { CONTRACTS } from './contracts.js'

const NAMES = { quote: 'Quotation', invoice: 'Invoice', receipt: 'Receipt' }
const UNTIL = { quote: 'Valid until', invoice: 'Pay until', receipt: 'Paid on' }
const BLANK = '\\_\\_\\_\\_\\_\\_\\_\\_\\_\\_\\_\\_'
const STYLE = '.top{display:flex;justify-content:space-between;gap:32px;margin:0 0 24px}.top p{margin:0}.who{white-space:pre-line}td.n,th.n{text-align:right;white-space:nowrap}.sum{width:auto;margin-left:auto}.sum td{border:0;padding:3px 10px}.sum tr:last-child td{border-top:2px solid #1a1a1a;font-weight:700}.note{white-space:pre-line;margin-top:24px}'
const today = () => new Date().toLocaleDateString('en-CA')
const cents = number => Math.round((number + Number.EPSILON) * 100)
const oneLine = value => String(value).replace(/\s+/g, ' ').trim()

async function bill({ kind, number, from, to, items, discount, tax, currency, date, due, note, out }) {
  for (const [name, share] of Object.entries({ discount, tax })) if (!(share >= 0 && share <= 100)) throw new Error(`"${name}" is 0 to 100`)
  if (!items.length) throw new Error('"items" is empty')
  const rows = items.map(({ name, count = 1, price }, i) => {
    if (!name || !Number.isFinite(price) || !(count > 0)) throw new Error(`Line ${i + 1} needs a name, a price and a count above 0`)
    return { name, count, price, sum: cents(count * price) }
  })
  const subtotal = rows.reduce((sum, row) => sum + row.sum, 0)
  const off = Math.round(subtotal * discount / 100)
  const added = Math.round((subtotal - off) * tax / 100)
  const total = subtotal - off + added
  const show = amount => `${escapeHtml(currency)}${(amount / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
  const line = (label, amount) => `<tr><td>${label}</td><td class="n">${amount}</td></tr>`
  const title = `${NAMES[kind]} ${oneLine(number)}`
  const body = `<div class="top"><p class="who">${escapeHtml(from)}</p><div><h1>${NAMES[kind]}</h1><p>No. ${escapeHtml(number)}<br>Date ${escapeHtml(date || today())}${due ? `<br>${UNTIL[kind]} ${escapeHtml(due)}` : ''}</p></div></div>
<h3>${kind === 'receipt' ? 'Received from' : 'To'}</h3><p class="who">${escapeHtml(to)}</p>
<table><thead><tr><th>Item</th><th class="n">Count</th><th class="n">Price</th><th class="n">Sum</th></tr></thead><tbody>${rows.map(row => `<tr><td>${escapeHtml(row.name)}</td><td class="n">${row.count}</td><td class="n">${show(cents(row.price))}</td><td class="n">${show(row.sum)}</td></tr>`).join('')}</tbody></table>
<table class="sum"><tbody>${line('Subtotal', show(subtotal))}${off ? line(`Discount ${discount} %`, `-${show(off)}`) : ''}${added ? line(`Tax ${tax} %`, show(added)) : ''}${line('Total', show(total))}</tbody></table>
${note ? `<p class="note">${escapeHtml(note)}</p>` : ''}`
  return { ...await savePage(pageHtml(title, body, STYLE), out), subtotal: subtotal / 100, discount: off / 100, tax: added / 100, total: total / 100 }
}

async function contract({ kind, values, extra, out }) {
  const { title, parties, rules } = CONTRACTS[kind]
  const text = [parties, ...rules.map(([, rule]) => rule)].join('\n')
  const names = [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name))]
  const strange = Object.keys(values).find(name => !names.includes(name))
  if (strange) throw new Error(`"${strange}" is not in this contract. Names: ${names.join(', ')}`)
  const given = name => values[name] === undefined ? '' : oneLine(values[name])
  const plain = value => value.replace(/([*_`~[\]|])/g, '\\$1')
  const fill = part => part.replace(/\{\{(\w+)\}\}/g, (all, name) => given(name) ? plain(given(name)) : BLANK)
  const own = extra.map(oneLine).filter(Boolean).map(plain)
  const all = [...rules.map(([name, rule]) => [name, fill(rule)]), ...(own.length ? [['More rules', own.join(' ')]] : [])]
  const markdown = [`# ${title}`, `Date: ${today()}`, fill(parties), ...all.map(([name, rule], i) => `## ${i + 1}. ${name}\n\n${rule}`), '## Signatures', '| First party | Second party |\n|---|---|\n| Name: | Name: |\n| Signature: | Signature: |\n| Date: | Date: |'].join('\n\n')
  return { ...await documents.write({ markdown: markdown, out, title }), 'left blank': names.filter(name => !given(name)), names, note: 'A starting draft. Laws differ by country, a lawyer must check it before anyone signs' }
}

async function cv({ name, title, contact = [], about = '', sections = [], skills = [], skillGroups = [], template = 'classic', accent = 'blue', photoMode = 'auto', photo = '', out }) {
  if (!CV_TEMPLATE_IDS.includes(template)) throw new Error(`"template" is one of ${CV_TEMPLATE_IDS.join(', ')}`)
  if (!CV_ACCENT_IDS.includes(accent)) throw new Error(`"accent" is one of ${CV_ACCENT_IDS.join(', ')}`)
  if (!CV_PHOTO_MODES.includes(photoMode)) throw new Error(`"photoMode" is one of ${CV_PHOTO_MODES.join(', ')}`)
  if (photo && (!String(photo).startsWith('data:image/') || !safePhotoSrc(photo))) throw new Error('"photo" must be a JPEG, PNG or WebP data URL')
  for (let i = 0; i < sections.length; i++) {
    const { title: head, items } = sections[i] || {}
    if (!head || !Array.isArray(items)) throw new Error(`Section ${i + 1} needs a title and items`)
  }
  const html = renderCvDocument({ name, title, contact, about, sections, skills, skillGroups, template, accent, photoMode, photo })
  return savePage(html, out)
}

export const tools = { bill, contract, cv }
