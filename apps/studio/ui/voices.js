import { $, api, closeLayer, confirmBox, esc, modal, run } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on } from '../../shell/ui/shared.js'
import { sampleButton, stopSample } from '../../myvoice/ui/samples.js'
import { FIRST, MAX_NAME } from '../../myvoice/shared/voices.js'

const LANGUAGES = { bn: 'বাংলা', en: 'English' }
const WHO = { man: 'Man', woman: 'Woman' }

export const readVoices = async () => (await api('/api/tools/studio.voices', { method: 'POST', body: { by: 'user', input: {} } })).result.voices
export const voiceNote = ({ kind, who, languages }) => [who && WHO[who], ...languages.map(language => LANGUAGES[language])].filter(Boolean).join(' · ') + (kind === 'own' ? '' : ' · AI')

const send = (path, body, text) => run(api(`/api/myvoice/${path}`, { method: 'POST', body }), text)
const tool = (act, { id, name }, mark, label) => `<button class="btn icon sm" data-act="${act}" data-id="${esc(id)}" data-name="${esc(name)}" title="${label}" aria-label="${label} ${esc(name)}">${icon(mark)}</button>`

const ownCard = voice => `<div class="card voice" data-voice-card="${esc(voice.name)}">
  <span class="voice-face own">${icon('person')}</span>
  <div class="col"><b class="ellipsis">${esc(voice.name)}</b><span class="small muted ellipsis">${voice.done}/${voice.lines}${voice.ready ? '' : ` · ${voice.problem ? 'Repair in Settings' : 'Not ready'}`}</span></div>
  ${sampleButton(voice)}${tool('voiceRecord', voice, 'mic', 'Record')}${voice.id === FIRST.id ? '' : tool('voiceRename', voice, 'pencil', 'Rename')}${voice.id === FIRST.id && !voice.done ? '' : tool('voiceDelete', voice, 'trash', 'Delete')}
</div>`

const aiCard = voice => `<div class="card voice" data-voice-card="${esc(voice.name)}">
  <span class="voice-face">${icon('bot')}</span>
  <div class="col"><b class="ellipsis">${esc(voice.name)}</b><span class="small muted">${esc(voiceNote(voice))}</span></div>
  ${sampleButton(voice)}
</div>`

async function drawVoices(host) {
  const voices = await readVoices()
  if (!host.isConnected) return
  const own = voices.filter(({ kind }) => kind === 'own')
  host.innerHTML = `<div class="section-title">${icon('mic')}My voices<span class="sp"></span><button class="btn sm" data-act="voiceNew">${icon('plus')}New voice</button></div>
    <div class="voices">${own.map(ownCard).join('')}</div>
    <div class="section-title section">${icon('bot')}AI voices</div>
    <div class="voices">${voices.filter(({ kind }) => kind === 'ai').map(aiCard).join('')}</div>`
}

export async function voicesPage(main, head) {
  main.innerHTML = `${head}<div id="studio-voices"></div>`
  await drawVoices($('#studio-voices', main))
}

function askName(title, value, done) {
  const box = modal(title, `<div class="field"><label for="voice-name">Name</label><input id="voice-name" maxlength="${MAX_NAME}" value="${esc(value)}" placeholder="Storyteller" autocomplete="off"></div>`, `<button class="btn primary" id="ok">${value ? 'Rename' : 'Record'}</button>`)
  const input = $('#voice-name', box)
  const save = async () => {
    await done(input.value)
    closeLayer()
  }
  $('#ok', box).onclick = () => save().catch(() => {})
  input.onkeydown = ({ key }) => key === 'Enter' && save().catch(() => {})
  input.focus()
  input.select()
}

on('voiceNew', () => askName('New voice', '', name => send('add', { name })))
on('voiceRecord', ({ dataset: { id } }) => {
  stopSample()
  return send('open', { id })
})
on('voiceRename', ({ dataset: { id, name } }) => askName('Rename voice', name, wanted => send('rename', { id, name: wanted })))
on('voiceDelete', async ({ dataset: { id, name } }) => {
  if (await confirmBox(`Delete ${name}?`, 'All recordings of this voice', 'Delete')) await send('remove', { id }, 'Deleted')
})

subscribe('myvoice', () => {
  const host = $('#studio-voices')
  if (host) drawVoices(host).catch(console.error)
})
