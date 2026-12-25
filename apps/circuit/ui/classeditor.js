import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc } from '../../shell/ui/core.js'

const FIELDS = [['name', 'Name', 'mains'], ['nets', 'Nets', 'AC_*, L_OUT'], ['isolation', 'Isolation'], ['side', 'Side', 'hot'], ['match', 'Length ±']]
const NUMBERS = ['isolation', 'match']

const rowHtml = (name = '', rule = {}) => {
  const values = { name, nets: (rule.nets || []).join(', '), isolation: rule.isolation, side: rule.side, match: rule.match }
  return `<div class="cv-class" data-class="${esc(name)}">${FIELDS.map(([key, label, hint = '']) => `<input class="input mono" data-field="${key}" ${NUMBERS.includes(key) ? 'type="number" min="0" step="0.1"' : ''} value="${esc(values[key] ?? '')}" placeholder="${hint}" aria-label="${label}" data-nodraft>`).join('')}<button type="button" class="btn sm icon" data-dropclass title="Remove class" aria-label="Remove class">${icon('trash')}</button></div>`
}

export function classEditor(host, classes = {}) {
  host.innerHTML = `<div class="row" style="gap:8px"><h3 style="flex:1">Net classes</h3><button type="button" class="btn sm icon" data-addclass title="Add class" aria-label="Add class">${icon('plus')}</button></div>
    <div class="cv-class cv-class-head small muted" aria-hidden="true">${FIELDS.map(([, label]) => `<span>${label}</span>`).join('')}<span></span></div>
    <div data-rows>${Object.entries(classes).map(([name, rule]) => rowHtml(name, rule)).join('')}</div>`
  const rows = $('[data-rows]', host)
  const head = $('.cv-class-head', host)
  const showHead = () => { head.hidden = !rows.children.length }
  showHead()
  host.addEventListener('click', event => {
    if (event.target.closest('[data-addclass]')) {
      rows.insertAdjacentHTML('beforeend', rowHtml())
      $('input', rows.lastElementChild).focus()
    }
    event.target.closest('[data-dropclass]')?.closest('.cv-class').remove()
    showHead()
  })
  return () => Object.fromEntries($$('.cv-class', rows).map(row => {
    const { name, nets, isolation, side, match } = Object.fromEntries($$('[data-field]', row).map(input => [input.dataset.field, input.value.trim()]))
    const patterns = nets.split(',').map(net => net.trim()).filter(Boolean)
    if (!name) throw new Error('Give the class a name')
    if (!patterns.length) throw new Error(`Give ${name} its nets`)
    const { isolation: oldGap, side: oldSide, match: oldMatch, ...kept } = classes[row.dataset.class] || {}
    return [name, { ...kept, nets: patterns, ...(Number(isolation) > 0 && { isolation: Number(isolation) }), ...(side && { side }), ...(Number(match) > 0 && { match: Number(match) }) }]
  }))
}
