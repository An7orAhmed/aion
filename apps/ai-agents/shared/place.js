export const PC = '~'
const MAX_CHATS = 6

export const isInside = (path, folder) => path === folder || path.startsWith(`${folder}/`)

export const projectOf = (path, projects) => projects.map(project => project.path).filter(folder => isInside(path || '', folder)).sort((a, b) => b.length - a.length)[0] || ''

export function findPlace({ page, routeProject, windows = [], projects = [] }) {
  for (const { project, inside, isPc } of windows) {
    if (isPc) return { project: PC, page: '' }
    const found = project || projectOf(inside, projects)
    if (found) return { project: found, page: '' }
  }
  return routeProject ? { project: routeProject, page: '' } : { project: '', page }
}

export function chatsOf({ project, page }, runs) {
  const own = project === PC ? runs.filter(run => run.project === PC)
    : project ? runs.filter(run => isInside(run.project, project))
      : runs.filter(run => run.source?.page === page)
  const isHere = own.length > 0
  const chats = isHere ? own : runs.filter(run => run.source?.kind === 'chathead')
  return { isHere, chats: chats.slice(0, MAX_CHATS) }
}
