import { httpError, tilde } from '../../../core/files.js'
import { broadcast } from '../../../core/ws.js'
import { createChrome } from './chrome.js'
import { coverOf } from './cover.js'
import { PAGES } from './sites.js'
import { readPost, videoAt } from './text.js'

const jobs = new Map()

export function createShare({ chromeFor = createChrome, onChange = () => {} } = {}) {
  let isBusy = false

  async function start({ site, file }) {
    const video = await videoAt(file)
    const [post, cover] = [await readPost(site, video), await coverOf(video)]
    if (isBusy) throw httpError(409, 'Another video is going into Chrome, wait a moment')
    isBusy = true
    const job = { site, file: tilde(video), status: 'working', step: 'Opening Chrome' }
    const change = next => {
      Object.assign(job, next)
      onChange({ ...job })
    }
    jobs.set(`${site} ${job.file}`, job)
    change({})
    const { hosts, fill } = PAGES[site]
    const done = fill(chromeFor({ hosts }), post, { file: video, cover }, step => change({ step }))
      .then(step => change({ status: 'ready', step }), error => change({ status: 'failed', step: error.message }))
      .finally(() => (isBusy = false))
    return { job: { ...job }, done }
  }

  return { start, list: () => [...jobs.values()] }
}

const share = createShare({ onChange: job => broadcast({ type: 'share', job }) })

export function routes(route) {
  route('GET', '/api/share/text', async ({ query }) => readPost(query.get('site'), await videoAt(query.get('file'))))
  route('GET', '/api/share/jobs', () => share.list())
  route('POST', '/api/share/open', async ({ body }) => (await share.start(body)).job)
}
