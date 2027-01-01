import { $, esc } from '../../shell/ui/core.js'
import { LEFT_OUT, WIRE, isSimulated, resolvePart, setSim } from '../shared/sim/resolve.js'
import { formatValue, parseValue } from '../shared/sim/value.js'

const HIDDEN_GROUPS = new Set(['advanced', 'sine', 'pulse', 'pwl'])
const MAX_PARAMS = 8
const AUTO_TEXT = { ground: 'ground', supply: 'supply', mark: 'no current', mcu: 'no model of this chip', open: 'nothing plugged in', off: 'not fitted', unknown: 'no model' }

const TITLES = { vsource: 'voltage source', isource: 'current source', bjt: 'transistor, bjt', vcvs: 'voltage by voltage, vcvs', vccs: 'current by voltage, vccs', ccvs: 'voltage by current, ccvs', cccs: 'current by current, cccs' }
const PORTS = { p: '+', n: '−' }
const WAVE_HINT = '12 or sin(0 5 1k)'

const isWave = model => model?.name === 'vsource' || model?.name === 'isource'
const titleOf = name => TITLES[name] || name.replaceAll('_', ' ')
const option = (value, label, picked) => `<option value="${esc(value)}" ${String(value) === String(picked ?? '') ? 'selected' : ''}>${esc(label)}</option>`
const paramsShown = model => isWave(model) ? [] : model.params.filter(({ kind, attrs }) => kind !== 'table' && !HIDDEN_GROUPS.has(attrs.kit_group)).slice(0, MAX_PARAMS)
const pinLabel = pin => pin.name && String(pin.name) !== String(pin.num) ? `${pin.num} ${pin.name}` : String(pin.num)

