const PAUSE_MS = 350
export const LIVE_RATE = 16000

async function ask(place, method, body) {
  const res = await fetch(`/api/dictation/live${place}`, { method, headers: { 'x-aion': '1' }, body })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}

function pieceOf(chunks) {
  const piece = new Int16Array(chunks.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const chunk of chunks) for (const value of chunk) piece[at++] = Math.max(-1, Math.min(1, value)) * 32767
  return piece
}

export function writeLive({ since, onText }) {
  let isOver = false
  let id = ''
  const end = () => id && ask(`/${id}`, 'DELETE').catch(() => {})
  const work = async () => {
    id = (await ask('', 'POST')).id
    if (isOver) return end()
    for (let sent = 0; !isOver;) {
      const chunks = since(sent)
      sent += chunks.length
      if (chunks.length) {
        const { text } = await ask(`/${id}`, 'POST', pieceOf(chunks))
        if (!isOver && text) onText(text)
      }
      await new Promise(resolve => setTimeout(resolve, PAUSE_MS))
    }
  }
  work().catch(error => isOver || console.warn(`Live words stopped: ${error.message}`))
  return () => {
    isOver = true
    end()
  }
}

export function showLive(field) {
  const line = document.createElement('div')
  line.className = 'dict-live'
  line.ariaHidden = 'true'
  line.append(document.createElement('span'))
  return {
    write(text) {
      if (!line.isConnected) field.after(line)
      field.toggleAttribute('data-live', true)
      line.firstChild.textContent = text
    },
    clear() {
      line.remove()
      field.removeAttribute('data-live')
    }
  }
}
