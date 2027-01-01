import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, debounce, bytes, ago, usd, run, toast, confirmBox, modal, closeLayer, loading, empty } from '../../shell/ui/core.js'
import { promptBox, sendButton } from '../../shell/ui/promptbox.js'
import { on, handlers, openFile, state, dot, agentName, wrapBtn, bindWrap } from '../../shell/ui/shared.js'
import { subscribe, allProcs, allRuns, getSystem, allExternal, ACTIVE, markRead, isRead } from '../../shell/ui/live.js'
import { badgeHtml, paintBadge } from '../../shell/ui/navbadge.js'
import { gitBadge, procsBadge, runsBadge, tasksBadge } from '../../shell/shared/badges.js'
import { openNewRun, openRunDrawer, PERM_LABELS, effortSelect, modelSelect } from '../../ai-agents/ui/runs.js'
import { bindSlashCommands } from '../../ai-agents/ui/slash.js'
import { projectAgent, agentPrefs, saveAiPrefs } from '../../ai-agents/ui/aiprefs.js'
import { typeBadge, fileIcon } from '../../shell/ui/types.js'
import { createEditor, askPrompt, detectLang } from '../../shell/ui/editor.js'
import { md } from '../../shell/ui/md.js'
import { wasDictated } from '../../dictation/ui/index.js'
import { attachButton, attachList, bindAttach } from '../../ai-agents/ui/attach.js'
import { uartTab, holdsUart, leaveUart, FIRMWARE } from '../../firmware/ui/uart.js'
import { adbTargets, devicesTab, holdsDevices, leaveDevices, loadAdbTargets } from '../../devices/ui/devices.js'
import { openDiffView, openResolver } from '../../git/ui/diffview.js'
import { mountMedia, holdsMedia, mediaPathFor } from '../../files/ui/media.js'
import { fileKind } from '../../files/shared/kinds.js'
import { fileList } from '../../files/ui/fileops.js'
import { askGitCredentials } from '../../git/ui/gitauth.js'
import { POPOUT, closeFloatingWindow, dockWinBtns, ensurePopupHandles, findWindowByKey, focusWindow, focusWindowByKey, setPopup } from '../../shell/ui/dockwin.js'
import { openPopMenu } from '../../shell/ui/popmenu.js'

export const TERMINAL_ACT = /Win/.test(navigator.platform) ? 'ppOpenApp' : 'termOpen'
const TABS = [['run', 'play', 'Run'], ['files', 'folder', 'Files'], ['git', 'branch', 'Git'], ['logs', 'terminal', 'Logs'], ['ai', 'sparkles', 'AI'], ['tasks', 'checkbox', 'Tasks'], ['disk', 'broom', 'Disk']]
const UART_TAB = ['uart', 'cable', 'UART']
const DEVICES_TAB = ['devices', 'phone', 'Devices']
const MEDIA_TAB = ['media', 'images', 'Media']
const KAGGLE_TAB = ['kaggle', 'kaggle', 'Kaggle']
const tabsFor = p => p.types.includes('kaggle') ? [KAGGLE_TAB, ...TABS.filter(t => t[0] !== 'run' || p.commands.length)] : p.types.includes('media') ? [MEDIA_TAB, ...TABS.filter(t => t[0] !== 'run' || p.commands.length)] : p.types.some(t => FIRMWARE.includes(t)) ? [TABS[0], UART_TAB, ...TABS.slice(1)] : p.types.some(t => ['flutter', 'android'].includes(t)) ? [TABS[0], DEVICES_TAB, ...TABS.slice(1)] : TABS
const RISK = { safe: ['ok', 'Safe'], redownload: ['', 'Re-download'], caution: ['bad', 'Careful'] }
const KIND = { cache: 'Cache', build: 'Build', deps: 'Packages' }
const GROUPS = [['firmware', 'Firmware'], ['design', 'Design'], ['serve', 'Serve'], ['task', 'Tasks'], ['setup', 'Setup']]
const TASK_STATS = [['all', 'list', 'Total'], ['done', 'checkbox', 'Done'], ['left', 'square', 'Left'], ['follow', 'target', 'Follow-ups']]
let hooks = {}
let current = null
let activePanel = null
let devicesCache = null
let serialCache = null
let serialAt = 0
let adbAt = 0
const gitStates = new Map()
const shownProcs = new Map()
const HOLDERS = { media: holdsMedia, uart: holdsUart, devices: holdsDevices }
const aiFiles = new Map()

export const panelOn = h => {
  hooks = h
}

const rootPanel = () => activePanel?.isConnected ? activePanel : $('#ppanel')
const panelsOf = (path, tab) => $$('.ppanel[data-project]').filter(panel => !panel.hidden && panel.dataset.project === path && panel.dataset.tab === tab)
const tabKey = (path, tab) => `tab:${path}:${tab}`
const tabWindow = (path, tab) => findWindowByKey(tabKey(path, tab))?.el

function isShown(p, tab, el) {
  const panel = el.closest('.ppanel')
  return el.isConnected && panel?.dataset.project === p.path && panel.dataset.tab === tab
}

function setActive(panel) {
  activePanel = panel
  current = panel.dataset.project || null
  if (panel.dataset.tab) state.ui.panelTab = panel.dataset.tab
}

function activate(panel) {
  setActive(panel)
  const p = project()
  const holds = HOLDERS[panel.dataset.tab]
  if (p && holds && !holds($('.pp-body', panel))) renderBody(p, panel)
}

const busyBox = text => `<div class="pp-loading"><div class="spin"></div><span>${esc(text)}</span></div>`
const procsOf = p => allProcs().filter(x => x.project === p.path)
const latestFor = (p, cmdId) => procsOf(p).find(x => x.commandId === cmdId)

function tabBadges(p) {
  const { failed, running } = procsBadge(procsOf(p), isRead, allExternal().filter(x => x.project === p.path))
  return { run: running, logs: failed, git: gitBadge(p.git), ai: runsBadge(allRuns().filter(r => r.project === p.path), isRead), tasks: tasksBadge(p.tasks) }
}

function paintTabBadges() {
  for (const panel of $$('.ppanel[data-project]')) {
    const p = hooks.getData?.()?.projects.find(x => x.path === panel.dataset.project)
    if (!p) continue
    const badges = tabBadges(p)
    for (const tab of $$('.pp-tabs .tab', panel)) paintBadge(tab, badges[tab.dataset.tab])
  }
}

function windowHeader(p, [, ic, label]) {
  return `<div class="pp-head">
    <span class="pp-tabicon">${icon(ic)}</span>
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis" style="font-size:15px">${esc(label)}</b><span class="small muted ellipsis" title="${esc(p.path)}">${esc(p.name)}</span></div>
    <span class="pp-headacts"></span>
    ${dockWinBtns({ closeAct: 'homeClose' })}
  </div>`
}

function header(p, openTab) {
  const badges = tabBadges(p)
  return `<div class="pp-head">
    ${typeBadge(p.types[0], 'lg')}
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis" style="font-size:15px">${esc(p.name)}</b><span class="row pp-path"><span class="small muted ellipsis mono">${esc(p.path)}</span><button class="pp-copy" data-act="ppCopyPath" title="Copy path">${icon('copy')}</button></span></div>
    <span class="pp-headacts" id="ppheadacts"></span>
    ${p.types.some(type => type === 'circuit' || type === 'enclosure') ? `<button class="btn icon" data-act="ppDesign" data-path="${esc(p.path)}" title="Design canvas">${icon('layers')}</button>` : ''}
    ${p.types.includes('media') ? `<button class="btn icon" data-act="mdPage" data-path="${esc(p.path)}" data-tip="Open in page" aria-label="Open in page">${icon('expand')}</button>` : ''}
    ${dockWinBtns({ closeAct: 'homeClose' })}
  </div>
  ${subHtml(p)}
  <div class="tabs pp-tabs">${tabsFor(p).map(([id, ic, label]) => `<button class="tab ${openTab === id ? 'on' : ''}" data-act="ppTab" data-tab="${id}" title="${label}">${icon(ic)}<span>${label}</span>${badgeHtml(badges[id])}</button>`).join('')}</div>`
}

function subHtml(p) {
  const g = p.git
  return `<div class="pp-sub chips"><div class="pp-chips">
    ${p.types.map(t => `<span class="chip">${esc(t)}</span>`).join('')}
    ${(p.tools || []).filter(t => !p.types.includes(t.name)).map(t => t.missing ? `<span class="chip bad" title="Not installed · needed for ${esc(t.via)}">${icon('alert')}${esc(t.name)}</span>` : `<span class="chip on" title="Detected from ${esc(t.via)}">${icon('wrench')}${esc(t.name)}</span>`).join('')}
    ${g?.branch ? `<span class="chip">${icon('branch')}${esc(g.branch)}${g.ahead ? ` ↑${g.ahead}` : ''}${g.behind ? ` ↓${g.behind}` : ''}</span>` : ''}
    ${g?.changed ? `<span class="chip on">±${g.changed}</span>` : ''}
    ${p.cost ? `<span class="chip">${usd(p.cost)}</span>` : ''}
    </div><div class="pp-apps">
    <button class="btn sm icon" data-act="ppOpenApp" data-app="vscode" title="VS Code">${icon('code')}</button>
    <button class="btn sm icon" data-act="ppOpenApp" data-app="finder" title="Finder">${icon('folder')}</button>
    <button class="btn sm icon" data-act="${TERMINAL_ACT}" data-app="terminal" data-path="${esc(p.path)}" title="Terminal">${icon('terminal')}</button>
    <button class="btn sm icon" data-act="homeHide" data-path="${esc(p.path)}" title="Hide from canvas">${icon('eye')}</button>
  </div></div>`
}

const webKey = (p, c) => `hub.web.${p.path}|${c.id}`

export function webPref(p, c) {
  try {
    return { port: c.web.port, lan: false, ...JSON.parse(localStorage.getItem(webKey(p, c)) || '{}') }
  } catch {
    return { port: c.web.port, lan: false }
  }
}

function saveWebPref(p, c, patch) {
  try {
    localStorage.setItem(webKey(p, c), JSON.stringify({ ...webPref(p, c), ...patch }))
  } catch {}
}

function webFields(p, c, running) {
  const w = webPref(p, c)
  const dis = running ? 'disabled' : ''
  return `<input class="input mono pp-port" type="number" min="1" max="65535" value="${w.port}" data-web="${esc(c.id)}" title="Port" ${dis}>
    <label class="chip pp-lan ${w.lan ? 'on' : ''}" title="Expose in LAN"><input type="checkbox" data-weblan="${esc(c.id)}" ${w.lan ? 'checked' : ''} ${dis}>${icon('globe')}LAN</label>`
}

