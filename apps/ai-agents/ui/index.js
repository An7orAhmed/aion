import { noticeToast } from '../../shell/ui/notices.js'
import { allRuns, getRunMeta, isRead, subscribe } from '../../shell/ui/live.js'
import { addNavBadge } from '../../shell/ui/navbadge.js'
import { runsBadge } from '../../shell/shared/badges.js'
import { openers, pageOptions, state } from '../../shell/ui/shared.js'
import { setGlobalAi } from './aiprefs.js'
import './insights.js'
import './tracker.js'
import { openRunDrawer } from './runs.js'
import { mountChatHead } from './chathead.js'
import { POPOUT } from '../../shell/ui/dockwin.js'
import './pages.js'
import './drop.js'

pageOptions.insights = { refreshOn: ['sessions'] }
pageOptions.tracker = { refreshOn: ['sessions', 'tracker'] }

setGlobalAi(state.settings.ai)
addNavBadge('ai', () => runsBadge(allRuns(), isRead), ['hello', 'run.update', 'run.delete', 'seen'])
if (!POPOUT) window.addEventListener('aion:ready', () => mountChatHead(document.body), { once: true })

subscribe('models', ({ added }) => {
  noticeToast({ key: `models:${added.join()}`, title: 'New models', body: added.join(', '), kind: 'ok', icon: 'sparkles' }, `New models: ${added.join(', ')}`)
})

function waitForRun(id, ms = 4000) {
  if (getRunMeta(id)) return Promise.resolve(getRunMeta(id))
  return new Promise(resolve => {
    const timer = setTimeout(() => {
      off()
      resolve(getRunMeta(id))
    }, ms)
    const off = subscribe('hello', () => {
      if (getRunMeta(id)) {
        clearTimeout(timer)
        off()
        resolve(getRunMeta(id))
      }
    })
  })
}

openers.run = {
  async boot({ id }) {
    const meta = await waitForRun(id)
    await openRunDrawer(id)
    return meta?.title || 'Run'
  },
  dock: ({ id }) => openRunDrawer(id)
}
