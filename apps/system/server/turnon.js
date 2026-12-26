const LOOK_MS = 4000
const MAX_TURNS = 20
const amount = bytes => `${(bytes / 1e9).toFixed(1)} GB`

async function repairPart({ id }, { repair, progress, write }) {
  let reached = -1
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const look = async () => {
      const { bytes, total } = await progress({ part: id }).catch(() => ({}))
      if (total) write(`  ${amount(bytes)} of ${amount(total)}`)
      return bytes ?? 0
    }
    const timer = setInterval(look, LOOK_MS)
    try {
      return await repair({ part: id })
    } catch (error) {
      const bytes = await look()
      if (!/takes too long/.test(error.message) || bytes <= reached) throw error
      reached = bytes
    } finally {
      clearInterval(timer)
    }
  }
}

export async function turnOn({ parts, check, repair, progress, switchOn, write }) {
  const left = []
  const broken = new Set()
  for (const part of parts) {
    const group = part.id.split('-')[0]
    if (broken.has(group)) continue
    write(`Checking ${part.name}`)
    let { ok, problem } = await check({ part: part.id })
    if (!ok) {
      write(`Repairing ${part.name}: ${problem}`)
      const failed = await repairPart(part, { repair, progress, write }).then(() => null, error => error.message)
      const after = failed ? { ok: false, problem: failed } : await check({ part: part.id })
      ok = after.ok
      problem = after.problem
    }
    if (ok) {
      write(`Ready: ${part.name}`)
      continue
    }
    if (part.need) throw new Error(`${part.name}: ${problem}`)
    broken.add(group)
    left.push(`${part.name}: ${problem}`)
    write(`Not ready: ${left.at(-1)}`)
  }
  await switchOn()
  return { left }
}
