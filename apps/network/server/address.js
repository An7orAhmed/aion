const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)(?=[:/]|$)/i
export const addressOf = text => {
  if (/^(?!https?:)[a-z][\w+.-]*:\/\//i.test(text)) throw new Error('Only http and https addresses')
  const url = new URL(/^https?:\/\//i.test(text) ? text : `${LOCAL.test(text) ? 'http' : 'https'}://${text}`)
  if (url.username || url.password) throw new Error('Leave the login out of the link')
  return url
}
