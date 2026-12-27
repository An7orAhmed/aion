import { icon } from '../../shell/ui/icons.js'
import { $, $$, closeLayer, esc, modal } from '../../shell/ui/core.js'
import { AIR, ENVIRONMENT } from '../shared/heat.js'
import { environmentProblem } from '../shared/power.js'
import { MOUNTS } from '../shared/vibration.js'

const PICKED_KEY = 'design-checks'
const CHECKS = [
  ['rules', 'ruler', 'Design rules'], ['layout', 'sparkles', 'Layout hints'],
  ['impedance', 'wave', 'Impedance'], ['timing', 'clock', 'Timing'],
  ['hold', 'hourglass', 'Hold time'], ['crosstalk', 'branch', 'Crosstalk'],
  ['emc', 'antenna', 'EMC'], ['heat', 'flame', 'Heat and current'],
  ['vibration', 'vibrate', 'Vibration'], ['humidity', 'droplet', 'Humidity']
]
const IDS = CHECKS.map(([id]) => id)
export const CHECK_COUNT = IDS.length
const STATES = { passed: ['passed', 'check', 'Passed'], failed: ['failed', 'x', 'Failed'], 'not checked': ['open', 'alert', 'Numbers missing'] }
const NUMBERS = ['altitude', 'humidity', 'psd', 'sine']

export function savedChecks() {
  const saved = localStorage.getItem(PICKED_KEY)?.split(',').filter(id => IDS.includes(id))
  return saved?.length ? saved : IDS
}

const stateMark = state => {
  if (!STATES[state]) return ''
  const [tone, mark, title] = STATES[state]
  return `<span class="cv-state ${tone}" title="${title}">${icon(mark)}</span>`
}
const field = (id, label, input) => `<div class="field"><label for="cvk-${id}">${label}</label>${input}</div>`
const pick = (id, options, value) => `<select class="input" id="cvk-${id}" data-env="${id}">${options.map(([key, label]) => `<option value="${key}" ${key === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`

export function openCheckDialog({ states, environment = {}, onRun }) {
  const picked = new Set(savedChecks())
  const value = key => esc(String(environment[key] ?? ''))
  const number = (id, label) => field(id, label, `<input class="input mono" id="cvk-${id}" data-env="${id}" type="number" min="0" step="any" value="${value(id)}" data-nodraft>`)
  const box = modal('Board checks', `
    <div class="cv-pick-grid" role="group" aria-label="Checks">${CHECKS.map(([id, mark, label]) => `<button type="button" class="cv-pick" data-pick="${id}">${icon(mark)}<b>${label}</b>${stateMark(states[id])}<span class="exp-tick">${icon('check')}</span></button>`).join('')}</div>
    <div class="cv-place" role="group" aria-label="Where the board lives">
      ${field('temps', 'Air °C', `<input class="input mono" id="cvk-temps" data-env="temps" value="${esc((environment.temps || []).join(', '))}" placeholder="-20, 25, 60" data-nodraft>`)}
      ${field('air', 'Air flow', pick('air', AIR.map(key => [key, { open: 'Open', fan: 'Fan', sealed: 'Closed box' }[key]]), environment.air || ENVIRONMENT.air))}
      ${number('altitude', 'Altitude m')}
      ${number('humidity', 'Humidity %')}
      ${field('coated', 'Coating', pick('coated', [['no', 'None'], ['yes', 'Coated']], environment.coated ? 'yes' : 'no'))}
      ${field('mount', 'Held by', pick('mount', MOUNTS.map(key => [key, { holes: 'Screws', edges: 'Edges' }[key]]), environment.mount || MOUNTS[0]))}
      ${number('psd', 'Shake g²/Hz')}
      ${number('sine', 'Shake g')}
    </div>
    <div class="small" role="alert" data-problem></div>`,
  `<button class="btn" data-all></button><button class="btn primary" data-run>${icon('play')}Run</button>`)
  box.classList.add('cv-checkup')
  const [runButton, allButton] = [$('[data-run]', box), $('[data-all]', box)]

  const refresh = () => {
    $$('[data-pick]', box).forEach(button => {
      const on = picked.has(button.dataset.pick)
      button.classList.toggle('on', on)
      button.setAttribute('aria-pressed', String(on))
    })
    allButton.textContent = picked.size === IDS.length ? 'None' : 'All'
    runButton.disabled = !picked.size
  }

  const read = () => {
    const values = Object.fromEntries($$('[data-env]', box).map(input => [input.dataset.env, input.value.trim()]))
    if (!values.temps) {
      if (NUMBERS.some(key => values[key])) throw new Error('Give the air temperatures too')
      return null
    }
    const { humidity, psd, sine, coated, mount, ...kept } = environment
    const next = { ...ENVIRONMENT, ...kept, temps: values.temps.split(/[\s,]+/).filter(Boolean).map(Number), air: values.air, coated: values.coated === 'yes', mount: values.mount }
    for (const key of NUMBERS) if (values[key]) next[key] = Number(values[key])
    if (!values.altitude) next.altitude = 0
    const problem = environmentProblem(next)
    if (problem) throw new Error(problem)
    return next
  }

  box.addEventListener('click', event => {
    const id = event.target.closest('[data-pick]')?.dataset.pick
    if (id) {
      if (!picked.delete(id)) picked.add(id)
      return refresh()
    }
    if (event.target.closest('[data-all]')) {
      if (picked.size === IDS.length) picked.clear()
      else IDS.forEach(name => picked.add(name))
      return refresh()
    }
    if (!event.target.closest('[data-run]')) return
    try {
      const next = read()
      localStorage.setItem(PICKED_KEY, IDS.filter(name => picked.has(name)).join())
      closeLayer()
      onRun(next)
    } catch (error) {
      $('[data-problem]', box).textContent = error.message
    }
  })
  refresh()
  $('[data-pick]', box).focus()
}
