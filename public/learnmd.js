import { esc } from './core.js'
import { icon } from './icons.js'
import { md } from './md.js'

const SYMBOLS = {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  sum: '∑', prod: '∏', int: '∫', nabla: '∇', partial: '∂', infty: '∞', cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
  leq: '≤', le: '≤', geq: '≥', ge: '≥', neq: '≠', ne: '≠', approx: '≈', equiv: '≡', sim: '∼', propto: '∝', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', cup: '∪', cap: '∩', emptyset: '∅',
  to: '→', rightarrow: '→', leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', leftrightarrow: '↔', iff: '⇔', mapsto: '↦', forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  cdots: '⋯', ldots: '…', dots: '…', quad: '\u2003', qquad: '\u2003\u2003', ',': '\u2009', ';': '\u2005', ' ': ' ', '{': '{', '}': '}', '%': '%', '$': '$', '_': '_',
  log: 'log', ln: 'ln', exp: 'exp', max: 'max', min: 'min', arg: 'arg', argmax: 'argmax', argmin: 'argmin', sin: 'sin', cos: 'cos', tan: 'tan', lim: 'lim', det: 'det', mid: '|', lvert: '|', rvert: '|', langle: '⟨', rangle: '⟩', top: '⊤', ell: 'ℓ', star: '⋆', circ: '∘'
}
const ACCENTS = { hat: '\u0302', bar: '\u0304', vec: '\u20d7', tilde: '\u0303', dot: '\u0307' }

function tex(src) {
  let i = 0
  const s = String(src).trim()
  const group = () => {
    while (s[i] === ' ') i++
    if (s[i] === '{') {
      let depth = 1
      const start = ++i
      while (i < s.length && depth) {
        if (s[i] === '{') depth++
        else if (s[i] === '}') depth--
        i++
      }
      return tex(s.slice(start, i - 1))
    }
    if (s[i] === '\\') return command()
    return atom(s[i++] || '')
  }
  const atom = ch => /[a-zA-Z]/.test(ch) ? `<i>${ch}</i>` : esc(ch)
  const command = () => {
    i++
    const name = /[a-zA-Z]/.test(s[i]) ? s.slice(i).match(/^[a-zA-Z]+/)[0] : s[i]
    i += name.length
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac') return `<span class="frac"><span>${group()}</span><span>${group()}</span></span>`
    if (name === 'sqrt') return `√<span class="sqrt">${group()}</span>`
    if (ACCENTS[name]) return `${group()}${ACCENTS[name]}`
    if (['text', 'mathrm', 'operatorname', 'textrm'].includes(name)) return `<span class="up">${group().replace(/<\/?i>/g, '')}</span>`
    if (['mathbf', 'boldsymbol', 'textbf'].includes(name)) return `<b>${group()}</b>`
    if (['mathcal', 'mathbb', 'mathit'].includes(name)) return group()
    if (['left', 'right', 'big', 'Big', 'bigg', 'displaystyle'].includes(name)) return ''
    if (name === '\\') return '<br>'
    return SYMBOLS[name] != null ? `<span class="up">${SYMBOLS[name]}</span>` : esc(`\\${name}`)
  }
  let out = ''
  while (i < s.length) {
    const ch = s[i]
    if (ch === '^') {
      i++
      out += `<sup>${group()}</sup>`
    } else if (ch === '_') {
      i++
      out += `<sub>${group()}</sub>`
    } else if (ch === '\\') out += command()
    else if (ch === '{' || ch === '}') {
      out += ch === '{' ? group() : ''
      if (ch === '}') i++
    } else {
      out += atom(ch)
      i++
    }
  }
  return out
}

const SHAPES = [[/^\(\((.+)\)\)$/, 'circle'], [/^\(\[(.+)\]\)$/, 'round'], [/^\{\{(.+)\}\}$/, 'diamond'], [/^\[\[(.+)\]\]$/, 'rect'], [/^\[\((.+)\)\]$/, 'round'], [/^\[(.+)\]$/, 'rect'], [/^\((.+)\)$/, 'round'], [/^\{(.+)\}$/, 'diamond'], [/^>(.+)\]$/, 'rect']]
const NODE = /^\s*([\w-]+)\s*(\(\(.+?\)\)|\(\[.+?\]\)|\{\{.+?\}\}|\[\[.+?\]\]|\[\(.+?\)\]|\[[^\]]*\]|\([^)]*\)|\{[^}]*\}|>[^\]]*\])?/
const EDGE = /^\s*(?:--\s*([^-|>][^>]*?)\s*-->|==\s*([^=>][^>]*?)\s*==>|(-->|---|-\.->|-\.-|==>|<-->)\s*(?:\|([^|]*)\|)?)/

