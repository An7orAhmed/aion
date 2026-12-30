import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc } from '../../shell/ui/core.js'
import { FITS } from '../shared/extras.js'
import { COMMON_FIELDS, DENSITY, FACES, LOOKS, SHAPES, SHELL_FIELDS, SIDES, homeOf, labelOf, readField } from '../shared/model.js'

const LEVELS = { error: ['alert', 'bad'], warn: ['alert', 'warn'], info: ['bulb', ''] }
const GROUPS = ['Form', 'Size', 'Walls', 'Join']
const MAX_CHIPS = 4
const SCRUB_PX = 4
const VEC = ['X', 'Y', 'Z']
const FACE_AXES = { front: ['X', 'Z'], back: ['X', 'Z'], left: ['Y', 'Z'], right: ['Y', 'Z'], top: ['X', 'Y'], bottom: ['X', 'Y'] }
const AT = { key: 'at', label: 'Position', type: 'list', step: 0.5, min: -2000, max: 2000 }

const show = value => Array.isArray(value) ? value.map(entry => Array.isArray(entry) ? entry.join(',') : entry).join(' ') : value ?? ''

function control(field, value, names) {
  const label = `<span class="cs-label">${esc(field.label)}</span>`
  if (field.type === 'choice') {
    const options = field.options.length > MAX_CHIPS
      ? `<select data-field="${field.key}" aria-label="${esc(field.label)}">${field.options.map(option => `<option ${option === value ? 'selected' : ''}>${esc(option)}</option>`).join('')}</select>`
      : `<div class="cs-seg" role="group" aria-label="${esc(field.label)}">${field.options.map(option => `<button type="button" data-field="${field.key}" data-value="${esc(option)}" aria-pressed="${option === value}">${esc(option)}</button>`).join('')}</div>`
    return `<div class="cs-row">${label}${options}</div>`
  }
  if (field.type === 'list') {
    const count = names.length
    return `<div class="cs-row">${label}<div class="cs-list">${names.map((name, i) => `<label class="cs-num" ${VEC.includes(name) ? `data-axis="${name}"` : ''}><span>${name}</span><input type="number" data-field="${field.key}" data-index="${i}" data-count="${count}" step="${field.step}" value="${value?.[i] ?? ''}" ${field.auto ? 'placeholder="auto"' : ''} aria-label="${esc(field.label)} ${name}"></label>`).join('')}</div></div>`
  }
  if (field.type === 'number') return `<label class="cs-row">${label}<input type="number" data-field="${field.key}" min="${field.min}" max="${field.max}" step="${field.step}" value="${value ?? ''}" placeholder="${field.auto ? 'auto' : '0'}"></label>`
  return `<label class="cs-row">${label}<input type="text" data-field="${field.key}" value="${esc(show(value))}" spellcheck="false" autocomplete="off" data-nodraft></label>`
}

function shellHtml({ doc, board }) {
  const { shell } = doc
  const visible = SHELL_FIELDS.filter(field => !field.when || field.when(shell, Boolean(board)))
  const color = (side, label) => `<label class="cs-color" title="${label} color"><input type="color" data-color="${side}" value="${shell.colors[side]}"><span>${label}</span></label>`
  return `
    <div class="cs-looks" role="group" aria-label="Look">${Object.entries(LOOKS).map(([key, { label }]) => `<button type="button" class="chip" data-look="${key}">${label}</button>`).join('')}</div>
    <div class="cs-colors">${color('base', 'Base')}${color('lid', 'Lid')}</div>
    ${GROUPS.map((group, index) => `<details class="cs-group" data-group="${group}" ${index < 2 ? 'open' : ''}><summary>${group}${icon('chevronDown')}</summary>${visible.filter(field => field.group === group).map(field => control(field, shell[field.key], field.names || VEC)).join('')}</details>`).join('')}
    <details class="cs-group" data-group="Print"><summary>Print${icon('chevronDown')}</summary>
      ${control({ key: 'bed', label: 'Bed', type: 'list', step: 10 }, doc.print.bed, VEC)}
      ${control({ key: 'material', label: 'Plastic', type: 'choice', options: Object.keys(DENSITY) }, doc.print.material)}
    </details>`
}

