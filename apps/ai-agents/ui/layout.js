import { icon } from '../../shell/ui/icons.js'
import { ago, esc } from '../../shell/ui/core.js'
import { avatar, pageOptions } from '../../shell/ui/shared.js'

export function aiPage(names, options = {}) {
  for (const name of [names].flat()) pageOptions[name] = { layout: () => 'ai-page', ...options }
}

export const count = value => `<span class="ai-count">${value}</span>`

export const panel = (glyph, title, body, { size = '', total, tools = '', id = '', cls = '' } = {}) => `<section class="card ai-panel ${size} ${cls}" ${id ? `id="${id}"` : ''}>
  <h3>${icon(glyph)}<span class="ellipsis">${esc(title)}</span>${total === undefined ? '' : count(total)}<span class="sp"></span>${tools}</h3>
  ${body}
</section>`

export const strip = cells => `<div class="card ai-strip">${cells.filter(Boolean).map(({ glyph, label, value, note = '', href }) => `<${href ? `a href="#/${href}"` : 'div'} class="ai-cell" title="${esc(label)}">
  <span class="ai-key">${icon(glyph)}<span class="ellipsis">${esc(label)}</span></span><b class="ellipsis">${value}</b><span class="ai-note ellipsis">${note || '&nbsp;'}</span>
</${href ? 'a' : 'div'}>`).join('')}</div>`

export const seg = (act, key, items, active, label) => `<div class="tabs ai-seg" role="group" aria-label="${esc(label)}">${items.map(([id, text, glyph, title = '']) => `<button type="button" class="tab ${id === active ? 'on' : ''}" data-act="${act}" data-${key}="${esc(id)}" aria-pressed="${id === active}" ${title ? `title="${esc(title)}" aria-label="${esc(title)}"` : ''}>${glyph ? icon(glyph) : ''}${text ? `<span>${esc(text)}</span>` : ''}</button>`).join('')}</div>`

export const pill = (act, key, id, active, inner) => `<button type="button" class="chip ${id === active ? 'on' : ''}" data-act="${act}" data-${key}="${esc(id)}" aria-pressed="${id === active}">${inner}</button>`

export const bar = (...parts) => `<div class="ai-bar">${parts.join('')}</div>`
export const gap = '<span class="sp"></span>'

export const agentCard = (a, { badge = '', isOff = false } = {}) => `<a class="card click ai-agent ${isOff ? 'off' : ''}" href="#/agents/${a.id}" title="${esc(a.root)}">
  ${avatar(a)}<div class="col"><b class="ellipsis">${esc(a.name)}</b><div class="chips">${badge}</div></div>
</a>`

export const fileRow = (file, glyph) => `<div class="item" data-act="openMem" data-path="${esc(file.path)}" data-title="${esc(file.label)}">${icon(glyph, 'muted')}<span class="ellipsis ai-grow">${esc(file.label)}</span><span class="small muted">${ago(file.mtime)}</span><button class="btn sm icon danger play" data-act="memDelete" data-path="${esc(file.path)}" title="Delete" aria-label="Delete ${esc(file.label)}">${icon('trash')}</button></div>`

export const groupRows = (groups, glyphOf) => Object.entries(groups).map(([name, files]) => `<div class="ai-group"><span class="ellipsis" title="${esc(name)}">${esc(name)}</span>${count(files.length)}</div>${files.map(file => fileRow(file, glyphOf(file, name))).join('')}`).join('')
