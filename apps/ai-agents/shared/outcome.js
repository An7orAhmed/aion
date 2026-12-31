export function claudeVerdict({ is_error, subtype, result }, lastText = '') {
  if (!is_error) return 'ok'
  const answer = String(result || '').trim()
  return subtype === 'success' && answer && answer === String(lastText).trim() ? 'attention' : 'failed'
}

export function endStatus({ code, failure, attention }) {
  if (failure) return 'failed'
  if (attention) return 'attention'
  return code === 0 ? 'done' : 'failed'
}
