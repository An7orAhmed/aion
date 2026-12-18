import { icon } from './icons.js'
import { $, $$, esc, api, run, toast, loading, empty, debounce, modal, closeLayer } from './core.js'
import { pages, top, state, on } from './shared.js'
import { browseFolder } from './clone.js'
import { openNewRun, openRunDrawer } from './runs.js'
import { allRuns } from './live.js'
import { GRID, LAYERS, round, snap, transform, addPart, pinsOf, defOf, newId, removeItems, boardState } from './circuit/core.js'

const POLL_MS = 1500
const HISTORY = 100
const TOOLS = {
  sch: [['select', 'target', 'Select (V)'], ['part', 'plus', 'Add part (A)'], ['wire', 'branch', 'Wire (W)'], ['label', 'bookmark', 'Net label (L)']],
  pcb: [['select', 'target', 'Select (V)'], ['part', 'plus', 'Add footprint (A)'], ['track', 'branch', 'Track (T)'], ['via', 'coins', 'Via (X)']]
}
const KEYS = { v: 'select', a: 'part', w: 'wire', l: 'label', t: 'track', x: 'via' }

let views = []
let active = null
let shared = []
let poll = null

const query = (project, file, extra = '') => `/api/circuit/design?project=${encodeURIComponent(project)}&file=${encodeURIComponent(file)}${extra}`
const pathData = points => points.map(([x, y], index) => `${index ? 'L' : 'M'}${x} ${y}`).join(' ')

function arcData([start, middle, end]) {
  const [ax, ay] = start
  const [bx, by] = middle
  const [cx, cy] = end
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
  if (Math.abs(d) < 1e-6) return pathData([start, middle, end])
  const sq = (x, y) => x * x + y * y
  const ux = (sq(ax, ay) * (by - cy) + sq(bx, by) * (cy - ay) + sq(cx, cy) * (ay - by)) / d
  const uy = (sq(ax, ay) * (cx - bx) + sq(bx, by) * (ax - cx) + sq(cx, cy) * (bx - ax)) / d
  const radius = Math.hypot(ax - ux, ay - uy)
  const sweep = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax) > 0 ? 1 : 0
  const large = ((ax - ux) * (cy - uy) - (ay - uy) * (cx - ux) > 0 ? 0 : 1) === sweep ? 1 : 0
  return `M${ax} ${ay} A${radius} ${radius} 0 ${large} ${sweep} ${cx} ${cy}`
}

function shapeSvg(part, shape) {
  const move = point => transform(part, ...point)
  if (shape.t === 'line') return `<path d="${pathData(shape.pts.map(move))}"/>`
  if (shape.t === 'arc') return `<path d="${arcData(shape.pts.map(move))}"/>`
  if (shape.t === 'circle') {
    const [x, y] = move([shape.x, shape.y])
    return `<circle cx="${x}" cy="${y}" r="${shape.r}"/>`
  }
  const corners = [[shape.x, shape.y], [shape.x + shape.w, shape.y], [shape.x + shape.w, shape.y + shape.h], [shape.x, shape.y + shape.h]].map(move)
  return `<path d="${pathData(corners)}Z"/>`
}

const textSvg = (x, y, text, size, cls = 'cv-text') => `<text class="${cls}" x="${x}" y="${y}" font-size="${size}">${esc(text)}</text>`

function padSvg(part, pad) {
  const turned = (part.rot || 0) % 180 === 90
  const w = turned ? pad.h : pad.w
  const h = turned ? pad.w : pad.h
  const cls = `cv-pad ${pad.drill ? 'thru' : part.side === 'B' ? 'back' : ''}`
  const radius = pad.shape === 'rect' ? 0 : Math.min(w, h) / 2
  return `<rect class="${cls}" x="${pad.x - w / 2}" y="${pad.y - h / 2}" width="${w}" height="${h}" rx="${radius}"/>${pad.drill ? `<circle class="cv-drill" cx="${pad.x}" cy="${pad.y}" r="${pad.drill / 2}"/>` : ''}${textSvg(pad.x, pad.y + 0.2, pad.num, 0.55, 'cv-num')}`
}

