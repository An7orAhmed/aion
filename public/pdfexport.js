import { icon } from './icons.js'
import { $, $$, esc, toast, modal, loading } from './core.js'
import { AS_DRAWN, PCB_DEFAULTS, PCB_PRESETS, PRINT_LAYERS, SCH_DEFAULTS, boardArt, fillCopies, layoutBoard, layoutSheets, printForms } from './circuit/print.js'
import { PAPERS } from './circuit/sheets.js'
import { formsSvg, pageSvg, renderPdf } from './circuit/pdf.js'

const MAX_COPIES = 50
const MAX_GAP = 100
const MAX_MARGIN = 40
const DECIMALS = ['gap', 'margin', 'scale']
const ZOOM_STEP = 1.25
const MAX_ZOOM = 8
const PREVIEW_PADDING = 32
const URL_LIFETIME = 10000
const PRESETS = [['review', 'eye', 'Review'], ['toner', 'printer', 'Toner'], ['film', 'compare', 'UV film'], ['assembly', 'partAdd', 'Assembly'], ['layers', 'layers', 'All layers']]
const storeKey = kind => `design-pdf-${kind}`

function savedOptions(kind) {
  const base = kind === 'pcb' ? PCB_DEFAULTS : SCH_DEFAULTS
  try {
    const saved = JSON.parse(localStorage.getItem(storeKey(kind)) || '{}')
    if (typeof saved.holes === 'boolean') saved.holes = saved.holes ? 'full' : 'off'
    return { ...base, ...saved }
  } catch {
    return { ...base }
  }
}

const group = (ic, title, body) => `<section class="cv-pdf-group"><h3>${icon(ic)}${title}</h3>${body}</section>`
const row = (label, body, mark = '') => `<div class="cv-pdf-row" role="group" aria-label="${label}" ${mark}><span>${label}</span>${body}</div>`
const choices = (key, list) => `<div class="cv-pdf-seg">${list.map(([id, label]) => `<button type="button" data-pick="${key}" data-value="${id}">${label}</button>`).join('')}</div>`
const toggle = (key, label) => `<div><button type="button" class="switch" role="switch" data-toggle="${key}" aria-label="${label}"></button>${label}</div>`
const switches = list => `<div class="cv-pdf-switches">${list.map(([key, label]) => toggle(key, label)).join('')}</div>`
const number = (key, label, min, max) => `<input class="input mono" type="number" min="${min}" max="${max}" data-number="${key}" aria-label="${label}" data-nodraft>`
const count = (key, label, min, max) => `<label>${label}${number(key, label, min, max)}</label>`

const pageGroup = first => group('file', 'Page', `
  ${row('Paper', `<select class="input" data-paper aria-label="Paper" data-nodraft>${[...first, ...Object.keys(PAPERS).map(name => [name, name])].map(([id, label]) => `<option value="${id}">${label}</option>`).join('')}</select>`)}
  ${row('Orientation', choices('orientation', [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]), 'data-papered')}
  ${row('Margin', `<div class="cv-pdf-num">${number('margin', 'Margin', 0, MAX_MARGIN)}<span>mm</span></div>`, 'data-papered')}`)

const sheetGroups = sheets => `
  ${pageGroup([[AS_DRAWN, 'As drawn']])}
  ${sheets.length > 1 ? group('layers', 'Sheets', `
    ${row('Pick', '<div class="cv-pdf-seg"><button type="button" data-sheets="all">All</button><button type="button" data-sheets="current">This sheet</button></div>')}
    <div class="cv-pdf-layers">${sheets.map((sheet, index) => `<button type="button" data-sheetid="${esc(sheet.id)}"><span class="mono">${index + 1}</span><span>${esc(sheet.name)}</span></button>`).join('')}</div>`) : ''}
  ${group('settings', 'Style', switches([['frame', 'Frame and title'], ['mono', 'Black only']]))}`

