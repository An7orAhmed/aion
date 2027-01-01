import { addApp } from '../../shell/ui/appcenter.js'
import { icon } from '../../shell/ui/icons.js'
import { $, $$, ago, api, closeLayer, debounce, drawer, empty, esc, saveAs, toast } from '../../shell/ui/core.js'
import { on, openFile, state } from '../../shell/ui/shared.js'
import { printPage } from '../../shell/ui/print.js'
import { createKeep } from '../../shell/ui/keep.js'
import { createEditor } from '../../shell/ui/editor.js'
import { md } from '../../shell/ui/md.js'
import { pageMenu } from '../../shell/ui/popmenu.js'
import { POPOUT, closeFloatingWindow, focusWindow, isWindowOpen, updateWindowMeta } from '../../shell/ui/dockwin.js'
import { continueList, cycleHeading, indentList, insertCode, insertLink, insertTable, toggleLines, toggleMark, toggleTask } from './format.js'

const PREFS_KEY = 'hub.notepad'
const LIBRARY = 'library'
const KEEP_KEY = 'hub.notepad.kept'
const SAVE_DELAY_MS = 600
const RETRY_MS = 5000
const PREVIEW_DELAY_MS = 80
const TITLE_LENGTH = 60
const MOD = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl+'
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}'’_-]*/gu
const VIEWS = [['write', 'pencil', 'Write'], ['split', 'columns', 'Split'], ['read', 'eye', 'Read']]
const TOOLS = [
  ['heading', 'heading', 'Heading', cycleHeading],
  ['bold', 'bold', `Bold (${MOD}B)`, state => toggleMark(state, '**')],
  ['italic', 'italic', `Italic (${MOD}I)`, state => toggleMark(state, '_')],
  ['strike', 'strike', 'Strikethrough', state => toggleMark(state, '~~')], null,
  ['list', 'list', 'List', state => toggleLines(state, 'list')],
  ['ordered', 'listOrdered', 'Numbered list', state => toggleLines(state, 'ordered')],
  ['task', 'checkbox', 'Checklist', state => toggleLines(state, 'task')], null,
  ['quote', 'quote', 'Quote', state => toggleLines(state, 'quote')],
  ['code', 'code', 'Code', insertCode],
  ['link', 'link', `Link (${MOD}K)`, insertLink],
  ['table', 'table', 'Table', insertTable]
]
const FORMATS = Object.fromEntries(TOOLS.filter(Boolean).map(([name, , , change]) => [name, change]))
const FORMAT_KEYS = { b: 'bold', i: 'italic', k: 'link' }

const openPads = new Map()

function readPrefs() {
  try {
    return { view: 'split', side: true, last: '', lastAt: 0, ...JSON.parse(localStorage.getItem(PREFS_KEY)) }
  } catch {
    return { view: 'split', side: true, last: '', lastAt: 0 }
  }
}

function savePrefs(change) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...change }))
  } catch {}
}

const baseName = path => path.split('/').pop()
const dirName = path => path.split('/').slice(0, -1).join('/')
const join = (...parts) => parts.filter(Boolean).join('/')
const button = (action, glyph, label, extra = '') => `<button type="button" class="np-btn" data-do="${action}" title="${label}" aria-label="${label}" ${extra}>${icon(glyph)}</button>`