function createView(host, project, file) {
  const kind = file.endsWith('.ahsch') ? 'sch' : 'pcb'
  const view = { kind, file, design: null, stamp: '', tool: 'select', selected: new Set(), layer: 'F.Cu', draft: null, pending: null, cursor: [0, 0], box: null, undo: [], redo: [], issues: [], dirty: false, saving: false }

  host.innerHTML = `<div class="cv-pane">
    <div class="cv-bar">
      <span class="chip on">${kind === 'sch' ? 'SCH' : 'PCB'}</span>
      ${TOOLS[kind].map(([id, ic, title]) => `<button class="btn sm icon" data-tool="${id}" title="${title}">${icon(ic)}</button>`).join('')}
      ${kind === 'pcb' ? '<button class="btn sm" data-do="layer" title="Layer (F)"></button><button class="btn sm icon" data-do="outline" title="Board size">' + icon('square') + '</button>' : ''}
      <span class="cv-sep"></span>
      <button class="btn sm icon" data-do="rotate" title="Rotate (R)">${icon('refresh')}</button>
      <button class="btn sm icon" data-do="mark" title="Highlight (H)">${icon('flame')}</button>
      <button class="btn sm icon" data-do="delete" title="Delete">${icon('trash')}</button>
      <button class="btn sm icon" data-do="undo" title="Undo">${icon('restore')}</button>
      <button class="btn sm icon" data-do="fit" title="Fit (0)">${icon('expand')}</button>
      <span style="flex:1"></span>
      ${kind === 'sch' ? `<button class="btn sm" data-do="sync" title="Update PCB">${icon('swap')}PCB</button>` : ''}
      <button class="btn sm icon" data-do="export" title="Export">${icon('upload')}</button>
    </div>
    <svg class="cv-svg ${kind}" tabindex="0"></svg>
    <div class="cv-foot"><div class="chips" data-status></div></div>
  </div>`
  const svg = $('svg.cv-svg', host)

  const at = event => {
    const matrix = svg.getScreenCTM().inverse()
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix)
    return [point.x, point.y]
  }
  const snapped = point => point.map(value => snap(value, GRID[kind]))

  const fit = () => {
    const d = view.design
    const points = [...d.parts.flatMap(part => [[part.x - 8, part.y - 8], [part.x + 8, part.y + 8]]), ...(d.labels || []).map(label => [label.x, label.y]), ...(d.wires || []).flatMap(wire => wire.points), ...(d.outline ? [[d.outline.x - 4, d.outline.y - 4], [d.outline.x + d.outline.w + 4, d.outline.y + d.outline.h + 4]] : [])]
    const xs = points.length ? points.map(point => point[0]) : [0, 100]
    const ys = points.length ? points.map(point => point[1]) : [0, 70]
    view.box = [Math.min(...xs), Math.min(...ys), Math.max(Math.max(...xs) - Math.min(...xs), 40), Math.max(Math.max(...ys) - Math.min(...ys), 30)]
    applyBox()
  }
  const applyBox = () => svg.setAttribute('viewBox', view.box.join(' '))

  const marked = item => view.design.highlights.some(mark => mark.targets.includes(item.id) || mark.targets.includes(item.ref))
  const classes = (item, base) => `${base} ${view.selected.has(item.id) || (item.ref && shared.includes(item.ref)) ? 'sel' : ''} ${marked(item) ? 'mark' : ''}`

  function render() {
    const d = view.design
    if (!d) return
    const out = []
    if (kind === 'pcb') out.push(`<rect class="cv-outline" x="${d.outline.x}" y="${d.outline.y}" width="${d.outline.w}" height="${d.outline.h}"/>`)
    const track = item => `<path data-id="${item.id}" class="${classes(item, `cv-track ${item.layer === 'B.Cu' ? 'back' : ''}`)}" stroke-width="${item.width}" d="${pathData(item.points)}"/>`
    for (const item of [...(d.tracks || [])].sort((a, b) => (a.layer === view.layer) - (b.layer === view.layer))) out.push(track(item))
    for (const wire of d.wires || []) out.push(`<path data-id="${wire.id}" class="${classes(wire, 'cv-wire')}" d="${pathData(wire.points)}"/>`)
    for (const part of d.parts) {
      const def = defOf(d, part)
      const body = [...(def?.draw || []).map(shape => shapeSvg(part, shape))]
      const pins = pinsOf(d, part)
      body.push(...pins.map(pin => kind === 'sch' ? `<circle class="cv-pin" cx="${pin.x}" cy="${pin.y}" r="0.35"/>` : padSvg(part, pin)))
      const xs = [part.x - 1.5, part.x + 1.5, ...pins.map(pin => pin.x)]
      const ys = [part.y - 1.5, part.y + 1.5, ...pins.map(pin => pin.y)]
      const hit = `<rect class="cv-hit" x="${Math.min(...xs)}" y="${Math.min(...ys)}" width="${Math.max(...xs) - Math.min(...xs)}" height="${Math.max(...ys) - Math.min(...ys)}"/>`
      const size = kind === 'sch' ? 1.6 : 1
      out.push(`<g data-id="${part.id}" class="${classes(part, 'cv-part')}">${hit}${body.join('')}${textSvg(part.x, Math.min(...ys) - size, part.ref, size)}${kind === 'sch' ? textSvg(part.x, Math.max(...ys) + size * 1.8, part.value, size, 'cv-value') : ''}${def ? '' : textSvg(part.x, part.y, '?', 3)}</g>`)
    }
    for (const label of d.labels || []) out.push(`<g data-id="${label.id}" class="${classes(label, 'cv-label')}"><circle cx="${label.x}" cy="${label.y}" r="0.5"/>${textSvg(label.x, label.y - 0.7, label.name, 1.4, 'cv-net')}</g>`)
    for (const via of d.vias || []) out.push(`<g data-id="${via.id}" class="${classes(via, 'cv-via')}"><circle cx="${via.x}" cy="${via.y}" r="${via.size / 2}"/><circle class="cv-drill" cx="${via.x}" cy="${via.y}" r="${via.drill / 2}"/></g>`)
    if (kind === 'pcb') for (const line of boardState(d).ratsnest) out.push(`<path class="cv-rats" d="${pathData([[line.from.x, line.from.y], [line.to.x, line.to.y]])}"/>`)
    if (view.draft) out.push(`<path class="cv-draft" d="${pathData([...view.draft, view.cursor])}"/>`)
    if (view.pending) {
      const ghost = { x: view.cursor[0], y: view.cursor[1], rot: view.pending.rot }
      const { def } = view.pending
      out.push(`<g class="cv-part ghost">${def.draw.map(shape => shapeSvg(ghost, shape)).join('')}${(def.pads || def.pins).map(pin => {
        const [x, y] = transform(ghost, pin.x, pin.y)
        return `<circle class="cv-pin" cx="${x}" cy="${y}" r="0.4"/>`
      }).join('')}</g>`)
    }
    svg.innerHTML = out.join('')
    $$('[data-tool]', host).forEach(button => button.classList.toggle('primary', button.dataset.tool === view.tool))
    const layerButton = $('[data-do="layer"]', host)
    if (layerButton) layerButton.textContent = view.layer
    status()
  }

  function status() {
    const errors = view.issues.filter(issue => issue.level === 'error').length
    const picked = [...view.selected].map(id => view.design.parts.find(part => part.id === id)).filter(Boolean)
    const chips = [
      `<span class="chip ${errors ? 'bad' : view.issues.length ? 'warn' : 'ok'}" data-do="issues" style="cursor:pointer">${icon(view.issues.length ? 'alert' : 'check')}${view.issues.length}</span>`,
      ...view.design.highlights.map(mark => `<span class="chip on" data-unmark="${mark.id}" style="cursor:pointer" title="Remove">${icon('flame')}${esc(mark.targets.join(' '))}${mark.note ? ` · ${esc(mark.note)}` : ''}${icon('x')}</span>`),
      ...(picked.length === 1 ? [`<span class="chip" data-do="edit" style="cursor:pointer">${icon('pencil')}${esc(picked[0].ref)} · ${esc(picked[0].value || picked[0].footprint)}</span>`] : [])
    ]
    $('[data-status]', host).innerHTML = chips.join('')
  }

  const save = debounce(async () => {
    if (view.saving) return save()
    view.saving = true
    const sent = JSON.stringify(view.design)
    try {
      const saved = await api('/api/circuit/design', { method: 'PUT', body: { project, file, design: JSON.parse(sent), stamp: view.stamp } })
      view.stamp = saved.stamp
      view.issues = saved.issues
      view.dirty = JSON.stringify(view.design) !== sent
      if (view.dirty) save()
    } catch (error) {
      view.dirty = false
      view.stamp = ''
      toast(error.message === 'Changed on disk' ? 'Agent changed the file, reloaded' : error.message, 'bad')
      await load()
    }
    view.saving = false
    render()
  }, 500)

  const change = mutate => {
    view.undo.push(JSON.stringify(view.design))
    if (view.undo.length > HISTORY) view.undo.shift()
    view.redo = []
    mutate(view.design)
    view.dirty = true
    render()
    save()
  }

  const step = (from, to) => {
    if (!from.length) return
    to.push(JSON.stringify(view.design))
    view.design = JSON.parse(from.pop())
    view.dirty = true
    render()
    save()
  }

  async function load() {
    if (view.dirty || (view.design && drag)) return
    const data = await api(query(project, file, view.stamp ? `&stamp=${view.stamp}` : '')).catch(error => ({ error: error.message }))
    if (data.error) return ($('[data-status]', host).innerHTML = `<span class="chip bad">${esc(data.error)}</span>`)
    if (!data.design || view.dirty || drag) return
    const first = !view.design
    view.design = data.design
    view.stamp = data.stamp
    view.issues = data.issues
    if (first) fit()
    render()
  }

  const select = ids => {
    view.selected = new Set(ids)
    shared = view.design.parts.filter(part => view.selected.has(part.id)).map(part => part.ref)
    for (const other of views) if (other !== view) {
      other.selected.clear()
      other.render()
    }
    render()
  }

  const finishDraft = () => {
    const points = view.draft
    view.draft = null
    if (!points || points.length < 2) return render()
    change(design => {
      if (kind === 'sch') design.wires.push({ id: newId(design, 'w'), points })
      else design.tracks.push({ id: newId(design, 't'), net: '', layer: view.layer, width: 0.25, points })
    })
  }

  const draw = point => {
    const last = view.draft?.at(-1)
    if (last && last[0] === point[0] && last[1] === point[1]) return finishDraft()
    const onPin = view.design.parts.some(part => pinsOf(view.design, part).some(pin => Math.hypot(pin.x - point[0], pin.y - point[1]) < 0.3))
    view.draft = [...(view.draft || []), point]
    if (onPin && view.draft.length > 1) return finishDraft()
    render()
  }

  const near = point => {
    for (const part of view.design.parts) for (const pin of pinsOf(view.design, part)) if (Math.hypot(pin.x - point[0], pin.y - point[1]) < (kind === 'sch' ? 0.8 : 0.6)) return [pin.x, pin.y]
    return snapped(point)
  }

  async function pickPart() {
    const m = modal(kind === 'sch' ? 'Add part' : 'Add footprint', `<div class="field"><input class="input mono" id="cvq" placeholder="resistor, ESP32, SOIC8…" autocomplete="off" data-nodraft></div><div class="list" id="cvlist" style="max-height:320px;overflow:auto"></div>`, `<input type="file" id="cvfile" multiple hidden accept=".kicad_sym,.kicad_mod,.lbr,.json"><button class="btn" id="cvimp" title="KiCad, Eagle, Fusion, JSON">${icon('in')}Import</button><button class="btn" id="cvlib">${icon('download')}KiCad libraries</button>`)
    const type = kind === 'sch' ? 'symbol' : 'footprint'
    const search = async () => {
      const list = await api(`/api/circuit/parts?kind=${type}&q=${encodeURIComponent($('#cvq', m).value)}`).catch(() => [])
      $('#cvlist', m).innerHTML = list.map(item => `<div class="item" data-part="${esc(item.id)}"><span class="mono small ellipsis" style="flex:1">${esc(item.id)}</span><span class="small muted ellipsis">${esc(item.desc)}</span></div>`).join('') || empty('search', 'No parts')
    }
    $('#cvq', m).addEventListener('input', debounce(search, 250))
    $('#cvlist', m).addEventListener('click', async event => {
      const item = event.target.closest('[data-part]')
      if (!item) return
      const def = await run(api(`/api/circuit/part?kind=${type}&id=${encodeURIComponent(item.dataset.part)}`)).catch(() => null)
      if (!def) return
      closeLayer()
      view.pending = { id: item.dataset.part, def, rot: 0 }
      view.tool = 'part'
      render()
      svg.focus()
    })
    $('#cvimp', m).addEventListener('click', () => $('#cvfile', m).click())
    $('#cvfile', m).addEventListener('change', async event => {
      let count = 0
      for (const file of event.target.files) {
        const done = await run(api('/api/circuit/import', { method: 'POST', body: { name: file.name, text: await file.text() } })).catch(() => null)
        count += done?.parts.length || 0
      }
      if (count) toast(`${count} imported`)
      $('#cvq', m).value = ''
      search()
    })
    $('#cvlib', m).addEventListener('click', async () => {
      const job = await run(api('/api/circuit/libraries', { method: 'POST' }), 'Downloading').catch(() => null)
      while (job && m.isConnected) {
        const current = await api(`/api/jobs/${job.id}`).catch(() => null)
        if (!current) break
        $('#cvlist', m).innerHTML = `<pre class="joblog">${esc(current.log || '…')}</pre>`
        if (current.status !== 'running') return current.status === 'done' && search()
        await new Promise(resolve => setTimeout(resolve, 1500))
      }
    })
    search()
    $('#cvq', m).focus()
  }

  function editPart() {
    const part = view.design.parts.find(item => view.selected.has(item.id))
    if (!part) return
    const m = modal(part.ref, `
      <div class="field"><label>Ref</label><input class="input mono" id="cvref" value="${esc(part.ref)}" data-nodraft></div>
      <div class="field"><label>Value</label><input class="input mono" id="cvval" value="${esc(part.value)}" data-nodraft></div>
      <div class="field"><label>Footprint</label><input class="input mono" id="cvfp" value="${esc(part.footprint || '')}" list="cvfps" data-nodraft><datalist id="cvfps"></datalist></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    $('#cvfp', m).addEventListener('input', debounce(async () => {
      const list = await api(`/api/circuit/parts?kind=footprint&q=${encodeURIComponent($('#cvfp', m).value)}`).catch(() => [])
      $('#cvfps', m).innerHTML = list.map(item => `<option value="${esc(item.id)}">`).join('')
    }, 250))
    $('#ok', m).addEventListener('click', () => {
      change(() => Object.assign(part, { ref: $('#cvref', m).value.trim() || part.ref, value: $('#cvval', m).value, footprint: $('#cvfp', m).value.trim() }))
      if (kind === 'pcb') view.stamp = ''
      closeLayer()
    })
  }

  function askLabel(point) {
    const m = modal('Net label', `<input class="input mono" id="cvnet" placeholder="GND, VCC, SDA…" data-nodraft>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
    const add = () => {
      const name = $('#cvnet', m).value.trim()
      if (name) change(design => design.labels.push({ id: newId(design, 'l'), name, x: point[0], y: point[1] }))
      closeLayer()
    }
    $('#ok', m).addEventListener('click', add)
    $('#cvnet', m).addEventListener('keydown', event => event.key === 'Enter' && add())
    $('#cvnet', m).focus()
  }

  function highlight() {
    const targets = [...view.selected].map(id => view.design.parts.find(part => part.id === id)?.ref || id)
    if (!targets.length) return toast('Select something first')
    const m = modal('Highlight', `<input class="input" id="cvnote" placeholder="Tell AI what to change" data-nodraft>`, `<button class="btn primary" id="ok">${icon('flame')}</button>`)
    const add = () => {
      change(design => design.highlights.push({ id: newId(design, 'h'), targets, note: $('#cvnote', m).value.trim(), by: 'user' }))
      closeLayer()
    }
    $('#ok', m).addEventListener('click', add)
    $('#cvnote', m).addEventListener('keydown', event => event.key === 'Enter' && add())
    $('#cvnote', m).focus()
  }

  const rotate = () => {
    if (view.pending) {
      view.pending.rot = (view.pending.rot + 90) % 360
      return render()
    }
    change(design => design.parts.filter(part => view.selected.has(part.id)).forEach(part => (part.rot = ((part.rot || 0) + 90) % 360)))
  }

  const actions = {
    rotate,
    mark: highlight,
    edit: editPart,
    delete: () => view.selected.size && change(design => removeItems(design, [...view.selected])),
    undo: () => step(view.undo, view.redo),
    redo: () => step(view.redo, view.undo),
    fit: () => fit(),
    layer: () => {
      view.layer = LAYERS[1 - LAYERS.indexOf(view.layer)]
      render()
    },
    outline: () => {
      const m = modal('Board size (mm)', `<div class="row" style="gap:8px"><input class="input mono" id="cvw" type="number" value="${view.design.outline.w}" data-nodraft><input class="input mono" id="cvh" type="number" value="${view.design.outline.h}" data-nodraft></div>`, `<button class="btn primary" id="ok">${icon('check')}</button>`)
      $('#ok', m).addEventListener('click', () => {
        const w = Number($('#cvw', m).value)
        const h = Number($('#cvh', m).value)
        if (w > 0 && h > 0) change(design => Object.assign(design.outline, { w, h }))
        closeLayer()
      })
    },
    export: async () => {
      const formats = await api('/api/circuit/formats').catch(() => ({}))
      const m = modal('Export', `<div class="list">${Object.entries(formats).map(([id, label]) => `<div class="item" data-format="${id}"><span style="flex:1">${esc(label)}</span><span class="small muted mono">${id}</span></div>`).join('')}</div>`, '')
      $('.list', m).addEventListener('click', async event => {
        const item = event.target.closest('[data-format]')
        if (!item) return
        const out = await run(api('/api/circuit/export', { method: 'POST', body: { project, format: item.dataset.format } })).catch(() => null)
        if (!out) return
        $('.list', m).innerHTML = `<div class="item">${icon('folder')}<span class="mono small ellipsis">${esc(out.folder)}</span></div>${out.files.map(file => `<div class="item"><span class="mono small ellipsis">${esc(file)}</span></div>`).join('')}`
      })
    },
    issues: () => modal('Checks', view.issues.length ? `<div class="list" style="max-height:360px;overflow:auto">${view.issues.map(issue => `<div class="item"><span class="chip ${issue.level === 'error' ? 'bad' : 'warn'}">${issue.level}</span><span class="small">${esc(issue.text)}</span></div>`).join('')}</div>` : empty('check', 'Clean'), ''),
    sync: async () => {
      const result = await run(api('/api/circuit/sync', { method: 'POST', body: { project, sch: file } })).catch(() => null)
      if (result) toast(result.missing.length ? `No footprint: ${result.missing.join(' ')}` : `PCB updated, ${result.added} added`)
      if (result && !views.some(other => other.kind === 'pcb')) location.hash = designHash(project, 'split')
    }
  }

  host.addEventListener('click', event => {
    active = view
    const tool = event.target.closest('[data-tool]')
    if (tool) {
      view.tool = tool.dataset.tool
      view.draft = view.pending = null
      if (view.tool === 'part') pickPart()
      return render()
    }
    const unmark = event.target.closest('[data-unmark]')
    if (unmark) return change(design => removeItems(design, [unmark.dataset.unmark]))
    const action = event.target.closest('[data-do]')
    if (action) actions[action.dataset.do]()
  })

  let drag = null
  svg.addEventListener('pointerdown', event => {
    if (!view.design) return
    active = view
    svg.focus()
    const point = at(event)
    if (event.button === 0 && view.pending) {
      const [x, y] = snapped(point)
      return change(design => addPart(design, view.pending.def, view.pending.id, { x, y, rot: view.pending.rot }))
    }
    if (event.button === 0 && (view.tool === 'wire' || view.tool === 'track')) return draw(near(point))
    if (event.button === 0 && view.tool === 'label') return askLabel(near(point))
    if (event.button === 0 && view.tool === 'via') {
      const [x, y] = snapped(point)
      return change(design => design.vias.push({ id: newId(design, 'v'), x, y, size: 0.8, drill: 0.4 }))
    }
    svg.setPointerCapture(event.pointerId)
    const id = event.button === 0 && event.target.closest('[data-id]')?.dataset.id
    if (!id) {
      drag = { pan: true, x: event.clientX, y: event.clientY, box: [...view.box], moved: false }
      return
    }
    if (event.shiftKey) return select(view.selected.has(id) ? [...view.selected].filter(item => item !== id) : [...view.selected, id])
    if (!view.selected.has(id)) select([id])
    drag = { start: point, before: JSON.stringify(view.design), moved: false }
  })

  svg.addEventListener('pointermove', event => {
    if (!view.design) return
    const point = at(event)
    view.cursor = near(point)
    if (drag?.pan) {
      const scale = 1 / svg.getScreenCTM().a
      view.box = [drag.box[0] - (event.clientX - drag.x) * scale, drag.box[1] - (event.clientY - drag.y) * scale, drag.box[2], drag.box[3]]
      drag.moved ||= Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 3
      return applyBox()
    }
    if (drag) {
      const [dx, dy] = snapped([point[0] - drag.start[0], point[1] - drag.start[1]])
      if (!drag.moved && !dx && !dy) return
      drag.moved = true
      view.design = JSON.parse(drag.before)
      const d = view.design
      const shift = ([x, y]) => [round(x + dx), round(y + dy)]
      for (const item of [...d.parts, ...(d.labels || []), ...(d.vias || [])]) if (view.selected.has(item.id)) [item.x, item.y] = shift([item.x, item.y])
      for (const item of [...(d.wires || []), ...(d.tracks || [])]) if (view.selected.has(item.id)) item.points = item.points.map(shift)
      return render()
    }
    if (view.draft || view.pending) render()
  })

  svg.addEventListener('pointerup', () => {
    if (drag?.pan && !drag.moved && view.selected.size) select([])
    if (drag && !drag.pan && drag.moved) {
      view.undo.push(drag.before)
      view.redo = []
      view.dirty = true
      save()
    }
    drag = null
  })

  svg.addEventListener('contextmenu', event => {
    event.preventDefault()
    if (!view.pending && !view.draft && view.tool === 'select') return
    view.pending = view.draft = null
    view.tool = 'select'
    render()
  })

  svg.addEventListener('dblclick', event => {
    if (view.draft) return finishDraft()
    if (event.target.closest('.cv-part')) editPart()
  })

  svg.addEventListener('wheel', event => {
    event.preventDefault()
    const [x, y] = at(event)
    const factor = Math.exp(event.deltaY * 0.0015)
    const [bx, by, bw, bh] = view.box
    if (bw * factor < 5 || bw * factor > 3000) return
    view.box = [x - (x - bx) * factor, y - (y - by) * factor, bw * factor, bh * factor]
    applyBox()
  }, { passive: false })

  view.key = event => {
    const key = event.key.toLowerCase()
    if ((event.metaKey || event.ctrlKey) && key === 'z') return actions[event.shiftKey ? 'redo' : 'undo']()
    if (event.metaKey || event.ctrlKey) return false
    if (key === 'escape') {
      view.draft = view.pending = null
      view.tool = 'select'
      return select([])
    }
    if (key === 'enter') return finishDraft()
    if (key === 'delete' || key === 'backspace') return actions.delete()
    if (key === 'r') return rotate()
    if (key === 'h') return highlight()
    if (key === '0') return fit()
    if (key === 'f' && kind === 'pcb') return actions.layer()
    const tool = KEYS[key]
    if (!TOOLS[kind].some(([id]) => id === tool)) return false
    view.tool = tool
    view.draft = view.pending = null
    if (tool === 'part') pickPart()
    render()
  }
  view.load = load
  view.render = render
  return view
}