function cmdRow(p, c) {
  const last = latestFor(p, c.id)
  const running = last?.status === 'running'
  const devices = c.device ? `<select class="pp-device" data-nodrag>${(devicesCache || []).map(d => `<option value="${esc(d.id)}" ${d.id === state.ui.flutterDevice ? 'selected' : ''}>${esc(d.name)}</option>`).join('') || '<option value="">Loading devices…</option>'}</select>` : ''
  const adb = c.adb ? `<select class="pp-device pp-adb" data-nodrag title="Device"><option value="">All devices</option>${adbTargets().map(d => `<option value="${esc(d.serial)}" ${d.serial === state.ui.adbDevice ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : ''
  const serial = c.serial ? `<select class="pp-device pp-serial" data-nodrag title="Serial port"><option value="">Auto port</option>${(serialCache || []).map(d => `<option value="${esc(d.id)}" ${d.id === state.ui.serialPort ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select>` : ''
  return `<div class="pp-cmd ${running ? 'running' : ''}">
    <div class="col" style="flex:1;min-width:0">
      <div class="row" style="gap:6px"><b>${esc(c.label)}</b>${c.needed ? '<span class="chip bad">needed</span>' : ''}${c.custom ? `<button class="btn sm icon" data-act="ppCmdDel" data-label="${esc(c.label)}" title="Remove">${icon('x')}</button>` : ''}
        ${last ? `<span class="chip ${running ? 'ok' : last.status === 'failed' ? 'bad' : ''}" data-act="ppShowLog" data-proc="${last.id}" style="cursor:pointer">${running ? '<span class="live-dot"></span>' : ''}${esc(last.status)}</span>` : ''}</div>
      <span class="small muted mono ellipsis" title="${esc(c.cmd)}">${esc(c.cmd)}</span>
      ${running && (last.urls.length || last.lanUrl) ? `<div class="chips" style="margin-top:4px">${last.lanUrl ? `<a class="chip ok" href="${esc(last.lanUrl)}" target="_blank" rel="noopener" title="LAN">${icon('live')}${esc(last.lanUrl.replace(/^https?:\/\//, ''))}</a>` : ''}${last.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>` : ''}
    </div>
    ${devices}${adb}${serial}
    ${c.web ? webFields(p, c, running) : ''}
    ${running && c.interactive ? `<button class="btn sm" data-act="ppInput" data-proc="${last.id}" data-text="r" title="Hot reload">r</button><button class="btn sm" data-act="ppInput" data-proc="${last.id}" data-text="R" title="Hot restart">R</button>` : ''}
    ${running ? `<button class="btn sm danger" data-act="ppStop" data-proc="${last.id}">${icon('stop')}</button>` : `<button class="btn sm primary" data-act="ppStart" data-cmd="${esc(c.id)}">${icon('play')}</button>`}
  </div>`
}

function extRow(x, withProject = false) {
  return `<div class="pp-cmd running">
    <div class="col" style="flex:1;min-width:0">
      <div class="row" style="gap:6px"><b class="ellipsis">${esc(x.self ? 'AION' : x.command)}${withProject ? ` · ${esc(x.project.split('/').pop())}` : ''}</b><span class="chip ok"><span class="live-dot"></span>running</span>${x.self ? '<span class="chip">this app</span>' : ''}</div>
      <span class="small muted mono">pid ${x.pid}</span>
      <div class="chips" style="margin-top:4px">${x.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>
    </div>
    ${x.self ? '' : `<button class="btn sm danger" data-act="ppStopExt" data-pid="${x.pid}" data-name="${esc(x.command)}" title="Stop">${icon('stop')}</button>`}
  </div>`
}

function runTab(p) {
  const g = p.git
  const groups = GROUPS.map(([id, label]) => [label, p.commands.filter(c => c.group === id)]).filter(([, list]) => list.length)
  const ext = allExternal().filter(x => x.project === p.path)
  return `
    ${ext.length ? `<div class="pp-section"><div class="pp-title">Running outside AION</div>${ext.map(x => extRow(x)).join('')}</div>` : ''}
    ${groups.length ? groups.map(([label, list]) => `<div class="pp-section"><div class="pp-title">${label}</div>${list.map(c => cmdRow(p, c)).join('')}</div>`).join('') : empty('play', 'No run commands found')}
    <div class="pp-section"><div class="pp-title">Custom</div>
      <form class="pp-addcmd" id="ppaddcmd">
        <input class="input" name="label" placeholder="Name" style="width:110px">
        <input class="input mono" name="cmd" placeholder="Command" style="flex:1">
        <label class="small row" style="gap:4px" title="Keeps running"><input type="checkbox" name="long">server</label>
        <button class="btn sm">${icon('plus')}</button>
      </form>
    </div>
    ${g?.last ? `<div class="pp-section"><div class="pp-title">Git</div><div class="small"><b>${esc(g.last.subject)}</b> <span class="muted">· ${ago(g.last.time)}</span></div></div>` : ''}`
}

async function filesTab(p, body) {
  const map = state.ui.filesPath ||= {}
  const rel = map[p.path] || ''
  const open = state.ui.fileOpen?.[p.path]
  const crumbs = ['', ...rel.split('/').filter(Boolean)]
  const newBtns = open ? '' : `<span class="sp"></span><button class="btn sm icon" data-act="pfCreate" data-op="mkfile" data-tip="New file" aria-label="New file">${icon('filePlus')}</button><button class="btn sm icon" data-act="pfCreate" data-op="mkdir" data-tip="New folder" aria-label="New folder">${icon('folderPlus')}</button><button class="btn sm icon" data-act="pfSketch" data-tip="New sketch" aria-label="New sketch">${icon('brush')}</button><button class="btn sm icon" data-act="pfNote" data-tip="New note" aria-label="New note">${icon('notebook')}</button>`
  const crumbHtml = `<div class="crumbs">${crumbs.map((c, i) => `<button class="crumb" data-act="ppDir" data-path="${esc(crumbs.slice(1, i + 1).join('/'))}">${i === 0 ? icon('folder') + esc(p.name) : esc(c)}</button>`).join('<span class="muted">/</span>')}${open ? `<span class="muted">/</span><b class="crumb">${esc(open.split('/').pop())}</b>` : ''}${newBtns}</div>`
  if (open) return fileView(p, open, body, crumbHtml)
  const q = state.ui.filesQ?.[p.path] || ''
  body.innerHTML = `<div class="pp-fsearch">${icon('search')}<input class="input" id="ppfq" placeholder="Find file" autocomplete="off" value="${esc(q)}"><kbd class="muted small">⌘P</kbd></div>${crumbHtml}<div id="ppflist">${loading()}</div>`
  const input = $('#ppfq', body)
  const list = $('#ppflist', body)
  let seq = 0
  const search = debounce(async () => {
    const term = input.value.trim()
    state.ui.filesQ = { ...state.ui.filesQ, [p.path]: input.value }
    const id = ++seq
    if (!term) return showDir(p, rel, list)
    const out = await api(`/api/fs/search?project=${encodeURIComponent(p.path)}&q=${encodeURIComponent(term)}`).catch(e => ({ error: e.message }))
    if (id !== seq || !list.isConnected) return
    if (out.error) return (list.innerHTML = empty('alert', out.error))
    list.innerHTML = out.results.length ? `<div class="list pp-files">${out.results.map(f => `
      <div class="item" data-act="${f.dir ? 'ppDir' : 'ppFile'}" data-path="${esc(f.path)}">
        ${icon(f.dir ? 'folder' : 'file')}<span class="ellipsis mono" style="flex:1">${hit(f.name, term)}</span><span class="small muted ellipsis mono" style="max-width:55%">${esc(f.path.split('/').slice(0, -1).join('/'))}</span>
      </div>`).join('')}</div>${out.truncated ? '<div class="small muted" style="margin-top:6px">Big project, partial results</div>' : ''}` : empty('search', 'No match')
  }, 180)
  input.addEventListener('input', search)
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') $('.item', list)?.click()
    if (e.key === 'Escape' && input.value) {
      input.value = ''
      search()
    }
  })
  if (q.trim()) search()
  else showDir(p, rel, list)
}

const hit = (name, term) => {
  const i = name.toLowerCase().indexOf(term.toLowerCase())
  return i < 0 ? esc(name) : `${esc(name.slice(0, i))}<b class="hit">${esc(name.slice(i, i + term.length))}</b>${esc(name.slice(i + term.length))}`
}

const fileRow = e => e.up
  ? `<div class="item" data-act="ppDir" data-path="${esc(e.path)}">${icon('left')}<span class="muted">..</span></div>`
  : `<div class="item ${e.heavy ? 'heavy' : ''}" ${e.secret ? 'title="Protected"' : `data-act="${e.dir ? 'ppDir' : 'ppFile'}" data-sel data-path="${esc(e.path)}"`}>${e.dir ? icon('folder') : e.secret ? icon('fileLock') : fileIcon(e.name)}<span class="ellipsis mono" style="flex:1">${esc(e.name)}</span>${e.dir ? '' : `<span class="small muted">${bytes(e.size || 0)}</span>`}</div>`

async function showDir(p, rel, list) {
  list.innerHTML = loading()
  const out = await api(`/api/fs/list?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}`).catch(e => ({ error: e.message }))
  if (!isShown(p, 'files', list)) return
  if (out.error) return (list.innerHTML = empty('alert', out.error))
  const up = rel ? [{ up: true, path: rel.split('/').slice(0, -1).join('/') }] : []
  fileList(list, {
    project: p.path,
    dir: rel,
    items: [...up, ...out.entries.map(e => ({ ...e, path: rel ? `${rel}/${e.name}` : e.name, sel: !e.secret }))],
    rowHtml: fileRow,
    emptyHtml: empty('folder', 'Empty folder'),
    reload: () => showDir(p, rel, list),
    open: (path, dir) => handlers[dir ? 'ppDir' : 'ppFile']({ dataset: { path } })
  })
}

const treeOpen = new Map()
const treeCache = new Map()
const treeSeed = new Map()
const isFull = (panel = rootPanel()) => Boolean(panel?.matches?.('.full, .dw-maximized'))

function fileMain(body) {
  if (!$('.pp-filewrap', body)) body.innerHTML = '<div class="pp-filewrap"><aside class="pp-tree" id="pptree"></aside><div class="pp-filemain"></div></div>'
  return $('.pp-filemain', body)
}

function fullNav() {
  return state.ui.fileOpen?.[current] ? `<button class="btn sm" data-act="ppBackToFile">${icon('left')}Back</button>` : ''
}

function placeActs(panel = rootPanel()) {
  const slot = $('.pp-headacts', panel)
  const acts = $('.pp-fileacts', panel)
  const bar = $('.pp-filebar', panel)
  if (!slot) return
  if (!acts || !bar) return (slot.innerHTML = isFull(panel) && !panel.dataset.solo && panel.dataset.tab !== 'files' ? fullNav() : '')
  const target = isFull(panel) ? slot : bar
  if (acts.parentElement !== target) target.append(acts)
}

async function listDir(p, dir) {
  const key = `${p.path}\n${dir}`
  if (!treeCache.has(key)) {
    const out = await api(`/api/fs/list?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(dir)}`).catch(() => ({ entries: [] }))
    treeCache.set(key, out.entries || [])
  }
  return treeCache.get(key)
}

async function treeHtml(p, dir, depth, open, active) {
  const rows = await Promise.all((await listDir(p, dir)).map(async e => {
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.secret) return `<div class="pp-trow muted" style="--d:${depth}" title="Protected">${icon('alert')}<span class="ellipsis">${esc(e.name)}</span></div>`
    if (!e.dir) return `<div class="pp-trow ${rel === active ? 'on' : ''}" style="--d:${depth}" data-act="ppFile" data-path="${esc(rel)}" title="${esc(rel)}">${icon('file')}<span class="ellipsis">${esc(e.name)}</span></div>`
    const expanded = open.has(rel)
    const kids = expanded ? await treeHtml(p, rel, depth + 1, open, active) : ''
    return `<div class="pp-trow dir ${expanded ? 'open' : ''} ${e.heavy ? 'heavy' : ''}" style="--d:${depth}" data-act="ppTreeDir" data-path="${esc(rel)}">${icon('right')}${icon('folder')}<span class="ellipsis">${esc(e.name)}</span></div>${kids}`
  }))
  return rows.join('')
}

async function renderTree(p, panel = rootPanel()) {
  const el = $('.pp-tree', panel || document)
  const active = state.ui.fileOpen?.[p.path]
  if (!el || !isFull(panel) || !active) return
  if (!treeOpen.has(p.path)) treeOpen.set(p.path, new Set())
  const open = treeOpen.get(p.path)
  if (treeSeed.get(p.path) !== active) {
    active.split('/').slice(0, -1).forEach((_, i, parts) => open.add(parts.slice(0, i + 1).join('/')))
    treeSeed.set(p.path, active)
  }
  const html = `<div class="pp-tree-head">${icon('folder')}<b class="ellipsis">${esc(p.name)}</b><button class="btn sm icon" data-act="ppTreeRefresh" title="Refresh">${icon('refresh')}</button></div>${await treeHtml(p, '', 0, open, active)}`
  if (el.isConnected) el.innerHTML = html
}

const PREVIEW_KEY = 'hub.md.preview'
const PANEL_KINDS = new Set(['note', 'other'])
const PANEL_IMAGE = /\.(png|jpe?g|gif|webp|svg|ico)$/i
const opensOutside = path => !PANEL_KINDS.has(fileKind(path)) && !PANEL_IMAGE.test(path)
const isMarkdown = path => detectLang(path) === 'md'
const previewBtn = () => `<button class="btn sm icon" data-md-preview></button>`

function bindPreview(main, input) {
  const btn = $('[data-md-preview]', main)
  const wrap = $('[data-wrap]', main)
  const box = $('.pp-editor', main)
  const view = $('.pp-mdview', main)
  const show = on => {
    if (on) view.innerHTML = input.value.trim() ? md(input.value) : empty('file', 'Empty file')
    view.hidden = !on
    box.hidden = on
    wrap.hidden = on
    const label = on ? 'Edit' : 'Preview'
    btn.innerHTML = icon(on ? 'pencil' : 'eye')
    btn.dataset.tip = label
    btn.setAttribute('aria-label', label)
  }
  show(localStorage.getItem(PREVIEW_KEY) === 'on')
  btn.onclick = () => {
    const on = view.hidden
    show(on)
    localStorage.setItem(PREVIEW_KEY, on ? 'on' : 'off')
  }
}

async function fileView(p, rel, body, crumbHtml) {
  const panel = body.closest('.ppanel')
  const main = fileMain(body)
  main.innerHTML = crumbHtml + loading()
  renderTree(p, panel)
  const f = await api(`/api/fs/read?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}`).catch(e => ({ error: e.message }))
  if (!isShown(p, 'files', main) || state.ui.fileOpen?.[p.path] !== rel) return
  const acts = `<span class="pp-fileacts">${f.content != null ? `${isMarkdown(rel) ? previewBtn() : ''}${wrapBtn()}<button class="btn sm" data-act="ppAskFile" data-path="${esc(rel)}">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button><button class="btn sm primary" id="ppsave" disabled>${icon('save')}Save</button>` : ''}</span>`
  const bar = `<div class="row pp-filebar"><button class="btn sm pp-back" data-act="ppFileClose">${icon('left')}Back</button>${crumbHtml}${f.size != null ? `<span class="chip">${bytes(f.size)}</span><span class="chip">${ago(f.mtime)}</span>` : ''}<span class="sp" style="flex:1"></span>${acts}</div>`
  const show = html => {
    main.innerHTML = bar + html
    placeActs(panel)
  }
  if (f.error) return show(empty('alert', f.error))
  if (f.image) return show(`<div class="pp-image"><img src="/api/fs/raw?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}" alt="${esc(rel)}"></div>`)
  if (f.binary || f.tooLarge) return show(`${empty('file', f.binary ? 'Binary file' : 'File too large')}<div class="row" style="justify-content:center"><button class="btn sm" data-act="open" data-window data-path="${esc(`${p.path}/${rel}`)}">${icon('external')}Open</button></div>`)
  main.innerHTML = bar + '<div class="pp-editor"></div><div class="pp-mdview md" hidden></div>'
  const save = $('#ppsave', main)
  const ask = $('[data-act="ppAskFile"]', main)
  const fileEditor = panel.fileEditor = createEditor($('.pp-editor', main), {
    value: f.content,
    path: rel,
    onSelect: sel => {
      ask.innerHTML = `${icon('sparkles')}<span class="hide-sm">Ask AI${sel ? ` · L${sel.from}${sel.to > sel.from ? `-${sel.to}` : ''}` : ''}</span>`
    }
  })
  bindWrap($('[data-wrap]', main), fileEditor, rel)
  if (isMarkdown(rel)) bindPreview(main, fileEditor.input)
  placeActs(panel)
  const ta = fileEditor.input
  let original = f.content
  ta.addEventListener('input', () => {
    save.disabled = ta.value === original
  })
  ta.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      save.click()
    }
  })
  save.onclick = async () => {
    save.disabled = true
    const out = await run(api('/api/fs/write', { method: 'PUT', body: { project: p.path, path: rel, content: ta.value } }), 'Saved').catch(() => null)
    if (out) original = ta.value
    save.disabled = ta.value === original
  }
}

function onFullChange(e) {
  const panel = e.currentTarget
  placeActs(panel)
  const p = projectAt(panel.dataset.project)
  if (p && panel.dataset.tab === 'files') renderTree(p, panel)
}

const fileDirty = (panel = rootPanel()) => {
  const save = panel && $('#ppsave', panel)
  return save?.isConnected && !save.disabled
}

const leaveFile = async panel => !fileDirty(panel) || confirmBox('Discard changes', 'You have unsaved changes.', 'Discard')

async function logsTab(p, body) {
  const procs = procsOf(p)
  if (!procs.length) return (body.innerHTML = empty('terminal', 'Nothing has run yet'))
  const sel = procs.find(x => x.id === state.ui.panelProc) || procs.find(x => x.id === shownProcs.get(p.path)) || procs[0]
  shownProcs.set(p.path, sel.id)
  const running = sel.status === 'running'
  if (!running) markRead(sel.id)
  body.innerHTML = `<div class="chips" style="margin-bottom:8px">${procs.slice(0, 10).map(x => `<button class="chip ${x.id === sel.id ? 'on' : ''}" data-act="ppShowLog" data-proc="${x.id}">${x.status === 'running' ? '<span class="live-dot"></span>' : ''}${esc(x.label)} · ${esc(x.status)}</button>`).join('')}</div>
    <div class="row" style="gap:6px;margin-bottom:8px">
      <span class="small muted mono ellipsis" style="flex:1">${esc(sel.cmd)}</span>
      ${sel.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}
      ${running ? `${sel.interactive ? `<button class="btn sm" data-act="ppInput" data-proc="${sel.id}" data-text="r">r</button><button class="btn sm" data-act="ppInput" data-proc="${sel.id}" data-text="R">R</button>` : ''}<button class="btn sm danger" data-act="ppStop" data-proc="${sel.id}">${icon('stop')}Stop</button>` : `<button class="btn sm" data-act="ppStart" data-cmd="${esc(sel.commandId)}">${icon('refresh')}Run again</button><button class="btn sm icon" data-act="ppProcDel" data-proc="${sel.id}" title="Clear">${icon('trash')}</button>`}
    </div>
    <pre class="term" id="term" data-proc="${sel.id}">…</pre>
    ${running ? `<form class="row" id="ppstdin" style="gap:6px;margin-top:8px"><input class="input mono" placeholder="Send input" autocomplete="off"><button class="btn sm">${icon('send')}</button></form>` : ''}`
  const out = await api(`/api/procs/${sel.id}`).catch(() => null)
  const term = $('#term', body)
  if (!term || !out) return
  term.textContent = out.log.join('\n')
  term.scrollTop = term.scrollHeight
  $('#ppstdin', body)?.addEventListener('submit', async e => {
    e.preventDefault()
    const input = $('input', e.target)
    await run(api(`/api/procs/${sel.id}/input`, { method: 'POST', body: { text: `${input.value}\n` } }))
    input.value = ''
  })
}

const runChipClass = r => ACTIVE.has(r.status) ? 'on' : r.status === 'done' ? 'ok' : r.status === 'failed' ? 'bad' : ''

const runItemHtml = r => `<a class="item" href="#" data-act="runOpen" data-id="${r.id}">${dot(r.agent)}<span class="ellipsis" style="flex:1">${esc(r.title)}</span>${r.cost ? `<span class="small muted">${usd(r.cost)}</span>` : ''}<span class="chip ${runChipClass(r)}">${esc(r.status)}</span></a>`

function projectRunsHtml(p) {
  const runs = allRuns().filter(r => r.project === p.path).slice(0, 12)
  return runs.length ? `<div class="list">${runs.map(runItemHtml).join('')}</div>` : '<div class="small muted">No runs yet</div>'
}

const isHomeRun = r => r.isChat || r.project === '~' || r.project === '~/'

function pcChatsHtml() {
  const runs = allRuns().filter(isHomeRun).slice(0, 12)
  return runs.length ? `<div class="list">${runs.map(runItemHtml).join('')}</div>` : '<div class="small muted">No chats yet</div>'
}

function activeRunsHtml() {
  const runs = allRuns().filter(r => ACTIVE.has(r.status))
  return runs.length ? `<div class="list">${runs.map(runItemHtml).join('')}</div>` : '<div class="small muted">None</div>'
}

let aiOptsCache = null
let aiOptsReq = null

function getAiOpts() {
  if (aiOptsCache) return Promise.resolve(aiOptsCache)
  aiOptsReq ??= api('/api/runs/options').then(o => (aiOptsCache = o)).catch(() => null).finally(() => { aiOptsReq = null })
  return aiOptsReq
}

function projectSessionsHtml(p, sessions) {
  if (!sessions?.length) return ''
  return `<div class="pp-title">Sessions</div><div class="list">${sessions.slice(0, 8).map(s => `
    <div class="item" data-act="continueSession" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(p.path)}">${dot(s.agent)}<span class="ellipsis" style="flex:1">${esc(s.title || s.firstPrompt || 'Session')}</span><span class="small muted">${ago(s.end)}</span>${icon('play', 'muted')}</div>`).join('')}</div>`
}

async function aiTab(p, body) {
  const opts = aiOptsCache || await getAiOpts()
  if (!isShown(p, 'ai', body)) return
  const agent = projectAgent(p.path)
  const saved = agentPrefs(p.path, agent)
  const providers = opts?.providers.filter(x => x.agent === agent) || []
  const provider = providers.find(x => x.id === saved.providerId) || providers.find(x => !x.local) || providers[0]
  const models = provider?.models || []
  const permission = opts?.permissions[agent]?.includes(saved.permission) ? saved.permission : 'auto'
  body.innerHTML = `<form id="ppai">${promptBox({
      above: attachList(),
      field: `<textarea class="pp-prompt" rows="4" placeholder="What should the agent do in ${esc(p.name)}?">${esc(state.ui.ppDraft?.[p.path] || '')}</textarea>`,
      tools: attachButton(),
      options: `<select name="agent" title="Agent">${['claude', 'codex', 'antigravity'].map(a => `<option value="${a}" ${a === agent ? 'selected' : ''}>${esc(agentName(a))}</option>`).join('')}</select>
        ${providers.length > 1 ? `<select name="providerId" title="Provider">${providers.map(x => `<option value="${esc(x.id)}" ${x.id === provider?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
        ${modelSelect(models, saved.model || '', opts?.defaults[agent] ? `Default (${opts.defaults[agent]})` : 'Default model', 'name="model"', agent)}
        <select name="permission" title="Permission">${(opts?.permissions[agent] || ['auto']).map(x => `<option value="${x}" ${x === permission ? 'selected' : ''}>${esc(PERM_LABELS[agent][x])}</option>`).join('')}</select>
        <label title="Think level">${icon('sparkles')}${effortSelect(opts, agent, saved.effort || '', 'name="effort"')}</label>`,
      actions: `<label class="prompt-check" title="Work in an own worktree"><input type="checkbox" name="worktree">${icon('branch')}Worktree</label>
        <button type="button" class="btn sm icon" data-act="ppMore" title="More options" aria-label="More options">${icon('sliders')}</button>
        ${sendButton({ label: 'Start', title: 'Start (⌘ Enter)', attrs: 'id="ppaistart"' })}`,
      isRoomy: true
    })}</form>
    <div class="pp-section"><div class="pp-title">Runs</div><div id="pprunlist">${projectRunsHtml(p)}</div></div>
    <div class="pp-section" id="ppsessions"></div>`
  api(`/api/sessions?project=${encodeURIComponent(p.path)}`).then(sessions => {
    const box = $('#ppsessions', body)
    if (!box || !isShown(p, 'ai', body)) return
    box.innerHTML = projectSessionsHtml(p, sessions)
  }).catch(() => {})
  const form = $('#ppai', body)
  const ta = $('textarea', form)
  if (!aiFiles.has(p.path)) aiFiles.set(p.path, [])
  const files = bindAttach({ button: $('.attach-btn', form), list: $('.attach-list', form), field: ta, items: aiFiles.get(p.path) })
  bindSlashCommands(ta, {
    getAgent: () => form.agent.value,
    getProject: () => p.path,
    placement: 'below',
    allowHub: false
  })
  ta.addEventListener('input', () => {
    state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: ta.value }
  })
  ta.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') form.requestSubmit()
  })
  const choice = () => ({ agent: form.agent.value, providerId: form.providerId?.value || provider?.id || '', model: form.model.value.trim(), permission: form.permission.value, effort: form.effort.value })
  form.addEventListener('change', e => {
    if (e.target.name === 'agent') {
      saveAiPrefs(p.path, [agentPrefs(p.path, form.agent.value)])
      return aiTab(p, body)
    }
    if (!['providerId', 'model', 'permission', 'effort'].includes(e.target.name)) return
    if (e.target.name === 'providerId') form.model.value = ''
    saveAiPrefs(p.path, [choice()])
    if (e.target.name === 'providerId') aiTab(p, body)
  })
  form.addEventListener('submit', async e => {
    e.preventDefault()
    const start = $('#ppaistart', form)
    if (start.disabled) return
    if (files.busy()) return toast('Still uploading', 'bad')
    const body = { project: p.path, prompt: ta.value, spoken: wasDictated(ta.value), attachments: files.paths(), worktree: form.worktree.checked, agents: [choice()] }
    const label = start.innerHTML
    start.disabled = true
    start.innerHTML = '<span class="spin sm"></span>'
    const out = await run(api('/api/runs', { method: 'POST', body }), 'Agent started').catch(() => null)
    if (!out) {
      start.disabled = false
      start.innerHTML = label
      return
    }
    state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: '' }
    files.clear()
    ta.value = ''
    redraw(p, 'ai')
    openRunDrawer(out[0].id)
  })
  ta.focus()
}

async function tasksTab(p, body) {
  body.innerHTML = busyBox('Loading')
  const [projects, tracker] = await Promise.all([api('/api/projects'), api('/api/tracker')])
  if (!isShown(p, 'tasks', body)) return
  const info = projects.find(x => x.path === p.path)
  const tasks = info?.tasks
  p.tasks = tasks ? { done: tasks.done, total: tasks.total } : null
  paintTabBadges()
  const multiTasks = (tasks?.files?.length || 0) > 1
  const taskRel = tasks ? (tasks.file.startsWith(`${p.path}/`) ? tasks.file.slice(p.path.length + 1) : tasks.file.split('/').pop()) : ''
  const taskTitle = tasks ? `${multiTasks ? 'Tasks' : esc(taskRel)} · ${tasks.done}/${tasks.total}` : 'Tasks'
  const docs = (info?.followups || []).filter(f => !f.done)
  const follow = tracker.followups.filter(f => f.project.replace(/^\/Users\/[^/]+/, '~') === p.path && !f.done)
  const row = (item, toggle, play, showDoc = true) => `<div class="check ${item.done ? 'done' : ''}" ${toggle}>${icon(item.done ? 'checkbox' : 'square')}<span style="flex:1">${esc(item.text)}</span>${showDoc && item.doc ? `<span class="chip" title="${esc(item.file)}">${icon('file')}${esc(item.doc)}</span>` : ''}${item.done ? '' : `<button class="btn sm icon play" ${play} title="Run agent">${icon('play')}</button>`}</div>`
  const followRows = [...docs.map(f => row(f, `data-act="ppDocFollow" data-file="${esc(f.file)}" data-line="${f.line}"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(f.file)}" data-text="${esc(f.text)}"`)), ...follow.map(f => row(f, `data-act="ppFollow" data-file="${esc(f.file)}" data-line="${f.line}"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(f.file)}" data-text="${esc(f.text)}"`))]
  const items = tasks?.items || []
  const done = items.filter(t => t.done).length
  const counts = { all: items.length, done, left: items.length - done, follow: followRows.length }
  const hasStats = items.length > 0 || followRows.length > 0
  const view = document.createElement('div')
  const render = () => {
    const filter = hasStats && state.ui.taskFilter || 'all'
    const shown = filter === 'all' ? items : items.filter(t => t.done === (filter === 'done'))
    const stats = hasStats ? `<div class="pp-stats" role="group" aria-label="Filter tasks">${TASK_STATS.map(([id, ic, label]) => `<button class="pp-stat ${id} ${filter === id ? 'on' : ''}" data-filter="${id}" aria-pressed="${filter === id}"><span class="k">${icon(ic)}${label}</span><b>${counts[id]}</b></button>`).join('')}</div>` : ''
    const taskList = shown.length ? shown.map(t => row(t, `data-act="ppTask" data-file="${esc(t.file || tasks.file)}" data-line="${t.line}" data-done="${t.done}"`, `data-act="runTask" data-project="${esc(p.path)}" data-file="${esc(t.doc || '')}" data-text="${esc(t.text)}"`, multiTasks)).join('') : `<div class="small muted">${!items.length ? 'No TASKS.md checklist' : filter === 'done' ? 'Nothing done yet' : 'All done'}</div>`
    view.innerHTML = stats +
      (filter === 'follow' ? '' : `<div class="pp-section"><div class="pp-title">${taskTitle}</div>${taskList}</div>`) +
      (filter === 'all' || filter === 'follow' ? `<div class="pp-section"><div class="pp-title">Open follow-ups</div>${followRows.join('') || '<div class="small muted">All caught up</div>'}</div>` : '')
  }
  view.addEventListener('click', e => {
    const id = e.target.closest('[data-filter]')?.dataset.filter
    if (!id) return
    state.ui.taskFilter = state.ui.taskFilter === id ? 'all' : id
    render()
    $(`[data-filter="${id}"]`, view).focus({ preventScroll: true })
  })
  render()
  body.replaceChildren(view)
}

function renderBody(p, panel) {
  const body = $('.pp-body', panel)
  if (!body) return
  const slot = $('.pp-headacts', panel)
  if (slot) slot.innerHTML = ''
  placeActs(panel)
  const { tab } = panel.dataset
  if (tab === 'run') {
    body.innerHTML = runTab(p)
    bindRun(p, body)
    if (p.commands.some(c => c.device) && !devicesCache) loadDevices(p)
    if (p.commands.some(c => c.serial)) loadSerial(p)
    if (p.commands.some(c => c.adb)) loadAdb(p)
  }
  if (tab === 'devices') devicesTab(body, () => {
    devicesCache = null
  })
  else leaveDevices(body)
  if (tab === 'uart') uartTab(p, body)
  else leaveUart(body)
  if (tab === 'kaggle') import('../../kaggle/ui/kaggle.js').then(({ kaggleTab }) => isShown(p, 'kaggle', body) && kaggleTab(p, body))
  if (tab === 'media') mountMedia(body, { project: p.path, path: mediaPathFor(p.path) })
  if (tab === 'files') filesTab(p, body)
  if (tab === 'logs') logsTab(p, body)
  if (tab === 'ai') aiTab(p, body)
  if (tab === 'tasks') tasksTab(p, body)
  if (tab === 'disk') diskTab(p, body)
  if (tab === 'git') gitTab(p, body)
}

const redraw = (p, tab) => panelsOf(p.path, tab).forEach(panel => renderBody(p, panel))

async function loadDevices(p) {
  devicesCache = await api('/api/flutter/devices').catch(() => [])
  state.ui.flutterDevice ||= (devicesCache.find(d => d.platform === 'darwin') || devicesCache.find(d => /web/.test(d.platform)) || devicesCache[0])?.id || null
  redraw(p, 'run')
}

async function loadAdb(p) {
  if (Date.now() - adbAt < 5000) return
  adbAt = Date.now()
  const before = JSON.stringify(adbTargets())
  const list = await loadAdbTargets()
  if (state.ui.adbDevice && !list.some(d => d.serial === state.ui.adbDevice)) state.ui.adbDevice = ''
  if (JSON.stringify(list) !== before) redraw(p, 'run')
}

async function loadSerial(p, force) {
  if (!force && Date.now() - serialAt < 5000) return
  serialAt = Date.now()
  const list = await api('/api/serial/ports').catch(() => [])
  const same = JSON.stringify(list) === JSON.stringify(serialCache)
  serialCache = list
  if (state.ui.serialPort && !list.some(d => d.id === state.ui.serialPort)) state.ui.serialPort = ''
  if (!same) redraw(p, 'run')
}

function bindRun(p, body) {
  const cmdOf = id => p.commands.find(c => c.id === id)
  $$('[data-web]', body).forEach(input => input.addEventListener('change', () => {
    const port = Number(input.value)
    const c = cmdOf(input.dataset.web)
    if (!c) return
    if (Number.isInteger(port) && port >= 1 && port <= 65535) saveWebPref(p, c, { port })
    else input.value = webPref(p, c).port
  }))
  $$('[data-weblan]', body).forEach(box => box.addEventListener('change', () => {
    const c = cmdOf(box.dataset.weblan)
    if (!c) return
    saveWebPref(p, c, { lan: box.checked })
    box.closest('.pp-lan').classList.toggle('on', box.checked)
  }))
  $$('.pp-device:not(.pp-serial, .pp-adb)', body).forEach(s => s.addEventListener('change', () => {
    state.ui.flutterDevice = s.value
  }))
  $$('.pp-adb', body).forEach(s => s.addEventListener('change', () => {
    state.ui.adbDevice = s.value
  }))
  $$('.pp-serial', body).forEach(s => {
    s.addEventListener('mousedown', () => loadSerial(p, true))
    s.addEventListener('change', () => {
      state.ui.serialPort = s.value
    })
  })
  $('#ppaddcmd', body)?.addEventListener('submit', async e => {
    e.preventDefault()
    const f = e.target
    const label = f.label.value.trim().slice(0, 40)
    const cmd = f.cmd.value.trim().slice(0, 1000)
    const long = f.long.checked
    const out = await run(api('/api/workspace/command', { method: 'POST', body: { project: p.path, label, cmd, long } }), 'Command added').catch(() => null)
    if (!out) return
    const builtIn = p.commands.filter(c => !c.custom)
    const custom = [...p.commands.filter(c => c.custom && c.label !== label), { label, cmd, long }]
      .map((c, i) => ({ id: `custom:${i}`, label: c.label, cmd: c.cmd, long: Boolean(c.long), group: c.long ? 'serve' : 'task', custom: true }))
    p.commands = [...builtIn, ...custom]
    if (body.contains(document.activeElement)) document.activeElement.blur()
    const scroll = body.scrollTop
    redraw(p, 'run')
    body.scrollTop = scroll
    refresh()
  })
}

let reloadFn = null
const refresh = () => reloadFn?.()

const GIT_STATE = { M: ['', 'M', 'Modified'], A: ['ok', 'A', 'Added'], D: ['bad', 'D', 'Deleted'], R: ['on', 'R', 'Renamed'], C: ['on', 'C', 'Copied'], T: ['', 'T', 'Type changed'], U: ['bad', 'U', 'Conflict'], '?': ['ok', 'N', 'New file'] }

function gitFile(f, staged) {
  const code = staged ? f.index : f.tree
  const [cls, letter, title] = GIT_STATE[code] || ['', code, code]
  const sel = state.ui.gitDiff?.path === f.path && Boolean(state.ui.gitDiff?.staged) === staged
  return `<div class="item gfile ${sel ? 'on' : ''}" data-act="ppGitDiff" data-path="${esc(f.path)}" data-staged="${staged ? 1 : 0}">
    <span class="chip ${cls}" title="${title}" style="min-width:24px;justify-content:center">${letter}</span>
    <span class="mono ellipsis" style="flex:1" title="${esc(f.from ? `${f.from} → ${f.path}` : f.path)}">${esc(f.path)}</span>
    ${f.conflict ? `<button class="btn sm play warn" data-act="ppResolve" data-path="${esc(f.path)}" title="Resolve conflict">${icon('merge')}Resolve</button>` : staged ? `<button class="btn sm icon play" data-act="ppGit" data-op="unstage" data-path="${esc(f.path)}" title="Unstage">−</button>`
      : `<button class="btn sm icon play danger" data-act="ppGit" data-op="discard" data-path="${esc(f.path)}" title="Discard changes">${icon('restore')}</button><button class="btn sm icon play" data-act="ppGit" data-op="stage" data-path="${esc(f.path)}" title="Stage">+</button>`}
  </div>`
}

function diffHtml(text) {
  if (!text) return '<div class="small muted">No changes</div>'
  return `<pre class="diff">${text.split('\n').map(l => {
    const cls = l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'dh' : l.startsWith('+') ? 'da' : l.startsWith('-') ? 'dd' : l.startsWith('@@') ? 'dc' : ''
    return `<span class="${cls}">${esc(l) || ' '}</span>`
  }).join('')}</pre>`
}

function gitInitHtml(g) {
  return `<div class="git-init">
    <div class="git-init-hero">${icon('branch')}<b>No git repository</b>${g.parent ? `<span class="chip warn" title="This folder is inside another repository">${icon('alert')}Inside ${esc(g.parent)}</span>` : ''}</div>
    <form id="ppgitinit" class="col" style="gap:10px">
      <label class="git-field">${icon('branch', 'muted')}<input class="input mono" name="branch" value="main" placeholder="Branch" autocomplete="off"></label>
      <label class="git-field">${icon('globe', 'muted')}<input class="input mono" name="url" placeholder="Remote URL (optional)" autocomplete="off"></label>
      <label class="row small" style="gap:8px"><input type="checkbox" name="commit" ${g.files ? 'checked' : ''}>${icon('check')}First commit with all files</label>
      <button class="btn primary">${icon('plus')}Initialize</button>
    </form>
  </div>`
}

function remotesModal(p, g) {
  const m = modal('Remotes', `
    <div class="list" id="remlist">${g.remotes.map(r => `<div class="item" style="cursor:default">${icon('globe')}<div class="col" style="flex:1;min-width:0"><b>${esc(r)}</b><span class="small muted mono ellipsis">${esc(g.remoteUrls?.[r] || '')}</span></div><button class="btn sm icon" data-act="ppRemoteEdit" data-name="${esc(r)}" data-url="${esc(g.remoteUrls?.[r] || '')}" title="Change URL">${icon('code')}</button><button class="btn sm icon danger" data-act="ppRemoteDel" data-name="${esc(r)}" title="Remove">${icon('trash')}</button></div>`).join('') || '<div class="small muted">No remotes yet</div>'}</div>
    <form id="remadd" class="row" style="gap:6px;margin-top:12px">
      <input class="input" name="name" value="${g.remotes.includes('origin') ? '' : 'origin'}" placeholder="Name" style="width:100px" autocomplete="off">
      <input class="input mono" name="url" placeholder="https://github.com/you/repo.git" style="flex:1" autocomplete="off">
    </form>`, `<button class="btn primary" id="remok">${icon('plus')}Add</button>`)
  const form = $('#remadd', m)
  const add = async () => {
    const out = await run(api('/api/git/remote-add', { method: 'POST', body: { project: p.path, name: form.name.value, url: form.url.value } }), 'Remote added').catch(() => null)
    if (!out) return
    closeLayer()
    redraw(p, 'git')
  }
  form.addEventListener('submit', e => {
    e.preventDefault()
    add()
  })
  $('#remok', m).addEventListener('click', add)
  setTimeout(() => form.url.focus(), 30)
}

async function gitTab(p, body) {
  if (!body.querySelector('.gitwrap')) body.innerHTML = busyBox('Loading')
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`).catch(e => ({ error: e.message }))
  if (!isShown(p, 'git', body)) return
  if (g.error) return (body.innerHTML = empty('alert', g.error))
  if (!g.repo) {
    body.innerHTML = gitInitHtml(g)
    $('#ppgitinit', body).addEventListener('submit', async e => {
      e.preventDefault()
      const f = e.target
      const btn = $('button', f)
      const out = await gitBusy(btn, 'Initializing', () => run(api('/api/git/init', { method: 'POST', body: { project: p.path, branch: f.branch.value.trim(), url: f.url.value.trim(), commit: f.commit.checked } }), 'Repository created'))
      if (out) refresh()
    })
    return
  }
  gitStates.set(p.path, g)
  p.git = { ...p.git, branch: g.branch, changed: g.files.length, ahead: g.ahead, behind: g.behind, conflicts: g.conflicts.length }
  paintTabBadges()
  const local = g.branches.filter(b => !b.remote)
  const remote = g.branches.filter(b => b.remote && !local.some(l => b.name.endsWith(`/${l.name}`)))
  const msg = state.ui.gitMsg?.[p.path] || ''
  const nothingStaged = !g.staged.length
  const diverged = g.ahead && g.behind
  const scroll = body.scrollTop
  body.innerHTML = `<div class="gitwrap">
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <select id="gbranch" style="flex:1;min-width:140px;height:30px">
        ${g.branch ? '' : '<option selected>(detached)</option>'}
        <optgroup label="Local">${local.map(b => `<option value="${esc(b.name)}" ${b.current ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</optgroup>
        ${remote.length ? `<optgroup label="Remote">${remote.map(b => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('')}</optgroup>` : ''}
      </select>
      <button class="btn sm icon" data-act="ppGitBranch" title="New branch">${icon('plus')}</button>
      ${g.branch && !g.op && g.branches.length > 1 ? `<button class="btn sm icon" data-act="ppGitMerge" title="Merge a branch into ${esc(g.branch)}">${icon('merge')}</button>` : ''}
      <button class="btn sm icon" data-act="ppDiffView" title="Diff viewer">${icon('diff')}</button>
      ${g.branch && local.length > 1 ? `<button class="btn sm icon" data-act="ppGitDelBranch" title="Delete a branch">${icon('trash')}</button>` : ''}
    </div>
    <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
      ${g.upstream ? `<span class="chip" title="Upstream">${icon('link')}${esc(g.upstream)}</span>` : g.remotes.length ? '<span class="chip">no upstream</span>' : ''}
      <button class="btn sm ${g.remotes.length ? 'icon' : 'primary'}" data-act="ppGitRemotes" title="Remotes">${icon('globe')}${g.remotes.length ? '' : 'Add remote'}</button>
      ${g.ahead ? `<span class="chip on" title="Commits to push">↑${g.ahead}</span>` : ''}${g.behind ? `<span class="chip on" title="Commits to pull">↓${g.behind}</span>` : ''}
      <span class="sp" style="flex:1"></span>
      ${g.remotes.length ? `<button class="btn sm" data-act="ppGit" data-op="fetch" title="Fetch">${icon('refresh')}<span class="hide-sm">Fetch</span></button>
      <button class="btn sm" data-act="ppGit" data-op="pull" title="Pull, fast forward only">${icon('in')}Pull</button>
      ${diverged ? `<button class="btn sm warn" data-act="ppGit" data-op="pull-rebase" title="Rebase your commits on top">${icon('in')}Rebase</button>` : ''}
      <button class="btn sm ${g.ahead || !g.upstream ? 'primary' : ''}" data-act="ppGit" data-op="push" title="Push">${icon('out')}Push</button>` : ''}
    </div>
    ${g.op ? `<div class="pp-section git-op">
      <div class="row" style="gap:8px;flex-wrap:wrap">${icon('merge')}<b style="text-transform:capitalize">${esc(g.op.op)}</b><span class="small muted ellipsis" style="flex:1;min-width:120px">${esc(g.op.theirs)} → ${esc(g.op.ours)}</span>
        <span class="chip ${g.conflicts.length ? 'bad' : 'ok'}">${g.conflicts.length ? `${g.conflicts.length} conflict${g.conflicts.length === 1 ? '' : 's'}` : 'All resolved'}</span></div>
      ${g.conflicts.length ? `<div class="list" style="margin-top:8px">${g.conflicts.map(f => `<div class="item gfile" data-act="ppResolve" data-path="${esc(f.path)}"><span class="chip bad" style="min-width:24px;justify-content:center">U</span><span class="mono ellipsis" style="flex:1">${esc(f.path)}</span><span class="btn sm warn">${icon('merge')}Resolve</span></div>`).join('')}</div>` : ''}
      <div class="row" style="gap:6px;margin-top:8px;justify-content:flex-end"><button class="btn sm danger" data-act="ppMergeOp" data-op="abort">${icon('x')}Abort</button><button class="btn sm primary" data-act="ppMergeOp" data-op="continue" ${g.conflicts.length ? 'disabled' : ''}>${icon('check')}Continue</button></div>
    </div>` : ''}
    <section class="git-card">
      <div class="git-card-head">${icon('pencil')}<b>Changes</b><span class="chip">${g.files.length}</span><span class="sp" style="flex:1"></span>${g.files.length ? `<button class="btn sm icon danger" data-act="ppGit" data-op="discard-all" title="Discard all changes">${icon('restore')}</button>` : ''}</div>
      <div class="git-card-body">
      <textarea id="gmsg" class="mono" rows="3" placeholder="Commit message">${esc(msg)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
        <button class="btn sm" data-act="ppGitAi" title="Write message with Claude Haiku">${icon('sparkles')}<span class="hide-sm">Write</span></button>
        <label class="small row" style="gap:5px"><input type="checkbox" id="gall" ${nothingStaged ? 'checked' : ''}>Stage all</label>
        <span class="sp" style="flex:1"></span>
        <button class="btn sm" data-act="ppGitCommit" data-push="0" ${g.files.length ? '' : 'disabled'}>${icon('check')}Commit</button>
        ${g.remotes.length ? `<button class="btn sm primary" data-act="ppGitCommit" data-push="1" ${g.files.length ? '' : 'disabled'}>${icon('out')}Commit &amp; push</button>` : ''}
      </div>
    ${g.staged.length ? `<div class="pp-section"><div class="pp-title row">Staged · ${g.staged.length}<span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppGit" data-op="unstage-all">Unstage all</button></div><div class="list">${g.staged.map(f => gitFile(f, true)).join('')}</div></div>` : ''}
    <div class="pp-section"><div class="pp-title row">Unstaged · ${g.changes.length}<span class="sp" style="flex:1"></span>${g.changes.length ? `<button class="btn sm" data-act="ppGit" data-op="stage-all">Stage all</button>` : ''}${g.changes.length ? `<button class="btn sm" data-act="ppGit" data-op="stash" title="Stash all changes">${icon('archive')}Stash</button>` : ''}</div>
      ${g.changes.length ? `<div class="list">${g.changes.map(f => gitFile(f, false)).join('')}</div>` : '<div class="small muted">Working tree clean</div>'}</div>
    ${g.stashes.length ? `<div class="pp-section"><div class="pp-title row">Stash · ${g.stashes.length}<span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppGit" data-op="unstash">${icon('restore')}Pop latest</button></div>${g.stashes.slice(0, 5).map(s => `<div class="small muted ellipsis">${esc(s.ref)} · ${esc(s.subject)}</div>`).join('')}</div>` : ''}
    <div id="gdiff"></div>
      </div>
    </section>
    <section class="git-card">
      <div class="git-card-head">${icon('history')}<b>History</b><span class="sp" style="flex:1"></span>${g.log.length ? `<button class="btn sm" data-act="ppDiffView">${icon('diff')}Browse</button>` : ''}</div>
      <div class="git-card-body"><div class="list">${g.log.map(c => `
      <div class="item" style="align-items:flex-start" title="${esc(c.hash)}" data-act="ppDiffView" data-to="${esc(c.hash)}">
        <span class="mono small muted">${esc(c.short)}</span>
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(c.subject)}</span><span class="small muted">${esc(c.author)} · ${ago(c.time)}</span></div>
        <div class="chips" style="justify-content:flex-end">${c.refs.slice(0, 3).map(r => `<span class="chip ${r.startsWith('HEAD') ? 'on' : ''}">${esc(r.replace('HEAD -> ', ''))}</span>`).join('')}</div>
      </div>`).join('') || '<div class="small muted">No commits yet</div>'}</div></div>
    </section>
  </div>`
  body.scrollTop = scroll
  const ta = $('#gmsg', body)
  ta.addEventListener('input', () => {
    state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: ta.value }
  })
  $('#gbranch', body).addEventListener('change', async e => {
    const out = await run(api('/api/git/checkout', { method: 'POST', body: { project: p.path, branch: e.target.value } }), `Switched to ${e.target.value}`).catch(() => null)
    state.ui.gitDiff = null
    gitTab(p, body)
    if (out) refresh()
  })
  const sel = state.ui.gitDiff
  if (sel?.project === p.path && [...g.staged, ...g.changes].some(f => f.path === sel.path)) showDiff(p, sel.path, sel.staged, body)
}

async function showDiff(p, file, staged, root) {
  const el = $('#gdiff', root)
  if (!el) return
  el.innerHTML = `<div class="pp-section"><div class="pp-title row"><span class="mono ellipsis" style="text-transform:none;letter-spacing:0">${esc(file)}</span><span class="sp" style="flex:1"></span><button class="btn sm icon" data-act="ppDiffView" data-file="${esc(file)}" title="Open in diff viewer">${icon('expand')}</button><button class="btn sm icon" data-act="ppGitDiffClose" title="Close">${icon('x')}</button></div>${loading()}</div>`
  const d = await api(`/api/git/diff?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(file)}&staged=${staged ? 1 : 0}`).catch(e => ({ diff: '', error: e.message }))
  const box = el.querySelector('.pp-section')
  if (!box) return
  box.lastElementChild.outerHTML = d.error ? empty('alert', d.error) : diffHtml(d.diff)
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function diskTab(p, body) {
  body.innerHTML = busyBox('Measuring project')
  const d = await api(`/api/workspace/disk?project=${encodeURIComponent(p.path)}`).catch(e => ({ error: e.message }))
  if (!isShown(p, 'disk', body)) return
  if (d.error) return (body.innerHTML = empty('alert', d.error))
  body.innerHTML = `
    <div class="kpis" style="grid-template-columns:repeat(2,1fr)">
      <div class="tile"><div class="k">${icon('folder')}Project size</div><div class="v">${bytes(d.total)}</div></div>
      <div class="tile"><div class="k">${icon('broom')}Cleanable</div><div class="v">${bytes(d.cleanable)}</div></div>
    </div>
    <div class="pp-section"><div class="pp-title">Build caches and packages</div>
      ${d.items.length ? `<div class="list" id="ppclean">${d.items.map(i => `
        <label class="item ${i.safe ? '' : 'heavy'}" title="${i.tracked ? 'Tracked by git, kept' : !i.safe ? 'Not git ignored, check before removing' : ''}">
          <input type="checkbox" value="${esc(i.path)}" ${i.checked ? 'checked' : ''} ${i.tracked ? 'disabled' : ''}>
          <div class="col" style="flex:1;min-width:0"><span class="mono ellipsis">${esc(i.path)}</span><span class="small muted">${esc(i.label)}${i.kind === 'deps' ? ' · reinstall after' : ''}</span></div>
          <span class="chip ${i.tracked ? 'bad' : ''}">${i.tracked ? 'tracked' : esc(KIND[i.kind] || i.kind)}</span>
          <b class="small" style="min-width:64px;text-align:right">${bytes(i.size)}</b>
        </label>`).join('')}</div>
        <div class="row" style="margin-top:10px"><span class="small muted" id="ppcleansum"></span><span class="sp" style="flex:1"></span><button class="btn sm primary" id="ppcleanbtn">${icon('broom')}Clean</button></div>` : empty('check', 'Nothing to clean')}
    </div>
    <div class="pp-section"><div class="pp-title">Danger zone</div>
      <div class="pp-danger">${icon('trash')}<div class="col" style="flex:1;min-width:0"><b>Delete project folder</b><span class="small muted">${bytes(d.total)} · whole folder</span></div><button class="btn sm danger" data-act="ppDeleteFolder" data-size="${d.total}">${icon('trash')}Delete</button></div>
    </div>`
  const sum = () => {
    const picked = $$('#ppclean input:checked', body).map(i => d.items.find(x => x.path === i.value))
    $('#ppcleansum', body).textContent = picked.length ? `${picked.length} selected · ${bytes(picked.reduce((a, i) => a + i.size, 0))}` : 'Nothing selected'
    return picked
  }
  if (!d.items.length) return
  $('#ppclean', body).addEventListener('change', sum)
  sum()
  $('#ppcleanbtn', body).onclick = async () => {
    const picked = sum()
    if (!picked.length) return
    const deps = picked.some(i => i.kind === 'deps')
    if (!await confirmBox('Clean project', `Delete ${picked.length} folder${picked.length > 1 ? 's' : ''} (${bytes(picked.reduce((a, i) => a + i.size, 0))})?${deps ? ' Packages need a reinstall after.' : ''} This cannot be undone.`, 'Clean')) return
    const btn = $('#ppcleanbtn', body)
    if (btn) btn.disabled = true
    const out = await run(api('/api/workspace/clean', { method: 'POST', body: { project: p.path, paths: picked.map(i => i.path) } })).catch(() => null)
    if (out) out.errors.length ? out.errors.forEach(e => toast(e, 'bad')) : toast(`Freed ${bytes(out.freed)}`)
    diskTab(p, body)
  }
}

async function freeSpace(el) {
  el.innerHTML = busyBox('Scanning caches')
  const d = await api('/api/cleaner').catch(e => ({ error: e.message }))
  if (!el.isConnected) return
  if (d.error) return (el.innerHTML = empty('alert', d.error))
  const groups = Object.groupBy(d.targets, t => t.group)
  el.innerHTML = d.targets.length ? `${Object.entries(groups).map(([g, list]) => `
    <div class="pp-title" style="margin-top:10px">${esc(g)}</div>
    <div class="list">${list.map(t => `
      <label class="item">
        <input type="checkbox" value="${t.id}" ${t.risk === 'safe' ? 'checked' : ''}>
        ${icon(t.icon || 'archive')}
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(t.label)}</span>${t.note ? `<span class="small muted ellipsis">${esc(t.note)}</span>` : ''}</div>
        <span class="chip ${RISK[t.risk][0]}">${RISK[t.risk][1]}</span>
        <b class="small" style="min-width:64px;text-align:right">${bytes(t.size)}</b>
      </label>`).join('')}</div>`).join('')}
    <div class="row" style="margin-top:12px"><span class="small muted" id="fssum"></span><span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppFreeScan">${icon('refresh')}</button><button class="btn sm primary" id="fsclean">${icon('broom')}Clean</button></div>` : empty('check', 'Already clean')
  const sum = () => {
    const picked = $$('input:checked', el).map(i => d.targets.find(t => t.id === i.value))
    const s = $('#fssum', el)
    if (s) s.textContent = picked.length ? `${picked.length} selected · ${bytes(picked.reduce((a, t) => a + t.size, 0))}` : 'Nothing selected'
    return picked
  }
  el.addEventListener('change', () => {
    const b = $('#fsclean', el)
    if (b?.dataset.armed) {
      delete b.dataset.armed
      b.classList.replace('danger', 'primary')
      b.innerHTML = `${icon('broom')}Clean`
    }
    sum()
  })
  sum()
  const btn = $('#fsclean', el)
  if (!btn) return
  btn.onclick = async () => {
    const picked = sum()
    if (!picked.length) return
    const risky = picked.filter(t => t.risk !== 'safe').map(t => t.label)
    if (!btn.dataset.armed) {
      btn.dataset.armed = '1'
      btn.classList.replace('primary', 'danger')
      btn.innerHTML = `${icon('alert')}Confirm clean ${bytes(picked.reduce((a, t) => a + t.size, 0))}`
      if (risky.length) $('#fssum', el).textContent = `${risky.join(', ')} cannot be restored`
      return
    }
    el.innerHTML = busyBox('Cleaning')
    const out = await run(api('/api/cleaner', { method: 'POST', body: { ids: picked.map(t => t.id) } })).catch(() => null)
    if (out) {
      toast(`Freed ${bytes(out.freed)}`)
      out.results.filter(r => r.note).forEach(r => toast(`${r.id}: ${r.note}`, 'bad'))
    }
    freeSpace(el)
  }
}

function usageTiles(s) {
  if (!s) return ''
  const tile = (glyph, label, value, note) => `<div class="tile"><div class="k">${icon(glyph)}${label}</div><div class="v">${value}</div><div class="s">${note}</div></div>`
  const percent = share => `${Math.round(share * 100)}%`
  return [
    tile('gauge', 'CPU', s.load == null ? '–' : percent(s.load), `${s.cores} cores`),
    tile('db', 'RAM', percent(s.memUsed), `${bytes(s.memUsed * s.memTotal)} of ${bytes(s.memTotal)}`),
    s.disk ? tile('archive', 'Disk free', bytes(s.disk.free), `of ${bytes(s.disk.total)}`) : '',
    s.battery ? tile('zap', 'Battery', percent(s.battery.pct), s.battery.charging ? 'charging' : 'on battery') : ''
  ].join('')
}

subscribe('system', () => {
  const tiles = $('#pppcusage')
  if (tiles) tiles.innerHTML = usageTiles(getSystem())
})

function laptopPanel(panel) {
  const s = getSystem()
  const procs = allProcs().filter(x => x.status === 'running')
  const ext = allExternal()
  panel.innerHTML = `<div class="dock-grip"></div><div class="pp-head"><div class="laptop">${icon('laptop')}</div><div class="col" style="flex:1"><b style="font-size:15px">${esc(s?.name || 'My PC')}</b><span class="small muted">${esc(s?.os || '')}${s?.model ? ` · ${esc(s.model)}` : ''}</span></div>${dockWinBtns({ closeAct: 'homeClose' })}</div>
    <div class="pp-body">
      <div class="kpis" id="pppcusage" style="grid-template-columns:repeat(2,1fr)">${usageTiles(s)}</div>
      <div class="pp-section"><div class="pp-title">Running servers</div>${ext.map(x => extRow(x, true)).join('')}${procs.length || ext.length ? procs.map(x => `<div class="pp-cmd running"><div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(x.name)} · ${esc(x.label)}</b>${x.urls[0] ? `<a class="small" href="${esc(x.urls[0])}" target="_blank" rel="noopener">${esc(x.urls[0])}</a>` : ''}</div><button class="btn sm danger" data-act="ppStop" data-proc="${x.id}">${icon('stop')}</button></div>`).join('') : '<div class="small muted">None</div>'}</div>
      <div class="pp-section"><div class="pp-title">Agents working</div><div id="ppagents">${activeRunsHtml()}</div></div>
      <div class="pp-section"><div class="pp-title row">${icon('msg')}AI chats<span class="sp" style="flex:1"></span><button class="btn sm icon" data-act="chatHeadOpen" data-project="~" title="New chat">${icon('plus')}</button></div><div id="pppcchats">${pcChatsHtml()}</div></div>
      <div class="pp-section"><div class="pp-title">Projects on this PC</div><button class="btn sm primary" data-act="ppAutoScan">${icon('search')}Auto scan</button></div>
      <div class="pp-section"><div class="pp-title">Free up space</div><button class="btn sm primary" data-act="ppFreeScan">${icon('broom')}Scan caches and temp files</button></div>
      <div class="pp-section row" style="gap:8px"><button class="btn sm primary" data-act="runNew">${icon('play')}New run</button><button class="btn sm" data-act="homeAdd">${icon('plus')}Add project</button></div>
    </div>`
}

const specialTab = p => ['media', 'kaggle'].findLast(type => p.types.includes(type))

function pickTab(panel, p, wanted) {
  const tabs = tabsFor(p).map(([id]) => id)
  if (panel.dataset.solo) return tabs.includes(wanted) ? wanted : tabs[0]
  const free = tabs.filter(id => !tabWindow(p.path, id))
  if (free.includes(wanted)) return wanted
  return free[0] || (tabs.includes(wanted) ? wanted : tabs[0])
}

export function renderPanel(panel, p, { reload, soft = false, tab } = {}) {
  reloadFn = reload
  const isSame = Boolean(p) && panel.dataset.project === p.path && Boolean($('.pp-body', panel))
  if (soft && isSame) return softRender(panel, p)
  panel.dataset.project = p?.path || ''
  if (!panel.fullBound) {
    panel.addEventListener('fullchange', onFullChange)
    for (const type of ['pointerdown', 'focusin', 'click']) panel.addEventListener(type, () => activate(panel), true)
    panel.fullBound = true
  }
  if (!p) {
    delete panel.dataset.tab
    setActive(panel)
    laptopPanel(panel)
    ensurePopupHandles(panel)
    return
  }
  if (!isSame) panel.classList.remove('full')
  const wanted = tab || (isSame && panel.dataset.tab) || (current !== p.path && specialTab(p)) || state.ui.panelTab || 'run'
  panel.dataset.tab = pickTab(panel, p, wanted)
  setActive(panel)
  const info = tabsFor(p).find(([id]) => id === panel.dataset.tab)
  if (panel.dataset.solo) Object.assign(panel.dataset, { winIcon: info[1], winTitle: `${info[2]} · ${p.name}` })
  panel.innerHTML = `<div class="dock-grip"></div>${panel.dataset.solo ? windowHeader(p, info) : header(p, info[0])}<div class="pp-body" id="ppbody"></div>`
  ensurePopupHandles(panel)
  renderBody(p, panel)
}

async function openTabWindow(p, tab) {
  if (focusTab(p.path, tab)) return
  const sources = panelsOf(p.path, tab)
  for (const panel of sources) if (!await leaveFile(panel)) return
  const panel = document.createElement('aside')
  panel.className = 'ppanel'
  panel.dataset.solo = '1'
  $('#win-stage').append(panel)
  renderPanel(panel, p, { reload: reloadFn, tab })
  setPopup(panel, true, { onClose: () => !fileDirty(panel) || window.confirm('Discard changes?') })
  for (const source of sources) renderPanel(source, p, { reload: reloadFn })
  setActive(panel)
  focusWindow(panel)
}

export function focusTab(path, tab) {
  const panel = tabWindow(path, tab)
  if (!panel) return false
  const p = projectAt(path)
  if (p && tab === 'logs') renderBody(p, panel)
  setActive(panel)
  return focusWindowByKey(tabKey(path, tab))
}

async function showTab(p, tab) {
  const from = [rootPanel(), ...$$('.ppanel')].find(({ hidden, dataset }) => !hidden && dataset.project === p.path)
  if (!from) return
  const panel = tabWindow(p.path, tab) || (from.dataset.solo ? panelsOf(p.path, tab)[0] : from)
  if (!panel) return openTabWindow(p, tab)
  panel.dataset.tab = tab
  setActive(panel)
  $$('.pp-tabs .tab', panel).forEach(button => button.classList.toggle('on', button.dataset.tab === tab))
  renderBody(p, panel)
  if (panel !== from) focusWindow(panel)
}

const editing = body => {
  const el = document.activeElement
  return (body.contains(el) && el.matches('input, textarea, select')) || $$('#ppaddcmd .input', body).some(i => i.value)
}

function softRender(panel, p) {
  const sub = $('.pp-sub', panel)
  if (sub) sub.outerHTML = subHtml(p)
  paintTabBadges()
  const body = $('#ppbody', panel)
  if (!['run', 'git'].includes(panel.dataset.tab) || editing(body)) return
  const scroll = body.scrollTop
  renderBody(p, panel)
  body.scrollTop = scroll
}

const projectAt = path => hooks.getData()?.projects.find(x => x.path === path)
const project = () => projectAt(current)

async function autoScan(el) {
  el.innerHTML = busyBox('Scanning your home folder')
  const r = await api('/api/workspace/scan').catch(e => ({ error: e.message }))
  if (!el.isConnected) return
  if (r.error) return (el.innerHTML = empty('alert', r.error))
  const fresh = r.found.filter(f => !f.known)
  const recent = Date.now() - 90 * 86400000
  if (!fresh.length) return (el.innerHTML = `<div class="small muted">${r.found.length} projects found, all already on the canvas</div><button class="btn sm" data-act="ppAutoScan" style="margin-top:8px">${icon('refresh')}Scan again</button>`)
  const groups = Object.groupBy(fresh, f => f.path.split('/').slice(0, -1).join('/') || '~')
  el.innerHTML = `
    <div class="row small" style="gap:8px;margin-bottom:6px">
      <span class="muted">${fresh.length} new · ${r.found.length - fresh.length} already added · ${r.dirs} folders in ${r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)}s`}${r.truncated ? ' · stopped early' : ''}</span>
      <span class="sp" style="flex:1"></span>
      <button class="btn sm" data-scanpick="recent">Recent</button><button class="btn sm" data-scanpick="all">All</button><button class="btn sm" data-scanpick="none">None</button>
    </div>
    <div class="scanlist">${Object.entries(groups).map(([g, list]) => `
      <div class="pp-title" style="margin:10px 0 4px">${esc(g)}</div>
      ${list.map(f => `<label class="item" title="${esc(f.path)}">
        <input type="checkbox" value="${esc(f.path)}" data-recent="${f.mtime > recent ? 1 : 0}" ${f.mtime > recent ? 'checked' : ''}>
        ${typeBadge(f.types[0], 'sm')}
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(f.name)}</span><span class="small muted ellipsis">${esc(f.types.join(' · '))}${f.git ? ' · git' : ''}${f.hidden ? ' · hidden' : ''}</span></div>
        <span class="small muted">${ago(f.mtime)}</span>
      </label>`).join('')}`).join('')}</div>
    <div class="row" style="margin-top:10px"><span class="small muted" id="scansum"></span><span class="sp" style="flex:1"></span><button class="btn sm primary" id="scanimport">${icon('download')}Import</button></div>`
  const sum = () => {
    const n = $$('.scanlist input:checked', el).length
    $('#scansum', el).textContent = n ? `${n} selected` : 'Nothing selected'
    $('#scanimport', el).disabled = !n
  }
  el.addEventListener('change', sum)
  el.querySelectorAll('[data-scanpick]').forEach(b => b.addEventListener('click', () => {
    $$('.scanlist input', el).forEach(i => {
      i.checked = b.dataset.scanpick === 'all' || (b.dataset.scanpick === 'recent' && i.dataset.recent === '1')
    })
    sum()
  }))
  sum()
  $('#scanimport', el).onclick = async () => {
    const paths = $$('.scanlist input:checked', el).map(i => i.value)
    const out = await run(api('/api/workspace/import', { method: 'POST', body: { paths } })).catch(() => null)
    if (!out) return
    out.failed.forEach(f => toast(f, 'bad'))
    toast(`Imported ${out.added.length} project${out.added.length === 1 ? '' : 's'}`)
    await refresh()
    autoScan(el)
  }
}

const scanDialog = (title, id) => {
  const existing = document.getElementById(id)
  if (existing?.isConnected) return existing
  const m = modal(title, `<div class="scan-dialog" id="${id}"></div>`, '')
  m.classList.add('wide')
  return $(`#${id}`, m)
}

on('ppAutoScan', () => autoScan(scanDialog('Projects on this PC', 'autoscan')))
on('ppFreeScan', () => freeSpace(scanDialog('Free up space', 'freespace')))

on('ppStopExt', async el => {
  if (!await confirmBox('Stop process', `Stop ${el.dataset.name} (pid ${el.dataset.pid})? It was started outside AION.`, 'Stop')) return
  await run(api('/api/listeners/stop', { method: 'POST', body: { pid: Number(el.dataset.pid) } }), 'Stopped')
})

async function gitBusy(el, label, fn) {
  const prev = el?.innerHTML
  if (el) {
    el.disabled = true
    el.innerHTML = `<span class="spin sm"></span>${label}`
  }
  const out = await fn().catch(() => null)
  if (el?.isConnected) {
    el.disabled = false
    el.innerHTML = prev
  }
  return out
}

on('ppGitRemotes', () => {
  const p = project()
  const git = p && gitStates.get(p.path)
  if (git) remotesModal(p, git)
})
on('ppRemoteDel', async el => {
  const p = project()
  if (!p || !await confirmBox('Remove remote', `Remove ${el.dataset.name}? Your commits stay, only the link is removed.`, 'Remove')) return
  const out = await run(api('/api/git/remote-remove', { method: 'POST', body: { project: p.path, name: el.dataset.name } }), 'Remote removed').catch(() => null)
  if (out) redraw(p, 'git')
})
on('ppRemoteEdit', el => {
  const p = project()
  if (!p) return
  const m = modal(`Change ${el.dataset.name} URL`, `<input class="input mono" id="remurl" value="${esc(el.dataset.url)}" autocomplete="off">`, `<button class="btn primary" id="remsave">${icon('save')}Save</button>`)
  $('#remsave', m).addEventListener('click', async () => {
    const out = await run(api('/api/git/remote-url', { method: 'POST', body: { project: p.path, name: el.dataset.name, url: $('#remurl', m).value } }), 'URL updated').catch(() => null)
    if (!out) return
    closeLayer()
    redraw(p, 'git')
  })
})

const GIT_DONE = { init: 'Repository created', stage: 'Staged', 'stage-all': 'All staged', unstage: 'Unstaged', 'unstage-all': 'All unstaged', discard: 'Changes discarded', 'discard-all': 'All changes discarded', fetch: 'Fetched', pull: 'Pulled', 'pull-rebase': 'Rebased', push: 'Pushed', stash: 'Stashed', unstash: 'Stash applied' }
const GIT_REMOTE_OPS = new Set(['fetch', 'pull', 'pull-rebase', 'push'])

async function gitRemoteAction(op, body, okText) {
  let req = body
  while (true) {
    try {
      const out = await api(`/api/git/${op}`, { method: 'POST', body: req })
      if (okText) toast(okText)
      return out
    } catch (e) {
      if (e.authRequired) {
        const auth = await askGitCredentials({
          host: e.host,
          remoteUrl: e.remoteUrl,
          error: req.auth ? e.message : '',
          username: req.auth?.username || ''
        })
        if (!auth) return null
        req = { ...body, auth }
        continue
      }
      toast(e.message, 'bad')
      throw e
    }
  }
}

on('ppGit', async el => {
  const p = project()
  const { op, path: file } = el.dataset
  if (op === 'discard-all') {
    const count = (gitStates.get(p.path)?.files || []).length
    if (!await confirmBox('Discard all changes', `Throw away all changes in ${count} file${count === 1 ? '' : 's'}, staged and new files too? This cannot be undone.`, 'Discard all')) return
  }
  if (op === 'discard' && !await confirmBox('Discard changes', `Throw away all changes in ${file}? This cannot be undone.`, 'Discard')) return
  if (op === 'pull-rebase' && !await confirmBox('Rebase', 'Replay your local commits on top of the remote branch? Uncommitted changes are stashed and put back.', 'Rebase')) return
  const payload = { project: p.path, paths: file ? [file] : undefined }
  const out = await gitBusy(el, '', () => GIT_REMOTE_OPS.has(op) ? gitRemoteAction(op, payload, GIT_DONE[op]) : run(api(`/api/git/${op}`, { method: 'POST', body: payload }), GIT_DONE[op]))
  if (out?.output && ['push', 'pull', 'fetch'].includes(op)) toast(out.output.split('\n').pop())
  if ((op === 'discard' && state.ui.gitDiff?.path === file) || op === 'discard-all') state.ui.gitDiff = null
  redraw(p, 'git')
  if (['init', 'pull', 'pull-rebase', 'unstash', 'discard', 'discard-all'].includes(op)) refresh()
})
on('ppGitDiff', el => {
  const p = project()
  state.ui.gitDiff = { project: p.path, path: el.dataset.path, staged: el.dataset.staged === '1' }
  const panel = el.closest('.ppanel')
  $$('.gfile', panel).forEach(f => f.classList.toggle('on', f === el))
  showDiff(p, el.dataset.path, el.dataset.staged === '1', panel)
})
on('ppGitDiffClose', button => {
  const panel = button.closest('.ppanel')
  state.ui.gitDiff = null
  $$('.gfile', panel).forEach(f => f.classList.remove('on'))
  const el = $('#gdiff', panel)
  if (el) el.innerHTML = ''
})
on('ppCopyPath', async el => {
  const p = project()
  if (!p) return
  await navigator.clipboard.writeText(p.path).then(() => {
    el.innerHTML = icon('check')
    el.classList.add('done')
    setTimeout(() => {
      el.innerHTML = icon('copy')
      el.classList.remove('done')
    }, 1200)
  }, () => toast('Could not copy', 'bad'))
})
on('ppDiffView', el => {
  const p = project()
  if (!p) return
  openDiffView(p.path, { to: el.dataset.to || 'WORKTREE', file: el.dataset.file || null, name: p.name })
})
on('ppResolve', el => {
  const p = project()
  if (!p) return
  openResolver(p.path, el.dataset.path, { onDone: () => redraw(p, 'git') })
})
on('ppMergeOp', async el => {
  const p = project()
  const op = el.dataset.op
  if (op === 'abort' && !await confirmBox('Abort', 'Stop and go back to how things were before? Your conflict fixes are lost.', 'Abort')) return
  const out = await gitBusy(el, '', () => run(api(`/api/git/merge/${op}`, { method: 'POST', body: { project: p.path } }), op === 'abort' ? 'Aborted' : 'Continued'))
  if (out?.state) toast(`Still ${out.state.op}, more steps left`)
  redraw(p, 'git')
  refresh()
})
on('ppGitMerge', async () => {
  const p = project()
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`)
  const others = g.branches.filter(b => !b.current && !(b.remote && g.branches.some(l => !l.remote && b.name.endsWith(`/${l.name}`) && l.current)))
  if (!others.length) return toast('No other branches', 'bad')
  const m = modal(`Merge into ${g.branch}`, `<div class="field"><label>${icon('branch')} From</label><select id="mbname">${others.map(b => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('')}</select></div><label class="small row" style="gap:6px"><input type="checkbox" id="mbnoff">Always make a merge commit</label>`, `<button class="btn" id="mbpeek">${icon('diff')}Preview</button><button class="btn primary" id="ok">${icon('merge')}Merge</button>`)
  $('#mbpeek', m).onclick = async () => {
    const to = $('#mbname', m).value
    const base = await api(`/api/git/mergebase?project=${encodeURIComponent(p.path)}&a=${encodeURIComponent(g.branch)}&b=${encodeURIComponent(to)}`).catch(() => ({}))
    closeLayer()
    openDiffView(p.path, { from: base.hash || g.branch, to, name: p.name })
  }
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/git/merge/merge', { method: 'POST', body: { project: p.path, branch: $('#mbname', m).value, noff: $('#mbnoff', m).checked } })).catch(() => null)
    if (!out) return
    closeLayer()
    toast(out.conflicts ? 'Conflicts to resolve' : 'Merged', out.conflicts ? 'bad' : 'ok')
    redraw(p, 'git')
    refresh()
  }
})
on('ppGitAi', async el => {
  const panel = el.closest('.ppanel')
  const p = project()
  const out = await gitBusy(el, 'Writing', () => run(api('/api/git/message', { method: 'POST', body: { project: p.path } })))
  if (!out) return
  const ta = $('#gmsg', panel)
  if (ta) ta.value = out.message
  state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: out.message }
})
on('ppGitCommit', async el => {
  const panel = el.closest('.ppanel')
  const p = project()
  const message = $('#gmsg', panel)?.value.trim()
  if (!message) return toast('Write a commit message', 'bad')
  const all = $('#gall', panel)?.checked
  const done = await gitBusy(el, 'Committing', () => run(api('/api/git/commit', { method: 'POST', body: { project: p.path, message, all } }), 'Committed'))
  if (!done) return
  state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: '' }
  const ta = $('#gmsg', panel)
  if (ta) ta.value = ''
  state.ui.gitDiff = null
  if (el.dataset.push === '1') {
    const pushed = await gitBusy(el, 'Pushing', () => gitRemoteAction('push', { project: p.path }, 'Pushed'))
    if (pushed?.output) toast(pushed.output)
  }
  redraw(p, 'git')
  refresh()
})
on('ppGitBranch', () => {
  const p = project()
  const m = modal('New branch', `<div class="field"><label>${icon('branch')} Name</label><input class="input mono" id="nbname" placeholder="feature/my-change" autocomplete="off"></div><div class="small muted">Starts from the current branch and switches to it. Your changes come along.</div>`, `<button class="btn primary" id="ok">${icon('plus')}Create</button>`)
  const input = $('#nbname', m)
  input.focus()
  input.addEventListener('keydown', e => e.key === 'Enter' && $('#ok', m).click())
  $('#ok', m).onclick = async () => {
    const name = input.value.trim()
    if (!name) return
    const out = await run(api('/api/git/branch', { method: 'POST', body: { project: p.path, name } }), `On ${name}`).catch(() => null)
    if (!out) return
    closeLayer()
    redraw(p, 'git')
    refresh()
  }
})
on('ppGitDelBranch', async () => {
  const p = project()
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`)
  const others = g.branches.filter(b => !b.remote && !b.current).map(b => b.name)
  if (!others.length) return toast('No other local branches', 'bad')
  const m = modal('Delete branch', `<div class="field"><label>${icon('branch')} Branch</label><select id="dbname">${others.map(n => `<option>${esc(n)}</option>`).join('')}</select></div><label class="small row" style="gap:6px"><input type="checkbox" id="dbforce">Delete even if not merged</label>`, `<button class="btn primary danger" id="ok">${icon('trash')}Delete</button>`)
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/git/delete-branch', { method: 'POST', body: { project: p.path, name: $('#dbname', m).value, force: $('#dbforce', m).checked } }), 'Branch deleted').catch(() => null)
    if (!out) return
    closeLayer()
    redraw(p, 'git')
  }
})

