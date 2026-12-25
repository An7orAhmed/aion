import { kaggleStatus, installCli, loginBrowser, saveToken, search as kaggleSearch, quota as kaggleQuota, projectInfo as kaggleProject, createProject as kaggleCreate, addSource, removeSource, setOptions, download as kaggleDownload, runRemote, pullOutput } from './kaggle.js'

export function routes(route) {
  route('GET', '/api/kaggle/status', () => kaggleStatus())
  route('POST', '/api/kaggle/install', () => installCli())
  route('POST', '/api/kaggle/login', () => loginBrowser())
  route('POST', '/api/kaggle/token', ({ body }) => saveToken(body.token))
  route('GET', '/api/kaggle/search', ({ query }) => kaggleSearch(query.get('type'), query.get('q')))
  route('GET', '/api/kaggle/quota', () => kaggleQuota())
  route('GET', '/api/kaggle/project', ({ query }) => kaggleProject(query.get('project')))
  route('POST', '/api/kaggle/projects', ({ body }) => kaggleCreate(body))
  route('POST', '/api/kaggle/sources', ({ body }) => addSource(body.project, body.type, body.ref))
  route('POST', '/api/kaggle/sources/remove', ({ body }) => removeSource(body.project, body.type, body.ref))
  route('POST', '/api/kaggle/options', ({ body }) => setOptions(body.project, body))
  route('POST', '/api/kaggle/download', ({ body }) => kaggleDownload(body.project))
  route('POST', '/api/kaggle/run', ({ body }) => runRemote(body.project, body))
  route('POST', '/api/kaggle/output', ({ body }) => pullOutput(body.project))
}
