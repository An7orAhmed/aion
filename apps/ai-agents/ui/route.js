import { api } from '../../shell/ui/core.js'
import { state } from '../../shell/ui/shared.js'

export async function pickProject(prompt, projects) {
  const list = projects.map(({ path, name, types }) => ({ path, name, types }))
  return api('/api/chat/route', { method: 'POST', body: { prompt, projects: list, focus: state.ui.homeSel || '' } })
}
