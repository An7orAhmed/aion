import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, esc, modal, run } from '../../shell/ui/core.js'
import { browseFolder } from '../../git/ui/clone.js'
import { exportFolder, trimFolder } from '../../circuit/shared/exportpath.js'

const FORMATS = { '3mf': { label: '3MF', hint: 'All parts, colors' }, stl: { label: 'STL', hint: 'One file per part' } }

export function openCaseExport({ project, file, view, flush }) {
  const name = file.replace(/\.ahcase$/, '')
  const errors = (view.issues || []).filter(issue => issue.level === 'error')
  const picked = new Set(['3mf'])
  const box = modal('Print files', `
    <div class="exp-cards">${Object.entries(FORMATS).map(([id, { label, hint }]) => `<button type="button" class="exp-card" data-format="${id}"><span class="exp-tick">${icon('check')}</span>${icon('box3d')}<b>${label}</b><span class="small muted">${hint}</span></button>`).join('')}</div>
    <div class="cs-prints">${view.stats.map(({ name: part, size, grams }) => `<div>${icon('box3d')}<b>${esc(part)}</b><span class="mono small muted">${size.join(' × ')} mm · ≤ ${Math.round(grams)} g</span></div>`).join('')}${view.hardware.map(({ count, name: screw }) => `<div>${icon('wrench')}<b>${count}× ${esc(screw)}</b></div>`).join('')}</div>
    ${errors.map(({ text }) => `<div class="cs-issue bad">${icon('alert')}<span>${esc(text)}</span></div>`).join('')}
    <div class="field"><label for="casefolder">${icon('folder')} Save in</label>
      <div class="exp-folder"><input class="input mono" id="casefolder" value="${esc(project)}" autocomplete="off" spellcheck="false" data-nodraft><button type="button" class="btn" data-browse>${icon('folderOpen')}Browse</button></div></div>
    <div class="exp-paths" aria-live="polite"></div>`, `<button class="btn primary" data-export>${icon('download')}Export</button>`)
  box.classList.add('exp-modal')
  const folder = $('#casefolder', box)
  const button = $('[data-export]', box)

  const refresh = () => {
    for (const card of $$('[data-format]', box)) {
      const on = picked.has(card.dataset.format)
      card.classList.toggle('on', on)
      card.setAttribute('aria-pressed', String(on))
    }
    button.disabled = !picked.size || !trimFolder(folder.value)
    $('.exp-paths', box).innerHTML = button.disabled ? '' : `<div>${icon('box3d')}<span class="mono small ellipsis">${esc(exportFolder(folder.value, project, 'print', name))}</span></div>`
  }
  $('.exp-cards', box).addEventListener('click', event => {
    const id = event.target.closest('[data-format]')?.dataset.format
    if (!id) return
    if (!picked.delete(id)) picked.add(id)
    refresh()
  })
  folder.addEventListener('input', refresh)
  $('[data-browse]', box).addEventListener('click', event => browseFolder(event.currentTarget, folder, 'export'))
  button.addEventListener('click', async () => {
    const label = button.innerHTML
    button.disabled = true
    button.innerHTML = '<span class="spin sm"></span>Exporting'
    const out = await run(flush().then(() => api('/api/case/export', { method: 'POST', body: { project, file, formats: [...picked], folder: folder.value } }))).catch(() => null)
    if (!box.isConnected) return
    button.innerHTML = label
    refresh()
    if (!out) return
    $('.exp-paths', box).innerHTML = `<div class="cs-done">${icon('check')}<span class="mono small">${out.files.map(esc).join(' · ')}</span><button type="button" class="btn sm" data-open>${icon('folderOpen')}Open</button></div>`
    $('[data-open]', box).addEventListener('click', () => run(api('/api/circuit/export/open', { method: 'POST', body: { folder: out.folder } })).catch(() => {}))
  })
  refresh()
}
