import { BIG_BODY } from '../../../core/http.js'
import { openCase, saveCase, createCase, readMesh, saveMesh, exportCase } from './project.js'

export function routes(route) {
  route('GET', '/api/case', ({ query }) => openCase(query.get('project'), query.get('file'), query.get('stamp')))
  route('PUT', '/api/case', ({ body }) => saveCase(body))
  route('POST', '/api/case', ({ body }) => createCase(body))
  route('GET', '/api/case/mesh', ({ query }) => readMesh(query.get('project'), query.get('file')))
  route('POST', '/api/case/mesh', ({ body }) => saveMesh(body), { maxBody: BIG_BODY })
  route('POST', '/api/case/export', ({ body }) => exportCase(body))
}