on('ppTab', (el, event) => {
  const root = el.closest('.ppanel')
  const p = projectAt(root.dataset.project)
  if (!p) return
  const { tab } = el.dataset
  if (!POPOUT && (event?.metaKey || event?.ctrlKey)) return openTabWindow(p, tab)
  if (focusTab(p.path, tab)) return
  setActive(root)
  return showTab(p, tab)
})

document.addEventListener('contextmenu', event => {
  const el = event.target.closest('.pp-tabs .tab')
  if (!el || POPOUT) return
  event.preventDefault()
  const p = projectAt(el.closest('.ppanel').dataset.project)
  if (p) openPopMenu(event, [{ icon: 'winPopup', label: 'Open in new window', run: () => openTabWindow(p, el.dataset.tab) }])
}, true)

on('ppStart', async el => {
  const p = project()
  const cmd = p?.commands.find(c => c.id === el.dataset.cmd)
  if (!cmd) return
  const web = cmd.web ? webPref(p, cmd) : {}
  const out = await run(api('/api/procs', { method: 'POST', body: { project: p.path, commandId: cmd.id, device: cmd.device ? state.ui.flutterDevice : cmd.adb ? state.ui.adbDevice || null : null, serial: cmd.serial ? state.ui.serialPort || null : null, port: web.port ?? null, lan: Boolean(web.lan) } }), `${cmd.label} started`).catch(() => null)
  if (!out) return
  state.ui.panelProc = out.id
  if (!cmd.long) return showTab(p, 'logs')
  redraw(p, 'run')
  redraw(p, 'logs')
})
on('ppStop', el => run(api(`/api/procs/${el.dataset.proc}/stop`, { method: 'POST' }), 'Stopping'))
on('ppInput', el => run(api(`/api/procs/${el.dataset.proc}/input`, { method: 'POST', body: { text: el.dataset.text } }), el.dataset.text === 'r' ? 'Hot reload' : 'Hot restart'))
on('ppShowLog', el => {
  state.ui.panelProc = el.dataset.proc
  const p = project()
  if (p) return showTab(p, 'logs')
})
on('ppProcDel', async el => {
  await run(api(`/api/procs/${el.dataset.proc}`, { method: 'DELETE' }))
  state.ui.panelProc = null
  const p = project()
  if (p) redraw(p, 'logs')
})
on('ppDir', async el => {
  const p = project()
  if (!p || !await leaveFile()) return
  state.ui.filesPath = { ...state.ui.filesPath, [p.path]: el.dataset.path }
  state.ui.filesQ = { ...state.ui.filesQ, [p.path]: '' }
  const search = $('#ppfq', rootPanel())
  if (search) search.value = ''
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  redraw(p, 'files')
})
on('ppFile', async el => {
  const p = project()
  if (p && opensOutside(el.dataset.path)) return openFile(`${p.path}/${el.dataset.path}`, { newWindow: true })
  if (!p || state.ui.fileOpen?.[p.path] === el.dataset.path || !await leaveFile()) return
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: el.dataset.path }
  redraw(p, 'files')
})
on('ppBackToFile', () => {
  const p = project()
  if (!p) return
  return showTab(p, 'files')
})
on('ppFileClose', async () => {
  const p = project()
  if (!p || !await leaveFile()) return
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  redraw(p, 'files')
})
on('ppTreeDir', el => {
  const p = project()
  if (!p) return
  const open = treeOpen.get(p.path) || new Set()
  const rel = el.dataset.path
  if (open.has(rel)) [...open].filter(d => d === rel || d.startsWith(`${rel}/`)).forEach(d => open.delete(d))
  else open.add(rel)
  treeOpen.set(p.path, open)
  renderTree(p)
})
on('ppTreeRefresh', () => {
  const p = project()
  if (!p) return
  for (const key of treeCache.keys()) if (key.startsWith(`${p.path}\n`)) treeCache.delete(key)
  renderTree(p)
})
on('ppAskFile', el => {
  const p = project()
  const { fileEditor } = el.closest('.ppanel')
  const sel = fileEditor?.input.isConnected ? fileEditor.selection() : null
  const prev = (state.ui.ppDraft?.[p.path] || '').trimEnd()
  const ask = askPrompt(el.dataset.path, sel)
  state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: prev ? `${prev}\n\n${ask}` : ask }
  return showTab(p, 'ai')
})
on('ppMore', () => {
  const p = project()
  openNewRun({ project: p.path, prompt: state.ui.ppDraft?.[p.path] || '', files: aiFiles.get(p.path) })
})
on('ppOpenApp', el => run(api('/api/workspace/open', { method: 'POST', body: { project: el.dataset.path || current, app: el.dataset.app } })))
on('ppCmdDel', async el => {
  const panel = el.closest('.ppanel')
  const label = el.dataset.label
  const out = await run(api('/api/workspace/command', { method: 'DELETE', body: { project: current, label } }), 'Removed').catch(() => null)
  if (!out) return
  const p = project()
  const body = $('.pp-body', panel)
  if (p) {
    const builtIn = p.commands.filter(c => !c.custom)
    const custom = p.commands.filter(c => c.custom && c.label !== label).map((c, i) => ({ ...c, id: `custom:${i}` }))
    p.commands = [...builtIn, ...custom]
    const scroll = body?.scrollTop || 0
    redraw(p, 'run')
    if (body) body.scrollTop = scroll
  }
  refresh()
})
on('ppTask', async el => {
  await run(api('/api/projects/task', { method: 'POST', body: { project: current, file: el.dataset.file, line: Number(el.dataset.line), done: el.dataset.done !== 'true' } }))
  const p = project()
  if (p) redraw(p, 'tasks')
})
on('ppDocFollow', async el => {
  await run(api('/api/projects/followup', { method: 'POST', body: { project: current, file: el.dataset.file, line: Number(el.dataset.line), done: true } }))
  const p = project()
  if (p) redraw(p, 'tasks')
})
on('ppFollow', async el => {
  await run(api('/api/tracker/toggle', { method: 'POST', body: { file: el.dataset.file, line: Number(el.dataset.line), done: true } }))
  const p = project()
  if (p) redraw(p, 'tasks')
})

