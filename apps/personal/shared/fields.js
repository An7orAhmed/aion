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

export const KINDS = {
  cvs: {
    label: 'CVs', one: 'CV', icon: 'file',
    fields: [
      field('name', 'Name', 'text', { ...need, hint: 'Embedded engineer' }),
      field('title', 'Job title', 'text', { hint: 'From the profile' }),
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
  },
  posts: {
    label: 'Posts', one: 'Post', icon: 'megaphone',
    fields: [
      field('text', 'Post', 'long', { ...need, rows: 8 }),
      field('where', 'Where', 'tags', { hint: 'LinkedIn, Facebook' }),
      field('status', 'Status', 'choice', { options: ['idea', 'draft', 'planned', 'posted'] }),
      field('date', 'Date', 'date'),
      field('link', 'Link', 'link')
    ]
  }
}

export const FILE_KINDS = ['cvs', 'letters']
export const FILE_TYPES = ['.pdf', '.docx', '.doc', '.odt', '.txt', '.md']
export const nameOf = (kind, item) => kind === 'letters' ? [item.company, item.role].filter(Boolean).join(', ') : kind === 'work' ? [item.role, item.place].filter(Boolean).join(', ') : item.name || (item.text || '').split('\n')[0].slice(0, 80)
