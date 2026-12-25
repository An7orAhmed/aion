import { esc, api } from '../../shell/ui/core.js'

const cmdCache = new Map()
const CMD_TTL = 60000
let optsCache = null
let optsReq = null

async function getCommands(agent, project) {
  const key = `${agent || 'claude'}|${project || ''}`
  const hit = cmdCache.get(key)
  if (hit && Date.now() - hit.at < CMD_TTL) return hit.list
  const q = new URLSearchParams({ agent: agent || 'claude' })
  if (project) q.set('project', project)
  const list = await api(`/api/runs/commands?${q}`).catch(() => [])
  cmdCache.set(key, { list, at: Date.now() })
  return list
}

function getOpts() {
  if (optsCache) return Promise.resolve(optsCache)
  optsReq ??= api('/api/runs/options').then(o => (optsCache = o)).catch(() => null).finally(() => { optsReq = null })
  return optsReq
}

function argSuggestions(cmd, q, agent, opts) {
  if (!opts) return []
  const filter = list => list.filter(x => !q || x.value.toLowerCase().includes(q.toLowerCase()))
  if (cmd === 'effort') {
    const items = ['default', ...(opts.efforts?.[agent] || [])].map(v => ({ label: v, value: v, desc: v === 'default' ? 'Use agent default' : 'Think level', source: 'arg', insert: `/effort ${v}`, instant: true }))
    return filter(items)
  }
  if (cmd === 'permission' || cmd === 'mode') {
    const items = (opts.permissions?.[agent] || []).map(v => ({ label: v, value: v, desc: 'Permission mode', source: 'arg', insert: `/permission ${v}`, instant: true }))
    return filter(items)
  }
  if (cmd === 'model') {
    const models = [...new Set((opts.providers || []).filter(p => p.agent === agent).flatMap(p => p.models || []))]
    const items = ['default', ...models].map(v => ({ label: v, value: v, desc: v === 'default' ? 'Reset to default model' : 'Model', source: 'arg', insert: `/model ${v}`, instant: true }))
    return filter(items)
  }
  return []
}

export function bindSlashCommands(textarea, { getAgent, getProject, placement = 'above', allowHub = true, onSubmit } = {}) {
  if (!textarea || textarea.dataset.slashBound) return
  textarea.dataset.slashBound = '1'
  let menu = null
  let items = []
  let active = 0
  let token = 0

  const close = () => {
    if (!menu) return
    menu.remove()
    menu = null
    items = []
    active = 0
  }

  const place = () => {
    if (!menu) return
    const r = textarea.getBoundingClientRect()
    const w = Math.min(Math.max(r.width, 280), window.innerWidth - 16)
    const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8))
    menu.style.width = `${w}px`
    menu.style.left = `${left}px`
    if (placement === 'above') {
      menu.style.bottom = `${Math.max(8, window.innerHeight - r.top + 6)}px`
      menu.style.top = 'auto'
    } else {
      menu.style.top = `${Math.min(window.innerHeight - 80, r.bottom + 6)}px`
      menu.style.bottom = 'auto'
    }
  }

  const paint = () => {
    if (!items.length) return close()
    if (!menu) {
      menu = document.createElement('div')
      menu.className = 'slash-menu'
      menu.setAttribute('role', 'listbox')
      menu.addEventListener('mousedown', e => {
        const row = e.target.closest('[data-si]')
        if (!row) return
        e.preventDefault()
        apply(Number(row.dataset.si), false)
      })
      document.body.append(menu)
    }
    if (active >= items.length) active = 0
    if (active < 0) active = items.length - 1
    menu.innerHTML = items.map((it, i) => `
      <div class="slash-item ${i === active ? 'on' : ''}" data-si="${i}" role="option" aria-selected="${i === active}">
        <span class="slash-name mono">${esc(it.label)}</span>
        ${it.args ? `<span class="slash-args mono">${esc(it.args)}</span>` : ''}
        <span class="slash-desc ellipsis">${esc(it.desc)}</span>
        <span class="slash-src">${esc(it.source)}</span>
      </div>`).join('')
    place()
    menu.querySelector('.slash-item.on')?.scrollIntoView({ block: 'nearest' })
  }

  const apply = (idx, fromEnter) => {
    const it = items[idx]
    if (!it) return
    const val = it.insert
    textarea.value = val
    textarea.setSelectionRange(val.length, val.length)
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    close()
    if (fromEnter && it.instant && onSubmit) onSubmit()
    else if (it.args && !it.instant) update()
  }

  const update = async () => {
    const val = textarea.value
    const caret = textarea.selectionStart ?? val.length
    const before = val.slice(0, caret)
    if (!before.startsWith('/') || before.includes('\n')) return close()
    const agent = getAgent?.() || 'claude'
    const project = getProject?.() || ''
    const seq = ++token
    const argMatch = /^\/([a-zA-Z0-9_-]+)\s+(.*)$/.exec(before)
    if (argMatch) {
      const cmd = argMatch[1].toLowerCase()
      if (!allowHub || !['effort', 'permission', 'mode', 'model'].includes(cmd)) return close()
      const opts = await getOpts()
      if (seq !== token || !textarea.isConnected) return
      items = argSuggestions(cmd, argMatch[2].trim(), agent, opts).slice(0, 12)
      active = 0
      return paint()
    }
    const q = before.slice(1).toLowerCase()
    const all = await getCommands(agent, project)
    if (seq !== token || !textarea.isConnected) return
    const filtered = all
      .filter(c => allowHub || c.source !== 'hub')
      .filter(c => !q || c.name.toLowerCase().includes(q) || c.desc.toLowerCase().includes(q))
      .sort((a, b) => {
        const as = a.name.toLowerCase().startsWith(q) ? 0 : 1
        const bs = b.name.toLowerCase().startsWith(q) ? 0 : 1
        return as - bs
      })
      .slice(0, 14)
      .map(c => ({
        label: `/${c.name}`,
        args: c.args,
        desc: c.desc,
        source: c.source,
        instant: c.instant,
        insert: c.instant ? `/${c.name}` : `/${c.name} `
      }))
    items = filtered
    active = 0
    paint()
  }

  textarea.addEventListener('input', update)
  textarea.addEventListener('click', update)
  textarea.addEventListener('blur', () => setTimeout(close, 120))
  textarea.addEventListener('keydown', e => {
    if (!menu || !items.length) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      active = (active + 1) % items.length
      return paint()
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      active = (active - 1 + items.length) % items.length
      return paint()
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      return close()
    }
    if (e.key === 'Tab') {
      e.preventDefault()
      return apply(active, false)
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return apply(active, true)
    }
  }, true)
}
