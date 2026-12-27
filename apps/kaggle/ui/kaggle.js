import { icon } from '../../shell/ui/icons.js'
import { browseFolder } from '../../git/ui/clone.js'
import { $, $$, esc, api, run, toast, confirmBox, loading, empty } from '../../shell/ui/core.js'

const ACCELERATORS = [['', 'CPU'], ['NvidiaTeslaT4', 'GPU T4 ×2'], ['TpuV5E8', 'TPU v5e'], ['TpuV6E8', 'TPU v6e']]
const SOURCES = [['blank', 'file', 'New'], ['notebook', 'book', 'Notebook'], ['dataset', 'db', 'Dataset'], ['competition', 'trophy', 'Competition']]
const INPUT_TYPES = { dataset: ['db', 'owner/dataset'], competition: ['target', 'competition'], model: ['brain', 'owner/model/framework/variation/version'], notebook: ['book', 'owner/notebook (its output)'] }
const TOKEN_URL = 'https://www.kaggle.com/settings/api'

const post = (url, body = {}) => api(url, { method: 'POST', body })
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const options = (list, selected) => list.map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('')
const link = (url, label) => `<a class="chip on" href="${esc(url)}" target="_blank" rel="noopener">${icon('globe')}${label}</a>`
const logHtml = text => `<pre class="joblog" style="max-height:220px">${esc(text || '…')}</pre>`

async function followJob(job, box) {
  for (;;) {
    const current = await api(`/api/jobs/${job.id}`).catch(() => null)
    if (!current || !box.isConnected) return current
    box.innerHTML = logHtml(current.log)
    const log = box.firstElementChild
    const url = current.log.match(/https:\/\/www\.kaggle\.com\/\S*oauth\S*/)?.[0]
    if (url && current.status === 'running') box.insertAdjacentHTML('beforeend', link(url, 'Open sign in page'))
    log.scrollTop = log.scrollHeight
    if (current.status !== 'running') return current
    await pause(1500)
  }
}

const stepRow = (done, title, body = '') => `
  <div class="pp-cmd" style="align-items:flex-start">
    <span class="chip ${done ? 'ok' : ''}">${icon(done ? 'check' : 'square')}</span>
    <div class="col" style="flex:1;min-width:0;gap:8px"><b>${title}</b>${body}</div>
  </div>`

function setupHtml({ installed, account }) {
  const install = installed ? '' : `<button type="button" class="btn primary" data-kg="install" style="align-self:flex-start">${icon('download')}Install</button>`
  const signIn = !installed || account ? '' : `
    <button type="button" class="btn primary" data-kg="login" style="align-self:flex-start">${icon('globe')}Sign in with browser</button>
    <div class="row" style="gap:6px"><input class="input mono" data-kg-token type="password" placeholder="KGAT_…" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" data-kg="token">${icon('check')}Save</button></div>
    <div class="chips">${link(TOKEN_URL, 'Get token')}</div>`
  return stepRow(installed, 'Kaggle CLI', install) + stepRow(Boolean(account), account ? esc(account.user) : 'Sign in', signIn) + '<div data-kg-log></div>'
}

async function bindSetup(box, status, onReady) {
  box.innerHTML = setupHtml(status)
  const refresh = async () => {
    if (!box.isConnected) return
    const next = await api('/api/kaggle/status').catch(() => status)
    if (next.account) return onReady(next)
    bindSetup(box, next, onReady)
  }
  const runJob = async (button, url) => {
    button.disabled = true
    const job = await run(post(url)).catch(() => null)
    if (!job) return (button.disabled = false)
    const done = await followJob(job, $('[data-kg-log]', box))
    if (done?.status === 'done') return refresh()
    button.disabled = false
  }
  $('[data-kg="install"]', box)?.addEventListener('click', e => runJob(e.currentTarget, '/api/kaggle/install'))
  $('[data-kg="login"]', box)?.addEventListener('click', e => runJob(e.currentTarget, '/api/kaggle/login'))
  $('[data-kg="token"]', box)?.addEventListener('click', async () => {
    const token = $('[data-kg-token]', box).value
    if (await run(post('/api/kaggle/token', { token }), 'Signed in').catch(() => null)) refresh()
  })
}