subscribe('proc.log', ({ id, lines }) => {
  for (const term of $$('#term').filter(({ dataset }) => dataset.proc === id)) {
    const stick = term.scrollTop + term.clientHeight >= term.scrollHeight - 30
    term.textContent += `\n${lines.join('\n')}`
    if (term.textContent.length > 400000) term.textContent = term.textContent.slice(-300000)
    if (stick) term.scrollTop = term.scrollHeight
  }
})

subscribe('proc.update', ({ proc }) => {
  const p = projectAt(proc.project)
  if (!p) return
  redraw(p, 'run')
  for (const panel of panelsOf(p.path, 'logs')) {
    if ($('#term', panel)?.dataset.proc !== proc.id || proc.status !== 'running' || !$('#ppstdin', panel)) renderBody(p, panel)
  }
})

function refreshRunLists() {
  const agents = document.getElementById('ppagents')
  if (agents) agents.innerHTML = activeRunsHtml()
  const chats = document.getElementById('pppcchats')
  if (chats) chats.innerHTML = pcChatsHtml()
  for (const list of $$('#pprunlist')) {
    const p = projectAt(list.closest('.ppanel')?.dataset.project)
    if (p) list.innerHTML = projectRunsHtml(p)
  }
}

subscribe('run.update', refreshRunLists)
subscribe('run.delete', refreshRunLists)
subscribe('hello', refreshRunLists)
for (const event of ['hello', 'run.update', 'run.delete', 'proc.update', 'proc.delete', 'external', 'seen']) subscribe(event, paintTabBadges)


