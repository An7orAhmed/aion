import { icon } from './icons.js'
import { $, $$, esc, toast, modal, loading } from './core.js'
import { AS_DRAWN, PCB_DEFAULTS, PRINT_LAYERS, SCH_DEFAULTS, boardArt, fillCopies, layoutBoard, layoutSheets, printForms } from './circuit/print.js'
import { PAPERS } from './circuit/sheets.js'
import { formsSvg, pageSvg, renderPdf } from './circuit/pdf.js'

const MAX_COPIES = 50
const MAX_GAP = 100
const storeKey = kind => `design-pdf-${kind}`

function savedOptions(kind) {
  const base = kind === 'pcb' ? PCB_DEFAULTS : SCH_DEFAULTS
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(storeKey(kind)) || '{}') }
  } catch {
    return { ...base }
  }
}

const field = (label, body) => `<div class="field" role="group" aria-label="${label}"><label>${label}</label>${body}</div>`
const choices = (key, list) => `<div class="chips">${list.map(([id, label]) => `<button type="button" class="chip" data-pick="${key}" data-value="${id}">${label}</button>`).join('')}</div>`
const toggle = (key, label) => `<div class="row small cv-pdf-switch"><button type="button" class="switch" role="switch" data-toggle="${key}" aria-label="${label}"></button>${label}</div>`
const count = (key, label, min, max) => `<label class="small">${label}<input class="input mono" type="number" min="${min}" max="${max}" data-number="${key}" data-nodraft></label>`

const paperFields = first => `
  ${field('Paper', choices('paper', [...first, ...Object.keys(PAPERS).map(name => [name, name])]))}
  <div data-orientation>${field('Orientation', choices('orientation', [['auto', 'Auto'], ['portrait', 'Portrait'], ['landscape', 'Landscape']]))}</div>`

const sheetFields = count => `
  ${count > 1 ? field('Sheets', choices('sheets', [['all', `All ${count}`], ['current', 'This sheet']])) : ''}
  ${toggle('frame', 'Frame and title')}`

const boardFields = `
  ${field('Size', choices('size', [['actual', 'Actual size'], ['fit', 'Fit to page']]))}
  ${field('Layers', `<div class="chips">${PRINT_LAYERS.map(([id, label, color]) => `<button type="button" class="chip" data-layer="${id}"><svg class="cv-pdf-dot" viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="4" fill="${color}"/></svg>${label}</button>`).join('')}</div>`)}
  ${field('Pages', choices('pages', [['stacked', 'Single page'], ['sheet', 'Side by side'], ['layers', 'Page per layer']]))}
  ${field('Mirror', choices('mirror', [['off', 'Off'], ['top', 'Top'], ['bottom', 'Bottom'], ['all', 'All']]))}
  ${field('Tile', `<div class="cv-pdf-tile">${count('cols', 'Columns', 1, MAX_COPIES)}${count('rows', 'Rows', 1, MAX_COPIES)}${count('gap', 'Gap mm', 0, MAX_GAP)}<button type="button" class="btn sm" data-fill>${icon('grid')}Fill page</button></div>`)}
  ${toggle('overlay', 'Top silk over copper')}
  <label class="cv-pdf-opacity small">Opacity<input type="range" min="5" max="100" step="5" data-number="opacity" aria-label="Silk opacity"><span class="mono" data-opacity></span></label>
  ${toggle('outline', 'Board outline')}
  ${toggle('holes', 'Drill holes')}`

