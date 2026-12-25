import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, toast, loading, empty, debounce, modal } from '../../shell/ui/core.js'
import { bomGroups, quote } from '../shared/bom.js'
import { kindOf, matchesPart, parseValue, searchText } from '../shared/partmatch.js'

const BOARDS_KEY = 'bom-boards'
const AUTO_PARALLEL = 3
const count = value => value.toLocaleString('en-US')
const money = value => value === null ? '–' : `$${value.toFixed(value < 1 ? 4 : 2)}`
const total = value => value === null ? '–' : `$${value.toFixed(2)}`
const cell = value => /[",\n]/.test(value) ? `"${String(value).replace(/"/g, '""')}"` : value
const productUrl = code => `https://www.lcsc.com/product-detail/${code}.html`
const stockChip = (offer, enough) => `<span class="chip ${offer.stock ? enough ? 'ok' : 'warn' : 'bad'}">${offer.stock ? count(offer.stock) : 'Out'}</span>`
const productLink = code => `<a class="mono" href="${productUrl(code)}" target="_blank" rel="noopener">${esc(code)}</a>`

const valueKey = row => {
  const kind = kindOf({ ref: row.refs[0], footprint: row.footprint })
  return parseValue(row.value, kind)?.amount ?? row.value
}
const codeNumber = code => code ? Number(code.slice(1)) : null
const BOM_COLUMNS = [
  ['qty', 'Qty', row => row.refs.length], ['refs', 'Refs', row => row.refs[0]], ['value', 'Value', valueKey], ['lcsc', 'LCSC', row => codeNumber(row.lcsc)],
  ['stock', 'Stock', row => row.offer?.stock], ['unit', 'Unit', row => row.deal?.unit], ['total', 'Total', row => row.deal?.total]
]
const RESULT_COLUMNS = [
  ['lcsc', 'LCSC', item => codeNumber(item.offer.code)], ['part', 'Part', item => item.offer.model], ['stock', 'Stock', item => item.offer.stock],
  ['unit', 'Unit', item => item.deal.unit], ['total', 'Total', item => item.deal.total]
]

const compare = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a !== typeof b) return typeof a === 'number' ? -1 : 1
  return a.localeCompare(b, undefined, { numeric: true })
}

function sorted(list, columns, { key, dir }) {
  const read = columns.find(([id]) => id === key)?.[2]
  if (!read) return list
  const blank = value => value === null || value === undefined || value === ''
  return list.map(item => [read(item), item]).sort(([a], [b]) => blank(a) || blank(b) ? blank(a) - blank(b) : compare(a, b) * dir).map(([, item]) => item)
}

const headHtml = (columns, { key, dir }) => `<tr>${columns.map(([id, label]) => `<th aria-sort="${key === id ? dir > 0 ? 'ascending' : 'descending' : 'none'}"><button data-sort="${id}">${label}<span>${key === id ? dir > 0 ? '▲' : '▼' : ''}</span></button></th>`).join('')}<th></th></tr>`
const nextSort = (sort, key) => ({ key, dir: sort.key === key ? -sort.dir : 1 })
const groupKey = group => [group.value, group.footprint].join('\0')

export function openBom({ project, getParts, change }) {
  const offers = new Map()
  const failed = new Set()
  let boards = Math.max(1, Number(localStorage.getItem(BOARDS_KEY)) || 1)
  let searchId = 0
  let shown = []
  let rowSort = { key: 'refs', dir: 1 }
  let resultSort = { key: '', dir: 1 }
  let autoProgress = ''
  const autoNotes = new Map()

  const m = modal('BOM', '<div data-bom></div>', `<button class="btn" data-csv="copy">${icon('copy')}Copy CSV</button><button class="btn primary" data-csv="save">${icon('download')}CSV</button>`)
  m.classList.add('cv-bmodal')
  const root = $('[data-bom]', m)

  const rows = () => sorted(bomGroups(getParts()).map(group => {
    const offer = group.lcsc ? offers.get(group.lcsc) : undefined
    return { ...group, offer, deal: offer ? quote(offer, group.refs.length * boards) : null }
  }), BOM_COLUMNS, rowSort)

  const priceCells = row => {
    if (!row.lcsc) {
      const note = autoNotes.get(groupKey(row))
      return note ? `<td colspan="3"><span class="chip ${note === 'failed' ? 'bad' : 'warn'}">${icon('alert')}${note === 'failed' ? 'Busy, try again' : 'Pick by hand'}</span></td>` : '<td></td><td></td><td></td>'
    }
    if (row.offer) return `<td>${stockChip(row.offer, row.deal.enough)}</td><td class="mono">${money(row.deal.unit)}</td><td class="mono" title="Order ${count(row.deal.order)}">${total(row.deal.total)}<div class="muted">${count(row.deal.order)} pcs</div></td>`
    if (row.offer === null) return '<td colspan="3"><span class="chip bad">Not found</span></td>'
    if (failed.has(row.lcsc)) return `<td colspan="3"><button class="btn sm" data-retry>${icon('refresh')}Retry</button></td>`
    return '<td colspan="3"><div class="spin"></div></td>'
  }

  const rowHtml = (row, index) => `<tr>
    <td><span class="chip on">${row.refs.length}×</span></td>
    <td class="mono bom-refs">${esc(row.refs.join(', '))}</td>
    <td class="mono">${esc(row.value)}<div class="muted">${esc(row.footprint.split(':').pop())}</div></td>
    <td>${row.lcsc ? `${productLink(row.lcsc)}<div class="muted">${esc(row.offer?.model || '')}</div><div class="muted ellipsis bom-spec" title="${esc(row.offer?.desc || '')}">${esc(row.offer?.desc || '')}</div>` : `<button class="btn sm" data-find="${index}">${icon('search')}LCSC</button>`}</td>
    ${priceCells(row)}
    <td class="bom-acts">${row.lcsc ? `<button class="btn sm icon" data-find="${index}" title="Change part" aria-label="Change part">${icon('search')}</button><button class="btn sm icon" data-clear="${index}" title="Remove part" aria-label="Remove part">${icon('x')}</button>` : ''}</td>
  </tr>`

  const renderRows = () => {
    const auto = $('[data-auto]', root)
    if (!auto) return
    const body = $('tbody', root)
    const list = rows()
    shown = list
    const priced = list.filter(row => row.deal && row.deal.total !== null)
    const short = list.filter(row => row.deal && !row.deal.enough).length
    $('thead', root).innerHTML = headHtml(BOM_COLUMNS, rowSort)
    body.innerHTML = list.map(rowHtml).join('')
    auto.disabled = Boolean(autoProgress) || list.every(row => row.lcsc)
    auto.innerHTML = `${icon('sparkles')}${autoProgress || 'Auto pick'}`
    $('[data-sum]', root).innerHTML = `
      ${short ? `<span class="chip warn">${icon('alert')}${short} low stock</span>` : ''}
      <span class="chip">${priced.length}/${list.length} priced</span>
      <span class="chip on">${icon('dollar')}${total(priced.reduce((sum, row) => sum + row.deal.total, 0)).slice(1)}</span>`
  }

  const loadOffers = async () => {
    const codes = [...new Set(getParts().map(part => part.lcsc).filter(code => code && !offers.has(code)))]
    if (!codes.length) return
    for (const code of codes) failed.delete(code)
    renderRows()
    const reply = await api(`/api/circuit/lcsc/offers?codes=${encodeURIComponent(codes.join(','))}`).catch(error => {
      toast(error.message, 'bad')
      return { offers: {}, failed: codes }
    })
    for (const [code, offer] of Object.entries(reply.offers)) offers.set(code, offer)
    for (const code of reply.failed) failed.add(code)
    renderRows()
  }

  const assign = (ids, code) => change(design => {
    for (const part of design.parts) if (ids.includes(part.id)) part.lcsc = code
  })

  const autoPick = async () => {
    const groups = rows().filter(row => !row.lcsc)
    if (!groups.length || autoProgress) return
    const picks = []
    const queue = [...groups]
    let done = 0
    autoNotes.clear()
    autoProgress = `0/${groups.length}`
    renderRows()
    const worker = async () => {
      while (queue.length && m.isConnected) {
        const group = queue.shift()
        const params = new URLSearchParams({ ref: group.refs[0], value: group.value, footprint: group.footprint, needed: group.refs.length * boards })
        const reply = await api(`/api/circuit/lcsc/best?${params}`).catch(() => null)
        if (reply?.offer) picks.push({ group, offer: reply.offer })
        else autoNotes.set(groupKey(group), reply ? 'none' : 'failed')
        autoProgress = `${++done}/${groups.length}`
        renderRows()
      }
    }
    await Promise.all(Array.from({ length: AUTO_PARALLEL }, worker))
    autoProgress = ''
    if (!m.isConnected) return
    for (const { offer } of picks) offers.set(offer.code, offer)
    if (picks.length) change(design => {
      for (const { group, offer } of picks) for (const part of design.parts) {
        if (group.ids.includes(part.id) && !part.lcsc && (part.value || '') === group.value && (part.footprint || '') === group.footprint) part.lcsc = offer.code
      }
    })
    renderRows()
    toast(`${picks.length}/${groups.length} picked`, picks.length === groups.length ? 'ok' : 'warn')
  }

  const showTable = () => {
    searchId++
    if (!bomGroups(getParts()).length) {
      root.innerHTML = empty('check', 'No parts')
      return
    }
    root.innerHTML = `
      <div class="bom-head"><label class="small muted" for="bomboards">Boards</label><input class="input mono" id="bomboards" type="number" min="1" step="1" value="${boards}" data-nodraft><button class="btn sm primary" data-auto title="Cheapest matching part in stock for every empty row"></button><div class="chips" data-sum></div></div>
      <div class="bom-scroll"><table class="bom"><thead></thead><tbody></tbody></table></div>`
    $('#bomboards', root).addEventListener('input', event => {
      boards = Math.max(1, Math.floor(Number(event.target.value)) || 1)
      localStorage.setItem(BOARDS_KEY, boards)
      renderRows()
    })
    renderRows()
    loadOffers()
  }

  const resultHtml = ({ offer, deal, fits }) => `<tr>
      <td>${productLink(offer.code)}<div class="muted">${esc(offer.package)}</div></td>
      <td class="bom-desc"><b>${esc(offer.model)}</b>${fits ? ` <span class="bom-fit" title="Value and package match">${icon('check')}</span>` : ''} <span class="muted">${esc(offer.brand)}</span><div class="muted ellipsis" title="${esc(offer.desc)}">${esc(offer.desc)}</div></td>
      <td>${stockChip(offer, deal.enough)}</td>
      <td class="mono" title="${esc(offer.prices.map(tier => `${count(tier.qty)}+  ${money(tier.price)}`).join('\n'))}">${money(deal.unit)}<div class="muted">min ${count(offer.min)}</div></td>
      <td class="mono">${total(deal.total)}</td>
      <td class="bom-acts">${offer.datasheet ? `<a class="btn sm icon" href="${esc(offer.datasheet)}" target="_blank" rel="noopener" title="Datasheet" aria-label="Datasheet">${icon('file')}</a>` : ''}<button class="btn sm primary" data-pick="${esc(offer.code)}">${icon('check')}Use</button></td>
    </tr>`

  const showSearch = group => {
    const needed = group.refs.length * boards
    resultSort = { key: '', dir: 1 }
    root.innerHTML = `
      <div class="bom-head"><button class="btn sm icon" data-back title="Back" aria-label="Back">${icon('left')}</button><span class="chip on">${group.refs.length}×</span><span class="mono small ellipsis">${esc(group.refs.join(', '))}</span><input class="input mono" id="bomq" value="${esc(searchText(group))}" placeholder="10k 0603, C25804" aria-label="Search LCSC" data-nodraft></div>
      <div class="bom-scroll" data-results></div>`
    const input = $('#bomq', root)
    const results = $('[data-results]', root)
    const search = async () => {
      if (!input.isConnected) return
      const id = ++searchId
      const text = input.value.trim()
      if (!text) {
        results.innerHTML = empty('search', 'Search LCSC')
        return
      }
      results.innerHTML = loading()
      const reply = await api(`/api/circuit/lcsc/search?q=${encodeURIComponent(text)}`).catch(error => ({ error: error.message }))
      if (id !== searchId) return
      if (reply.error) results.innerHTML = `${empty('alert', reply.error)}<div class="bom-retry"><button class="btn sm" data-again>${icon('refresh')}Retry</button></div>`
      else if (!reply.length) results.innerHTML = empty('search', 'No match, try fewer words')
      else {
        const items = reply.map(offer => ({ offer, deal: quote(offer, needed), fits: matchesPart(group, offer) })).sort((a, b) => b.fits - a.fits)
        const draw = () => {
          results.innerHTML = `<table class="bom"><thead>${headHtml(RESULT_COLUMNS, resultSort)}</thead><tbody>${sorted(items, RESULT_COLUMNS, resultSort).map(resultHtml).join('')}</tbody></table>`
        }
        draw()
        results.onclick = event => {
          const key = event.target.closest('[data-sort]')?.dataset.sort
          if (key) {
            resultSort = nextSort(resultSort, key)
            draw()
            return
          }
          const code = event.target.closest('[data-pick]')?.dataset.pick
          if (!code) return
          offers.set(code, reply.find(offer => offer.code === code))
          autoNotes.delete(groupKey(group))
          assign(group.ids, code)
          showTable()
        }
      }
    }
    const searchSoon = debounce(search, 450)
    input.addEventListener('input', () => {
      searchId++
      searchSoon()
    })
    results.addEventListener('click', event => event.target.closest('[data-again]') && search())
    input.focus()
    search()
  }

  const csvText = () => [
    ['Qty', 'Refs', 'Value', 'Footprint', 'LCSC', 'MPN', 'Stock', 'Order Qty', 'Unit USD', 'Total USD'],
    ...rows().map(row => [row.refs.length, row.refs.join(' '), row.value, row.footprint, row.lcsc, row.offer?.model ?? '', row.offer?.stock ?? '', row.deal?.order ?? '', row.deal?.unit ?? '', row.deal?.total?.toFixed(4) ?? ''])
  ].map(line => line.map(cell).join(',')).join('\n')

  root.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    if (button.dataset.back !== undefined) showTable()
    else if (button.dataset.auto !== undefined) autoPick()
    else if (button.dataset.sort && $('[data-auto]', root)) {
      rowSort = nextSort(rowSort, button.dataset.sort)
      renderRows()
    }
    else if (button.dataset.retry !== undefined) loadOffers()
    else if (button.dataset.find) showSearch(shown[button.dataset.find])
    else if (button.dataset.clear) {
      assign(shown[button.dataset.clear].ids, '')
      renderRows()
    }
  })

  $('[data-csv="copy"]', m).addEventListener('click', () => navigator.clipboard?.writeText(csvText()).then(() => toast('BOM copied')))
  $('[data-csv="save"]', m).addEventListener('click', () => {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([csvText()], { type: 'text/csv' }))
    link.download = `${project.split('/').pop() || 'board'}-bom.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  })

  showTable()
}
