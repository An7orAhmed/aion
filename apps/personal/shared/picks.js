const LETTER_PROJECTS = 4

export const isShown = ({ hidden, status }) => !hidden && status !== 'idea'
export const shownProjects = (projects = []) => projects.filter(isShown)
export const bestPicks = (projects, most = LETTER_PROJECTS) => shownProjects(projects).toSorted((a, b) => (b.status === 'live') - (a.status === 'live') || b.changed - a.changed).slice(0, most).map(({ id }) => id)
export const hasRoom = picks => picks.length < LETTER_PROJECTS
