import { BIG_BODY } from '../../../core/http.js'
import { designList, openDesign, saveDesign, validateBoardFile, simulateFile, firmwareList, firmwareText, versionList, duplicateVersion, switchVersion, deleteVersion, editVersion, openVersion, createCircuit, syncDesign, partDef, installKicad, importPartsFile, exportProject, openExport } from './project.js'
import { listModels, readModel } from './models.js'
import { searchParts, libraryStatus, sortCustomParts } from './library.js'
import { searchLcsc, bestLcsc, lcscOffers } from './lcsc.js'

export function routes(route) {
  route('GET', '/api/circuit/files', ({ query }) => designList(query.get('project')))
  route('GET', '/api/circuit/design', ({ query }) => openDesign(query.get('project'), query.get('file'), query.get('stamp')))
  route('GET', '/api/circuit/validate', ({ query }) => validateBoardFile(query.get('project'), query.get('file'), query.get('temps'), query.get('checks')))
  route('GET', '/api/circuit/simulate', ({ query }) => simulateFile(Object.fromEntries(query)))
  route('GET', '/api/circuit/firmware', ({ query }) => firmwareList(query.get('project')))
  route('GET', '/api/circuit/firmware/hex', ({ query }) => firmwareText(query.get('project'), query.get('file'), query.get('model')))
  route('PUT', '/api/circuit/design', ({ body }) => saveDesign(body))
  route('GET', '/api/circuit/versions', ({ query }) => versionList(query.get('project')))
  route('POST', '/api/circuit/versions', ({ body }) => duplicateVersion(body))
  route('POST', '/api/circuit/versions/use', ({ body }) => switchVersion(body))
  route('POST', '/api/circuit/versions/delete', ({ body }) => deleteVersion(body))
  route('POST', '/api/circuit/versions/rename', ({ body }) => editVersion(body))
  route('GET', '/api/circuit/versions/design', ({ query }) => openVersion(query.get('project'), query.get('version'), query.get('file')))
  route('POST', '/api/circuit/projects', ({ body }) => createCircuit(body))
  route('POST', '/api/circuit/sync', ({ body }) => syncDesign(body))
  route('GET', '/api/circuit/parts', ({ query }) => searchParts(query.get('q'), query.get('kind') || 'symbol'))
  route('GET', '/api/circuit/part', ({ query }) => partDef(query.get('id'), query.get('kind')))
  route('GET', '/api/circuit/libraries', () => libraryStatus())
  route('POST', '/api/circuit/libraries', () => installKicad())
  route('GET', '/api/circuit/models', () => listModels())
  route('GET', '/api/circuit/model', ({ query }) => readModel(query.get('name')))
  route('POST', '/api/circuit/import', ({ body }) => importPartsFile(body), { maxBody: BIG_BODY })
  route('POST', '/api/circuit/export', ({ body }) => exportProject(body))
  route('POST', '/api/circuit/export/open', ({ body }) => openExport(body))
  route('GET', '/api/circuit/lcsc/search', ({ query }) => searchLcsc(query.get('q')))
  route('GET', '/api/circuit/lcsc/best', ({ query }) => bestLcsc(Object.fromEntries(query)))
  route('GET', '/api/circuit/lcsc/offers', ({ query }) => lcscOffers(query.get('codes')))
}

export const init = () => sortCustomParts()