const bodyHtml = isLibrary => `
  ${isLibrary ? `<div class="np-side">
    <div class="np-find"><input class="input" type="search" placeholder="Search" aria-label="Search notes" data-nodraft>${button('new', 'plus', 'New note')}</div>
    <div class="np-list"></div>
  </div>` : ''}
  <div class="np-main">
    <div class="np-bar">
      ${isLibrary ? `${button('side', 'sidebar', 'Notes')}<i class="np-sep"></i>` : ''}
      <div class="np-tools" role="toolbar" aria-label="Format">${TOOLS.map(tool => tool ? `<button type="button" class="np-btn" data-format="${tool[0]}" title="${tool[2]}" aria-label="${tool[2]}">${icon(tool[1])}</button>` : '<i class="np-sep"></i>').join('')}</div>
      <span class="np-space"></span>
      <div class="np-views" role="group" aria-label="View">${VIEWS.map(([view, glyph, label]) => `<button type="button" class="np-btn" data-view="${view}" title="${label} (${MOD}E)" aria-label="${label}">${icon(glyph)}</button>`).join('')}</div>
    </div>
    <div class="np-body"><div class="np-edit"></div><div class="np-view" tabindex="0" aria-label="Preview"><div class="np-page md"></div></div></div>
    <div class="np-foot">
      ${isLibrary ? '' : '<input class="input np-name" value="untitled.md" aria-label="File name" spellcheck="false" autocomplete="off" data-nodraft hidden>'}
      <span class="np-info np-words"></span><span class="np-info np-state" role="status"></span>
      <span class="np-space"></span>
      ${button('copy', 'copy', 'Copy')}${button('download', 'download', 'Save as')}${button('print', 'printer', `Print (${MOD}P)`)}
      ${isLibrary ? button('remove', 'trash', 'Delete') : `${button('discard', 'trash', 'Discard changes')}<button type="button" class="btn sm primary" data-do="save" title="${MOD}S">${icon('save')}Save</button>`}
    </div>
  </div>`

