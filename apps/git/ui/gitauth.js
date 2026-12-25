import { icon } from '../../shell/ui/icons.js'
import { $, esc, toast, modal, closeLayer } from '../../shell/ui/core.js'

export function askGitCredentials({ host, remoteUrl, error, username = '' } = {}) {
  return new Promise(resolve => {
    let settled = false
    const done = val => {
      if (settled) return
      settled = true
      resolve(val)
    }
    const target = host || remoteUrl || 'remote repository'
    const m = modal('Git credentials', `
      <div class="small muted" style="margin-bottom:10px">Sign in to <b class="mono">${esc(target)}</b>${remoteUrl && host ? `<div class="mono ellipsis" style="margin-top:2px;opacity:.8" title="${esc(remoteUrl)}">${esc(remoteUrl)}</div>` : ''}</div>
      ${error ? `<div class="small" style="color:var(--bad);margin-bottom:10px">${esc(error)}</div>` : ''}
      <div class="field"><label>Username</label><input class="input" id="gituser" value="${esc(username)}" autocomplete="username" placeholder="Username or email"></div>
      <div class="field"><label>Password or access token</label><input class="input" id="gitpass" type="password" autocomplete="current-password" placeholder="Personal access token or password"></div>
      <label class="small row" style="gap:6px"><input type="checkbox" id="gitsave" checked>Remember credentials</label>`,
      `<button class="btn primary" id="ok">${icon('check')}Continue</button>`)
    const userEl = $('#gituser', m)
    const passEl = $('#gitpass', m)
    const submit = () => {
      const user = userEl.value.trim()
      const password = passEl.value
      if (!user && !password) return toast('Enter username or token', 'bad')
      const save = $('#gitsave', m).checked
      closeLayer()
      done({ username: user, password, save })
    }
    $('#ok', m).onclick = submit
    userEl.addEventListener('keydown', e => e.key === 'Enter' && (passEl.value ? submit() : passEl.focus()))
    passEl.addEventListener('keydown', e => e.key === 'Enter' && submit())
    const obs = new MutationObserver(() => {
      if (!m.isConnected) {
        obs.disconnect()
        done(null)
      }
    })
    obs.observe($('#layer'), { childList: true })
    ;(username ? passEl : userEl).focus()
  })
}