export function mountSimFields(host, { part, same, pinsOf, load, listFirmware, isForAll }) {
  const pins = pinsOf(part)
  const own = structuredClone(part.sim || {})
  let library = null
  host.innerHTML = `
    <div class="field"><label for="cvsim">Simulation</label><select class="input" id="cvsim" disabled><option>…</option></select><div class="cv-simnote"></div></div>
    <div class="field" data-row="value" hidden><label for="cvsimval">Simulate as</label><input class="input mono" id="cvsimval" list="cvsimvals" maxlength="120" data-nodraft><datalist id="cvsimvals"></datalist></div>
    <div class="field" data-row="firmware" hidden><label for="cvsimfw">Firmware</label><input class="input mono" id="cvsimfw" list="cvsimfws" maxlength="400" placeholder=".hex .elf .bin" spellcheck="false" data-nodraft><datalist id="cvsimfws"></datalist></div>
    <div class="cv-simgrid" data-row="params" hidden></div>
    <div class="cv-simgrid" data-row="pins" hidden></div>
    ${same.length > 1 ? `<label class="cv-simsame"><input type="checkbox" id="cvsimall" ${isForAll ? 'checked' : ''}>All ${same.length} of these</label>` : ''}`
  const pick = $('#cvsim', host)
  const valueEl = $('#cvsimval', host)
  const noteEl = $('.cv-simnote', host)
  const firmwareEl = $('#cvsimfw', host)
  const [valueRow, firmwareRow, paramsRow, pinsRow] = ['value', 'firmware', 'params', 'pins'].map(name => $(`[data-row="${name}"]`, host))

  const resolve = sim => resolvePart({ ...part, sim }, pins, library.models, library.presets)
  const describe = ({ kind, units, notes, text }) => {
    if (kind !== 'model') return text || AUTO_TEXT[kind]
    return [...(pick.value ? [] : [titleOf(units[0].model)]), ...notes.slice(0, 1)].join(' · ')
  }
  const read = () => {
    const fields = (row, name) => [...row.querySelectorAll(`[data-${name}]`)].map(el => [el.dataset[name], el.value.trim()]).filter(([, text]) => text !== '')
    const isModel = pick.value && pick.value !== LEFT_OUT && pick.value !== WIRE
    return {
      model: pick.value || undefined,
      value: pick.value === LEFT_OUT || pick.value === WIRE ? undefined : valueEl.value.trim() || undefined,
      firmware: firmwareRow.hidden ? undefined : firmwareEl.value.trim() || undefined,
      params: isModel ? { ...own.model === pick.value && hiddenParams(), ...Object.fromEntries(fields(paramsRow, 'param').map(([name, text]) => [name, parseValue(text) ?? NaN])) } : {},
      pins: isModel ? Object.fromEntries(fields(pinsRow, 'port')) : {}
    }
  }
  const hiddenParams = () => {
    const shown = new Set(paramsShown(library.models[own.model]).map(({ name }) => name))
    return Object.fromEntries(Object.entries(own.params || {}).filter(([name]) => !shown.has(name)))
  }
  let offered = null
  const offerFirmware = () => offered ||= listFirmware().then(files => {
    $('#cvsimfws', host).innerHTML = files.map(file => option(file, file.split('/').at(-1))).join('')
  }).catch(() => {
    offered = null
  })
  const showNote = () => {
    const found = resolve(read())
    const isBad = ['error', 'missing'].includes(found.kind)
    noteEl.textContent = pick.value === LEFT_OUT || pick.value === WIRE ? '' : describe(found)
    noteEl.classList.toggle('bad', isBad)
  }
  const showFields = () => {
    const model = library.models[pick.value]
    const isSpecial = pick.value === LEFT_OUT || pick.value === WIRE
    paramsRow.hidden = pinsRow.hidden = !model
    valueEl.placeholder = isWave(model) ? WAVE_HINT : part.value || ''
    const found = isSpecial ? null : resolve({ model: pick.value || undefined, value: valueEl.value.trim() || undefined })
    const unit = found?.units?.[0]
    const known = model?.name || unit?.model
    const isChip = library.models[known]?.attrs.kit_category === 'mcu'
    valueRow.hidden = isSpecial || isChip
    firmwareRow.hidden = !isChip
    if (isChip) offerFirmware()
    $('#cvsimvals', host).innerHTML = library.presets.filter(preset => preset.model === known).map(({ name }) => option(name, name)).join('')
    if (model) {
      const kept = own.model === model.name ? own : {}
      paramsRow.innerHTML = paramsShown(model).map(({ name, default: usual, attrs }) => {
        const label = `${attrs.desc || name}${attrs.units ? `, ${attrs.units}` : ''}`
        const now = unit?.params[name] ?? usual
        const mine = kept.params?.[name]
        if (!attrs.kit_options) return `<label><span>${esc(label)}</span><input class="input mono" data-param="${esc(name)}" value="${esc(mine ?? '')}" placeholder="${esc(formatValue(parseValue(now) ?? NaN))}" data-nodraft></label>`
        const options = attrs.kit_options.split('|')
        return `<label><span>${esc(label)}</span><select class="input" data-param="${esc(name)}">${option('', options[now] ?? '–', mine)}${options.map((text, index) => option(index, text, mine)).join('')}</select></label>`
      }).join('')
      paramsRow.hidden = !paramsRow.innerHTML
      pinsRow.innerHTML = model.ports.map(port => {
        const auto = unit?.map[port]?.[0]
        return `<label><span>Pin ${esc(PORTS[port] || port)}</span><select class="input mono" data-port="${esc(port)}">${option('', auto ? pinLabel(auto) : '–', '')}${pins.map(pin => option(pin.num, pinLabel(pin), kept.pins?.[port])).join('')}</select></label>`
      }).join('')
    }
    showNote()
  }

  const ready = load().then(loaded => {
    library = loaded
    if (!host.isConnected) return
    const groups = Object.groupBy(Object.values(library.models).filter(isSimulated), ({ attrs }) => attrs.kit_category || 'other')
    pick.innerHTML = `${option('', 'Auto', own.model)}${option(LEFT_OUT, 'Leave out', own.model)}${option(WIRE, 'Wire', own.model)}${Object.entries(groups).map(([group, list]) => `<optgroup label="${esc(group)}">${list.map(({ name }) => option(name, titleOf(name), own.model)).join('')}</optgroup>`).join('')}`
    pick.disabled = false
    valueEl.value = typeof own.value === 'string' ? own.value : ''
    firmwareEl.value = typeof own.firmware === 'string' ? own.firmware : ''
    showFields()
    pick.addEventListener('change', showFields)
    valueEl.addEventListener('change', showFields)
    firmwareEl.addEventListener('change', showNote)
    for (const row of [paramsRow, pinsRow]) row.addEventListener('change', showNote)
  }).catch(error => {
    library = null
    noteEl.textContent = error.message
    noteEl.classList.add('bad')
  })

  const targets = () => $('#cvsimall', host)?.checked ? same : [part]
  const apply = list => {
    for (const item of list) setSim(item, pinsOf(item), library.models, read())
  }
  return {
    ready,
    problem() {
      if (!library) return ''
      try {
        apply([{ ...part }])
        return ''
      } catch (error) {
        return error.message
      }
    },
    save: () => library && apply(targets())
  }
}
