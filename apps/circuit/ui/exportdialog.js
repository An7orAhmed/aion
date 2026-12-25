import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, esc, modal, run, toast } from '../../shell/ui/core.js'
import { browseFolder } from '../../git/ui/clone.js'
import { exportFolder, trimFolder } from '../shared/exportpath.js'

const FORMATS = {
  kicad: { icon: 'pcbMode', label: 'KiCad', hint: 'Project files' },
  gerber: { icon: 'layers', label: 'Gerber', hint: 'For the fab', needsBoard: true },
  bom: { icon: 'bomList', label: 'BOM', hint: 'Parts and placement' }
}
const PICKED_KEY = 'design-export-formats'

const savedFormats = usable => {
  const saved = (localStorage.getItem(PICKED_KEY) || '').split(',').filter(id => usable.includes(id))
  return new Set(saved.length ? saved : usable)
}

const formatCard = (id, usable) => {
  const { icon: glyph, label, hint } = FORMATS[id]
  return `<button type="button" class="exp-card" data-format="${id}" ${usable ? '' : 'disabled'}>
    <span class="exp-tick">${icon('check')}</span>${icon(glyph)}<b>${label}</b><span class="small muted">${usable ? hint : 'Needs a PCB'}</span>
  </button>`
}

function showResults(results) {
  const box = modal('Export done', `<div class="exp-results">${results.map(({ format, folder, files }) => `<details class="exp-result">
    <summary>${icon(FORMATS[format].icon)}<span class="col"><b>${FORMATS[format].label}</b><span class="mono small muted ellipsis" title="${esc(folder)}">${esc(folder)}</span></span><span class="chip ok">${icon('check')}${files.length} file${files.length === 1 ? '' : 's'}</span><button type="button" class="btn sm" data-open="${esc(folder)}">${icon('folderOpen')}Open</button></summary>
    <div class="exp-files mono small">${files.map(file => `<span>${esc(file)}</span>`).join('')}</div>
  </details>`).join('')}</div>`, '')
  box.classList.add('exp-modal')
  $('.actions [data-act="close"]', box).textContent = 'Done'
  $('.exp-results', box).addEventListener('click', event => {
    const button = event.target.closest('[data-open]')
    if (!button) return
    event.preventDefault()
    run(api('/api/circuit/export/open', { method: 'POST', body: { folder: button.dataset.open } })).catch(() => {})
  })
}

export function openExportDialog({ project, name, hasBoard, pdfLabel, openPdf }) {
  const usable = Object.keys(FORMATS).filter(id => hasBoard || !FORMATS[id].needsBoard)
  const picked = savedFormats(usable)
  const box = modal('Export', `
    <div class="exp-cards">${Object.keys(FORMATS).map(id => formatCard(id, usable.includes(id))).join('')}</div>
    <div class="field"><label for="expfolder">${icon('folder')} Save in</label>
      <div class="exp-folder"><input class="input mono" id="expfolder" value="${esc(project)}" autocomplete="off" spellcheck="false" data-nodraft><button type="button" class="btn" data-browse>${icon('folderOpen')}Browse</button><button type="button" class="btn icon" data-home title="Project folder" aria-label="Project folder">${icon('restore')}</button></div>
    </div>
    <div class="exp-paths" aria-live="polite"></div>`,
  `<button class="btn" data-pdf>${icon('printer')}${pdfLabel}</button><button class="btn primary" data-export>${icon('download')}Export</button>`)
  box.classList.add('exp-modal')
  const folder = $('#expfolder', box)
  const exportButton = $('[data-export]', box)

  const refresh = () => {
    $$('[data-format]', box).forEach(card => {
      const on = picked.has(card.dataset.format)
      card.classList.toggle('on', on)
      card.setAttribute('aria-pressed', String(on))
    })
    $('[data-home]', box).disabled = trimFolder(folder.value) === project
    exportButton.disabled = !picked.size || !trimFolder(folder.value)
    $('.exp-paths', box).innerHTML = exportButton.disabled ? '' : usable.filter(id => picked.has(id)).map(id => `<div>${icon(FORMATS[id].icon)}<span class="mono small ellipsis">${esc(exportFolder(folder.value, project, id, name))}</span></div>`).join('')
  }

  const save = async () => {
    if (exportButton.disabled) return
    const label = exportButton.innerHTML
    exportButton.disabled = true
    exportButton.innerHTML = '<span class="spin sm"></span>Exporting'
    const out = await run(api('/api/circuit/export', { method: 'POST', body: { project, formats: [...picked], folder: folder.value } })).catch(() => null)
    if (!box.isConnected) return out && toast('Export done')
    if (out) return showResults(out.results)
    exportButton.innerHTML = label
    refresh()
  }

  $('.exp-cards', box).addEventListener('click', event => {
    const id = event.target.closest('[data-format]')?.dataset.format
    if (!id) return
    if (!picked.delete(id)) picked.add(id)
    localStorage.setItem(PICKED_KEY, [...picked].join())
    refresh()
  })
  folder.addEventListener('input', refresh)
  folder.addEventListener('keydown', event => event.key === 'Enter' && save())
  $('[data-browse]', box).addEventListener('click', event => browseFolder(event.currentTarget, folder, 'export'))
  $('[data-home]', box).addEventListener('click', () => {
    folder.value = project
    refresh()
  })
  $('[data-pdf]', box).addEventListener('click', openPdf)
  exportButton.addEventListener('click', save)
  refresh()
}
