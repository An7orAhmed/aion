import { icon } from './icons.js'

export const sendButton = ({ label = 'Send', title = `${label} (Enter)`, attrs = '' } = {}) => `<button class="btn primary sm icon prompt-send" title="${title}" aria-label="${label}" ${attrs}>${icon('send')}</button>`

export const promptBox = ({ field, above = '', tools = '', options = '', actions = '', isRoomy = false }) => `<div class="prompt-box${isRoomy ? ' roomy' : ''}">
  ${above}
  ${field}
  <div class="prompt-bar">
    ${tools ? `<div class="prompt-tools">${tools}</div>` : ''}
    ${options ? `<div class="prompt-options">${options}</div>` : ''}
    <span class="sp"></span>
    ${actions ? `<div class="prompt-actions">${actions}</div>` : ''}
  </div>
</div>`
