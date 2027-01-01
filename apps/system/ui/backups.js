import { icon } from '../../shell/ui/icons.js'
import { fileIcon } from '../../shell/ui/types.js'
import { $, api, esc, ago, bytes, run, confirmBox, drawer, loading, empty } from '../../shell/ui/core.js'
import { pages, top, on, state, bindSearch } from '../../shell/ui/shared.js'

const PAGE_SIZES = [12, 24, 48, 96]
const SIZE_KEY = 'hub.backupsize'
const TABS = [['backups', 'archive', 'Backups'], ['trash', 'trash', 'Trash']]

let pageNumber = 1
let shownQuery = ''
let refreshGrid = () => {}

const savedSize = () => {
  const saved = Number(localStorage.getItem(SIZE_KEY))
  return PAGE_SIZES.includes(saved) ? saved : 24
}

const tabOf = () => state.ui.backupTab === 'trash' ? 'trash' : 'backups'
const stampTime = stamp => new Date(stamp.replace(/T(\d+)-(\d+)-(\d+)-(\d+)Z/, 'T$1:$2:$3.$4Z')).getTime()

const card = ({ glyph, title, sub, time, size, actions }) => `<article class="card bk-card">
  <div class="bk-head"><span class="bk-ic">${glyph}</span><div class="col"><b class="ellipsis" title="${esc(title)}">${esc(title)}</b><span class="small muted mono ellipsis" title="${esc(sub)}">${esc(sub)}</span></div></div>
  <div class="chips"><span class="chip" title="${esc(new Date(time).toLocaleString())}">${icon('clock')}${ago(time)}</span><span class="chip">${icon('disk')}${bytes(size)}</span></div>
  <div class="bk-actions">${actions}</div>
</article>`

const backupCard = ({ id, original, stamp, size }) => {
  const cut = original.lastIndexOf('/')
  const data = `data-id="${esc(id)}" data-name="${esc(original)}"`
  return card({
    glyph: fileIcon(original.slice(cut + 1)),
    title: original.slice(cut + 1),
    sub: original.slice(0, cut),
    time: stampTime(stamp),
    size,
    actions: `<button class="btn sm" data-act="bkView" ${data}>${icon('eye')}View</button><button class="btn sm" data-act="bkRestore" ${data}>${icon('restore')}Restore</button>`
  })
}

const trashCard = ({ id, label, items, time, size, restorable }) => card({
  glyph: icon('trash'),
  title: label,
  sub: items.join(' · ') || id,
  time,
  size,
  actions: `${restorable ? `<button class="btn sm" data-act="trashRestore" data-id="${esc(id)}">${icon('restore')}Restore</button>` : ''}<button class="btn sm danger" data-act="trashPurge" data-id="${esc(id)}" title="Delete forever">${icon('x')}Delete</button>`
})

const VIEWS = {
  backups: { url: '/api/backups', card: backupCard, text: item => item.original, search: 'Search backups', none: ['archive', 'No backups yet'] },
  trash: { url: '/api/trash', card: trashCard, text: item => `${item.label} ${item.items.join(' ')}`, search: 'Search trash', none: ['trash', 'Trash is empty'] }
}

function pageButtons(count) {
  const near = [1, count, pageNumber - 1, pageNumber, pageNumber + 1].filter(page => page >= 1 && page <= count)
  const shown = [...new Set(near)].sort((a, b) => a - b)
  return shown.map((page, index) => `${index && page - shown[index - 1] > 1 ? '<span class="muted">…</span>' : ''}<button class="btn sm bk-page ${page === pageNumber ? 'on' : ''}" data-act="bkPage" data-page="${page}" ${page === pageNumber ? 'aria-current="page"' : ''} aria-label="Page ${page}">${page}</button>`).join('')
}

function pager(total, size) {
  const count = Math.ceil(total / size)
  const first = (pageNumber - 1) * size + 1
  return `<nav class="bk-pager" aria-label="Pages">
    <span class="small muted">${first} to ${Math.min(total, first + size - 1)} of ${total}</span>
    <div class="bk-pages">
      <button class="btn sm icon" data-act="bkPage" data-page="${pageNumber - 1}" title="Previous" aria-label="Previous" ${pageNumber === 1 ? 'disabled' : ''}>${icon('left')}</button>
      ${pageButtons(count)}
      <button class="btn sm icon" data-act="bkPage" data-page="${pageNumber + 1}" title="Next" aria-label="Next" ${pageNumber === count ? 'disabled' : ''}>${icon('right')}</button>
    </div>
    <select id="bksize" aria-label="Cards per page">${PAGE_SIZES.map(value => `<option value="${value}" ${value === size ? 'selected' : ''}>${value} per page</option>`).join('')}</select>
  </nav>`
}

