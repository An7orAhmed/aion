import { $ } from '../../shell/ui/core.js'
import { currentPage, nav, openers, pageOptions, pages } from '../../shell/ui/shared.js'
import { openHomePanel } from './home.js'

pageOptions.home = { layout: () => 'canvas-page' }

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