export function openPdfExport(design, name, currentSheet = '') {
  const { kind } = design
  const isBoard = kind === 'pcb'
  const options = savedOptions(kind)
  if (!isBoard && design.sheets.length < 2) options.sheets = 'all'
  const box = modal(`${isBoard ? 'PCB' : 'Schematic'} PDF`, `<div class="cv-pdf"><div class="cv-pdf-form">${isBoard ? paperFields([]) + boardFields : paperFields([[AS_DRAWN, 'As drawn']]) + sheetFields(design.sheets.length)}${toggle('mono', 'Black only')}</div><div class="cv-pdf-side"><div class="chips" data-info></div><div class="cv-pdf-pages">${loading()}</div></div></div>`, `<button class="btn" id="pdfview" disabled>${icon('eye')}Preview</button><button class="btn primary" id="pdfsave" disabled>${icon('download')}Download</button>`)
  box.classList.add('cv-bmodal')
  const form = $('.cv-pdf-form', box)
  const saveButton = $('#pdfsave', box)
  const viewButton = $('#pdfview', box)
  const formCache = new Map()
  let source = null
  let layout = null
  let drawnMono = null

  const formsNow = () => {
    if (!formCache.has(options.mono)) formCache.set(options.mono, printForms(source, options.mono, name))
    return formCache.get(options.mono)
  }

  const setReady = ready => {
    saveButton.disabled = !ready
    viewButton.disabled = !ready
  }

  const makePdf = async () => {
    setReady(false)
    try {
      return URL.createObjectURL(await renderPdf(formsNow(), layout, `${name} ${isBoard ? 'PCB' : 'schematic'}`))
    } finally {
      setReady(layout.pages.length > 0)
    }
  }

  const openPdf = async () => {
    const tab = window.open('', '_blank')
    if (!tab) return toast('Allow popups to see the PDF', 'warn')
    try {
      tab.location.href = await makePdf()
    } catch (error) {
      tab.close()
      toast(error.message, 'bad')
    }
  }

  const syncForm = () => {
    $$('[data-pick]', form).forEach(chip => {
      const on = options[chip.dataset.pick] === chip.dataset.value
      chip.classList.toggle('on', on)
      chip.setAttribute('aria-pressed', String(on))
    })
    $$('[data-layer]', form).forEach(chip => {
      const on = options.layers.includes(chip.dataset.layer)
      chip.classList.toggle('on', on)
      chip.setAttribute('aria-pressed', String(on))
    })
    $$('[data-toggle]', form).forEach(button => {
      button.classList.toggle('on', options[button.dataset.toggle])
      button.setAttribute('aria-checked', String(options[button.dataset.toggle]))
    })
    $$('[data-number]', form).forEach(input => {
      if (input !== document.activeElement || input.type === 'range') input.value = options[input.dataset.number]
    })
    $('[data-orientation]', form).hidden = options.paper === AS_DRAWN
    if (!isBoard) return
    $('[data-opacity]', form).textContent = `${options.opacity}%`
    $('.cv-pdf-opacity', form).hidden = !options.overlay
    $('[data-fill]', form).disabled = options.size !== 'actual'
  }

  const update = () => {
    syncForm()
    localStorage.setItem(storeKey(kind), JSON.stringify(options))
    if (!source) return
    const art = formsNow()
    layout = isBoard ? layoutBoard(art.frame, options, name) : layoutSheets(art.sheets, options, name, currentSheet)
    const sizes = new Set(layout.pages.map(page => `${page.name} ${page.paper[0] > page.paper[1] ? 'landscape' : 'portrait'}`))
    const scales = new Set(layout.pages.map(page => layout.actual ? '1:1' : `${Math.round(page.scale * 100)}%`))
    const info = [
      ...sizes,
      ...scales,
      `${layout.pages.length} page${layout.pages.length === 1 ? '' : 's'}`,
      layout.boards > 1 && `${layout.boards} copies`
    ].filter(Boolean)
    const warning = !layout.pages.length ? 'Pick a layer' : layout.overflow ? 'Does not fit the page' : ''
    $('[data-info]', box).innerHTML = info.map(text => `<span class="chip">${esc(text)}</span>`).join('') + (warning ? `<span class="chip warn" role="status">${icon('alert')}${warning}</span>` : '')
    const pages = $('.cv-pdf-pages', box)
    if (drawnMono !== options.mono) {
      pages.innerHTML = `${formsSvg(art)}<div class="cv-pdf-list"></div>`
      drawnMono = options.mono
    }
    $('.cv-pdf-list', pages).innerHTML = layout.pages.map(page => pageSvg(page, layout)).join('')
    setReady(layout.pages.length > 0)
  }

  form.addEventListener('click', event => {
    const target = event.target.closest('[data-pick], [data-layer], [data-toggle], [data-fill]')
    if (!target) return
    const { pick, value, layer, toggle: key } = target.dataset
    if (pick) options[pick] = value
    else if (layer) options.layers = options.layers.includes(layer) ? options.layers.filter(id => id !== layer) : [...options.layers, layer]
    else if (key) options[key] = !options[key]
    else if (source) Object.assign(options, fillCopies(formsNow().frame, options))
    update()
  })
  form.addEventListener('input', event => {
    const input = event.target.closest('[data-number]')
    if (!input || input.value === '' || !Number.isFinite(input.valueAsNumber)) return
    const value = Math.max(Number(input.min), Math.min(Number(input.max), input.valueAsNumber))
    options[input.dataset.number] = input.dataset.number === 'gap' ? value : Math.round(value)
    update()
  })
  form.addEventListener('focusout', syncForm)
  viewButton.addEventListener('click', openPdf)
  $('.cv-pdf-pages', box).addEventListener('click', event => {
    if (event.target.closest('.cv-pdf-page') && !viewButton.disabled) openPdf()
  })
  saveButton.addEventListener('click', async () => {
    try {
      const link = document.createElement('a')
      link.href = await makePdf()
      link.download = `${name}-${kind}.pdf`
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10000)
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
      $('.cv-pdf-pages', box).innerHTML = `<div class="empty">${icon('alert')}<div>${esc(error.message)}</div></div>`
    }
  }, 30)
}
