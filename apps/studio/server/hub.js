export const PORT = process.env.AION_HOST_PORT
const CALL_MS = 15000

export async function hub(method, name, body, ms = CALL_MS) {
  if (!PORT) throw new Error('The window needs AION, start AION first')
  const query = method === 'GET' ? `?${new URLSearchParams(body)}` : ''
  const res = await fetch(`http://localhost:${PORT}/api/presenter/${name}${query}`, { method, signal: AbortSignal.timeout(ms), headers: { 'content-type': 'application/json', 'x-aion': '1' }, ...(method === 'GET' ? {} : { body: JSON.stringify(body) }) })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}
