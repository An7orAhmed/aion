export const PC = '~'
const MAX_CHATS = 6
const MAX_IDEAS = 3

const PROJECT_IDEAS = ['What is left to do?', 'Explain this project']
const TYPE_IDEAS = {
  circuit: ['Check the schematic and board', 'Make the parts list'],
  enclosure: ['Check the case for printing'],
  firmware: ['Build the firmware'],
  flutter: ['Run the tests'],
  node: ['Run the tests']
}
const PAGE_IDEAS = {
  home: ['What needs my attention today?'],
  ai: ['Which agent did the most this week?'],
  business: ['How are sales this week?', 'Which orders are waiting?'],
  studio: ['Make a one minute video about '],
  backups: ['Is my last backup fine?'],
  settings: ['Which settings should I change?']
}
const PC_IDEAS = ['What is slowing this computer down?', 'Free up disk space']

const isInside = (path, folder) => path === folder || path.startsWith(`${folder}/`)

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

export function ideasOf({ project, page }, projects) {
  if (project === PC) return PC_IDEAS
  if (!project) return PAGE_IDEAS[page] || []
  const { types = [], git } = projects.find(({ path }) => path === project) || {}
  const ideas = [...(git?.changed ? ['Review my changes'] : []), ...types.flatMap(type => TYPE_IDEAS[type] || []), ...PROJECT_IDEAS]
  return [...new Set(ideas)].slice(0, MAX_IDEAS)
}