function parseFlow(src) {
  const lines = src.replace(/\r/g, '').split('\n').map(l => l.replace(/%%.*$/, '').trim()).filter(Boolean)
  const dir = (lines[0]?.match(/^(?:flowchart|graph)\s+(\w+)/i)?.[1] || 'TD').toUpperCase()
  const nodes = new Map()
  const edges = []
  const addNode = (id, raw) => {
    const n = nodes.get(id) || { id, label: id, shape: 'rect' }
    if (raw) {
      const hit = SHAPES.find(([re]) => re.test(raw))
      if (hit) {
        n.label = raw.match(hit[0])[1].replace(/^["']|["']$/g, '')
        n.shape = hit[1]
      }
    }
    nodes.set(id, n)
    return id
  }
  for (const line of lines.slice(/^(flowchart|graph)\b/i.test(lines[0] || '') ? 1 : 0)) {
    if (/^(subgraph|end|style|classDef|class|linkStyle|click|direction)\b/.test(line)) continue
    let rest = line
    let prev = null
    let pending = null
    while (rest) {
      const n = rest.match(NODE)
      if (!n) break
      const id = addNode(n[1], n[2])
      if (prev && pending) edges.push({ from: prev, to: id, ...pending })
      rest = rest.slice(n[0].length)
      const e = rest.match(EDGE)
      if (!e) break
      pending = { label: (e[1] || e[2] || e[4] || '').trim(), dashed: /\./.test(e[3] || ''), thick: /=/.test(e[3] || '') || Boolean(e[2]), arrow: e[3] !== '---' && e[3] !== '-.-' }
      prev = id
      rest = rest.slice(e[0].length)
    }
  }
  return { dir, nodes: [...nodes.values()], edges }
}

function wrapText(text, max = 18) {
  const words = String(text).split(/\s+/)
  const lines = []
  for (const w of words) {
    const last = lines.at(-1)
    if (last && (last + ' ' + w).length <= max) lines[lines.length - 1] = last + ' ' + w
    else lines.push(w)
  }
  return lines.slice(0, 4)
}

const FULL = `<button class="btn sm icon lm-full" data-lmfull title="Full screen">${icon('expand')}</button>`

function figureFull(fig) {
  const layer = document.createElement('div')
  layer.className = 'lm-fullview'
  const clone = fig.cloneNode(true)
  clone.querySelector('.lm-full')?.remove()
  layer.innerHTML = `<div class="lm-fullbar"><button class="btn sm icon" data-z="out" title="Zoom out (-)">−</button><button class="btn sm" data-z="fit" title="Fit (0)">Fit</button><button class="btn sm icon" data-z="in" title="Zoom in (+)">+</button><span class="sp"></span><button class="btn sm icon" data-z="close" title="Close (Esc)">${icon('x')}</button></div><div class="lm-fullstage"><div class="lm-fullinner"></div></div>`
  const stage = layer.querySelector('.lm-fullstage')
  const inner = layer.querySelector('.lm-fullinner')
  inner.append(clone)
  const svg = clone.querySelector('svg')
  svg.removeAttribute('style')
  document.body.append(layer)
  const v = { s: 1, x: 0, y: 0 }
  const apply = () => {
    inner.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`
    layer.querySelector('[data-z="fit"]').textContent = v.s === 1 && !v.x && !v.y ? 'Fit' : `${Math.round(v.s * 100)}%`
  }
  const zoom = (s, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) => {
    s = Math.min(Math.max(s, 0.5), 8)
    v.x = cx - ((cx - v.x) * s) / v.s
    v.y = cy - ((cy - v.y) * s) / v.s
    v.s = s
    apply()
  }
  const fit = () => {
    Object.assign(v, { s: 1, x: 0, y: 0 })
    apply()
  }
  const close = () => {
    layer.remove()
    document.removeEventListener('keydown', key, true)
  }
  const key = e => {
    const act = { Escape: close, '+': () => zoom(v.s * 1.4), '=': () => zoom(v.s * 1.4), '-': () => zoom(v.s / 1.4), 0: fit }[e.key]
    if (!act) return
    e.preventDefault()
    e.stopPropagation()
    act()
  }
  document.addEventListener('keydown', key, true)
  layer.querySelector('.lm-fullbar').addEventListener('click', e => {
    const z = e.target.closest('[data-z]')?.dataset.z
    if (z) ({ in: () => zoom(v.s * 1.4), out: () => zoom(v.s / 1.4), fit, close })[z]()
  })
  stage.addEventListener('wheel', e => {
    e.preventDefault()
    const r = stage.getBoundingClientRect()
    const pad = e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 40)
    if (pad && !e.ctrlKey && !e.metaKey) {
      v.x -= e.deltaX
      v.y -= e.deltaY
      return apply()
    }
    zoom(v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX - r.left, e.clientY - r.top)
  }, { passive: false })
  stage.addEventListener('dblclick', e => {
    const r = stage.getBoundingClientRect()
    v.s === 1 ? zoom(2.5, e.clientX - r.left, e.clientY - r.top) : fit()
  })
  stage.addEventListener('pointerdown', e => {
    if (e.button) return
    const start = [e.clientX - v.x, e.clientY - v.y]
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const move = m => {
      v.x = m.clientX - start[0]
      v.y = m.clientY - start[1]
      apply()
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', () => {
      stage.classList.remove('panning')
      stage.removeEventListener('pointermove', move)
    }, { once: true })
  })
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-lmfull]')
  if (b) figureFull(b.closest('.lm-figure'))
})

function flowSvg(src) {
  let { dir, nodes, edges } = parseFlow(src)
  if (!nodes.length) return null
  let horizontal = dir === 'LR' || dir === 'RL'
  const rank = new Map(nodes.map(n => [n.id, 0]))
  const visiting = new Set()
  const done = new Set()
  const forward = []
  const visit = id => {
    if (done.has(id)) return
    visiting.add(id)
    for (const e of edges.filter(x => x.from === id)) {
      if (visiting.has(e.to)) continue
      forward.push(e)
      visit(e.to)
    }
    visiting.delete(id)
    done.add(id)
  }
  const targets = new Set(edges.map(e => e.to))
  nodes.filter(n => !targets.has(n.id)).forEach(n => visit(n.id))
  nodes.forEach(n => visit(n.id))
  for (let k = 0; k < nodes.length; k++) for (const e of forward) rank.set(e.to, Math.max(rank.get(e.to), rank.get(e.from) + 1))
  if (horizontal && Math.max(...rank.values()) >= 5) {
    horizontal = false
    dir = dir === 'RL' ? 'BT' : 'TD'
  }
  const layers = []
  for (const n of nodes) {
    n.lines = wrapText(n.label)
    n.w = Math.max(70, Math.max(...n.lines.map(l => l.length)) * 7.4 + 28)
    n.h = n.lines.length * 17 + 18
    if (n.shape === 'diamond') {
      n.w += 30
      n.h += 18
    }
    ;(layers[rank.get(n.id)] ||= []).push(n)
  }
  for (let r = 1; r < layers.length; r++) {
    const pos = new Map(layers[r - 1].map((n, i) => [n.id, i]))
    const score = n => {
      const ps = edges.filter(e => e.to === n.id && pos.has(e.from)).map(e => pos.get(e.from))
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 99
    }
    layers[r].sort((a, b) => score(a) - score(b))
  }
  const longest = Math.max(0, ...edges.filter(e => rank.get(e.to) > rank.get(e.from)).map(e => e.label.length * 6.6 + 12))
  const GAP_MAIN = horizontal ? Math.max(70, longest + 34) : Math.max(54, longest ? 44 : 0)
  const GAP_CROSS = 22
  const mainSize = n => horizontal ? n.w : n.h
  const crossSize = n => horizontal ? n.h : n.w
  const layerMain = layers.map(l => Math.max(...l.map(mainSize)))
  const layerCross = layers.map(l => l.reduce((s, n) => s + crossSize(n), 0) + GAP_CROSS * (l.length - 1))
  const totalCross = Math.max(...layerCross)
  let m = 10
  layers.forEach((l, r) => {
    let c = 10 + (totalCross - layerCross[r]) / 2
    for (const n of l) {
      const mc = m + layerMain[r] / 2
      const cc = c + crossSize(n) / 2
      n.cx = horizontal ? mc : cc
      n.cy = horizontal ? cc : mc
      c += crossSize(n) + GAP_CROSS
    }
    m += layerMain[r] + GAP_MAIN
  })
  if (dir === 'RL' || dir === 'BT') {
    const span = m - GAP_MAIN + 10
    for (const n of nodes) {
      if (dir === 'RL') n.cx = span - n.cx
      else n.cy = span - n.cy
    }
  }
  const byId = new Map(nodes.map(n => [n.id, n]))
  const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }
  const grow = (x0, y0, x1, y1) => {
    box.x0 = Math.min(box.x0, x0)
    box.y0 = Math.min(box.y0, y0)
    box.x1 = Math.max(box.x1, x1)
    box.y1 = Math.max(box.y1, y1)
  }
  nodes.forEach(n => grow(n.cx - n.w / 2, n.cy - n.h / 2, n.cx + n.w / 2, n.cy + n.h / 2))
  const port = (n, toward) => {
    const dx = toward.cx - n.cx
    const dy = toward.cy - n.cy
    if (horizontal ? Math.abs(dx) > 4 : Math.abs(dy) < 4) return [n.cx + Math.sign(dx || 1) * n.w / 2, n.cy]
    return [n.cx, n.cy + Math.sign(dy || 1) * n.h / 2]
  }
  let lanes = 0
  const R = 10
  const route = (a, b) => {
    if (horizontal) {
      const lo = Math.min(a.cx, b.cx)
      const hi = Math.max(a.cx, b.cx)
      const floor = Math.max(...nodes.filter(n => n.cx >= lo - 1 && n.cx <= hi + 1).map(n => n.cy + n.h / 2))
      const lane = floor + 26 + lanes++ * 20
      const x1 = a.cx
      const x2 = b.cx
      const s = Math.sign(x2 - x1) || -1
      grow(x1, lane, x2, lane + 12)
      return { d: `M${x1},${a.cy + a.h / 2} V${lane - R} Q${x1},${lane} ${x1 + s * R},${lane} H${x2 - s * R} Q${x2},${lane} ${x2},${lane - R} V${b.cy + b.h / 2}`, lx: (x1 + x2) / 2, ly: lane }
    }
    const lo = Math.min(a.cy, b.cy)
    const hi = Math.max(a.cy, b.cy)
    const wall = Math.max(...nodes.filter(n => n.cy >= lo - 1 && n.cy <= hi + 1).map(n => n.cx + n.w / 2))
    const lane = wall + 26 + lanes++ * 20
    const y1 = a.cy
    const y2 = b.cy
    const s = Math.sign(y2 - y1) || -1
    grow(lane, y1, lane + 12, y2)
    return { d: `M${a.cx + a.w / 2},${y1} H${lane - R} Q${lane},${y1} ${lane},${y1 + s * R} V${y2 - s * R} Q${lane},${y2} ${lane - R},${y2} H${b.cx + b.w / 2}`, lx: lane, ly: (y1 + y2) / 2 }
  }
  const blocked = (a, b) => {
    const [x1, y1] = port(a, b)
    const [x2, y2] = port(b, a)
    return nodes.some(n => n !== a && n !== b && Array.from({ length: 24 }, (_, i) => i / 23).some(t => {
      const x = x1 + (x2 - x1) * t
      const y = y1 + (y2 - y1) * t
      return Math.abs(x - n.cx) < n.w / 2 + 6 && Math.abs(y - n.cy) < n.h / 2 + 6
    }))
  }
  const edgeSvg = edges.map(e => {
    const a = byId.get(e.from)
    const b = byId.get(e.to)
    let d
    let lx
    let ly
    if (rank.get(e.to) <= rank.get(e.from) && a !== b) ({ d, lx, ly } = route(a, b))
    else if (blocked(a, b)) ({ d, lx, ly } = route(a, b))
    else {
      const [x1, y1] = port(a, b)
      const [x2, y2] = port(b, a)
      const bend = horizontal ? [(x1 + x2) / 2, y1, (x1 + x2) / 2, y2] : [x1, (y1 + y2) / 2, x2, (y1 + y2) / 2]
      d = `M${x1},${y1} C${bend.join(' ')} ${x2},${y2}`
      lx = (x1 + x2) / 2
      ly = (y1 + y2) / 2
    }
    const lw = e.label.length * 6.6 + 12
    if (e.label) grow(lx - lw / 2, ly - 10, lx + lw / 2, ly + 10)
    return `<path class="fe ${e.dashed ? 'dash' : ''} ${e.thick ? 'thick' : ''}" d="${d}" ${e.arrow ? 'marker-end="url(#fa)"' : ''}/>${e.label ? `<rect class="fl" x="${lx - lw / 2}" y="${ly - 10}" width="${lw}" height="20" rx="6"/><text class="flt" x="${lx}" y="${ly + 4}">${esc(e.label)}</text>` : ''}`
  }).join('')
  const PAD = 12
  const W = box.x1 - box.x0 + PAD * 2
  const H = box.y1 - box.y0 + PAD * 2
  const nodeSvg = nodes.map((n, i) => {
    const x = n.cx - n.w / 2
    const y = n.cy - n.h / 2
    const shape = n.shape === 'diamond'
      ? `<polygon class="fn" points="${n.cx},${y} ${x + n.w},${n.cy} ${n.cx},${y + n.h} ${x},${n.cy}"/>`
      : n.shape === 'circle' ? `<ellipse class="fn" cx="${n.cx}" cy="${n.cy}" rx="${n.w / 2}" ry="${n.h / 2}"/>`
        : `<rect class="fn" x="${x}" y="${y}" width="${n.w}" height="${n.h}" rx="${n.shape === 'round' ? n.h / 2 : 8}"/>`
    const t0 = n.cy - (n.lines.length - 1) * 8.5 + 4.5
    return `<g class="fnode s${i % 5}">${shape}${n.lines.map((l, k) => `<text class="ft" x="${n.cx}" y="${t0 + k * 17}">${esc(l)}</text>`).join('')}</g>`
  }).join('')
  return `<div class="lm-figure lm-flow">${FULL}<svg viewBox="${box.x0 - PAD} ${box.y0 - PAD} ${W} ${H}" style="max-width:${Math.ceil(W)}px" role="img" overflow="visible"><defs><marker id="fa" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" class="fah"/></marker></defs>${edgeSvg}${nodeSvg}</svg></div>`
}

const SERIES = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', '#a371f7', '#db61a2']
const num = v => Number(String(v).replace(/[^\d.eE+-]/g, ''))
const short = v => Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : `${+v.toFixed(2)}`

function chartSvg(src) {
  const conf = {}
  const series = []
  const json = (() => {
    try {
      return /^\s*\{/.test(src) ? JSON.parse(src) : null
    } catch {
      return null
    }
  })()
  if (json) {
    for (const k of ['type', 'title', 'unit', 'y', 'ylabel']) if (json[k] != null) conf[k] = String(json[k])
    if (Array.isArray(json.labels || json.x)) conf.x = (json.labels || json.x).map(String)
    for (const s of json.series || json.datasets || []) series.push({ name: String(s.name || s.label || ''), values: (s.values || s.data || []).map(num) })
    if (!series.length && Array.isArray(json.values || json.data)) series.push({ name: conf.title || '', values: (json.values || json.data).map(num) })
  }
  for (const line of json ? [] : src.replace(/\r/g, '').split('\n')) {
    const m = line.match(/^\s*([^:]+):\s*(.*)$/)
    if (!m) continue
    const key = m[1].trim()
    const lower = key.toLowerCase()
    if (['type', 'title', 'unit', 'y', 'ylabel'].includes(lower)) conf[lower] = m[2].trim()
    else if (['x', 'labels'].includes(lower)) conf.x = m[2].split(',').map(s => s.trim())
    else series.push({ name: key, values: m[2].split(',').map(num) })
  }
  if (!series.length) return null
  const type = (conf.type || 'bar').toLowerCase()
  const labels = conf.x || series[0].values.map((_, i) => String(i + 1))
  const legend = `<div class="lm-legend">${(type === 'pie' ? labels : series.map(s => s.name)).map((n, i) => `<span><i style="background:${SERIES[i % SERIES.length]}"></i>${esc(n)}</span>`).join('')}</div>`
  const head = conf.title ? `<div class="lm-cap">${esc(conf.title)}</div>` : ''
  if (type === 'pie' || type === 'donut') {
    const vals = series[0].values
    const total = vals.reduce((a, b) => a + (b || 0), 0) || 1
    let angle = -Math.PI / 2
    const arcs = vals.map((v, i) => {
      const a = (v / total) * Math.PI * 2
      const [x1, y1] = [100 + 80 * Math.cos(angle), 100 + 80 * Math.sin(angle)]
      angle += a
      const [x2, y2] = [100 + 80 * Math.cos(angle), 100 + 80 * Math.sin(angle)]
      return `<path d="M100,100 L${x1},${y1} A80,80 0 ${a > Math.PI ? 1 : 0} 1 ${x2},${y2} Z" style="fill:${SERIES[i % SERIES.length]}"><title>${esc(labels[i])}: ${v} (${Math.round((v / total) * 100)}%)</title></path>`
    }).join('')
    return `<div class="lm-figure lm-chart">${FULL}${head}<svg viewBox="0 0 200 200" style="max-width:220px">${arcs}<circle cx="100" cy="100" r="42" class="lm-hole"/></svg>${legend}</div>`
  }
  const W = 560
  const H = 240
  const pad = { l: 44, r: 12, t: 12, b: 30 }
  const all = series.flatMap(s => s.values).filter(Number.isFinite)
  const lo = Math.min(0, ...all)
  const hi = Math.max(...all, lo + 1)
  const y = v => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b)
  const slot = (W - pad.l - pad.r) / labels.length
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => lo + f * (hi - lo))
  const grid = ticks.map(t => `<line class="lm-grid" x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}"/><text class="lm-axis" x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${short(t)}</text>`).join('')
  const xs = labels.map((l, i) => `<text class="lm-axis" x="${pad.l + slot * (i + 0.5)}" y="${H - 10}" text-anchor="middle">${esc(l.length > 10 ? l.slice(0, 9) + '…' : l)}</text>`).join('')
  let marks
  if (type === 'line' || type === 'area') {
    marks = series.map((s, si) => {
      const pts = s.values.map((v, i) => [pad.l + slot * (i + 0.5), y(v)])
      const path = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px},${py}`).join(' ')
      return `${type === 'area' ? `<path d="${path} L${pts.at(-1)[0]},${y(lo)} L${pts[0][0]},${y(lo)} Z" style="fill:${SERIES[si % SERIES.length]};opacity:.15"/>` : ''}<path d="${path}" class="lm-line" style="stroke:${SERIES[si % SERIES.length]}"/>${pts.map(([px, py], i) => `<circle cx="${px}" cy="${py}" r="3.5" style="fill:${SERIES[si % SERIES.length]}"><title>${esc(s.name)} · ${esc(labels[i])}: ${s.values[i]}${esc(conf.unit || '')}</title></circle>`).join('')}`
    }).join('')
  } else {
    const bw = Math.min(36, (slot * 0.76) / series.length)
    marks = series.map((s, si) => s.values.map((v, i) => {
      const x = pad.l + slot * (i + 0.5) - (bw * series.length) / 2 + si * bw
      return `<rect x="${x + 1}" y="${Math.min(y(v), y(0))}" width="${bw - 2}" height="${Math.abs(y(0) - y(v))}" rx="3" style="fill:${SERIES[si % SERIES.length]}"><title>${esc(s.name)} · ${esc(labels[i])}: ${v}${esc(conf.unit || '')}</title></rect>`
    }).join('')).join('')
  }
  return `<div class="lm-figure lm-chart">${FULL}${head}<svg viewBox="0 0 ${W} ${H}">${grid}${xs}${marks}</svg>${series.length > 1 ? legend : ''}</div>`
}

export function parseQuiz(src) {
  return src.replace(/\r/g, '').split(/\n\s*\n/).map(block => {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
    const q = lines.find(l => /^Q:/i.test(l))?.replace(/^Q:\s*/i, '')
    const options = lines.map(l => l.match(/^[-*]\s*\[([ xX])\]\s*(.+)/)).filter(Boolean).map(m => ({ text: m[2], right: m[1] !== ' ' }))
    const why = lines.filter(l => l.startsWith('>')).map(l => l.replace(/^>\s*/, '')).join(' ')
    return q && options.length > 1 ? { q, options, why } : null
  }).filter(Boolean)
}

const inlineMd = text => richMd(text).replace(/^<p>|<\/p>$/g, '')

export function quizHtml(questions, { id = '', test = false } = {}) {
  if (!questions.length) return null
  return `<div class="lm-quiz ${test ? 'test' : ''}" data-quiz="${esc(id)}" data-total="${questions.length}">
    ${questions.map((q, qi) => `<div class="lm-q" data-q="${qi}">
      <div class="lm-qh"><span class="lm-qn">${qi + 1}</span><span>${inlineMd(q.q)}</span>${q.lesson ? `<span class="chip">${esc(q.lesson)}</span>` : ''}</div>
      <div class="lm-opts">${q.options.map((o, oi) => `<button class="lm-opt" data-act="quizPick" data-right="${o.right ? 1 : 0}" data-o="${oi}">${inlineMd(o.text)}</button>`).join('')}</div>
      ${q.why ? `<div class="lm-why">${icon('sparkles')}<span>${inlineMd(q.why)}</span></div>` : ''}
    </div>`).join('')}
    <div class="lm-score"><span class="lm-scoretext">${icon('target')}0 / ${questions.length}</span><button class="btn sm" data-act="quizReset">${icon('refresh')}Retry</button></div>
  </div>`
}

const CALLOUT = { tip: ['sparkles', 'Tip'], note: ['book', 'Note'], important: ['flame', 'Important'], warning: ['alert', 'Watch out'], caution: ['alert', 'Careful'], example: ['code', 'Example'], info: ['book', 'Info'] }

export function richMd(src) {
  const blocks = []
  const hold = html => `\n\n@@B${blocks.push(html) - 1}@@\n\n`
  const RENDER = { mermaid: flowSvg, flow: flowSvg, chart: chartSvg, quiz: body => quizHtml(parseQuiz(body)) }
  let text = String(src || '').replace(/\r/g, '').replace(/^```\s*(mermaid|flow|chart|quiz)[^\n]*\n([\s\S]*?)^```[ \t]*$/gm, (all, kind, body) => {
    const html = RENDER[kind](body)
    return html ? hold(html) : all
  })
  text = text.split(/(^```[\s\S]*?^```[ \t]*$)/m).map((part, i) => i % 2 ? part : part
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, m) => hold(`<div class="math block">${tex(m)}</div>`))
    .split(/(`[^`\n]+`)/)
    .map((seg, k) => k % 2 ? seg : seg.replace(/(^|[^\\$\w])\$(?=\S)([^$\n]+?)(?<=\S)\$(?![\w$])/g, (_, pre, m) => `${pre}\u0001${blocks.push(`<span class="math">${tex(m)}</span>`) - 1}\u0001`))
    .join('')).join('')
  return md(text)
    .replace(/<p>@@B(\d+)@@<\/p>|@@B(\d+)@@/g, (_, a, b) => blocks[a ?? b])
    .replace(/\u0001(\d+)\u0001/g, (_, i) => blocks[i])
    .replace(/<blockquote><p>\[!(\w+)\](?:<br>)?/g, (_, kind) => {
      const [ic, label] = CALLOUT[kind.toLowerCase()] || CALLOUT.note
      return `<blockquote class="callout c-${kind.toLowerCase()}"><div class="callout-h">${icon(ic)}${label}</div><p>`
    })
    .replace(/<p><\/p>/g, '')
    .replace(/<pre class="md-code" data-lang="(python|py|python3|js|javascript|node|mjs)"><code>([\s\S]*?)<\/code><\/pre>/g, (_, lang, code) => runBlock(lang, code))
}

const RUN_LANG = { python: 'python', py: 'python', python3: 'python', js: 'js', javascript: 'js', node: 'js', mjs: 'js' }
let runner = null
export const setCodeRunner = fn => {
  runner = fn
}

const runBlock = (lang, code) => `<div class="lm-run" data-lang="${RUN_LANG[lang]}" data-orig="${code}">
  <div class="lm-runbar"><span class="lm-lang">${RUN_LANG[lang] === 'python' ? 'Python' : 'JavaScript'}</span><span class="lm-hint">editable</span><span class="sp"></span>
    <button class="btn sm icon" data-act="codeCopy" title="Copy">${icon('copy')}</button>
    <button class="btn sm icon" data-act="codeReset" title="Reset">${icon('restore')}</button>
    <button class="btn sm primary" data-act="codeRun" title="Run (Cmd+Enter)">${icon('play')}Run</button></div>
  <pre class="md-code"><code contenteditable="plaintext-only" spellcheck="false">${code}</code></pre>
  <div class="lm-out" hidden></div>
</div>`

export async function runInto(out, lang, code) {
  if (!runner) return
  out.hidden = false
  out.innerHTML = `<div class="lm-outmeta"><span class="spin"></span>Running</div>`
  const r = await runner({ lang, code }).catch(e => ({ error: e.message }))
  if (r.error) return (out.innerHTML = `<pre class="lm-err">${esc(r.error)}</pre>`)
  const text = r.chunks.map(c => c.stream === 'err' ? `<span class="lm-err">${esc(c.text)}</span>` : esc(c.text)).join('')
  const missing = r.chunks.map(c => c.text).join('').match(/No module named '([\w.]+)'/)?.[1]?.split('.')[0]
  out.innerHTML = `${text ? `<pre class="lm-stdout">${text}</pre>` : ''}
    ${r.images.map(src => `<img class="lm-fig" src="${src}" alt="Plot">`).join('')}
    <div class="lm-outmeta">${icon(r.code === 0 ? 'check' : 'alert', r.code === 0 ? 'ok' : 'bad')}exit ${r.code ?? '–'} · ${r.ms} ms · ${esc(r.runtime)}${missing ? `<button class="btn sm" data-act="codePip" data-name="${esc(missing)}">${icon('download')}Install ${esc(missing)}</button>` : ''}${!text && !r.images.length ? '<span class="muted">no output</span>' : ''}</div>`
}

let pipper = null
export const setPipInstaller = fn => {
  pipper = fn
}

const runOf = box => runInto(box.querySelector('.lm-out'), box.dataset.lang, box.querySelector('code').innerText)

document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-act="codeRun"], [data-act="codeReset"], [data-act="codeCopy"], [data-act="codePip"]')
  if (!btn) return
  const box = btn.closest('.lm-run, .ln-play')
  const act = btn.dataset.act
  if (act === 'codePip') {
    if (!pipper) return
    btn.disabled = true
    btn.innerHTML = `<span class="spin"></span>Installing ${esc(btn.dataset.name)}`
    const ok = await pipper(btn.dataset.name).catch(() => false)
    if (ok && box?.classList.contains('lm-run')) runOf(box)
    else if (ok) box?.querySelector('[data-act="codeRun"]')?.click()
    else btn.disabled = false
    return
  }
  if (!box?.classList.contains('lm-run')) return
  const code = box.querySelector('code')
  if (act === 'codeRun') return runOf(box)
  if (act === 'codeReset') {
    code.innerHTML = box.dataset.orig
    box.querySelector('.lm-out').hidden = true
  }
  if (act === 'codeCopy') {
    await navigator.clipboard.writeText(code.innerText)
    btn.innerHTML = icon('check')
    setTimeout(() => (btn.innerHTML = icon('copy')), 1200)
  }
})

