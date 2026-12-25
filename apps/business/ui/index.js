import { $ } from '../../shell/ui/core.js'
import { currentPage, openers, pageOptions, pages, state } from '../../shell/ui/shared.js'
import { openBizNode } from './business.js'

pageOptions.business = { layout: () => state.businessEnabled !== false ? 'canvas-page' : '' }

openers.business = {
  async boot({ node }) {
    await pages.business($('#main'), node)
    return 'Business'
  },
  dock({ node }) {
    if (currentPage() === 'business') openBizNode(node)
    else location.hash = `#/business/${encodeURIComponent(node)}`
  }
}
