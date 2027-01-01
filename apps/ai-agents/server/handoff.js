export const AGENT_NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }
export const SHORT_CHARS = 8000
const FULL_CHARS = 60000
const GOAL_CHARS = 1500
const FILE_CHARS = 1500
const MAX_FILES = 30
const MESSAGE_CHARS = { user: 800, text: 1600 }
const CHANGES = /^(edit|write|multiedit|notebookedit|edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content)$/i

const clip = (text, size) => (text = String(text ?? '')).length > size ? `${text.slice(0, size)}…` : text
const speaker = (event, from) => event.kind === 'user' ? 'User' : AGENT_NAMES[event.agent || from]

function transcriptLine(event, from) {
  if (event.kind === 'user') return `User: ${event.text}${event.files?.length ? `\n(attached: ${event.files.map(file => file.path).join(', ')})` : ''}`
  if (event.kind === 'text') return `${speaker(event, from)}: ${event.text}`
  if (event.kind === 'tool') return `  [${event.name}] ${clip(event.text, 200)}`
  if (event.kind === 'error') return `  [error] ${clip(event.text, 300)}`
  return ''
}

function newest(lines, room) {
  const kept = []
  for (let index = lines.length - 1; index >= 0 && lines[index].length + 1 <= room; index--) {
    kept.unshift(lines[index])
    room -= lines[index].length + 1
  }
  return kept
}

const NEW_MESSAGE = '</previous_chat>\n\nNew message from the user:\n'
const wrap = (intro, body) => `${intro}\n\n<previous_chat>\n${body}\n${NEW_MESSAGE}`

export function withoutHandoff(text) {
  const at = text.lastIndexOf(NEW_MESSAGE)
  return at < 0 ? text : text.slice(at + NEW_MESSAGE.length)
}

export function fullHandoff(events, from, to) {
  const [first, ...lines] = events.map(event => transcriptLine(event, from)).filter(Boolean)
  if (!first) return null
  const tail = newest(lines, FULL_CHARS - first.length)
  const skipped = lines.length - tail.length
  const intro = from === to
    ? 'Continue this chat from the earlier messages below, oldest first. The user edited and resent their next message. Lines in [brackets] are tool steps already run. The working folder may already have earlier changes, so check files before editing.'
    : `You are taking over this chat from ${AGENT_NAMES[from]}. The chat so far is below, oldest first. Lines in [brackets] are tool steps it ran. The working folder already has its changes, so check files before you edit. Do not redo finished work.`
  return wrap(intro, [first, ...(skipped ? [`  [${skipped} older lines left out]`] : []), ...tail].join('\n'))
}

export function shortHandoff(events, from) {
  const messages = events.filter(({ kind, text }) => MESSAGE_CHARS[kind] && text)
  if (!messages.length) return null
  const goal = messages.find(({ kind }) => kind === 'user')
  const changes = events.filter(({ kind, name, text }) => kind === 'tool' && CHANGES.test(name) && text).map(({ text }) => clip(text, 300))
  const latest = [...new Set(changes.reverse())].slice(0, MAX_FILES).reverse()
  const files = newest(latest, FILE_CHARS)
  const intro = 'This chat was long, so it starts fresh with a short summary: the first request, files changed last and the latest messages. The working folder already has the changes, so check files before you edit. Do not redo finished work. Older details: find them with the tool `ai-agents.search`.'
  const head = [
    ...(goal ? [`First request: ${clip(goal.text, GOAL_CHARS)}`] : []),
    ...(files.length ? [`Files changed:\n${files.join('\n')}`] : []),
    'Latest messages, oldest first:'
  ].join('\n\n')
  const lines = messages.filter(message => message !== goal).map(event => `${speaker(event, from)}: ${clip(event.text, MESSAGE_CHARS[event.kind])}`)
  const room = SHORT_CHARS - wrap(intro, head).length
  return wrap(intro, [head, ...newest(lines, room)].join('\n'))
}