document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return
  const box = e.target.closest?.('.lm-run')
  if (!box) return
  e.preventDefault()
  runOf(box)
})

document.addEventListener('click', e => {
  const opt = e.target.closest('[data-act="quizPick"]')
  const reset = e.target.closest('[data-act="quizReset"]')
  const quiz = (opt || reset)?.closest('.lm-quiz')
  if (!quiz) return
  if (reset) {
    quiz.querySelectorAll('.lm-q').forEach(q => q.classList.remove('answered', 'right', 'wrong'))
    quiz.querySelectorAll('.lm-opt').forEach(o => o.classList.remove('picked', 'correct'))
    quiz.querySelector('.lm-scoretext').innerHTML = `${icon('target')}0 / ${quiz.dataset.total}`
    quiz.classList.remove('finished')
    return
  }
  const q = opt.closest('.lm-q')
  if (q.classList.contains('answered')) return
  const right = opt.dataset.right === '1'
  q.classList.add('answered', right ? 'right' : 'wrong')
  opt.classList.add('picked')
  q.querySelectorAll('.lm-opt[data-right="1"]').forEach(o => o.classList.add('correct'))
  const answered = quiz.querySelectorAll('.lm-q.answered').length
  const score = quiz.querySelectorAll('.lm-q.right').length
  const total = Number(quiz.dataset.total)
  quiz.querySelector('.lm-scoretext').innerHTML = `${icon('target')}${score} / ${total}`
  if (answered === total) {
    quiz.classList.add('finished')
    quiz.dispatchEvent(new CustomEvent('quizdone', { bubbles: true, detail: { score, total, id: quiz.dataset.quiz } }))
  }
})