const designHash = (project, mode) => `#/design/${encodeURIComponent(project)}/${mode}`

addEventListener('keydown', event => {
  if (!active || !location.hash.startsWith('#/design/') || event.target.closest('input, textarea, select, .modal, .drawer')) return
  if (active.key(event) !== false) event.preventDefault()
})

pages.design = async main => {
  clearInterval(poll)
  const [, , encoded, wanted] = location.hash.split('/')
  const project = decodeURIComponent(encoded || '')
  const name = project.split('/').pop()
  main.innerHTML = top(name || 'Design', { back: '#/' }) + loading()
  const info = await api(`/api/circuit/files?project=${encodeURIComponent(project)}`).catch(error => ({ error: error.message }))
  const sch = info.files?.find(file => file.endsWith('.ahsch'))
  const pcb = info.files?.find(file => file.endsWith('.ahpcb'))
  if (!sch && !pcb) return (main.innerHTML = top(name, { back: '#/' }) + empty('alert', info.error || 'No design files'))
  const modes = [sch && ['sch', 'SCH'], pcb && ['pcb', 'PCB'], sch && pcb && ['split', 'Split']].filter(Boolean)
  const mode = modes.some(([id]) => id === wanted) ? wanted : modes[0][0]
  const shown = [mode !== 'pcb' && sch, mode !== 'sch' && pcb].filter(Boolean)
  main.innerHTML = top(name, { back: '#/', actions: `<button class="btn primary" data-act="designAi">${icon('sparkles')}AI</button><div class="tabs">${modes.map(([id, label]) => `<a class="tab ${id === mode ? 'on' : ''}" href="${designHash(project, id)}">${label}</a>`).join('')}</div>` }) + `<div class="cv-wrap ${shown.length > 1 ? 'split' : ''}">${shown.map(() => '<div class="cv-host"></div>').join('')}</div>`
  shared = []
  views = $$('.cv-host', main).map((host, index) => createView(host, project, shown[index]))
  active = views[0]
  await Promise.all(views.map(view => view.load()))
  const current = views
  poll = setInterval(() => {
    if (current !== views || !current.length || !location.hash.startsWith('#/design/')) return clearInterval(poll)
    for (const view of current) view.load()
  }, POLL_MS)
}

