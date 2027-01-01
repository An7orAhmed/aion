import { CV_ACCENT_IDS, CV_PHOTO_MODES, CV_TEMPLATE_IDS } from '../../papers/shared/cv-templates.js'

const field = (key, label, type = 'text', more = {}) => ({ key, label, type, ...more })
const need = { need: true }

export const PROFILE = [
  field('name', 'Full name', 'text', need),
  field('title', 'Job title'),
  field('email', 'Email'),
  field('phone', 'Phone'),
  field('city', 'City'),
  field('website', 'Website', 'link'),
  field('linkedin', 'LinkedIn', 'link'),
  field('github', 'GitHub', 'link'),
  field('about', 'About', 'long')
]

export const JOB_NAMES = { saved: 'Saved', applied: 'Applied', call: 'Got call', interview: 'Interviewed', offer: 'Offered', accepted: 'Accepted', rejected: 'Rejected' }
export const JOB_STAGES = Object.keys(JOB_NAMES)

export const KINDS = {
  cvs: {
    label: 'CVs', one: 'CV', icon: 'file',
    fields: [
      field('name', 'Name', 'text', { ...need, hint: 'Embedded engineer' }),
      field('title', 'Job title', 'text', { hint: 'From the profile' }),
      field('template', 'Template', 'choice', { options: CV_TEMPLATE_IDS }),
      field('accent', 'Accent', 'choice', { options: CV_ACCENT_IDS }),
      field('photo', 'Photo', 'choice', { options: CV_PHOTO_MODES }),
      field('about', 'About', 'long', { hint: 'From the profile' }),
      field('work', 'Experience', 'picks', { from: 'work' }),
      field('projects', 'Projects', 'picks', { from: 'projects' }),
      field('skills', 'Skills', 'picks', { from: 'skills' })
    ]
  },
  letters: {
    label: 'Cover letters', one: 'Cover letter', icon: 'msg',
    fields: [
      field('company', 'Company', 'text', need),
      field('role', 'Role'),
      field('status', 'Status', 'choice', { options: ['draft', 'sent', 'interview', 'offer', 'closed'] }),
      field('date', 'Date', 'date'),
      field('link', 'Job link', 'link'),
      field('text', 'Letter', 'long', { rows: 12 }),
      field('projects', 'Projects under the letter', 'picks', { from: 'projects', isExact: true })
    ]
  },
  jobs: {
    label: 'Jobs', one: 'Job', icon: 'target',
    fields: [
      field('company', 'Company', 'text', need),
      field('role', 'Role'),
      field('site', 'Company website', 'link', { hint: 'https://example.com' }),
      field('link', 'Job link', 'link'),
      field('status', 'Status', 'choice', { options: JOB_STAGES, names: JOB_NAMES }),
      field('applied', 'Apply day', 'date'),
      field('duties', 'Job description', 'long', { rows: 9, hint: 'Responsibilities and requirements' }),
      field('about', 'About the company', 'long', { isLater: true }),
      field('cv', 'CV', 'pick', { from: 'cvs', isLater: true }),
      field('letter', 'Cover letter', 'pick', { from: 'letters', isLater: true }),
      field('note', 'Note', 'long')
    ]
  },
  work: {
    label: 'Experience', one: 'Experience', icon: 'history',
    fields: [
      field('group', 'Type', 'choice', { options: ['job', 'education', 'certificate'] }),
      field('role', 'Role or degree', 'text', need),
      field('place', 'Company or school'),
      field('from', 'From', 'month', { hint: '2024-03' }),
      field('to', 'To', 'month', { hint: 'Now' }),
      field('points', 'Points', 'lines', { hint: 'One per line' })
    ]
  },
  skills: {
    label: 'Skills', one: 'Skill', icon: 'star',
    fields: [
      field('name', 'Skill', 'text', need),
      field('group', 'Group', 'text', { hint: 'Firmware' }),
      field('level', 'Level', 'level')
    ]
  },
  projects: {
    label: 'Projects', one: 'Project', icon: 'rocket',
    fields: [
      field('name', 'Name', 'text', need),
      field('status', 'Status', 'choice', { options: ['idea', 'building', 'live', 'paused'] }),
      field('about', 'About', 'long'),
      field('stack', 'Made with', 'tags', { hint: 'ESP32, React' }),
      field('link', 'Link', 'link'),
      field('code', 'Code', 'link')
    ]
  },
  sites: {
    label: 'Websites', one: 'Website', icon: 'globe',
    fields: [
      field('name', 'Name', 'text', need),
      field('url', 'Address', 'link', { hint: 'https://example.com' }),
      field('admin', 'Admin page', 'link'),
      field('source', 'Source folder', 'folder', { hint: '~/Projects/portfolio' }),
      field('host', 'Publish with', 'choice', { options: ['vercel', 'server'] }),
      field('server', 'Server', 'text', { hint: 'me@example.com:/var/www/site', when: ['host', 'server'] }),
      field('output', 'Build folder', 'text', { hint: 'Found by itself', when: ['host', 'server'] }),
      field('note', 'Note', 'long')
    ]
  }
}

export const FILE_KINDS = ['cvs', 'letters']
export const FILE_TYPES = ['.pdf', '.docx', '.doc', '.odt', '.txt', '.md']
export const nameOf = (kind, item) => ['letters', 'jobs'].includes(kind) ? [item.company, item.role].filter(Boolean).join(', ') : kind === 'work' ? [item.role, item.place].filter(Boolean).join(', ') : item.name || ''