function bindSearch(root, typeOf, input) {
  const results = $('[data-kg-results]', root)
  $('[data-kg="search"]', root).addEventListener('click', async () => {
    results.innerHTML = loading()
    const list = await run(api(`/api/kaggle/search?type=${typeOf()}&q=${encodeURIComponent(input.value)}`)).catch(() => [])
    results.innerHTML = list.length ? `<div class="list" style="max-height:180px;overflow:auto">${list.map(item => `<div class="item" data-ref="${esc(item.ref)}"><span class="mono small ellipsis" style="flex:1">${esc(item.ref)}</span><span class="small muted ellipsis">${esc(item.title)}</span></div>`).join('')}</div>` : ''
  })
  results.addEventListener('click', e => {
    const item = e.target.closest('[data-ref]')
    if (!item) return
    input.value = item.dataset.ref
    results.innerHTML = ''
  })
}

function createForm(body, parent) {
  body.innerHTML = `
    <div class="chips" style="margin-bottom:12px">${SOURCES.map(([id, ic, label], index) => `<button type="button" class="chip ${index ? '' : 'on'}" data-source="${id}" style="cursor:pointer">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="field" data-kg-refbox hidden><div class="row" style="gap:6px"><input class="input mono" id="kgref" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" data-kg="search">${icon('search')}</button></div><div data-kg-results></div></div>
    <div class="field"><label>Name</label><input class="input mono" id="kgname" placeholder="my-experiment" autocomplete="off"></div>
    <div class="field"><label>${icon('folder')} Create in</label><div class="row" style="gap:6px"><input class="input mono" id="kgparent" value="${esc(parent)}" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" id="kgbrowse">${icon('folder')}Browse</button></div></div>
    <div class="field"><label>${icon('zap')} Run on</label><select class="input" id="kgacc">${options(ACCELERATORS, 'NvidiaTeslaT4')}</select></div>
    <div data-kg-log></div>`
  $('#kgbrowse', body).onclick = () => browseFolder($('#kgbrowse', body), $('#kgparent', body))
  const input = $('#kgref', body)
  bindSearch(body, () => body.dataset.source, input)
  body.dataset.source = 'blank'
  $$('[data-source]', body).forEach(chip => chip.addEventListener('click', () => {
    body.dataset.source = chip.dataset.source
    $$('[data-source]', body).forEach(other => other.classList.toggle('on', other === chip))
    $('[data-kg-refbox]', body).hidden = chip.dataset.source === 'blank'
    input.value = ''
    input.placeholder = INPUT_TYPES[chip.dataset.source]?.[1] || ''
    $('[data-kg-results]', body).innerHTML = ''
  }))
}

export async function addKaggleTab(modalEl, { parent, onCreated }) {
  const body = $('#addbody', modalEl)
  const submit = $('#addok', modalEl)
  submit.innerHTML = `${icon('sparkles')}Create`
  submit.disabled = true
  body.innerHTML = loading()
  const box = document.createElement('div')
  const ready = () => {
    if (!box.isConnected) return
    createForm(box, parent)
    submit.disabled = false
  }
  const status = await api('/api/kaggle/status').catch(() => ({ installed: false, account: null }))
  if (!modalEl.isConnected || !$('[data-mode="kaggle"].on', modalEl)) return
  body.replaceChildren(box)
  if (status.account) ready()
  else bindSetup(box, status, ready)

  return async () => {
    submit.disabled = true
    const value = id => $(id, box).value.trim()
    const job = await run(post('/api/kaggle/projects', { source: box.dataset.source, ref: value('#kgref'), name: value('#kgname'), parent: value('#kgparent'), accelerator: value('#kgacc') })).catch(() => null)
    const done = job && await followJob(job, $('[data-kg-log]', box))
    if (done?.status === 'done') return onCreated(job.project)
    if (job) toast('Create failed, see the log', 'bad')
    submit.disabled = false
  }
}

const inputRow = item => `
  <div class="pp-cmd">
    <span class="chip">${icon(INPUT_TYPES[item.type][0])}</span>
    <span class="mono small ellipsis" style="flex:1" title="${esc(item.ref)}">${esc(item.ref)}</span>
    ${item.downloaded ? `<span class="chip ok">${icon('check')}local</span>` : ''}
    <button class="btn sm icon" data-kg="remove" data-type="${item.type}" data-ref="${esc(item.ref)}" title="Remove">${icon('x')}</button>
  </div>`

function projectHtml(info) {
  const running = info.job?.status === 'running'
  const disabled = running ? 'disabled' : ''
  return `
    <div class="pp-section">
      <div class="pp-title">Run</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <select class="pp-device" data-kg-acc>${options(ACCELERATORS, info.accelerator)}</select>
        <label class="small row" style="gap:4px"><input type="checkbox" data-kg-net ${info.internet ? 'checked' : ''}>${icon('globe')}</label>
        <button class="btn sm primary" data-kg="run" ${disabled}>${icon(running ? 'clock' : 'play')}${running ? esc(info.job.action) : 'Run on Kaggle'}</button>
        <button class="btn sm" data-kg="output" ${disabled}>${icon('download')}Output</button>
      </div>
      <div class="chips" style="margin-top:8px">${link(`https://www.kaggle.com/code/${info.id}`, esc(info.id))}<button class="chip" data-kg="quota" style="cursor:pointer">${icon('gauge')}Quota</button></div>
    </div>
    <div data-kg-log>${info.job ? logHtml(info.job.log) : ''}</div>
    <div class="pp-section">
      <div class="pp-title">Input</div>
      ${info.inputs.map(inputRow).join('') || empty('db', 'No inputs')}
      <div class="row" style="gap:6px;margin-top:8px">
        <select class="pp-device" data-kg-type>${options(Object.keys(INPUT_TYPES).map(type => [type, type]), 'dataset')}</select>
        <input class="input mono" data-kg-ref placeholder="${INPUT_TYPES.dataset[1]}" autocomplete="off" data-nodraft style="flex:1">
        <button class="btn sm" data-kg="search" title="Search">${icon('search')}</button>
        <button class="btn sm" data-kg="add" title="Add">${icon('plus')}</button>
      </div>
      <div data-kg-results></div>
      <button class="btn sm" data-kg="download" style="margin-top:8px" ${disabled}>${icon('download')}Download all</button>
    </div>
    ${info.outputs.length ? `<div class="pp-section"><div class="pp-title">Output</div><div class="chips">${info.outputs.map(name => `<span class="chip">${icon('file')}${esc(name)}</span>`).join('')}</div></div>` : ''}`
}

export async function kaggleTab(project, body) {
  if (!body.querySelector('[data-kg]')) body.innerHTML = loading()
  const info = await api(`/api/kaggle/project?project=${encodeURIComponent(project.path)}`).catch(error => ({ error: error.message }))
  if (!body.isConnected || body.closest('.ppanel')?.dataset.tab !== 'kaggle') return
  if (info.error) return (body.innerHTML = empty('alert', info.error))
  const reload = () => kaggleTab(project, body)
  if (!info.account) return bindSetup(body, info, reload)
  body.innerHTML = projectHtml(info)
  const call = (url, extra, done) => run(post(url, { project: project.path, ...extra }), done).catch(() => null)
  const startJob = async (url, extra) => {
    $$('[data-kg="run"], [data-kg="output"], [data-kg="download"]', body).forEach(button => (button.disabled = true))
    const job = await call(url, extra)
    if (job) await followJob(job, $('[data-kg-log]', body))
    if (body.isConnected) reload()
  }
  if (info.job?.status === 'running') followJob(info.job, $('[data-kg-log]', body)).then(done => done && done.status !== 'running' && body.isConnected && reload())

  const refInput = $('[data-kg-ref]', body)
  const typeSelect = $('[data-kg-type]', body)
  typeSelect.addEventListener('change', () => (refInput.placeholder = INPUT_TYPES[typeSelect.value][1]))
  bindSearch(body, () => typeSelect.value, refInput)
  $('[data-kg-acc]', body).addEventListener('change', e => call('/api/kaggle/options', { accelerator: e.target.value }, 'Saved'))
  $('[data-kg-net]', body).addEventListener('change', e => call('/api/kaggle/options', { internet: e.target.checked }, 'Saved'))
  $('[data-kg="run"]', body).addEventListener('click', async () => {
    if (await confirmBox('Run on Kaggle?', 'Uploads the notebook and uses your quota.', 'Run')) startJob('/api/kaggle/run')
  })
  $('[data-kg="output"]', body).addEventListener('click', () => startJob('/api/kaggle/output'))
  $('[data-kg="download"]', body).addEventListener('click', () => startJob('/api/kaggle/download'))
  $('[data-kg="add"]', body).addEventListener('click', async () => {
    if (await call('/api/kaggle/sources', { type: typeSelect.value, ref: refInput.value }, 'Added')) reload()
  })
  $$('[data-kg="remove"]', body).forEach(button => button.addEventListener('click', async () => {
    if (await call('/api/kaggle/sources/remove', { type: button.dataset.type, ref: button.dataset.ref })) reload()
  }))
  $('[data-kg="quota"]', body).addEventListener('click', async e => {
    const chip = e.currentTarget
    const rows = await run(api('/api/kaggle/quota')).catch(() => null)
    if (rows) chip.innerHTML = `${icon('gauge')}${esc(rows.map(row => `${row.resource} ${row.remaining} left`).join(' · ') || 'No data')}`
  })
}
