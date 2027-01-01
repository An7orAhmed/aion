import { icon } from '../../shell/ui/icons.js'
import { $, api, debounce, esc } from '../../shell/ui/core.js'
import { setPartDetails } from '../shared/bom.js'
import { pinsOf } from '../shared/core.js'
import { loadLibrary } from './simrun.js'
import { mountSimFields } from './simpart.js'

const DETAILS = { ref: '#cvref', value: '#cvval', footprint: '#cvfp' }

export function createPartPanel({ host, project, getDesign, onChange, onClose }) {
  let shownKey = ''
  let ids = []
  let fields = null

  const partsOf = list => getDesign().parts.filter(part => list.includes(part.id))
  const sameAs = part => getDesign().parts.filter(other => other.part === part.part && other.value === part.value)
  const keyOf = parts => JSON.stringify(parts.map(({ id, ref, value, footprint, part, sim }) => [id, ref, value, footprint, part, sim]))
  const problemEl = () => $('.cv-part-problem', host)
  const showProblem = text => {
    problemEl().textContent = text
    problemEl().hidden = !text
  }

  const save = () => {
    const parts = partsOf(ids)
    if (!parts.length) return
    const typed = ids.length === 1 ? Object.entries(DETAILS).map(([name, selector]) => [name, $(selector, host).value.trim()]) : []
    const details = Object.fromEntries(typed.filter(([name, text]) => text !== (parts[0][name] || '') && (text || name !== 'ref')))
    const targets = fields.isForAll() ? sameAs(parts[0]) : parts
    const drafts = targets.map(part => structuredClone(part))
    try {
      setPartDetails(drafts.find(({ id }) => id === ids[0]), details)
      fields.apply(drafts)
    } catch (error) {
      return showProblem(error.message)
    }
    showProblem('')
    if (JSON.stringify(drafts) === JSON.stringify(targets)) return
    shownKey = keyOf(drafts.filter(({ id }) => ids.includes(id)))
    onChange(() => {
      setPartDetails(parts[0], details)
      fields.apply(targets)
    })
    fields.refresh(partsOf(ids)[0])
    $('.cv-part-title', host).textContent = partsOf(ids).map(({ ref }) => ref).join(', ')
  }

  const build = parts => {
    const [part] = parts
    const isOne = parts.length === 1
    host.innerHTML = `<div class="cv-checks-head"><b class="cv-part-title ellipsis">${esc(parts.map(({ ref }) => ref).join(', '))}</b><span class="cv-grow"></span><button type="button" class="btn sm icon" data-partclose title="Close" aria-label="Close">${icon('x')}</button></div>
      <div class="cv-part-body">${isOne ? `
        <div class="field"><label for="cvref">Ref</label><input class="input mono" id="cvref" value="${esc(part.ref)}" data-nodraft></div>
        <div class="field"><label for="cvval">Value</label><input class="input mono" id="cvval" value="${esc(part.value)}" data-nodraft></div>
        <div class="field"><label for="cvfp">Footprint</label><input class="input mono" id="cvfp" value="${esc(part.footprint || '')}" list="cvfps" data-nodraft><datalist id="cvfps"></datalist></div>` : ''}
        <div class="cv-simfields"></div><div class="cv-part-problem" role="alert" hidden></div></div>`
    fields = mountSimFields($('.cv-simfields', host), {
      part,
      sameCount: isOne ? sameAs(part).length : 1,
      pinsOf: item => pinsOf(getDesign(), item),
      load: loadLibrary,
      listFirmware: () => api(`/api/circuit/firmware?project=${encodeURIComponent(project)}`)
    })
  }

  host.addEventListener('change', save)
  host.addEventListener('input', debounce(async event => {
    if (event.target.id !== 'cvfp') return
    const list = await api(`/api/circuit/parts?kind=footprint&q=${encodeURIComponent(event.target.value)}`).catch(() => [])
    const options = $('#cvfps', host)
    if (options) options.innerHTML = list.map(item => `<option value="${esc(item.id)}">`).join('')
  }, 250))
  host.addEventListener('click', event => event.target.closest('[data-partclose]') && onClose())

  return {
    sync(selected) {
      const parts = partsOf([...selected])
      const isShown = parts.length > 0 && parts.every(({ part }) => part === parts[0].part)
      const key = isShown ? keyOf(parts) : ''
      if (key === shownKey) return
      shownKey = key
      ids = isShown ? parts.map(({ id }) => id) : []
      host.hidden = !isShown
      if (isShown) build(parts)
      else host.innerHTML = ''
    },
    async focus(selector) {
      if (host.hidden) return
      await fields.ready
      const field = $(selector, host) || $('#cvsim', host)
      field?.focus()
      field?.select?.()
    }
  }
}
