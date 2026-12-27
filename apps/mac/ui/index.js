import { icon } from '../../shell/ui/icons.js'
import { $, $$, api, debounce, empty, esc, loading, run } from '../../shell/ui/core.js'
import { currentPage, on, pageOptions, pages, top } from '../../shell/ui/shared.js'

const AWAKE = [[60, '1 h'], [180, '3 h'], [480, '8 h'], [1440, '24 h']]
const LEVELS = [['brightness', 'sun', 'Brightness'], ['dim', 'moon', 'Extra dim'], ['contrast', 'contrast', 'Contrast'], ['volume', 'volume', 'Volume']]
const GROUPS = [['Dock', 'apps'], ['Finder', 'folder'], ['Keyboard', 'terminal'], ['Screenshots', 'camera']]
const SEND_MS = 160
let mac = null
let shown = null
let turn = 0
let tick = 0

const toggle = (isOn, label, attributes) => `<button type="button" class="switch ${isOn ? 'on' : ''}" role="switch" aria-checked="${Boolean(isOn)}" aria-label="${esc(label)}" ${attributes}></button>`
const row = (ic, label, control, cls = '') => `<div class="set-row ${cls}"><span class="set-ic">${icon(ic)}</span><span class="set-label">${label}</span>${control}</div>`
const head = (ic, title, control = '') => `<h3><span class="set-ic">${icon(ic)}</span>${title}<span class="sp"></span>${control}</h3>`
const post = (path, body) => run(api(`/api/mac/${path}`, { method: 'POST', body }))
const choice = (key, label, value, options) => `<select data-macnumber="${key}" aria-label="${label}">${options.map(([number, text]) => `<option value="${number}" ${number === value ? 'selected' : ''}>${text}</option>`).join('')}</select>`

const tweakRow = ({ id, icon: ic, name, on: isOn, login }) => row(ic, `${esc(name)}${login ? ' <span class="chip">Next sign in</span>' : ''}`, toggle(isOn, name, `data-act="macTweak" data-id="${id}" data-on="${isOn}"`), 'mac-tweak')
const tweaksOf = group => mac.tweaks.filter(item => item.group === group).map(tweakRow).join('')

function mouseHtml() {
  const { mouse } = mac
  const isUsed = mouse.reverse || mouse.reverseSideways || mouse.smooth || mouse.lines || mouse.sideButtons || mouse.clickGap
  const flip = (key, ic, label) => row(ic, label, toggle(mouse[key], label, `data-act="macMouse" data-key="${key}" data-on="${mouse[key]}"`))
  const chip = mouse.problem ? `<span class="chip bad" title="${esc(mouse.problem)}">${icon('alert')}Helper missing</span>` : isUsed && !mouse.working ? `<button class="btn sm primary" data-act="macAllow">${icon('lock')}Allow in macOS</button>` : isUsed ? `<span class="chip ok">${icon('check')}Working</span>` : ''
  return `<div class="card">${head('pointer', 'Mouse', chip)}
    ${flip('reverse', 'swap', 'Reverse the wheel')}
    ${flip('reverseSideways', 'columns', 'Reverse sideways')}
    ${flip('smooth', 'wave', 'Smooth wheel')}
    ${row('list', 'Lines per step', choice('lines', 'Lines per step', mouse.lines, [[0, 'macOS'], [1, '1'], [2, '2'], [3, '3'], [5, '5'], [8, '8']]))}
    ${flip('sideButtons', 'left', 'Side buttons go back and forward')}
    ${row('filter', 'Ignore double clicks of a worn button', choice('clickGap', 'Ignore double clicks', mouse.clickGap, [[0, 'Off'], [25, '25 ms'], [40, '40 ms'], [60, '60 ms']]))}
    ${tweaksOf('Mouse')}
  </div>`
}

const sizeName = ({ width, height, hz, sharp }) => `${width} × ${height}${hz ? ` · ${hz} Hz` : ''}${sharp ? ' · sharp' : ''}`

function displayHtml(display) {
  const { id, name, main, builtIn, mode, modes } = display
  const level = ([key, ic, label]) => display[key] === undefined ? '' : row(ic, label, `<input type="range" min="0" max="${key === 'dim' ? 80 : 100}" value="${display[key]}" data-maclevel="${key}" data-id="${id}" aria-label="${label} of ${esc(name)}"><output>${display[key]}%</output>`)
  return `<div class="mac-display"><div class="mac-name">${icon(builtIn ? 'laptop' : 'monitor')}<b>${esc(name)}</b>${main ? '<span class="chip">Main</span>' : ''}</div>
    ${LEVELS.map(level).join('')}
    ${row('expand', 'Size', `<select data-macmode="${id}" aria-label="Size of ${esc(name)}">${modes.map(item => `<option value="${item.id}" ${item.id === mode?.id ? 'selected' : ''}>${sizeName(item)}</option>`).join('')}</select>`)}
  </div>`
}