pages.backups = async main => {
  const tab = tabOf()
  const view = VIEWS[tab]
  const tabs = `<div class="tabs">${TABS.map(([id, glyph, label]) => `<button class="tab ${id === tab ? 'on' : ''}" data-act="backupTab" data-tab="${id}">${icon(glyph)}${label}</button>`).join('')}</div>`
  main.innerHTML = top('Backups', { search: view.search, isSticky: true }) + `<div class="bk-bar">${tabs}<div class="chips" id="bkinfo"></div></div><div id="bk">${loading()}</div>`
  const box = $('#bk', main)
  const list = await api(view.url).catch(error => ({ error: error.message }))
  if (!box.isConnected) return
  if (list.error) return (box.innerHTML = empty('alert', list.error))

  const render = () => {
    const query = (state.ui.q || '').trim().toLowerCase()
    if (query !== shownQuery) pageNumber = 1
    shownQuery = query
    const found = query ? list.filter(item => view.text(item).toLowerCase().includes(query)) : list
    const size = savedSize()
    pageNumber = Math.max(1, Math.min(pageNumber, Math.ceil(found.length / size)))
    $('#bkinfo', main).innerHTML = found.length ? `<span class="chip">${found.length} item${found.length === 1 ? '' : 's'}</span><span class="chip">${bytes(found.reduce((sum, item) => sum + item.size, 0))}</span>${tab === 'trash' ? `<button class="btn sm danger" data-act="trashPurge" data-id="*">${icon('trash')}Empty trash</button>` : ''}` : ''
    box.innerHTML = found.length ? `<div class="bk-grid">${found.slice((pageNumber - 1) * size, pageNumber * size).map(view.card).join('')}</div>${pager(found.length, size)}` : empty(...(query ? ['search', 'No match'] : view.none))
    $('#bksize', box)?.addEventListener('change', event => {
      const firstShown = (pageNumber - 1) * size
      localStorage.setItem(SIZE_KEY, event.target.value)
      pageNumber = Math.floor(firstShown / Number(event.target.value)) + 1
      render()
    })
  }
  refreshGrid = render
  render()
  bindSearch(render)
}

const reload = () => location.hash.startsWith('#/backups') && pages.backups($('#main'))

on('bkPage', el => {
  pageNumber = Number(el.dataset.page)
  refreshGrid()
  const main = $('#main')
  if (main) main.scrollTop = 0
  else scrollTo(0, 0)
  $('.bk-page.on')?.focus({ preventScroll: true })
})

on('backupTab', el => {
  state.ui.backupTab = el.dataset.tab
  pageNumber = 1
  reload()
})

on('trashRestore', async el => {
  await run(api('/api/trash/restore', { method: 'POST', body: { id: el.dataset.id } }), 'Restored')
  state.agents = await api('/api/agents')
  reload()
})

on('trashPurge', async el => {
  const all = el.dataset.id === '*'
  if (!await confirmBox(all ? 'Empty trash' : 'Delete forever', all ? 'Delete everything in trash? This cannot be undone.' : 'Delete this item for good? This cannot be undone.')) return
  await run(api('/api/trash/purge', { method: 'POST', body: { id: el.dataset.id } }), 'Deleted')
  reload()
})

on('bkView', async el => {
  const box = drawer(el.dataset.name, loading())
  const backup = await api(`/api/backups/view?id=${encodeURIComponent(el.dataset.id)}`).catch(error => ({ error: error.message }))
  const body = $('.drawer-body', box)
  if (body) body.innerHTML = backup.error ? empty('alert', backup.error) : `<pre class="code">${esc(backup.content)}</pre>`
})

on('bkRestore', async el => {
  if (!await confirmBox('Restore backup', `Replace ${el.dataset.name} with this copy? The current file is backed up first.`, 'Restore')) return
  await run(api('/api/backups/restore', { method: 'POST', body: { id: el.dataset.id } }), 'Restored')
  reload()
})
