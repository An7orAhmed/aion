export const SITES = [
  { id: 'youtube', name: 'YouTube' },
  { id: 'facebook', name: 'Facebook' },
  { id: 'linkedin', name: 'LinkedIn' }
]
export const siteOf = id => SITES.find(site => site.id === id)