function displaysHtml() {
  if (!shown) return `${head('monitor', 'Displays')}${loading()}`
  if (shown.problem) return `${head('monitor', 'Displays')}${empty('alert', shown.problem)}`
  const trial = shown.trial ? `<div class="mac-trial" role="status">${icon('clock')}<span>Back in <b>${shown.trial.left}</b> s</span><button class="btn sm" data-act="macBack">Go back</button><button class="btn sm primary" data-act="macKeep">Keep</button></div>` : ''
  return `${head('monitor', 'Displays')}${trial}${shown.displays.map(displayHtml).join('')}`
}

function awakeHtml() {
  const { on: isOn, until } = mac.awake
  const time = isOn ? new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
  return `<div class="card">${head('coffee', 'Stay awake', isOn ? `<span class="chip ok">${icon('check')}Until ${time}</span>` : '')}
    ${row('clock', 'No sleep for', `<div class="chips">${AWAKE.map(([minutes, label]) => `<button class="chip" data-act="macAwake" data-minutes="${minutes}">${label}</button>`).join('')}${isOn ? `<button class="chip on" data-act="macAwake" data-minutes="0">${icon('x')}Off</button>` : ''}</div>`)}
  </div>`
}

function paintDisplays() {
  const box = $('#macdisplays')
  if (!box) return
  box.innerHTML = displaysHtml()
  clearInterval(tick)
  if (!shown?.trial) return
  tick = setInterval(() => {
    const left = $('#macdisplays .mac-trial b')
    if (!left || --shown.trial.left < 0) return clearInterval(tick)
    left.textContent = shown.trial.left
  }, 1000)
}

function paint() {
  const box = $('#macpage')
  if (!box) return
  const focused = document.activeElement?.closest?.('#macpage') ? { ...document.activeElement.dataset } : null
  box.innerHTML = `<div class="mac-col">${mouseHtml()}${awakeHtml()}<div class="card">${head(...GROUPS[2].toReversed())}${tweaksOf('Keyboard')}</div></div>
    <div class="mac-col"><div class="card" id="macdisplays"></div>${[GROUPS[0], GROUPS[1], GROUPS[3]].map(([name, ic]) => `<div class="card">${head(ic, name)}${tweaksOf(name)}</div>`).join('')}</div>`
  paintDisplays()
  if (focused) $$('[data-act]', box).find(el => el.dataset.act === focused.act && el.dataset.key === focused.key && el.dataset.id === focused.id)?.focus()
}

async function load() {
  const mine = ++turn
  const list = api('/api/mac/displays').catch(error => ({ problem: error.message }))
  const next = await api('/api/mac')
  if (mine !== turn || !$('#macpage')) return
  mac = next
  paint()
  const found = await list
  if (mine !== turn) return
  shown = found
  if (!document.activeElement?.matches('#macdisplays input, #macdisplays select')) paintDisplays()
}

pages.mac = async main => {
  main.innerHTML = `${top('Mac')}<div id="macpage" class="mac-page">${loading()}</div>`
  await load()
}
pageOptions.mac = { onChange: topic => topic === 'mac' && load().catch(console.error) }

const flipAct = (name, work) => on(name, async el => {
  el.disabled = true
  await work(el).catch(() => {})
  await load()
})
flipAct('macMouse', ({ dataset: { key, on: isOn } }) => post('mouse', { [key]: isOn !== 'true' }))
flipAct('macTweak', ({ dataset: { id, on: isOn } }) => post('tweak', { id, on: isOn !== 'true' }))
flipAct('macAwake', ({ dataset: { minutes } }) => post('awake', { minutes: Number(minutes) }))
flipAct('macKeep', () => post('display/keep'))
flipAct('macBack', () => post('display/back'))
on('macAllow', () => post('allow').catch(() => {}))

const sendLevel = debounce((id, what, value) => post('display', { id, what, value }).catch(() => {}), SEND_MS)
document.addEventListener('input', ({ target }) => {
  if (currentPage() !== 'mac' || !target.dataset?.maclevel) return
  const { maclevel: what, id } = target.dataset
  target.nextElementSibling.textContent = `${target.value}%`
  const display = shown?.displays?.find(item => item.id === Number(id))
  if (display) display[what] = Number(target.value)
  sendLevel(Number(id), what, Number(target.value))
})
document.addEventListener('change', async ({ target }) => {
  if (currentPage() !== 'mac') return
  const { macnumber, macmode } = target.dataset || {}
  if (macnumber) await post('mouse', { [macnumber]: Number(target.value) }).catch(() => {})
  else if (macmode) await post('display', { id: Number(macmode), what: 'mode', value: Number(target.value) }).catch(() => {})
  else return
  target.blur()
  await load()
})