const boardGroups = `
  ${group('sparkles', 'Presets', `<div class="cv-pdf-presets">${PRESETS.map(([id, ic, label]) => `<button type="button" data-preset="${id}">${icon(ic)}${label}</button>`).join('')}</div>`)}
  ${group('layers', 'Layers', `
    <div class="cv-pdf-layers">${PRINT_LAYERS.map(([id, label, color]) => `<button type="button" data-layer="${id}"><svg class="cv-pdf-dot" viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="4" fill="${color}"/></svg><span>${label}</span></button>`).join('')}</div>
    ${row('Pages', choices('pages', [['stacked', 'Stacked'], ['sheet', 'Side by side'], ['layers', 'One each']]))}
    ${row('Mirror', choices('mirror', [['off', 'Off'], ['top', 'Top'], ['bottom', 'Bottom'], ['all', 'All']]))}
    ${row('Holes', choices('holes', [['off', 'Off'], ['full', 'Full size'], ['pilot', 'Center dot']]))}`)}
  ${group('expand', 'Size', `
    ${row('Scale', choices('size', [['actual', '1:1'], ['fit', 'Fit page'], ['custom', 'Custom']]))}
    ${row('Custom', `<div class="cv-pdf-num">${number('scale', 'Custom scale', 10, 1000)}<span>%</span></div>`, 'data-scale')}
    <div class="cv-pdf-tile">${count('cols', 'Columns', 1, MAX_COPIES)}${count('rows', 'Rows', 1, MAX_COPIES)}${count('gap', 'Gap mm', 0, MAX_GAP)}<button type="button" class="btn sm" data-fill>${icon('grid')}Fill</button></div>`)}
  ${pageGroup([])}
  ${group('settings', 'Style', `
    ${switches([['mono', 'Black only'], ['negative', 'Negative'], ['outline', 'Board outline'], ['overlay', 'Silk on copper'], ['crop', 'Cut marks'], ['ruler', '50 mm ruler'], ['caption', 'Caption']])}
    ${row('Silk', '<div class="cv-pdf-num"><input type="range" min="5" max="100" step="5" data-number="opacity" aria-label="Silk opacity"><span class="mono" data-opacity></span></div>', 'data-silk')}`)}`