export function addCircuitTab(modalEl) {
  const body = $('#addbody', modalEl)
  const kinds = [['sch', 'branch', 'Schematic'], ['pcb', 'layers', 'PCB'], ['both', 'swap', 'Both']]
  body.innerHTML = `
    <div class="chips" style="margin-bottom:12px">${kinds.map(([id, ic, label]) => `<button type="button" class="chip ${id === 'both' ? 'on' : ''}" data-kind="${id}" style="cursor:pointer">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="field"><label>Name</label><input class="input mono" id="cname" placeholder="my-board" autocomplete="off"></div>
    <div class="field"><label>${icon('folder')} Create in</label><div class="row" style="gap:6px"><input class="input mono" id="cparent" value="${esc(state.ui.tplParent || '~/MyWork')}" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" id="cbrowse">${icon('folder')}Browse</button></div></div>`
  const form = body
  $('#cbrowse', form).onclick = () => browseFolder($('#cbrowse', form), $('#cparent', form))
  let kind = 'both'
  $$('[data-kind]', form).forEach(chip => chip.addEventListener('click', () => {
    kind = chip.dataset.kind
    $$('[data-kind]', form).forEach(other => other.classList.toggle('on', other === chip))
  }))
  $('#addok', modalEl).innerHTML = `${icon('sparkles')}Create`
  $('#cname', form).focus()
  return async () => {
    const out = await run(api('/api/circuit/projects', { method: 'POST', body: { kind, name: $('#cname', form).value.trim(), parent: $('#cparent', form).value.trim() } }), 'Created').catch(() => null)
    if (!out) return
    closeLayer()
    location.hash = designHash(out.path, kind === 'both' ? 'split' : kind)
  }
}

on('ppDesign', el => (location.hash = designHash(el.dataset.path, 'split')))

on('designAi', () => {
  const project = decodeURIComponent(location.hash.split('/')[2] || '')
  const last = allRuns().find(item => item.project === project)
  if (last) return openRunDrawer(last.id)
  const marks = views.flatMap(view => view.design?.highlights || []).map(mark => `- ${mark.targets.join(' ')}: ${mark.note}`).join('\n')
  const files = views.map(view => view.file).join(' and ')
  openNewRun({ project, prompt: `Work on ${files}. Follow AGENTS.md.${shared.length ? `\nSelected: ${shared.join(' ')}` : ''}${marks ? `\nHighlights:\n${marks}` : ''}\n\n` })
})
