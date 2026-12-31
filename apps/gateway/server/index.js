import { decide, findTools, listApprovals, runTool, toolInfo, waitApproval } from '../../../core/tools.js'

export function routes(route) {
  route('GET', '/api/tools', ({ query }) => findTools(query.get('q')))
  route('GET', '/api/tools/:id', ({ params }) => toolInfo(params.id))
  route('POST', '/api/tools/:id', ({ params, body }) => runTool(params.id, body.input, { by: String(body.by || 'agent').slice(0, 40), run: /^[a-z0-9]{6,40}$/.test(body.run) ? body.run : undefined }))
  route('GET', '/api/approvals', () => listApprovals())
  route('GET', '/api/approvals/:id', ({ params, query }) => waitApproval(params.id, Number(query.get('wait')) || 0))
  route('POST', '/api/approvals/:id', ({ params, body }) => decide(params.id, body.allow), { person: true })
}