export function openPdfExport(design, name, { currentSheet = '', version = '' } = {}) {
  const { kind } = design
  const isBoard = kind === 'pcb'
  const title = [name, version].filter(Boolean).join(' ')
  const allSheets = () => design.sheets.map(sheet => sheet.id)
  const options = savedOptions(kind)
  if (!isBoard) options.sheets = allSheets()
  const box = modal(`${isBoard ? 'PCB' : 'Schematic'} PDF`, `<div class="cv-pdf"><div class="cv-pdf-form">${isBoard ? boardGroups : sheetGroups(design.sheets)}</div><div class="cv-pdf-side"><div class="cv-pdf-bar"><div class="chips" data-info></div><button type="button" class="btn icon" data-zoom="out" title="Zoom out" aria-label="Zoom out">${icon('minus')}</button><span class="mono small" data-zoomtext></span><button type="button" class="btn icon" data-zoom="in" title="Zoom in" aria-label="Zoom in">${icon('plus')}</button><button type="button" class="btn icon" data-zoom="fit" title="Whole page" aria-label="Whole page">${icon('expand')}</button></div><div class="cv-pdf-pages">${loading()}</div></div></div>`, `<button class="btn" data-reset>${icon('restore')}Reset</button><button class="btn" id="pdfview" disabled>${icon('eye')}Open</button><button class="btn" id="pdfprint" disabled>${icon('printer')}Print</button><button class="btn primary" id="pdfsave" disabled>${icon('download')}Download</button>`)
  box.classList.add('cv-pdf-modal')
  const form = $('.cv-pdf-form', box)
  const pages = $('.cv-pdf-pages', box)
  const outputs = $$('#pdfview, #pdfprint, #pdfsave', box)
  const formCache = new Map()
  let source = null
  let layout = null
  let drawnForms = null
  let zoom = 1

  const formsNow = () => {
    const key = `${options.mono} ${Boolean(options.negative)}`
    if (!formCache.has(key)) formCache.set(key, printForms(source, options, name))
    return formCache.get(key)
  }

  const setReady = ready => outputs.forEach(button => (button.disabled = !ready))

  const makePdf = async print => {
    setReady(false)
    try {
      return URL.createObjectURL(await renderPdf(formsNow(), layout, `${title} ${isBoard ? 'PCB' : 'schematic'}`, { print }))
    } finally {
      setReady(layout.pages.length > 0)
    }
  }

  const openPdf = async print => {
    const tab = window.open('', '_blank')
    if (!tab) return toast('Allow popups to see the PDF', 'warn')
    try {
      tab.location.href = await makePdf(print)
    } catch (error) {
      tab.close()
      toast(error.message, 'bad')
    }
  }

  const mark = (selector, isOn, attribute = 'aria-pressed') => $$(selector, form).forEach(button => {
    const on = Boolean(isOn(button.dataset))
    button.classList.toggle('on', on)
    button.setAttribute(attribute, String(on))
  })

  const sameValue = (a, b) => Array.isArray(a) ? a.length === b.length && a.every(item => b.includes(item)) : a === b

  const syncForm = () => {
    mark('[data-pick]', ({ pick, value }) => options[pick] === value)
    mark('[data-toggle]', data => options[data.toggle], 'aria-checked')
    $$('[data-number]', form).forEach(input => {
      if (input !== document.activeElement || input.type === 'range') input.value = options[input.dataset.number]
    })
    $('[data-paper]', form).value = options.paper
    $$('[data-papered]', form).forEach(item => (item.hidden = options.paper === AS_DRAWN))
    if (!isBoard) {
      mark('[data-sheetid]', ({ sheetid }) => options.sheets.includes(sheetid))
      mark('[data-sheets]', ({ sheets }) => sameValue(options.sheets, sheets === 'all' ? allSheets() : [currentSheet]))
      return
    }
    mark('[data-layer]', ({ layer }) => options.layers.includes(layer))
    mark('[data-preset]', ({ preset }) => Object.entries(PCB_PRESETS[preset]).every(([key, value]) => sameValue(value, options[key])))
    $('[data-opacity]', form).textContent = `${options.opacity}%`
    $('[data-silk]', form).hidden = !options.overlay || options.negative
    $('[data-scale]', form).hidden = options.size !== 'custom'
    $('[data-fill]', form).disabled = options.size === 'fit'
  }

  const applyZoom = () => {
    $('[data-zoomtext]', box).textContent = `${Math.round(zoom * 100)}%`
    const width = pages.clientWidth - PREVIEW_PADDING
    const height = pages.clientHeight - PREVIEW_PADDING
    if (!layout || width <= 0 || height <= 0) return
    $$('.cv-pdf-page', pages).forEach((page, index) => {
      const [paperWidth, paperHeight] = layout.pages[index].paper
      page.style.width = `${Math.floor(Math.min(width, height * paperWidth / paperHeight) * zoom)}px`
    })
  }

  const zoomTo = value => {
    const middle = [(pages.scrollLeft + pages.clientWidth / 2) / pages.scrollWidth, (pages.scrollTop + pages.clientHeight / 2) / pages.scrollHeight]
    zoom = Math.max(1, Math.min(MAX_ZOOM, value))
    applyZoom()
    pages.scrollTo(middle[0] * pages.scrollWidth - pages.clientWidth / 2, middle[1] * pages.scrollHeight - pages.clientHeight / 2)
  }

  const update = () => {
    syncForm()
    const { sheets, ...kept } = options
    localStorage.setItem(storeKey(kind), JSON.stringify(kept))
    if (!source) return
    const art = formsNow()
    layout = isBoard ? layoutBoard(art.frame, options, title) : layoutSheets(art.sheets, options, title)
    const sizes = new Set(layout.pages.map(page => `${page.name} ${page.paper[0] > page.paper[1] ? 'landscape' : 'portrait'}`))
    const scales = new Set(layout.pages.map(page => page.scale === 1 ? '1:1' : `${Math.round(page.scale * 100)}%`))
    const info = [
      ...sizes,
      ...scales,
      `${layout.pages.length} page${layout.pages.length === 1 ? '' : 's'}`,
      layout.boards > 1 && `${layout.boards} copies`
    ].filter(Boolean)
    const warning = !layout.pages.length ? `Pick a ${isBoard ? 'layer' : 'sheet'}` : layout.overflow ? 'Does not fit the page' : ''
    $('[data-info]', box).innerHTML = info.map(text => `<span class="chip">${esc(text)}</span>`).join('') + (warning ? `<span class="chip warn" role="status">${icon('alert')}${warning}</span>` : '')
    if (drawnForms !== art) {
      pages.innerHTML = `${formsSvg(art)}<div class="cv-pdf-list"></div>`
      drawnForms = art
    }
    $('.cv-pdf-list', pages).innerHTML = layout.pages.map(page => pageSvg(page, layout)).join('')
    applyZoom()
    setReady(layout.pages.length > 0)
  }

  const flipItem = (list, item) => list.includes(item) ? list.filter(id => id !== item) : [...list, item]

  form.addEventListener('click', event => {
    const target = event.target.closest('button')
    if (!target) return
    const { pick, value, layer, toggle: key, preset, sheetid, sheets } = target.dataset
    if (pick) options[pick] = value
    else if (layer) options.layers = flipItem(options.layers, layer)
    else if (sheetid) options.sheets = flipItem(options.sheets, sheetid)
    else if (sheets) options.sheets = sheets === 'all' ? allSheets() : [currentSheet]
    else if (preset) Object.assign(options, structuredClone(PCB_PRESETS[preset]))
    else if (key) options[key] = !options[key]
    else if (source) Object.assign(options, fillCopies(formsNow().frame, options))
    if (options.negative && options.pages === 'stacked' && options.layers.length > 1) {
      if (pick === 'pages') options.negative = false
      else options.pages = 'layers'
    }
    update()
  })
  form.addEventListener('input', event => {
    if (event.target.matches('[data-paper]')) {
      options.paper = event.target.value
      return update()
    }
    const input = event.target.closest('[data-number]')
    if (!input || input.value === '' || !Number.isFinite(input.valueAsNumber)) return
    const value = Math.max(Number(input.min), Math.min(Number(input.max), input.valueAsNumber))
    options[input.dataset.number] = DECIMALS.includes(input.dataset.number) ? value : Math.round(value)
    update()
  })
  form.addEventListener('focusout', syncForm)
  $('[data-reset]', box).addEventListener('click', () => {
    Object.assign(options, structuredClone(isBoard ? PCB_DEFAULTS : SCH_DEFAULTS), isBoard ? {} : { sheets: allSheets() })
    zoom = 1
    update()
  })
  $('.cv-pdf-bar', box).addEventListener('click', event => {
    const way = event.target.closest('[data-zoom]')?.dataset.zoom
    if (way) zoomTo({ in: zoom * ZOOM_STEP, out: zoom / ZOOM_STEP, fit: 1 }[way])
  })
  pages.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    zoomTo(zoom * Math.exp(-event.deltaY * 0.01))
  }, { passive: false })
  pages.addEventListener('click', event => {
    if (event.target.closest('.cv-pdf-page') && layout?.pages.length) openPdf()
  })
  new ResizeObserver(applyZoom).observe(pages)
  $('#pdfview', box).addEventListener('click', () => openPdf())
  $('#pdfprint', box).addEventListener('click', () => openPdf(true))
  $('#pdfsave', box).addEventListener('click', async () => {
    try {
      const link = document.createElement('a')
      link.href = await makePdf()
      link.download = `${[name, version, kind].filter(Boolean).join('-')}.pdf`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), URL_LIFETIME)
      toast('PDF saved')
    } catch (error) {
      toast(error.message, 'bad')
    }
  })

  syncForm()
  setTimeout(() => {
    if (!box.isConnected) return
    try {
      const copy = structuredClone(design)
      source = isBoard ? boardArt(copy) : copy
      update()
    } catch (error) {
      pages.innerHTML = `<div class="empty">${icon('alert')}<div>${esc(error.message)}</div></div>`
    }
  }, 30)
}
