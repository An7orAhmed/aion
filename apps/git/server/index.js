import { overview as gitOverview, diff as gitDiff, history as gitHistory, compare as gitCompare, compareFile as gitCompareFile, mergeBase as gitMergeBase, conflict as gitConflict, resolveFile as gitResolve, mergeAction as gitMerge, suggestMessage, cloneRepo, action as gitAction } from './git.js'

export function routes(route) {
  route('GET', '/api/git', ({ query }) => gitOverview(query.get('project')))
  route('GET', '/api/git/diff', ({ query }) => gitDiff(query.get('project'), query.get('path'), query.get('staged') === '1'))
  route('GET', '/api/git/log', ({ query }) => gitHistory(query.get('project'), { skip: query.get('skip'), limit: query.get('limit'), ref: query.get('ref') || '' }))
  route('GET', '/api/git/compare', ({ query }) => gitCompare(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '' }))
  route('GET', '/api/git/compare/file', ({ query }) => gitCompareFile(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '', path: query.get('path'), oldPath: query.get('old') || '' }))
  route('GET', '/api/git/mergebase', ({ query }) => gitMergeBase(query.get('project'), query.get('a'), query.get('b')))
  route('GET', '/api/git/conflict', ({ query }) => gitConflict(query.get('project'), query.get('path')))
  route('POST', '/api/git/resolve', ({ body }) => gitResolve(body.project, body.path, body.content))
  route('POST', '/api/git/merge/:action', ({ params, body }) => gitMerge(body.project, params.action, body))
  route('POST', '/api/git/message', ({ body }) => suggestMessage(body.project))
  route('POST', '/api/git/clone', ({ body }) => cloneRepo(body))
  route('POST', '/api/git/:action', ({ params, body }) => gitAction(body.project, params.action, body))
}
