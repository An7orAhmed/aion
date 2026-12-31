const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

const monthOf = text => {
  const [year, month] = text.split('-')
  return month ? `${MONTHS[month - 1]} ${year}` : year
}

export const timeOf = ({ from, to, group }) => {
  if (!from) return to ? monthOf(to) : ''
  if (!to && group === 'certificate') return monthOf(from)
  return from === to ? monthOf(from) : `${monthOf(from)} to ${to ? monthOf(to) : 'now'}`
}
export const newestFirst = (a, b) => (b.to || '9999').localeCompare(a.to || '9999') || (b.from || '').localeCompare(a.from || '')
export const bareLink = link => link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')
