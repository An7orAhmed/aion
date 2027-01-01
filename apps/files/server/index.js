import { pruneThumbs } from './thumbs.js'
import { mediaList, mediaOp, streamMedia, streamThumb, uploadMedia } from './media.js'
import { listDir, resolve, searchFiles, readFile, rawFile, writeFile } from './fsbrowse.js'
import { searchText } from './textsearch.js'
import { listWorks, markUploaded } from '../../studio/server/library.js'
import { showFile } from './show.js'
import { openDocument, openInfo, openRaw, openThumb, readOpenText, saveOpenAs, showOpened, writeOpenText } from './open.js'
import { clipInfo, copyToClip } from './clipboard.js'

export function routes(route) {
  route('GET', '/api/media/list', ({ query }) => mediaList(query.get('project'), query.get('path')))
  route('GET', '/api/media/works', () => listWorks())
  route('POST', '/api/media/works/uploaded', ({ body }) => markUploaded(body))
  route('POST', '/api/media/op', ({ body }) => mediaOp(body))
  route('GET', '/api/clipboard', () => clipInfo())
  route('POST', '/api/clipboard', ({ body }) => copyToClip(body))
  route('POST', '/api/fs/show', ({ body }) => showFile(body))
  route('GET', '/api/open', ({ query }) => openInfo(query.get('path')))
  route('GET', '/api/open/raw', openRaw, { stream: true })
  route('HEAD', '/api/open/raw', openRaw, { stream: true })
  route('GET', '/api/open/thumb', openThumb, { stream: true })
  route('GET', '/api/open/document', ({ query }) => openDocument(query.get('path')))
  route('GET', '/api/open/text', ({ query }) => readOpenText(query.get('path')))
  route('PUT', '/api/open/text', ({ body }) => writeOpenText(body))
  route('POST', '/api/open/save-as', ({ body }) => saveOpenAs(body))
  route('POST', '/api/open/show', ({ body }) => showOpened(body))
  route('GET', '/api/fs/list', ({ query }) => listDir(query.get('project'), query.get('path')))
  route('GET', '/api/fs/search', ({ query }) => searchFiles(query.get('project'), query.get('q')))
  route('GET', '/api/fs/text', async ({ query }) => {
    const { root, rel } = await resolve(query.get('project'), query.get('path'))
    return searchText(root, query.get('q'), { pattern: query.get('pattern') === '1', within: rel })
  })
  route('GET', '/api/fs/read', ({ query }) => readFile(query.get('project'), query.get('path')))
  route('GET', '/api/fs/raw', async ({ query }) => ({ __raw: await rawFile(query.get('project'), query.get('path')) }))
  route('PUT', '/api/fs/write', ({ body }) => writeFile(body.project, body.path, body.content))
  const media = ({ req, res, query }) => streamMedia(req, res, query.get('project'), query.get('path'), query.get('dl') === '1')
  route('GET', '/api/media/raw', media, { stream: true })
  route('HEAD', '/api/media/raw', media, { stream: true })
  route('GET', '/api/media/thumb', ({ req, res, query }) => streamThumb(req, res, query.get('project'), query.get('path'), Number(query.get('w')) || 240), { stream: true })
  route('POST', '/api/media/upload', ({ req, query }) => uploadMedia(req, query.get('project'), query.get('path'), query.get('name')), { rawBody: true })
}

export function init() {
  pruneThumbs().catch(() => {})
}
