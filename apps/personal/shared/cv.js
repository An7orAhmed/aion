import { shownProjects } from './picks.js'
import { bareLink, newestFirst, timeOf } from './time.js'

const SECTIONS = [['job', 'Experience'], ['education', 'Education'], ['certificate', 'Certificates']]

const picked = (list = [], ids = []) => ids.length ? list.filter(({ id }) => ids.includes(id)) : list

export function cvOf({ profile = {}, work = [], projects = [], skills = [] }, cv = {}, options = {}) {
  const past = picked(work, cv.work).toSorted(newestFirst)
  const sections = SECTIONS.map(([group, title]) => ({
    title,
    items: past.filter(item => item.group === group).map(item => ({
      what: item.role,
      where: item.place,
      when: timeOf(item),
      points: item.points || []
    }))
  }))
  const made = {
    title: 'Projects',
    items: shownProjects(picked(projects, cv.projects)).map(({ name, about = '', stack = [], link = '', code = '' }) => ({
      what: name,
      where: bareLink(link || code || ''),
      points: [about.replace(/\s+/g, ' ').trim(), stack.join(', ')].filter(Boolean)
    }))
  }
  const chosenSkills = picked(skills, cv.skills).toSorted((a, b) => (b.level || 3) - (a.level || 3))
  const grouped = new Map()
  for (const skill of chosenSkills) {
    const key = skill.group || 'General'
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push({ name: skill.name, level: skill.level || 3 })
  }
  return {
    name: profile.name || '',
    title: cv.title || profile.title || '',
    about: cv.about || profile.about || '',
    contact: [profile.email, profile.phone, profile.city, ...[profile.website, profile.linkedin, profile.github].filter(Boolean).map(bareLink)].filter(Boolean),
    sections: [sections[0], made, ...sections.slice(1)].filter(({ items }) => items.length),
    skills: chosenSkills.map(({ name }) => name),
    skillGroups: [...grouped.entries()].map(([group, items]) => ({ group, items })),
    template: cv.template || 'classic',
    accent: cv.accent || 'blue',
    photoMode: cv.photo || 'auto',
    ...(options.photo ? { photo: options.photo } : {})
  }
}
