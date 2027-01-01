import { icon } from '../../shell/ui/icons.js'
import { api, esc, run, toast } from '../../shell/ui/core.js'
import { subscribe } from '../../shell/ui/live.js'
import { on } from '../../shell/ui/shared.js'
import { openNewRun } from '../../ai-agents/ui/runs.js'
import { SITES, siteOf } from '../shared/sites.js'

const jobs = new Map()
const keyOf = ({ site, file }) => `${site} ${file}`

function buttonHtml({ id, name }, file) {
  const job = jobs.get(keyOf({ site: id, file }))
  const isWorking = job?.status === 'working'
  return `<button class="btn icon" data-act="shareOpen" data-site="${id}" data-file="${esc(file)}" title="${esc(isWorking ? job.step : `Upload to ${name}`)}" aria-label="Upload to ${name}"${isWorking ? ' disabled aria-busy="true"' : ''}>${isWorking ? '<i class="spin sm"></i>' : icon(id)}</button>`
}

const slotHtml = file => SITES.map(site => buttonHtml(site, file)).join('')
export const shareSlot = file => `<span class="share-slot" data-file="${esc(file)}">${slotHtml(file)}</span>`

function keep(job) {
  jobs.set(keyOf(job), job)
  for (const slot of document.querySelectorAll('.share-slot')) if (slot.dataset.file === job.file) slot.innerHTML = slotHtml(job.file)
}

on('shareOpen', async ({ dataset: { site, file } }) => {
  const { name } = siteOf(site)
  try {
    await api('/api/share/open', { method: 'POST', body: { site, file } })
  } catch (error) {
    if (!error.needsText) return toast(error.message, 'bad')
    openNewRun({ prompt: `Write the ${name} text for ${file} from its script, save it in the .txt next to the video, show it to me, then run share.open site=${site}` })
  }
})

subscribe('share', ({ job }) => {
  keep(job)
  if (job.status !== 'working') toast(job.step, job.status === 'ready' ? 'ok' : 'bad')
})

export const refreshShares = () => run(api('/api/share/jobs')).then(list => list.forEach(keep)).catch(() => {})