document.addEventListener('keydown', async e => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'p' || e.shiftKey) return
  const panel = rootPanel()
  const p = project()
  if (!panel || panel.hidden || !p) return
  e.preventDefault()
  if (!await leaveFile(tabWindow(p.path, 'files') || panel)) return
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  await showTab(p, 'files')
  const search = $('#ppfq', rootPanel())
  search?.focus()
  search?.select()
})

on('ppDeleteFolder', el => {
  const p = project()
  if (!p) return
  const name = p.path.split('/').pop()
  const nested = (hooks.getData()?.projects || []).filter(x => x.path.startsWith(p.path + '/')).length
  const m = modal('Delete project folder', `
    <div class="pp-danger" style="margin-bottom:12px">${icon('alert')}<div class="col" style="min-width:0"><b class="mono ellipsis">${esc(p.path)}</b><span class="small muted">${bytes(Number(el.dataset.size) || 0)}${nested ? ` · ${nested} nested project${nested > 1 ? 's' : ''}` : ''}</span></div></div>
    <label class="row small" style="gap:8px;margin-bottom:12px"><input type="checkbox" id="delforever">Skip trash, delete forever</label>
    <div class="field"><label>Type <b class="mono">${esc(name)}</b> to confirm</label><input class="input mono" id="delname" autocomplete="off" spellcheck="false" data-nodraft></div>`,
  `<button class="btn danger" id="delok" disabled>${icon('trash')}<span id="dellabel">Move to trash</span></button>`)
  const input = $('#delname', m)
  const ok = $('#delok', m)
  const forever = $('#delforever', m)
  input.addEventListener('input', () => {
    ok.disabled = input.value !== name
  })
  forever.addEventListener('change', () => {
    $('#dellabel', m).textContent = forever.checked ? 'Delete forever' : 'Move to trash'
  })
  input.addEventListener('keydown', e => e.key === 'Enter' && !ok.disabled && ok.click())
  input.focus()
  ok.onclick = async () => {
    ok.disabled = true
    const out = await run(api('/api/workspace/delete', { method: 'POST', body: { project: p.path, confirm: input.value, forever: forever.checked } }), forever.checked ? 'Folder deleted' : 'Moved to trash, restore in Backups').catch(() => null)
    if (!out) {
      ok.disabled = false
      return
    }
    closeLayer()
    $$('#win-stage .ppanel').filter(({ dataset }) => dataset.project === p.path).forEach(panel => closeFloatingWindow(panel, { force: true }))
    hooks.close()
    await refresh()
  }
})
