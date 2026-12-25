import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, toast, modal, closeLayer } from '../../shell/ui/core.js'
import { on, state } from '../../shell/ui/shared.js'
import { askGitCredentials } from './gitauth.js'

const nameOf = url => url.trim().replace(/[/\s]+$/, '').split(/[/:]/).pop().replace(/\.git$/, '')
const LABEL = `${icon('download')}Clone`

export async function browseFolder(btn, input, purpose = 'project') {
  const label = btn.innerHTML
  btn.disabled = true
  btn.innerHTML = `<span class="spin sm"></span>Choose in dialog`
  const out = await api('/api/pick-folder', { method: 'POST', body: { purpose, start: input.value } }).catch(e => ({ error: e.message }))
  btn.disabled = false
  btn.innerHTML = label
  if (out.error) return toast(out.error, 'bad')
  if (!out.path) return
  input.value = out.short
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function clone(body, m) {
  const ok = m && $('#clok', m)
  let auth = null
  for (;;) {
    if (ok?.isConnected) {
      ok.disabled = true
      ok.innerHTML = `<span class="spin sm"></span>Cloning`
    } else toast(`Cloning ${body.name || nameOf(body.url)}`)
    try {
      const out = await api('/api/git/clone', { method: 'POST', body: { ...body, auth } })
      if (m?.isConnected) closeLayer()
      toast(`Cloned ${out.path.split('/').pop()}`)
      dispatchEvent(new CustomEvent('hub:cloned', { detail: out }))
      return out
    } catch (e) {
      if (!e.authRequired) {
        toast(e.message, 'bad')
        if (ok?.isConnected) {
          ok.disabled = false
          ok.innerHTML = LABEL
        }
        return null
      }
      auth = await askGitCredentials({ host: e.host, remoteUrl: e.remoteUrl, error: auth ? e.message : '', username: auth?.username || '' })
      if (!auth) return null
    }
  }
}

export function cloneDialog(parent = '') {
  const m = modal('Clone from git', `
    <div class="field"><label>${icon('link')} URL</label><input class="input mono" id="clurl" placeholder="https://github.com/user/repo.git" autocomplete="off" data-nodraft></div>
    <div class="field"><label>${icon('folder')} Into</label><div class="row" style="gap:6px"><input class="input mono" id="clparent" value="${esc(parent || state.ui.cloneParent || '~')}" autocomplete="off" data-nodraft style="flex:1"><button type="button" class="btn" id="clbrowse">${icon('folder')}Browse</button></div></div>
    <div class="field"><label>${icon('file')} Name</label><input class="input mono" id="clname" autocomplete="off" data-nodraft></div>`,
    `<button class="btn primary" id="clok">${LABEL}</button>`)
  const url = $('#clurl', m)
  const name = $('#clname', m)
  const into = $('#clparent', m)
  url.addEventListener('input', () => (name.placeholder = nameOf(url.value)))
  $('#clbrowse', m).onclick = () => browseFolder($('#clbrowse', m), into)
  const go = () => {
    if ($('#clok', m).disabled) return
    if (!url.value.trim()) return toast('Paste a git URL', 'bad')
    if (!parent) state.ui.cloneParent = into.value.trim()
    clone({ url: url.value.trim(), parent: into.value.trim(), name: name.value.trim() }, m)
  }
  $('#clok', m).onclick = go
  m.addEventListener('keydown', e => e.key === 'Enter' && e.target.tagName === 'INPUT' && go())
  url.focus()
}

on('gitClone', el => cloneDialog(el.dataset.parent || ''))