function createPad(el, { path = 'note.md', actions, onInput, resolveLink = () => null, resolveImage }) {
  const isPlain = /\.txt$/i.test(path)
  const body = $('.np-body', el)
  const view = $('.np-view', el)
  const page = $('.np-page', el)
  const editor = createEditor($('.np-edit', el), { path })
  const { input } = editor
  const box = $('.ce', el)
  let leader = box

  editor.setWrap(true)
  input.setAttribute('aria-label', 'Note')

  const text = () => input.value
  const selection = () => ({ value: input.value, start: input.selectionStart, end: input.selectionEnd })
  const currentView = () => body.dataset.view

  function syncScroll() {
    const follower = leader === box ? view : box
    const range = leader.scrollHeight - leader.clientHeight
    if (currentView() === 'split' && range > 0) follower.scrollTop = leader.scrollTop / range * (follower.scrollHeight - follower.clientHeight)
  }

  function paintPreview() {
    if (currentView() !== 'write') page.innerHTML = md(text(), { headingShift: 0, highlight: true, image: resolveImage })
  }

  function paintWords() {
    const words = text().match(WORD)?.length || 0
    $('.np-words', el).textContent = `${words} ${words === 1 ? 'word' : 'words'}`
  }

  const schedulePreview = debounce(() => {
    paintPreview()
    syncScroll()
  }, PREVIEW_DELAY_MS)

  function setView(next, { remember = true } = {}) {
    body.dataset.view = next
    $$('[data-view]', $('.np-views', el)).forEach(node => {
      node.classList.toggle('on', node.dataset.view === next)
      node.setAttribute('aria-pressed', String(node.dataset.view === next))
    })
    $('.np-tools', el).hidden = isPlain || next === 'read'
    paintPreview()
    if (remember) savePrefs({ view: next })
  }

  function apply(edit) {
    if (!edit) return
    const isHidden = currentView() === 'read'
    if (!isHidden) input.focus({ preventScroll: true })
    if (edit.text !== input.value.slice(edit.from, edit.to)) {
      input.setSelectionRange(edit.from, edit.to)
      if (isHidden || !input.ownerDocument.execCommand(edit.text ? 'insertText' : 'delete', false, edit.text)) {
        input.setRangeText(edit.text, edit.from, edit.to)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
    }
    input.setSelectionRange(...edit.select)
  }

  const allActions = {
    copy: async () => {
      await el.ownerDocument.defaultView.navigator.clipboard.writeText(text())
      toast('Copied')
    },
    print: () => {
      if (!text().trim()) throw new Error('Nothing to print')
      const content = isPlain ? `<pre class="np-plain">${esc(text())}</pre>` : md(text(), { headingShift: 0, highlight: true, image: resolveImage })
      return printPage(`<div class="np-page md">${content}</div>`, titleOf(text()))
    },
    ...actions
  }

  async function act(name) {
    try {
      await allActions[name]?.()
    } catch (error) {
      toast(error.message, 'bad')
    }
  }

  function followLink(event) {
    const ref = event.target.closest('.md-file-ref')
    const anchor = event.target.closest('a[href^="#"]')
    if (!ref && !anchor) return
    event.preventDefault()
    event.stopPropagation()
    if (ref) return resolveLink(ref.dataset.fileRef, Number(ref.dataset.fileLine) || 0)
    const slug = decodeURIComponent(anchor.hash.slice(1)).toLowerCase()
    $$('h1, h2, h3, h4, h5, h6', view).find(head => head.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-') === slug)?.scrollIntoView({ behavior: 'smooth' })
  }

  input.addEventListener('input', () => {
    leader = box
    paintWords()
    schedulePreview()
    onInput()
  })
  for (const pane of [box, view]) {
    for (const type of ['pointerenter', 'wheel', 'focusin']) pane.addEventListener(type, () => { leader = pane }, { passive: true })
    pane.addEventListener('scroll', () => leader === pane && syncScroll(), { passive: true })
  }
  $('.np-edit', el).addEventListener('mousedown', event => event.target === input && event.stopPropagation(), true)
  $('.np-tools', el).addEventListener('mousedown', event => event.preventDefault())
  view.addEventListener('click', event => {
    const task = event.target.closest('li.task > svg')?.parentElement
    if (task) return apply(toggleTask(text(), $$('li.task', view).indexOf(task)))
    followLink(event)
  })
  el.addEventListener('click', event => {
    const node = event.target.closest('[data-do], [data-format], .np-views [data-view]')
    if (!node || node.disabled) return
    const { do: action, format, view: next } = node.dataset
    if (action) act(action)
    if (format) apply(FORMATS[format](selection()))
    if (next) setView(next)
  })

  function onKey(event) {
    const key = event.key.toLowerCase()
    const isInput = event.target === input
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      if (key === 's') return act('save')
      if (key === 'p') return act('print')
      if (key === 'e' && !isPlain) return setView(VIEWS[(VIEWS.findIndex(([name]) => name === currentView()) + 1) % VIEWS.length][0])
      if (isInput && !isPlain && FORMAT_KEYS[key]) return apply(FORMATS[FORMAT_KEYS[key]](selection()))
      return false
    }
    if (!isInput || isPlain || event.isComposing || event.altKey) return false
    const edit = key === 'enter' && !event.shiftKey ? continueList(selection()) : key === 'tab' ? indentList(selection(), event.shiftKey) : null
    if (!edit) return false
    apply(edit)
  }
  el.addEventListener('keydown', event => {
    if (onKey(event) === false) return
    event.preventDefault()
    event.stopPropagation()
  }, true)

  if (isPlain) $('.np-views', el).hidden = true
  setView(isPlain ? 'write' : readPrefs().view, { remember: false })

  return {
    text,
    setText(value, { keepPlace = false } = {}) {
      const top = box.scrollTop
      input.value = value
      editor.refresh()
      input.setSelectionRange(0, 0)
      box.scrollTop = keepPlace ? top : 0
      if (!keepPlace) view.scrollTop = 0
      paintPreview()
      paintWords()
    },
    setState(label, isBad = false) {
      const node = $('.np-state', el)
      node.textContent = label
      node.classList.toggle('bad', isBad)
    },
    focus: () => currentView() !== 'read' && input.focus({ preventScroll: true }),
    showEditor: () => currentView() === 'read' && setView('write', { remember: false })
  }
}

const saveTextAs = (name, text, start) => saveAs(new Blob([text], { type: 'text/markdown' }), name, start)
const titleOf = text => (text.split('\n').find(line => line.trim()) || '').replace(/^[\s>#*+-]+/, '').replace(/[*_`~]{1,3}/g, '').trim().slice(0, TITLE_LENGTH)

function openWindow(key, title, onClose) {
  const el = drawer(title, bodyHtml(key === LIBRARY), {
    cls: `note-drawer${POPOUT ? ' note-cover' : ''}`,
    newWindow: true,
    onClose
  })
  if (POPOUT) {
    document.body.append(el)
    $('.dw-capsule', el).innerHTML = `<button class="dw-btn dw-close" data-act="noteClose" title="Close" aria-label="Close">${icon('x')}</button>`
  }
  return el
}

function nameWindow(el, title, path = '') {
  $('.drawer-head .t', el).textContent = title
  el.dataset.noteTitle = title
  el.dataset.notePath = path
  updateWindowMeta(el)
}

function showPad(key) {
  const pad = openPads.get(key)
  if (!pad?.el.isConnected) return null
  const page = pad.el.ownerDocument
  if (page === document) focusWindow(pad.el)
  else page.defaultView.focus()
  return pad
}

const newNoteId = () => {
  const now = new Date()
  return `${now.toLocaleString('sv').replace(/[: ]/g, '-')}-${String(now.getMilliseconds()).padStart(3, '0')}.md`
}
const noteUrl = id => `/api/notes/${encodeURIComponent(id)}`

function createLibrary() {
  const el = openWindow(LIBRARY, 'Notepad', () => {
    save()
    openPads.delete(LIBRARY)
  })
  const list = $('.np-list', el)
  const search = $('.np-find input', el)
  let notes = []
  let note = { id: newNoteId(), saved: '', isNew: true }
  let queue = Promise.resolve()
  let pendingSaves = 0
  let opening = 0
  let retry
  let hasFailed = false
  let isAtRisk = false
  const keep = createKeep(`${KEEP_KEY}:${LIBRARY}`)
  let drafts = keep.read() || {}
  const loaded = keep.readBig().then(big => { drafts = { ...big, ...drafts } }).catch(() => {})

  const isDirty = () => pad.text() !== note.saved
  const isBusy = () => isDirty() || pendingSaves > 0
  const scheduleSave = debounce(() => save(), SAVE_DELAY_MS)

  const pad = createPad(el, {
    onInput: () => {
      if (isDirty()) pad.setState('Editing')
      keepText()
      scheduleSave()
    },
    resolveImage: url => url.startsWith('data:image/') ? url : null,
    resolveLink: (path, line) => /^[/~]/.test(path) && openFile(path, { newWindow: true, line }),
    actions: {
      new: startNote,
      save: () => save(),
      side: () => {
        const side = $('.np-side', el)
        side.hidden = !side.hidden
        savePrefs({ side: !side.hidden })
      },
      download: () => saveTextAs(`${titleOf(pad.text()) || 'note'}.md`, pad.text(), state.ui.lastProject),
      remove
    }
  })

  function writeDrafts() {
    if (!Object.keys(drafts).length) return keep.drop()
    keep.write(drafts).then(() => { isAtRisk = false }, () => { isAtRisk = true })
  }

  function dropDraft(id) {
    if (!drafts[id]) return
    delete drafts[id]
    writeDrafts()
  }

  function keepText() {
    if (!isDirty()) return dropDraft(note.id)
    drafts[note.id] = { content: pad.text(), mtime: note.mtime, at: Date.now() }
    writeDrafts()
  }

  function showDraft() {
    const [id, draft] = Object.entries(drafts).sort(([, a], [, b]) => b.at - a.at)[0] || []
    if (!id || !note.isNew || pad.text()) return
    const { last, lastAt } = readPrefs()
    if (id !== last && draft.at < lastAt) return
    note = { id, saved: null, mtime: draft.mtime, isNew: !draft.mtime }
    pad.setText(draft.content)
    pad.setState('Editing')
  }

  async function saveDrafts() {
    for (const [id, { content, mtime }] of Object.entries(drafts)) {
      const latest = notes.find(other => other.id === id)
      const hasMoved = latest && latest.mtime !== mtime
      if (id === note.id) {
        if (!hasMoved) continue
        Object.assign(note, { id: newNoteId(), mtime: undefined, isNew: true })
        drafts[note.id] = { content, at: Date.now() }
      } else await api(noteUrl(hasMoved ? newNoteId() : id), { method: 'PUT', body: { content, mtime: hasMoved ? undefined : mtime } })
      dropDraft(id)
    }
    if (drafts[note.id]) await save()
  }

  function paintList() {
    list.innerHTML = notes.length ? notes.map(({ id, title, excerpt, mtime }) => `<button type="button" class="np-note ${id === note.id ? 'on' : ''}" data-note="${esc(id)}"><b class="ellipsis">${esc(title || 'Untitled')}</b><span class="ellipsis">${ago(mtime)}${excerpt ? ` · ${esc(excerpt)}` : ''}</span></button>`).join('') : empty('notebook', search.value ? 'No match' : 'No notes')
  }

  async function loadList() {
    const query = search.value
    const out = await api(`/api/notes?q=${encodeURIComponent(query)}`)
    if (query !== search.value) return
    notes = out.notes
    paintList()
  }

  function save() {
    const target = note
    const content = pad.text()
    if (content === target.saved) return queue
    const before = target.saved
    target.saved = content
    pendingSaves++
    queue = queue.then(async () => {
      try {
        const out = await api(noteUrl(target.id), { method: 'PUT', body: { content, mtime: target.mtime } })
        Object.assign(target, { mtime: out.mtime, isNew: false })
        hasFailed = false
        if (drafts[target.id]?.content === content) dropDraft(target.id)
        else if (drafts[target.id]) drafts[target.id].mtime = out.mtime
        notes = [out, ...notes.filter(({ id }) => id !== out.id)]
        paintList()
        if (note !== target) return
        savePrefs({ last: target.id, lastAt: Date.now() })
        if (!isDirty()) pad.setState('Saved')
      } catch (error) {
        if (target.saved === content) target.saved = before
        if (note === target) pad.setState('Not saved', true)
        clearTimeout(retry)
        retry = setTimeout(() => note === target && save(), RETRY_MS)
        if (!hasFailed) toast(error.message, 'bad')
        hasFailed = true
      } finally {
        pendingSaves--
      }
    })
    return queue
  }

  function show(next, content) {
    note = next
    pad.setText(content)
    pad.setState(next.isNew ? '' : 'Saved')
    paintList()
  }

  function startNote() {
    opening++
    save()
    show({ id: newNoteId(), saved: '', isNew: true }, '')
    pad.showEditor()
    pad.focus()
  }

  async function open(id) {
    const turn = ++opening
    await save()
    const { content, mtime } = await api(noteUrl(id))
    if (turn !== opening) return
    save()
    show({ id, saved: content, mtime }, content)
    savePrefs({ last: id, lastAt: Date.now() })
  }

  async function remove() {
    await save()
    const { id, isNew } = note
    const content = pad.text()
    if (isNew) return
    await api(noteUrl(id), { method: 'DELETE' })
    dropDraft(id)
    notes = notes.filter(other => other.id !== id)
    note = { id: newNoteId(), saved: '', isNew: true }
    pad.setText('')
    if (notes.length) await open(notes[0].id)
    else show(note, '')
    toast('Moved to trash', 'ok', {
      label: 'Undo',
      fn: async () => {
        try {
          await api(noteUrl(id), { method: 'PUT', body: { content } })
          if (!el.isConnected) return
          await loadList()
          await open(id)
        } catch (error) {
          toast(error.message, 'bad')
        }
      }
    })
  }

  async function refresh() {
    if (!el.isConnected || isBusy()) return
    await loadList()
    const latest = notes.find(({ id }) => id === note.id)
    if (note.isNew || !latest || latest.mtime === note.mtime) return
    const target = note
    const { content, mtime } = await api(noteUrl(target.id))
    if (note !== target || isBusy()) return
    Object.assign(target, { saved: content, mtime })
    if (content !== pad.text()) pad.setText(content, { keepPlace: true })
  }

  search.addEventListener('input', debounce(() => loadList().catch(error => toast(error.message, 'bad'))))
  list.addEventListener('click', event => {
    const { note: id } = event.target.closest('[data-note]')?.dataset || {}
    if (id && id !== note.id) open(id).catch(error => toast(error.message, 'bad'))
  })

  async function start(isFresh) {
    await loaded
    if (!isFresh) showDraft()
    await loadList()
    if (Object.keys(drafts).length) {
      await saveDrafts()
      await loadList()
    }
    if (isFresh || !note.isNew || isDirty()) return
    const { last } = readPrefs()
    const first = notes.find(({ id }) => id === last) || notes[0]
    if (first) await open(first.id)
  }

  $('.np-side', el).hidden = !readPrefs().side
  nameWindow(el, 'Notepad')
  pad.setText('')
  pad.focus()
  return { el, isAtRisk: () => isAtRisk && isBusy(), startNote, refresh, flush: save, start }
}

export function openNotepad({ isFresh = false } = {}) {
  let library = showPad(LIBRARY)
  if (!library) {
    library = createLibrary()
    openPads.set(LIBRARY, library)
    library.start(isFresh).catch(error => toast(error.message, 'bad'))
  }
  if (isFresh) library.startNote()
}

const fileKey = (project, path) => `${project}/${path}`
const keepKey = name => `${KEEP_KEY}:${name}`
const openKeeps = new Set()
const NEW_SLOTS = Array.from({ length: 9 }, (_, i) => i + 1)

function newFileKeep(project, dir) {
  const free = NEW_SLOTS.map(slot => keepKey(`${project}/${dir}/+${slot}`)).filter(name => !openKeeps.has(name))
  return free.find(name => localStorage.getItem(name)) || free[0] || keepKey(`${project}/${dir}/+${Date.now()}`)
}

const markOf = text => {
  let hash = 0
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash, 31) + text.charCodeAt(i) | 0
  return `${text.length}:${hash}`
}

function openFileWindow({ project, path = '', folder, content = '' }) {
  let key = path ? fileKey(project, path) : Symbol('draft')
  let saved = content
  let isSaving = false
  const dir = path ? dirName(path) : folder?.dir || ''
  let keepName = path ? keepKey(key) : newFileKeep(project, dir)
  let keep = createKeep(keepName)
  let isAtRisk = false
  openKeeps.add(keepName)
  const forget = () => {
    openPads.delete(key)
    openKeeps.delete(keepName)
  }
  const el = openWindow(key, path ? baseName(path) : 'New note', () => {
    if (isAtRisk && isDirty() && !window.confirm('Discard changes?')) return false
    forget()
  })
  const nameInput = $('.np-name', el)
  const saveBtn = $('[data-do="save"]', el)
  const isDirty = () => pad.text() !== saved
  const fullPath = url => /^[/~]/.test(url) ? url : join(project, dir, url.replace(/^\.\//, ''))

  const pad = createPad(el, {
    path: path || undefined,
    onInput: () => {
      keepText()
      paintState()
    },
    resolveImage: url => {
      if (url.startsWith('data:image/')) return url
      if (/^([a-z]+:|\/\/)/i.test(url)) return null
      return `/api/open/raw?path=${encodeURIComponent(fullPath(url))}`
    },
    resolveLink: (ref, line) => openFile(fullPath(ref), { newWindow: true, line }),
    actions: {
      save,
      discard,
      download: () => saveTextAs(path ? baseName(path) : fileName(), pad.text(), join(project, dir))
    }
  })

  function fileName() {
    const name = nameInput.value.trim() || 'untitled'
    return /\.[^.]+$/.test(name) ? name : `${name}.md`
  }

  function keepText() {
    if (!isDirty()) return keep.drop()
    keep.write({ text: pad.text(), base: markOf(saved), name: nameInput.value }).then(() => { isAtRisk = false }, () => { isAtRisk = true })
  }

  function showKept(kept) {
    if (typeof kept?.text !== 'string' || isDirty()) return
    pad.setText(kept.text)
    if (!path && kept.name) nameInput.value = kept.name
    if (kept.base !== markOf(saved)) toast('The file has changed since. Discard shows the new one', 'bad')
    paintState()
  }

  function discard() {
    const text = pad.text()
    pad.setText(saved)
    keep.drop()
    paintState()
    toast('Discarded', 'ok', {
      label: 'Undo',
      fn: () => {
        if (!el.isConnected || isDirty()) return
        pad.setText(text)
        keepText()
        paintState()
      }
    })
  }

  function paintState() {
    $('[data-do="discard"]', el).disabled = isSaving || !isDirty()
    pad.setState(isDirty() ? 'Not in the file yet' : path ? 'Saved' : '')
    saveBtn.disabled = isSaving || !isDirty()
  }

  async function createFile() {
    const { name } = await api('/api/media/op', { method: 'POST', body: { op: 'mkfile', project, path: dir, name: fileName() } })
    path = join(dir, name)
    openPads.delete(key)
    key = fileKey(project, path)
    openPads.set(key, entry)
    keep.drop()
    openKeeps.delete(keepName)
    keepName = keepKey(key)
    openKeeps.add(keepName)
    keep = createKeep(keepName)
    paintName()
  }

  async function save() {
    if (isSaving || !isDirty()) return
    isSaving = true
    paintState()
    try {
      if (!path) await createFile()
      const text = pad.text()
      await api('/api/open/text', { method: 'PUT', body: { path: join(project, path), content: text } })
      saved = text
      keepText()
      folder?.reload?.()
    } finally {
      isSaving = false
      paintState()
    }
  }

  function paintName() {
    nameInput.hidden = Boolean(path)
    nameWindow(el, path ? baseName(path) : 'New note', join(project, path || dir))
  }

  const entry = { el, isAtRisk: () => isAtRisk && isDirty(), forget }
  openPads.set(key, entry)
  paintName()
  pad.setText(content)
  paintState()
  showKept(keep.read())
  keep.readBig().then(showKept).catch(() => {})
  nameInput.addEventListener('input', keepText)
  if (!path) pad.showEditor()
  pad.focus()
}

export const isNote = path => /\.(md|markdown|mdx|txt)$/i.test(path)

export const newNoteFile = folder => openFileWindow({ project: folder.project, folder })

export async function openNoteFile({ project, path, folder }) {
  if (showPad(fileKey(project, path))) return
  try {
    const file = await api(`/api/open/text?${new URLSearchParams({ path: join(project, path) })}`)
    if (file.content == null) throw new Error(file.isTooLarge ? 'File too large' : 'Not a text file')
    if (!showPad(fileKey(project, path))) openFileWindow({ project, path, folder, content: file.content })
  } catch (error) {
    toast(error.message, 'bad')
  }
}

on('noteOpen', () => openNotepad())
on('noteNew', el => {
  const { project, dir = '' } = el.dataset
  if (project) newNoteFile({ project, dir })
  else openNotepad({ isFresh: true })
})
on('noteClose', el => {
  const box = el.closest('.note-drawer')
  const [key, pad] = [...openPads].find(([, open]) => open.el === box) || []
  if (pad?.isAtRisk() && !window.confirm('Discard changes?')) return
  pad?.flush?.()
  pad?.forget?.()
  openPads.delete(key)
  if (closeFloatingWindow(box, { force: true })) return
  if ($('#layer').contains(box)) closeLayer()
  else box.remove()
})

addEventListener('focus', () => openPads.get(LIBRARY)?.refresh().catch(() => {}))
document.addEventListener('visibilitychange', () => document.hidden && openPads.get(LIBRARY)?.flush())
addEventListener('beforeunload', event => {
  const open = [...openPads.values()].filter(pad => pad.el.isConnected)
  open.forEach(pad => pad.flush?.())
  if (open.some(pad => pad.isAtRisk())) event.preventDefault()
})

pageMenu.push({ icon: 'notebook', label: 'New note', run: () => openNotepad({ isFresh: true }) })
addApp({ act: 'noteOpen', icon: 'notebook', label: 'Notepad', group: 'Create', isOn: () => isWindowOpen(({ kind }) => kind === 'note') })
