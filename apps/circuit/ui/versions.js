import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, run, modal, closeLayer, confirmBox } from '../../shell/ui/core.js'

const BUMPS = [['Patch', 2], ['Minor', 1], ['Major', 0]]
const DIFF_TYPES = [['added', 'plus', 'Added'], ['removed', 'x', 'Removed'], ['changed', 'pencil', 'Changed']]
const DIFF_ICONS = { part: 'partAdd', track: 'pcbTrack', via: 'pcbVia', text: 'textNote', outline: 'pcbOutline', pour: 'pcbPour', net: 'nets', wire: 'wire', label: 'netLabel', sheet: 'file' }

const base = '/api/circuit/versions'
export const loadVersions = project => api(`${base}?project=${encodeURIComponent(project)}`)
export const loadVersionDesign = (project, version, file) => api(`${base}/design?project=${encodeURIComponent(project)}&version=${encodeURIComponent(version)}&file=${encodeURIComponent(file)}`)
export const switchVersion = (project, name) => api(`${base}/use`, { method: 'POST', body: { project, name } })

export function nextVersion(current, names, place) {
  const numbers = current.slice(1).split('.').map(Number).map((value, index) => index > place ? 0 : value)
  const label = () => `V${numbers.join('.')}`
  do numbers[place]++
  while (names.includes(label()))
  return label()
}

export const defaultBase = ({ current, list }) => {
  const others = list.filter(item => item.name !== current)
  const from = list.find(item => item.name === current)?.from
  return (others.find(item => item.name === from) || others.at(-1))?.name || ''
}

export const versionButton = name => name && `<button type="button" class="btn mono cv-version" data-act="designVersion" title="Versions" aria-haspopup="menu"><span>${esc(name)}</span>${icon('chevronDown')}</button>`

export function askDuplicate({ project, versions, beforeSave, onDone }) {
  const names = versions.list.map(item => item.name)
  const options = BUMPS.map(([label, place]) => [label, nextVersion(versions.current, names, place)])
  let name = options[1][1]
  const m = modal(`Duplicate ${versions.current}`, `
    <div class="chips cv-bumps" style="margin-bottom:12px">${options.map(([label, value]) => `<button type="button" class="chip ${value === name ? 'on' : ''}" data-bump="${value}" aria-pressed="${value === name}">${label}<b class="mono">${value}</b></button>`).join('')}</div>
    <div class="field"><label for="cvvnote">Note</label><input class="input" id="cvvnote" maxlength="80" autocomplete="off" data-nodraft></div>`, `<button class="btn primary" id="ok">${icon('copy')}Duplicate</button>`)
  $$('[data-bump]', m).forEach(chip => chip.addEventListener('click', () => {
    name = chip.dataset.bump
    $$('[data-bump]', m).forEach(other => {
      other.classList.toggle('on', other === chip)
      other.setAttribute('aria-pressed', String(other === chip))
    })
  }))
  const create = async () => {
    const button = $('#ok', m)
    if (button.disabled) return
    button.disabled = true
    const note = $('#cvvnote', m).value.trim()
    await beforeSave()
    const saved = await run(api(base, { method: 'POST', body: { project, name, note } }), `Now on ${name}`).catch(() => null)
    button.disabled = false
    if (!saved) return
    closeLayer()
    onDone(saved)
  }
  $('#ok', m).addEventListener('click', create)
  $('#cvvnote', m).addEventListener('keydown', event => event.key === 'Enter' && create())
  $('#cvvnote', m).focus()
}

export function askRename({ project, versions, onDone }) {
  const noteOf = name => versions.list.find(item => item.name === name)?.note || ''
  const m = modal('Rename a version', `
    <div class="field"><label for="cvrfrom">Version</label><select class="input mono" id="cvrfrom">${versions.list.map(({ name }) => `<option ${name === versions.current ? 'selected' : ''}>${esc(name)}</option>`).reverse().join('')}</select></div>
    <div class="field"><label for="cvrto">Name</label><input class="input mono" id="cvrto" value="${esc(versions.current)}" autocomplete="off" data-nodraft></div>
    <div class="field"><label for="cvrnote">Note</label><input class="input" id="cvrnote" maxlength="80" value="${esc(noteOf(versions.current))}" autocomplete="off" data-nodraft></div>`, `<button class="btn primary" id="ok">${icon('check')}Save</button>`)
  const [from, to, note] = ['#cvrfrom', '#cvrto', '#cvrnote'].map(id => $(id, m))
  from.addEventListener('change', () => {
    to.value = from.value
    note.value = noteOf(from.value)
  })
  const save = async () => {
    const [name, next] = [from.value, to.value.trim()]
    const saved = await run(api(`${base}/rename`, { method: 'POST', body: { project, name, to: next, note: note.value } }), `${next} saved`).catch(() => null)
    if (!saved) return
    closeLayer()
    onDone(saved, name, next)
  }
  $('#ok', m).addEventListener('click', save)
  for (const input of [to, note]) input.addEventListener('keydown', event => event.key === 'Enter' && save())
  to.select()
}

export function askDelete({ project, versions, onDone }) {
  const rows = versions.list.filter(item => item.name !== versions.current).reverse()
  const m = modal('Delete a version', `<div class="cv-versions">${rows.map(({ name, note }) => `<button type="button" class="btn cv-version-row" data-remove="${esc(name)}" title="Delete ${esc(name)}"><b class="mono">${esc(name)}</b><span class="small muted ellipsis">${esc(note || '')}</span>${icon('trash')}</button>`).join('')}</div>`, '')
  $$('[data-remove]', m).forEach(row => row.addEventListener('click', async () => {
    const name = row.dataset.remove
    if (!await confirmBox(`Delete ${name}?`, 'Its files move to the trash.')) return
    const saved = await run(api(`${base}/delete`, { method: 'POST', body: { project, name } }), `${name} deleted`).catch(() => null)
    if (saved) onDone(saved, name)
  }))
}

export function diffHead({ versions, baseName, current, rows, hidden, open }) {
  const options = versions.filter(item => item.name !== current).map(item => `<option ${item.name === baseName ? 'selected' : ''}>${esc(item.name)}</option>`).reverse().join('')
  const chips = DIFF_TYPES.map(([type, ic, label]) => {
    const on = !hidden.has(type)
    return `<button type="button" class="chip cv-dt ${type} ${on ? '' : 'off'}" data-difftype="${type}" aria-pressed="${on}" title="${label}" aria-label="${label}">${icon(ic)}${rows.filter(row => row.type === type).length}</button>`
  }).join('')
  return `${icon('compare')}<select class="input mono" data-diffbase aria-label="Compare with">${options}</select><span class="mono small muted">→ ${esc(current)}</span><span class="chip ok">Live</span>${chips}<span class="cv-grow"></span><button type="button" class="btn sm icon ${open ? 'primary' : ''}" data-difflist title="Change list" aria-label="Change list" aria-expanded="${open}">${icon('rows')}</button><button type="button" class="btn sm icon" data-diffclose title="Close compare" aria-label="Close compare">${icon('x')}</button>`
}

export const diffList = (rows, hidden, focus) => rows.map((row, index) => hidden.has(row.type) ? '' : `<button type="button" class="cv-diff-row ${row === focus ? 'on' : ''}" data-diffrow="${index}"><span class="cv-dt ${row.type}">${icon(DIFF_ICONS[row.what])}</span><b class="mono">${esc(row.label)}</b><span class="small muted ellipsis">${esc(row.detail)}</span></button>`).join('') || `<div class="cv-diff-none">${icon('check')}${rows.length ? 'All hidden' : 'No changes'}</div>`
