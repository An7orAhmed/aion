import { icon } from '../../shell/ui/icons.js'
import { $, esc } from '../../shell/ui/core.js'

const MAX_ENTRIES = 300
export const LEVEL_ICONS = { error: 'x', warn: 'alert', info: 'sparkles' }
const TITLES = { error: 'Errors', warn: 'Warnings', info: 'Info' }
const TONES = { error: 'bad', warn: 'warn', info: '' }

export function createLog(host, { onPick, onFix, isFixable, onClose }) {
  const hiddenLevels = new Set()
  let entries = []
  host.innerHTML = `<div class="cv-checks-head"><b>Simulation</b><span class="cv-log-levels"></span><span class="cv-grow"></span><button type="button" class="btn sm icon" data-logclose title="Close" aria-label="Close">${icon('x')}</button></div><div class="cv-log-list" role="log" aria-label="Simulation log"></div>`
  const list = $('.cv-log-list', host)
  const count = level => entries.filter(entry => entry.level === level).length

  const show = () => {
    const isAtEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30
    $('.cv-log-levels', host).innerHTML = Object.keys(LEVEL_ICONS).filter(count).map(level => `<button type="button" class="chip ${TONES[level]} ${hiddenLevels.has(level) ? 'off' : ''}" data-loglevel="${level}" title="${TITLES[level]}" aria-label="${TITLES[level]}" aria-pressed="${!hiddenLevels.has(level)}">${icon(LEVEL_ICONS[level])}${count(level)}</button>`).join('')
    list.innerHTML = entries.filter(({ level }) => !hiddenLevels.has(level)).map(({ level, text, ids, at }) => `<div class="cv-sim-row"><button type="button" class="cv-sim-issue cv-sim-${level}" data-ids="${esc(ids.join(' '))}">${icon(LEVEL_ICONS[level])}<span>${esc(text)}</span></button>${at ? `<time class="mono">${esc(at)}</time>` : ''}${isFixable(ids) ? `<button type="button" class="btn sm icon" data-fix="${esc(ids.join(' '))}" title="Set the model" aria-label="Set the model">${icon('pencil')}</button>` : ''}</div>`).join('')
    const firstError = $('.cv-sim-error', list)
    if (firstError) firstError.scrollIntoView({ block: 'nearest' })
    else if (isAtEnd) list.scrollTop = list.scrollHeight
  }

  host.addEventListener('click', event => {
    if (event.target.closest('[data-logclose]')) return onClose()
    const level = event.target.closest('[data-loglevel]')?.dataset.loglevel
    if (level) {
      if (!hiddenLevels.delete(level)) hiddenLevels.add(level)
      return show()
    }
    const fix = event.target.closest('[data-fix]')
    if (fix) return onFix(fix.dataset.fix.split(' '))
    const ids = event.target.closest('[data-ids]')?.dataset.ids
    if (ids) onPick(ids.split(' '))
  })

  return {
    count,
    add(added) {
      const known = new Set(entries.filter(({ level }) => level !== 'info').map(({ text }) => text))
      const fresh = added.filter(({ level, text }) => level === 'info' || !known.has(text))
      if (!fresh.length) return
      entries = [...entries, ...fresh.map(entry => ({ ids: [], ...entry }))].slice(-MAX_ENTRIES)
      show()
    },
    reset() {
      entries = []
      show()
    }
  }
}