function itemHtml(item, { doc, board }) {
  const shape = SHAPES[item.type]
  const flat = Boolean(item.on || item.ref)
  const refs = (board?.parts || []).map(part => part.ref).filter(Boolean)
  const face = item.on || board?.parts.find(part => part.ref === item.ref)?.face
  const homes = [...Object.entries(SIDES), ...doc.parts.map(part => [part.id, part.name])]
  const common = COMMON_FIELDS.filter(field => !field.when || field.when(item))
  return `
    <div class="cs-head">${icon(shape.icon)}<input class="cs-name" data-field="name" value="${esc(item.name || '')}" placeholder="${esc(labelOf(item))}" aria-label="Name" spellcheck="false" autocomplete="off" data-nodraft>
      ${shape.loose ? `<label class="cs-color" title="Cap color"><input type="color" data-color="item" value="${item.color || shape.loose}" aria-label="Cap color"></label>` : ''}
      <button type="button" class="btn sm icon" data-do="duplicate" title="Duplicate (⌘D)" aria-label="Duplicate">${icon('copy')}</button>
      <button type="button" class="btn sm icon" data-do="remove" title="Delete (Del)" aria-label="Delete">${icon('trash')}</button></div>
    ${shape.only ? '' : control({ key: 'op', label: 'Mode', type: 'choice', options: ['cut', 'add'] }, item.op)}
    ${control({ ...AT, label: item.ref ? 'Offset' : 'Position' }, item.at, flat ? FACE_AXES[face] || ['X', 'Y'] : VEC)}
    ${shape.fields.map(field => control(field, item[field.key], field.names || VEC)).join('')}
    ${common.map(field => control(field, item[field.key])).join('')}
    ${flat ? '' : control({ key: 'rot', label: 'Rotate °', type: 'list', step: 15 }, item.rot || [0, 0, 0], VEC)}
    <details class="cs-group" data-group="Place"><summary>Place${icon('chevronDown')}</summary>
      <label class="cs-row"><span class="cs-label">Part</span><select data-field="part">${`<option value="">auto: ${esc(SIDES[homeOf({ ...item, part: undefined })])}</option>`}${homes.map(([id, name]) => `<option value="${esc(id)}" ${item.part === id ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select></label>
      ${doc.shell ? `<label class="cs-row"><span class="cs-label">Face</span><select data-field="on">${shape.control && !item.ref ? '' : `<option value="">${shape.control ? 'auto' : 'free'}</option>`}${FACES.map(name => `<option ${item.on === name ? 'selected' : ''}>${name}</option>`).join('')}</select></label>` : ''}
      ${refs.length && doc.shell ? `<label class="cs-row"><span class="cs-label">Follows</span><select data-field="ref"><option value="">nothing</option>${refs.map(ref => `<option ${item.ref === ref ? 'selected' : ''}>${esc(ref)}</option>`).join('')}</select></label>` : ''}
      ${control({ key: 'mirror', label: 'Mirror', type: 'choice', options: ['off', 'x', 'y', 'xy'] }, item.mirror || 'off')}
      ${control({ key: 'repeat', label: 'Repeat', type: 'list', step: 1 }, item.repeat || [1, 1, 0, 0], ['↔', '↕', '↔ mm', '↕ mm'])}
      ${item.on && !shape.control ? control({ key: 'inside', label: 'Inner side', type: 'choice', options: ['off', 'on'] }, item.inside ? 'on' : 'off') : ''}
    </details>`
}

const partHtml = part => `
  <div class="cs-head">${icon('puzzle')}<input class="cs-name" data-field="name" value="${esc(part.name)}" aria-label="Name" spellcheck="false" autocomplete="off" data-nodraft>
    <label class="cs-color"><input type="color" data-color="part" value="${part.color}" aria-label="Color"></label>
    <button type="button" class="btn sm icon" data-do="remove" title="Delete part" aria-label="Delete part">${icon('trash')}</button></div>
  ${control(AT, part.at, VEC)}
  ${control({ key: 'rot', label: 'Rotate °', type: 'list', step: 15 }, part.rot || [0, 0, 0], VEC)}`

const boardHtml = (ref, { board, doc }) => {
  const part = board.parts.find(entry => entry.ref === ref)
  if (!part) return ''
  const size = part.max.map((value, k) => (value - part.min[k]).toFixed(1)).join(' × ')
  return `<div class="cs-head">${icon('cpu')}<b>${esc(ref)}</b><span class="small muted ellipsis">${esc(part.value)}</span></div>
    <div class="cs-row"><span class="cs-label">Size</span><span class="mono small">${size}</span></div>
    <button type="button" class="btn" data-do="openPart">${icon('scissors')}Make opening</button>
    ${FITS[part.kind] && doc.shell ? `<button type="button" class="btn" data-do="fitControl">${icon(SHAPES[FITS[part.kind]].icon)}${SHAPES[FITS[part.kind]].label}</button>` : ''}`
}

function listHtml({ doc, selected, issues }) {
  const flags = new Map((issues || []).filter(issue => issue.id).map(issue => [issue.id, issue.level]))
  const isOn = (kind, id) => selected?.kind === kind && selected.id === id
  const itemRow = item => `<div class="cs-item ${isOn('item', item.id) ? 'on' : ''} ${item.off ? 'off' : ''}" data-item="${esc(item.id)}">
    <button type="button" class="cs-pick" data-pick-item="${esc(item.id)}">${icon(SHAPES[item.type].icon)}<span class="ellipsis">${esc(labelOf(item))}</span>${flags.has(item.id) ? `<i class="cs-flag ${flags.get(item.id)}"></i>` : ''}<small>${item.op === 'add' ? '+' : '−'}</small></button>
    <button type="button" class="cs-eye" data-eye="${esc(item.id)}" title="${item.off ? 'Turn on' : 'Turn off'}" aria-label="${item.off ? 'Turn on' : 'Turn off'}" aria-pressed="${!item.off}">${icon('eye')}</button></div>`
  const inCase = doc.items.filter(item => SIDES[homeOf(item)])
  return `<div class="cs-sec-title">Parts</div>${doc.shell ? `<button type="button" class="cs-part ${selected ? '' : 'on'}" data-pick-shell>${icon('box3d')}<b>Case</b><small>${inCase.length || ''}</small></button>${inCase.map(itemRow).join('')}` : ''}
    ${doc.parts.map(part => `<button type="button" class="cs-part ${isOn('part', part.id) ? 'on' : ''}" data-pick-part="${esc(part.id)}"><i class="cs-dot" style="background:${part.color}"></i><b class="ellipsis">${esc(part.name)}</b></button>${doc.items.filter(item => item.part === part.id).map(itemRow).join('')}`).join('')}
    <button type="button" class="btn sm cs-new" data-do="newPart">${icon('plus')}Part</button>`
}

function issuesHtml(issues, open) {
  const list = issues || []
  if (!list.length) return ''
  const errors = list.filter(item => item.level === 'error').length
  const warns = list.filter(item => item.level === 'warn').length
  const infos = list.length - errors - warns
  const badges = [
    errors && `<span class="cs-ibadge bad">${errors}</span>`,
    warns && `<span class="cs-ibadge warn">${warns}</span>`,
    infos && `<span class="cs-ibadge info">${infos}</span>`
  ].filter(Boolean).join('')
  const rows = list.map(({ level, id, ref, text }) => {
    const [glyph, tone] = LEVELS[level]
    return `<button type="button" class="cs-issue ${tone}" ${id ? `data-pick-item="${esc(id)}"` : ref ? `data-pick-ref="${esc(ref)}"` : 'data-idle'}>${icon(glyph)}<span>${esc(text)}</span></button>`
  }).join('')
  return `<details class="cs-issues-box" ${open ? 'open' : ''}><summary><span>Checks</span><span class="cs-ibadges">${badges}</span>${icon('chevronDown')}</summary><div class="cs-issues-list">${rows}</div></details>`
}

export function createPanel(host, view) {
  host.innerHTML = '<div class="cs-issues" data-issues></div><div class="cs-props" data-props></div><div class="cs-items" data-items></div>'
  const [issuesEl, propsEl, itemsEl] = ['issues', 'props', 'items'].map(name => $(`[data-${name}]`, host))
  const closed = new Set(['Walls', 'Join', 'Print', 'Place'])
  let issuesOpen = true
  let shown = ''
  let stale = false

  const target = () => {
    const { selected, doc } = view
    if (!selected) return doc.shell ? { key: 'shell', data: doc.shell, html: () => shellHtml(view) } : null
    if (selected.kind === 'item') {
      const item = doc.items.find(entry => entry.id === selected.id)
      return item && { key: `item:${item.id}`, data: item, html: () => itemHtml(item, view) }
    }
    if (selected.kind === 'part') {
      const part = doc.parts.find(entry => entry.id === selected.id)
      return part && { key: `part:${part.id}`, data: part, html: () => partHtml(part) }
    }
    return view.board && { key: `board:${selected.id}`, data: {}, html: () => boardHtml(selected.id, view) }
  }

  const render = () => {
    if (!view.doc) return
    issuesEl.innerHTML = issuesHtml(view.issues, issuesOpen)
    const box = $('.cs-issues-box', issuesEl)
    if (box) box.addEventListener('toggle', () => (issuesOpen = box.open))
    itemsEl.innerHTML = listHtml(view)
    const now = target()
    const isTyping = propsEl.contains(document.activeElement) && document.activeElement.matches('input[type="number"], input[type="text"], .cs-name, input[type="color"]') && shown === now?.key
    if (isTyping) {
      stale = true
      return
    }
    stale = false
    shown = now?.key || ''
    propsEl.innerHTML = now ? now.html() : `<button type="button" class="btn primary" data-do="addShell">${icon('box3d')}Add a case</button>`
    for (const group of $$('.cs-group', propsEl)) {
      group.open = !closed.has(group.dataset.group)
      group.addEventListener('toggle', () => group.open ? closed.delete(group.dataset.group) : closed.add(group.dataset.group))
    }
  }

  const fieldOf = key => {
    const { selected, doc } = view
    if (!selected) return SHELL_FIELDS.find(field => field.key === key)
    if (selected.kind !== 'item') return null
    const item = doc.items.find(entry => entry.id === selected.id)
    return [...SHAPES[item.type].fields, ...COMMON_FIELDS].find(field => field.key === key)
  }

  const readInput = input => {
    const { field: key, index, count, value } = input.dataset
    if (value !== undefined) return ['mirror', 'inside'].includes(key) ? ({ off: null, on: true }[value] ?? value) : value
    if (index === undefined) return input.type === 'number' ? (input.value === '' ? null : Number(input.value)) : input.value
    const cells = $$(`[data-field="${key}"]`, input.closest('.cs-list')).slice(0, Number(count))
    if (cells.every(cell => cell.value === '')) return null
    return cells.map(cell => Number(cell.value))
  }

  const commit = input => {
    const { field: key } = input.dataset
    try {
      let value = readInput(input)
      const field = fieldOf(key)
      if (field && !(value === null && !field.auto)) value = readField(field, value)
      view.setField(key, value)
      input.classList.remove('bad')
      input.removeAttribute('title')
    } catch (error) {
      input.classList.add('bad')
      input.title = error.message
    }
  }

  propsEl.addEventListener('input', event => {
    const { target: input } = event
    if (input.dataset.color) return view.setColor(input.dataset.color, input.value)
    if (input.matches('input[data-field]')) commit(input)
  })
  propsEl.addEventListener('pointerdown', event => {
    const name = event.target.closest('.cs-num > span, label.cs-row > .cs-label')
    const input = name?.parentElement.querySelector('input[type="number"]')
    if (!input || event.button !== 0) return
    event.preventDefault()
    const step = Number(input.step) || 1
    const from = Number(input.value) || 0
    let last = input.value
    input.focus({ preventScroll: true })
    name.setPointerCapture(event.pointerId)
    const move = next => {
      const steps = Math.round((next.clientX - event.clientX) / SCRUB_PX)
      const [low, high] = [input.min, input.max].map((limit, k) => limit === '' ? [-Infinity, Infinity][k] : Number(limit))
      const value = String(Math.round(Math.max(low, Math.min(high, from + steps * step * (next.shiftKey ? 0.1 : 1))) * 1000) / 1000)
      if (value === last || (!steps && last === '')) return
      last = value
      input.value = value
      commit(input)
    }
    const stop = () => {
      name.removeEventListener('pointermove', move)
      input.blur()
    }
    name.addEventListener('pointermove', move)
    name.addEventListener('lostpointercapture', stop, { once: true })
  })
  propsEl.addEventListener('change', event => event.target.matches('select[data-field]') && commit(event.target))
  propsEl.addEventListener('focusout', () => setTimeout(() => stale && render()))
  propsEl.addEventListener('keydown', event => {
    if (event.key === 'Enter' && event.target.matches('input')) event.target.blur()
  })
  host.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button) return
    const { field, look, do: action, pickItem, pickPart, pickRef, eye } = button.dataset
    if (field) commit(button)
    else if (look) view.setLook(look)
    else if (action) view.run(action)
    else if (pickItem) view.select({ kind: 'item', id: pickItem })
    else if (pickPart) view.select({ kind: 'part', id: pickPart })
    else if (pickRef) view.select({ kind: 'board', id: pickRef })
    else if (eye) view.toggleItem(eye)
    else if ('pickShell' in button.dataset) view.select(null)
  })
  return { render }
}
