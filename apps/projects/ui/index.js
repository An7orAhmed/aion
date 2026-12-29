import { $ } from '../../shell/ui/core.js'
import { currentPage, nav, openers, pageOptions, pages } from '../../shell/ui/shared.js'
import { allExternal, allProcs, isRead } from '../../shell/ui/live.js'
import { addNavBadge } from '../../shell/ui/navbadge.js'
import { procsBadge } from '../../shell/shared/badges.js'
import { openHomePanel, rememberDock } from './home.js'

addNavBadge('home', () => {
  const { failed, running } = procsBadge(allProcs(), isRead, allExternal())
  return failed || running
}, ['hello', 'proc.update', 'proc.delete', 'external', 'seen'])

pageOptions.home = { layout: () => 'canvas-page', onLeave: rememberDock }

const panel = {
  async boot({ kind, path, tab }) {
    await pages.home($('#main'))
    openHomePanel(kind === 'project' ? path : null, tab || undefined)
    return kind === 'project' ? path.split('/').pop() : 'My PC'
  },
  async dock({ kind, path, tab }) {
    if (currentPage() !== 'home') {
      location.hash = '#/home'
      await nav.route()
    }
    openHomePanel(kind === 'project' ? path : null, tab || undefined)
  }
}
openers.project = panel
openers.machine = panel
