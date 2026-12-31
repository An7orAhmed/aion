import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, HOME, expand, tilde, httpError, readJson } from '../../../core/files.js'
import { providerRuntime, listProviders, resolveAntigravityModel } from './providers.js'
import { getSettings } from '../../../core/settings.js'
import { outputRoot, placeOf } from '../../../core/output.js'
import { costOf, loadPrices } from './pricing.js'
import { recordClaudeRateLimit, recordCodexRateLimits, invalidateQuota, refreshClaudeSoon } from './quotas.js'
import { broadcast } from '../../../core/ws.js'
import { ENV_PATH, killTree, childEnv } from '../../../core/platform.js'
import { ATTACH_DIR, checkAttachments } from './attachments.js'
import { sessionContext, restoreCost, claudeSpend } from './promptcache.js'
import { startEngine, keepInfo } from './cacheengine.js'
import { KNOWLEDGE_DIR, LESSONS_DIR } from '../../../core/data.js'
import { withSpokenNote } from '../../dictation/shared/note.js'
import { personaKey, runPersona, withPersona } from './identity.js'
import { pointBefore } from './runpoint.js'
import { checkAfter } from './runcheck.js'
import { claudeVerdict, endStatus } from '../shared/outcome.js'
import { canOffer, onlyThisCommand } from './agypermit.js'
import { overBudget } from './insights.js'
import { AGENT_NAMES, fullHandoff, shortHandoff } from './handoff.js'
import { CODEX_POLICY, appServerArgs, rpcClient, codexInput, changeText, makeWorktree } from './codexapp.js'

const RUNS_DIR = path.join(DATA_DIR, 'runs')
const PERMISSIONS = {
  claude: ['auto', 'acceptEdits', 'plan', 'bypassPermissions'],
  codex: ['auto', 'read-only', 'workspace-write', 'full'],
  antigravity: ['auto', 'accept-edits', 'plan', 'full']
}
const EFFORTS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh'],
  antigravity: ['low', 'medium', 'high', 'xhigh', 'max']
}
const ACTIVE = new Set(['queued', 'running'])
const MODEL_PATTERN = /^[\w.:/@[\]-]{1,120}$/

const runs = new Map()
const procs = new Map()
const inputs = new Map()
const askHandlers = new Map()
const queue = []
const starting = new Set()
const writes = new Map()
const deltas = new Map()
const run$ = promisify(execFile)

const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`
const clip = (text, n) => (text = String(text ?? '')).length > n ? `${text.slice(0, n)}…` : text
const metaFile = id => path.join(RUNS_DIR, `${id}.json`)
const eventsFile = id => path.join(RUNS_DIR, `${id}.jsonl`)
const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

const summary = input => {
  if (!input || typeof input !== 'object') return clip(input, 300)
  return clip(input.command || input.file_path || input.pattern || input.url || input.description || input.prompt || JSON.stringify(input), 300)
}

const cacheInfo = r => r.context?.tokens ? { ...r.context, at: Math.max(r.context.at || 0, r.warmedAt || 0), ...restoreCost(r.context.tokens, r.context.model || r.liveModel || r.model || codexDefault, keepInfo(r).ttl), ...keepInfo(r) } : null
const publicRun = ({ pending, pendingFiles, inbox, codexTurn, turnCost, stopping, pid, failure, attention, lastText, context, costSince, costVersion, agyUsage, handoff, refused, allowOnce, ...r }) => ({ ...r, handoff: Boolean(handoff), inboxCount: inbox?.length || 0, cache: cacheInfo({ ...r, context }), running: procs.has(r.id) })

async function refreshContext(run) {
  if (!run.sessionId) return
  const ctx = await sessionContext(run.agent, run.sessionId, run.liveModel || run.model || codexDefault).catch(() => null)
  if (ctx && !ACTIVE.has(run.status)) update(run, { context: { tokens: ctx.tokens, model: ctx.model, ttl: ctx.ttl ?? null, at: ctx.at || run.endedAt } })
}

const COST_VERSION = 3

async function repairCost(run) {
  if (run.agent !== 'claude' || run.costVersion === COST_VERSION) return
  const spend = run.sessionId && await claudeSpend(run.sessionId, run.createdAt)
  update(run, { costVersion: COST_VERSION, ...(spend ? { cost: spend.cost, tokens: spend.tokens } : {}) })
}

function save(run) {
  const prev = writes.get(run.id) || Promise.resolve()
  const next = prev.then(async () => {
    await fsp.mkdir(RUNS_DIR, { recursive: true })
    const { pending, pendingFiles, inbox, asks, codexTurn, turnCost, stopping, refused, allowOnce, ...data } = run
    await fsp.writeFile(metaFile(run.id), JSON.stringify(data))
  }).catch(() => {}).finally(() => {
    if (writes.get(run.id) === next) writes.delete(run.id)
  })
  writes.set(run.id, next)
  return next
}

function update(run, patch) {
  Object.assign(run, patch)
  save(run)
  broadcast({ type: 'run.update', run: publicRun(run) })
}

function flushDelta(id) {
  const d = deltas.get(id)
  if (!d) return
  clearTimeout(d.timer)
  deltas.delete(id)
  broadcast({ type: 'run.event', id, event: { kind: 'delta', text: d.text, t: Date.now() } })
}

function emit(run, event) {
  if (event.kind === 'delta') {
    const d = deltas.get(run.id)
    if (d) d.text += event.text
    else deltas.set(run.id, { text: event.text, timer: setTimeout(() => flushDelta(run.id), 60) })
    return
  }
  flushDelta(run.id)
  const e = { ...event, ...(event.kind === 'text' ? { agent: run.agent } : {}), t: Date.now() }
  fs.appendFile(eventsFile(run.id), `${JSON.stringify(e)}\n`, () => {})
  broadcast({ type: 'run.event', id: run.id, event: e })
}

async function readEvents(id) {
  const raw = await fsp.readFile(eventsFile(id), 'utf8').catch(() => '')
  return raw.split('\n').filter(Boolean).map(l => {
    try {
      return JSON.parse(l)
    } catch {
      return null
    }
  }).filter(Boolean)
}

function addUsage(run, tokens, cost) {
  const t = { ...run.tokens }
  for (const k of Object.keys(t)) t[k] += tokens[k] || 0
  return { tokens: t, cost: run.cost + (cost || 0) }
}

const withFiles = (prompt, files) => files.length ? `${prompt}\n\nAttached files, read them:\n${files.map(f => `- ${f.path}`).join('\n')}` : prompt
const userLine = text => ({ type: 'user', message: { role: 'user', content: text } })
const agyLine = text => ({ event: 'user', message: { role: 'user', content: text } })
const fileRefs = files => files.map(({ name, path: p, image }) => ({ name, path: p, image }))

function writeInput(run, message) {
  const input = inputs.get(run.id)?.stdin
  if (!input || input.writableEnded || input.destroyed) return false
  input.write(`${JSON.stringify(message)}\n`)
  return true
}

function closeInput(run) {
  const live = inputs.get(run.id)
  inputs.delete(run.id)
  live?.end()
}

const sendLive = (run, prompt, files) => inputs.get(run.id)?.send(prompt, files) || false
const sendControl = (run, response) => writeInput(run, { type: 'control_response', response })

function addAsk(run, ask, respond) {
  askHandlers.set(ask.id, respond)
  emit(run, { kind: 'ask', ask })
  update(run, { asks: [...(run.asks || []), ask] })
}

function dropAsk(run, askId) {
  askHandlers.delete(askId)
  update(run, { asks: (run.asks || []).filter(a => a.id !== askId) })
}

function clearAsks(run) {
  for (const { id } of run.asks || []) askHandlers.delete(id)
  run.asks = []
}

function askRefused(run) {
  const command = run.refused
  run.refused = null
  if (!canOffer(command)) return
  addAsk(run, { id: `agy-${newId()}`, kind: 'tool', name: 'Bash', text: command }, ({ allow }) => {
    if (!allow) return true
    continueRun(run, `The user allows this command once. Run it exactly like this, then go on with the task:\n${command}`, [], { allowOnce: command })
    return true
  })
}

const askQuestions = list => (Array.isArray(list) ? list : []).map(q => ({
  question: clip(q.question, 1000),
  header: clip(q.header, 40),
  multiSelect: Boolean(q.multiSelect),
  secret: Boolean(q.isSecret),
  options: (Array.isArray(q.options) ? q.options : []).map(o => ({ label: clip(o.label, 200), description: clip(o.description, 500) }))
}))

function controlRequest(run, o) {
  const req = o.request || {}
  if (req.subtype !== 'can_use_tool') return sendControl(run, { subtype: 'error', request_id: o.request_id, error: 'Unsupported request' })
  const input = req.input || {}
  const question = req.tool_name === 'AskUserQuestion'
  const ask = question
    ? { id: o.request_id, kind: 'question', questions: askQuestions(input.questions) }
    : { id: o.request_id, kind: 'tool', name: req.tool_name, text: req.tool_name === 'ExitPlanMode' ? clip(input.plan, 20000) : summary(input) }
  addAsk(run, ask, ({ allow, picks, message }) => {
    const answers = question ? Object.fromEntries((input.questions || []).map((q, i) => [q.question, (picks[i] || []).join(', ')]).filter(([, v]) => v)) : null
    const response = allow ? { behavior: 'allow', updatedInput: question ? { ...input, answers } : input } : { behavior: 'deny', message }
    return sendControl(run, { subtype: 'success', request_id: o.request_id, response })
  })
}

export function answerRun(id, body) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  const ask = (run.asks || []).find(a => a.id === body?.askId)
  const respond = ask && askHandlers.get(ask.id)
  if (!respond) throw httpError(409, 'This question is no longer open')
  const question = ask.kind === 'question'
  const picks = question && body.allow !== false ? ask.questions.map((q, i) => (Array.isArray(body.answers?.[i]) ? body.answers[i] : [body.answers?.[i]]).map(v => clip(String(v ?? '').trim(), 4000)).filter(Boolean)) : []
  if (question && body.allow !== false && !picks.some(p => p.length)) throw httpError(400, 'Pick an answer')
  const allow = question ? picks.some(p => p.length) : Boolean(body.allow)
  const message = clip(body.message || (question ? 'The user skipped the question.' : 'The user denied this.'), 2000)
  if (!respond({ allow, picks, message })) throw httpError(409, 'The agent is not running')
  emit(run, { kind: 'answer', allow, name: ask.name || null, text: ask.questions?.[0]?.secret ? '' : picks.filter(p => p.length).map(p => p.join(', ')).join(' · ') })
  dropAsk(run, ask.id)
  return publicRun(run)
}

async function buildCommand(run, prompt, files = []) {
  const runtime = await providerRuntime(run.providerId, run.agent)
  const resume = Boolean(run.sessionId)
  if (run.agent === 'claude') {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', run.permission, '--append-system-prompt', await runPersona(run), '--add-dir', ATTACH_DIR, KNOWLEDGE_DIR, LESSONS_DIR, ...(run.isChat ? [outputRoot()] : [])]
    if (run.model) args.push('--model', run.model)
    if (run.effort) args.push('--effort', run.effort)
    if (resume) args.push('--resume', run.sessionId)
    else if (run.worktree && !run.cwdActual) args.push('--worktree', `hub-${run.id}`)
    return { bin: 'claude', args, env: runtime.env, input: userLine(withFiles(prompt, files)) }
  }
  if (run.agent === 'antigravity') {
    const args = ['--input-format', 'stream-json', '--output-format', 'stream-json', '--print=']
    if (run.permission === 'full') args.push('--dangerously-skip-permissions')
    else args.push('--mode', run.permission)
    const model = run.model ? await resolveAntigravityModel(run.model, run.effort) : ''
    if (model) args.push('--model', model)
    if (run.effort) args.push('--effort', run.effort)
    if (resume) args.push('--conversation', run.sessionId)
    if (run.allowOnce) args.push('--settings', JSON.stringify(await onlyThisCommand(run.allowOnce)))
    run.allowOnce = null
    const identity = await runPersona(run)
    const known = resume && run.personaKey === personaKey(identity)
    run.personaKey = personaKey(identity)
    return { bin: 'agy', args, env: runtime.env, input: agyLine(known ? withFiles(prompt, files) : withPersona(withFiles(prompt, files), identity)) }
  }
  if (run.worktree && !resume && !run.cwdActual) run.cwdActual = await makeWorktree(run.cwd, path.join(DATA_DIR, 'worktrees', run.id), `hub-${run.id}`).catch(e => {
    throw new Error(`Worktree failed: ${clip(e.stderr || e.message, 300)}`)
  })
  return { bin: 'codex', args: appServerArgs(runtime.args), env: runtime.env, prompt, files }
}

function claudeLine(run, o) {
  if (o.type === 'rate_limit_event' && o.rate_limit_info) return recordClaudeRateLimit(o.rate_limit_info)
  if (o.type === 'control_request') return controlRequest(run, o)
  if (o.type === 'control_cancel_request') return dropAsk(run, o.request_id)
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    const m = o.compact_metadata || {}
    return emit(run, { kind: 'compact', before: m.pre_tokens || 0, after: m.post_tokens || 0 })
  }
  if (o.type === 'system' && o.subtype === 'init') {
    update(run, { sessionId: o.session_id, cwdActual: o.cwd, liveModel: o.model })
    return emit(run, { kind: 'init', model: o.model, cwd: tilde(o.cwd || '') })
  }
  if (o.type === 'stream_event' && !o.parent_tool_use_id) {
    const e = o.event
    if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') emit(run, { kind: 'delta', text: e.delta.text })
    return
  }
  if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
    const sub = Boolean(o.parent_tool_use_id)
    for (const c of o.message.content) {
      if (c.type === 'text' && c.text.trim() && !sub) {
        run.lastText = c.text
        emit(run, { kind: 'text', text: clip(c.text, 20000) })
      }
      if (c.type === 'tool_use' && c.name !== 'AskUserQuestion') emit(run, { kind: 'tool', name: c.name, text: summary(c.input), sub })
    }
    return
  }
  if (o.type === 'user' && Array.isArray(o.message?.content) && !o.parent_tool_use_id) {
    for (const c of o.message.content) {
      if (c.type !== 'tool_result') continue
      const text = Array.isArray(c.content) ? c.content.map(x => x.text || '').join('\n') : c.content
      emit(run, { kind: 'result', text: clip(text, 2000), error: Boolean(c.is_error) })
    }
    return
  }
  if (o.type === 'result') {
    refreshClaudeSoon()
    return claudeResult(run, o)
  }
}

const ATTENTION_TEXT = 'Finished, but Claude Code flagged an error. Check the result'

async function claudeResult(run, o) {
  const u = o.usage || {}
  const reported = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 }
  const since = Math.max(run.turnStartedAt || 0, run.costSince || 0)
  run.costSince = Date.now()
  const verdict = claudeVerdict(o, run.lastText)
  if (verdict === 'failed') run.failure = clip(o.result || o.subtype, 500)
  if (verdict === 'attention') run.attention = ATTENTION_TEXT
  if (!run.asks?.length) closeInput(run)
  const spend = await claudeSpend(run.sessionId, since).catch(() => null)
  const tokens = spend?.tokens.input || spend?.tokens.output ? spend.tokens : reported
  const cost = spend?.cost || costOf(reported, run.liveModel || run.model) || 0
  update(run, addUsage(run, tokens, cost))
  emit(run, { kind: 'done', cost, error: verdict === 'failed' ? run.failure : null, ms: o.duration_ms })
}

const agyText = new Map()

function antigravityLine(run, o) {
  const d = o[o.event] || {}
  if (d.conversation_id && d.conversation_id !== run.sessionId) update(run, { sessionId: d.conversation_id })
  if (o.event === 'init') {
    update(run, { cwdActual: d.cwd || run.cwd })
    return emit(run, { kind: 'init', model: run.liveModel || run.model || 'Antigravity default', cwd: tilde(d.cwd || run.cwd) })
  }
  if (o.event === 'step_update') {
    if (d.step_type === 'agent_response') {
      if (d.text_delta) {
        agyText.set(run.id, (agyText.get(run.id) || '') + d.text_delta)
        emit(run, { kind: 'delta', text: d.text_delta })
      }
      if (d.state !== 'ACTIVE') {
        const text = agyText.get(run.id) || ''
        agyText.delete(run.id)
        if (text.trim()) emit(run, { kind: 'text', text: clip(text, 20000) })
      }
      return
    }
    if (d.step_type !== 'tool') return
    const info = d.tool_info || {}
    if (d.state === 'ACTIVE') return emit(run, { kind: 'tool', name: d.tool_name || info.name, text: summary(info.parameters) })
    if (d.state === 'ERROR' && /^permission check failed/.test(info.error?.message)) run.refused = info.parameters?.CommandLine
    if (d.state === 'ERROR') return emit(run, { kind: 'result', text: clip(info.error?.message || 'Tool failed', 2000), error: true })
    if (info.output) emit(run, { kind: 'result', text: clip(info.output, 2000), error: false })
    return
  }
  if (o.event === 'result') {
    const u = d.usage || {}
    const prev = run.agyUsage || {}
    const tokens = {
      input: Math.max(0, (u.input_tokens || 0) - (prev.input_tokens || 0)),
      output: Math.max(0, (u.output_tokens || 0) + (u.thinking_tokens || 0) - (prev.output_tokens || 0) - (prev.thinking_tokens || 0)),
      cacheRead: Math.max(0, (u.cache_read_tokens || 0) - (prev.cache_read_tokens || 0)),
      cacheWrite: 0
    }
    run.agyUsage = { ...u, duration_seconds: d.duration_seconds || 0 }
    const cost = costOf(tokens, run.liveModel || run.model) || 0
    update(run, addUsage(run, tokens, cost))
    const denied = (d.denied_actions || []).map(a => a.display_name || a.action).filter(Boolean)
    if (d.status !== 'SUCCESS') run.failure = clip(d.error || d.response || d.status || 'Antigravity run failed', 1000)
    else if (denied.length) run.failure = `Blocked: ${[...new Set(denied)].join(', ')} needs your OK`
    invalidateQuota('antigravity')
    if (!run.asks?.length) closeInput(run)
    emit(run, { kind: 'done', cost, error: run.failure || null, ms: Math.round(Math.max(0, (d.duration_seconds || 0) - (prev.duration_seconds || 0)) * 1000) })
  }
}

let codexDefault = null

const codexItems = new Map()

function codexServerRequest(run, rpc, o) {
  const p = o.params || {}
  const answer = respond => addAsk(run, ask, args => {
    if (!rpc.open()) return false
    rpc.respond(o.id, respond(args))
    return true
  })
  let ask
  if (o.method === 'item/tool/requestUserInput') {
    ask = { id: `cx-${run.id}-${o.id}`, kind: 'question', questions: askQuestions(p.questions) }
    return answer(({ allow, picks }) => ({ answers: allow ? Object.fromEntries((p.questions || []).map((q, i) => [q.id, { answers: picks[i] || [] }]).filter(([, v]) => v.answers.length)) : {} }))
  }
  if (o.method === 'item/commandExecution/requestApproval') {
    ask = { id: `cx-${run.id}-${o.id}`, kind: 'tool', name: 'shell', text: clip([p.command, p.reason].filter(Boolean).join('\n'), 2000) }
    return answer(({ allow }) => ({ decision: allow ? 'accept' : 'decline' }))
  }
  if (o.method === 'item/fileChange/requestApproval') {
    ask = { id: `cx-${run.id}-${o.id}`, kind: 'tool', name: 'edit', text: clip([codexItems.get(p.itemId), p.reason, p.grantRoot && `Write access to ${tilde(p.grantRoot)}`].filter(Boolean).join('\n'), 2000) || 'File changes' }
    return answer(({ allow }) => ({ decision: allow ? 'accept' : 'decline' }))
  }
  if (o.method === 'item/permissions/requestApproval') {
    ask = { id: `cx-${run.id}-${o.id}`, kind: 'tool', name: 'permissions', text: clip(p.reason || summary(p.permissions), 2000) }
    return answer(({ allow }) => ({ permissions: allow ? p.permissions : {}, scope: 'turn' }))
  }
  if (o.method === 'mcpServer/elicitation/request') return rpc.respond(o.id, { action: 'decline', content: null })
  rpc.reject(o.id, 'Not supported by AION')
}

function addCodexUsage(run, u) {
  if (!u) return
  const cached = u.cachedInputTokens || 0
  const tokens = { input: Math.max(0, (u.inputTokens || 0) - cached), output: u.outputTokens || 0, cacheRead: cached, cacheWrite: u.cacheWriteInputTokens || 0 }
  const cost = costOf(tokens, run.liveModel || run.model || codexDefault) || 0
  run.turnCost = (run.turnCost || 0) + cost
  update(run, addUsage(run, tokens, cost))
}

function codexLine(run, rpc, o) {
  if (rpc.handle(o)) return
  if (o.id != null && o.method) return codexServerRequest(run, rpc, o)
  const p = o.params || {}
  const item = p.item || {}
  if (o.method === 'item/agentMessage/delta') return emit(run, { kind: 'delta', text: p.delta })
  if (o.method === 'item/started') {
    if (item.type === 'commandExecution') emit(run, { kind: 'tool', name: 'shell', text: clip(item.command, 300) })
    if (item.type === 'mcpToolCall') emit(run, { kind: 'tool', name: `${item.server}.${item.tool}`, text: summary(item.arguments) })
    if (item.type === 'dynamicToolCall') emit(run, { kind: 'tool', name: item.tool, text: summary(item.arguments) })
    if (item.type === 'webSearch') emit(run, { kind: 'tool', name: 'search', text: clip(item.query, 300) })
    if (item.type === 'fileChange') codexItems.set(item.id, clip(changeText(item.changes), 1500))
    return
  }
  if (o.method === 'item/completed') {
    if (item.type === 'agentMessage' && item.text?.trim() && !item.questions) emit(run, { kind: 'text', text: clip(item.text, 20000) })
    if (item.type === 'plan' && item.text?.trim()) emit(run, { kind: 'text', text: clip(item.text, 20000) })
    if (item.type === 'commandExecution') emit(run, { kind: 'result', text: clip(item.aggregatedOutput, 2000), error: item.exitCode != null && item.exitCode !== 0 })
    if (item.type === 'mcpToolCall' && item.error) emit(run, { kind: 'result', text: clip(item.error.message || item.error, 2000), error: true })
    if (item.type === 'fileChange') {
      codexItems.delete(item.id)
      emit(run, { kind: 'tool', name: 'edit', text: clip(tilde(changeText(item.changes)), 300) })
    }
    return
  }
  if (o.method === 'turn/plan/updated') return emit(run, { kind: 'plan', items: (p.plan || []).map(s => ({ text: s.step, done: s.status === 'completed' })) })
  if (o.method === 'thread/tokenUsage/updated') return addCodexUsage(run, p.tokenUsage?.last)
  if (o.method === 'account/rateLimits/updated') return recordCodexRateLimits(p.rateLimits || p)
  if (o.method === 'thread/compacted') return emit(run, { kind: 'status', text: 'Compacted' })
  if (o.method === 'error' && !p.willRetry) {
    run.failure = clip(p.error?.message || 'Turn failed', 1000)
    return emit(run, { kind: 'error', text: run.failure })
  }
  if (o.method === 'turn/completed') {
    const turn = p.turn || {}
    if (turn.status === 'failed' && !run.failure) {
      run.failure = clip(turn.error?.message || 'Turn failed', 1000)
      emit(run, { kind: 'error', text: run.failure })
    }
    emit(run, { kind: 'done', cost: run.turnCost || 0, error: turn.status === 'failed' ? run.failure : null, ms: turn.durationMs })
    run.turnCost = 0
    run.codexTurn = null
    closeInput(run)
  }
}

async function startCodex(run, rpc, cmd) {
  await rpc.request('initialize', { clientInfo: { name: 'aion', version: '1.0.0' }, capabilities: { experimentalApi: true } })
  rpc.notify('initialized')
  const identity = await runPersona(run)
  const known = !run.sessionId || run.personaKey === personaKey(identity)
  const opts = { cwd: run.cwdActual || run.cwd, ...CODEX_POLICY[run.permission], developerInstructions: identity, ...(run.model ? { model: run.model } : {}) }
  const t = run.sessionId ? await rpc.request('thread/resume', { threadId: run.sessionId, ...opts }) : await rpc.request('thread/start', opts)
  update(run, { sessionId: t.thread.id, liveModel: t.model })
  emit(run, { kind: 'init', model: t.model, cwd: tilde(t.cwd || run.cwdActual || run.cwd) })
  const prompt = withFiles(cmd.prompt, cmd.files.filter(f => !f.image))
  const turn = await rpc.request('turn/start', {
    threadId: t.thread.id,
    input: codexInput(known ? prompt : withPersona(prompt, identity), cmd.files.filter(f => f.image)),
    ...(run.effort ? { effort: run.effort } : {}),
    collaborationMode: { mode: 'default', settings: { model: t.model, reasoning_effort: run.effort || null, developer_instructions: null } }
  })
  run.codexTurn = { threadId: t.thread.id, turnId: turn.turn.id }
  update(run, { personaKey: personaKey(identity) })
}

function codexLive(run, rpc) {
  let ending = false
  const settle = () => ending && rpc.idle() && rpc.close()
  return {
    send(prompt, files) {
      const turn = run.codexTurn
      if (!turn || ending || !rpc.open()) return false
      rpc.request('turn/steer', { threadId: turn.threadId, expectedTurnId: turn.turnId, input: codexInput(withFiles(prompt, files.filter(f => !f.image)), files.filter(f => f.image)) }).catch(() => {
        run.inbox = [...(run.inbox || []), { text: prompt, files }]
        emit(run, { kind: 'status', text: 'Turn ended, message sent next turn' })
      }).finally(settle)
      return true
    },
    end() {
      ending = true
      settle()
    }
  }
}

async function checkBudget() {
  const period = await overBudget()
  if (period) throw httpError(409, `The ${period} budget is used up. Raise it in Insights, Budgets`)
}

async function checkWork(run) {
  const { turns } = run
  const isCurrent = () => runs.has(run.id) && run.turns === turns && !ACTIVE.has(run.status)
  const checked = await checkAfter(run, { isCurrent })
  if (checked) emit(run, { kind: 'check', ...checked })
}

async function start(run) {
  const point = await pointBefore(run)
  if (run.status !== 'queued') return
  if (point) {
    update(run, { point })
    emit(run, { kind: 'point', point, project: run.cwd })
  }
  const inbox = run.inbox || []
  const prompt = [run.pending, ...inbox.map(m => m.text)].filter(Boolean).join('\n\n')
  const files = [...(run.pendingFiles || []), ...inbox.flatMap(m => m.files)]
  run.pending = null
  run.pendingFiles = null
  run.inbox = []
  run.failure = null
  run.attention = null
  run.lastText = null
  run.refused = null
  run.turnCost = 0
  let cmd
  try {
    cmd = await buildCommand(run, run.handoff ? `${run.handoff}${prompt}` : prompt, files)
    run.handoff = null
  } catch (e) {
    emit(run, { kind: 'error', text: e.message })
    update(run, { status: 'failed', error: e.message, endedAt: Date.now() })
    return pump()
  }
  const child = spawn(cmd.bin, cmd.args, {
    cwd: run.cwdActual && fs.existsSync(run.cwdActual) ? run.cwdActual : run.cwd,
    env: childEnv({ PATH: ENV_PATH, ...cmd.env, AION_RUN: run.id }),
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  procs.set(run.id, child)
  run.pid = child.pid
  update(run, { status: 'running', startedAt: run.startedAt || Date.now(), turnStartedAt: Date.now(), turns: run.turns + 1, error: null })
  child.stdin.on('error', () => {})
  let parse
  if (run.agent === 'claude' || run.agent === 'antigravity') {
    inputs.set(run.id, {
      stdin: child.stdin,
      send: (text, list) => writeInput(run, (run.agent === 'claude' ? userLine : agyLine)(withFiles(text, list))),
      end: () => !child.stdin.writableEnded && child.stdin.end()
    })
    run.agyUsage = null
    writeInput(run, cmd.input)
    parse = o => run.agent === 'claude' ? claudeLine(run, o) : antigravityLine(run, o)
  } else {
    const rpc = rpcClient(child.stdin)
    inputs.set(run.id, codexLive(run, rpc))
    parse = o => codexLine(run, rpc, o)
    startCodex(run, rpc, cmd).catch(e => {
      run.failure = clip(e.message, 1000)
      rpc.close()
    })
  }
  let stderr = ''
  child.stderr.on('data', d => {
    stderr = (stderr + d).slice(-4000)
  })
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (!line.trim()) return
    try {
      parse(JSON.parse(line))
    } catch {
      emit(run, { kind: 'log', text: clip(line, 1000) })
    }
  })
  child.on('error', e => {
    run.failure = e.code === 'ENOENT' ? `${cmd.bin} is not installed` : e.message
  })
  child.on('close', code => {
    procs.delete(run.id)
    inputs.delete(run.id)
    agyText.delete(run.id)
    clearAsks(run)
    const tail = stderr.trim().split('\n').slice(-6).join('\n')
    const status = endStatus({ code, failure: run.failure, attention: run.attention })
    const ok = status === 'done'
    if (run.stopping) {
      run.stopping = false
      run.inbox = []
      emit(run, { kind: 'status', text: 'Stopped' })
      update(run, { status: 'stopped', endedAt: Date.now() })
    } else if (run.inbox?.length && run.sessionId) {
      if (status === 'failed') emit(run, { kind: 'error', text: clip(run.failure || tail || `Exited with code ${code}`, 2000) })
      if (status === 'attention') emit(run, { kind: 'attention', text: run.attention })
      update(run, { status: 'queued', error: null })
      queue.push(run.id)
    } else if (ok) {
      update(run, { status: 'done', endedAt: Date.now() })
      checkWork(run)
    } else if (status === 'attention') {
      emit(run, { kind: 'attention', text: run.attention })
      update(run, { status: 'attention', error: run.attention, endedAt: Date.now() })
      checkWork(run)
    } else {
      const error = run.failure || tail || `Exited with code ${code}`
      emit(run, { kind: 'error', text: clip(error, 2000) })
      update(run, { status: 'failed', error: clip(error, 500), endedAt: Date.now() })
      askRefused(run)
    }
    refreshContext(run)
    pump()
  })
}

const PING_PROMPT = 'Cache keep-alive ping. Reply with only: ok'
const PING_TIMEOUT_MS = 120000

const idleClaudeRuns = () => [...runs.values()].filter(r => r.agent === 'claude' && r.sessionId && r.context?.tokens && !ACTIVE.has(r.status) && !procs.has(r.id))

async function pingRun(run) {
  const runtime = await providerRuntime(run.providerId, run.agent)
  const args = ['-p', '--output-format', 'json', '--permission-mode', run.permission, '--append-system-prompt', await runPersona(run), '--resume', run.sessionId, '--fork-session', '--no-session-persistence', '--max-turns', '1']
  if (run.model) args.push('--model', run.model)
  const { stdout } = await new Promise((resolve, reject) => {
    const child = spawn('claude', args, {
      cwd: run.cwdActual && fs.existsSync(run.cwdActual) ? run.cwdActual : run.cwd,
      env: childEnv({ PATH: ENV_PATH, ...runtime.env }),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), PING_TIMEOUT_MS)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err = (err + d).slice(-2000)))
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0 || out.trim()) resolve({ stdout: out })
      else reject(new Error(err.trim() || `Exited with code ${code}`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(PING_PROMPT)
  })
  return JSON.parse(stdout.trim().split('\n').pop())
}

async function pump() {
  const { maxParallel } = await getSettings()
  while (queue.length && procs.size + starting.size < maxParallel) {
    const run = runs.get(queue.shift())
    if (run?.status !== 'queued' || starting.has(run.id)) continue
    starting.add(run.id)
    await start(run).finally(() => starting.delete(run.id))
  }
}

async function validDir(dir) {
  if (!String(dir || '').trim()) throw httpError(400, 'Pick a project')
  const full = path.resolve(expand(String(dir || '')))
  if (full === placeOf('chats')) {
    await fsp.mkdir(full, { recursive: true })
    return full
  }
  if (full !== HOME && !full.startsWith(HOME + path.sep)) throw httpError(400, 'Project must be inside your home folder')
  const st = await fsp.stat(full).catch(() => null)
  if (!st?.isDirectory()) throw httpError(400, 'Project folder not found')
  return full
}

async function followChats(run) {
  if (!run.isChat) return
  const cwd = await validDir(placeOf('chats'))
  if (run.cwd === cwd) return
  const handoff = run.sessionId ? shortHandoff(await readEvents(run.id), run.agent) : run.handoff
  Object.assign(run, { cwd, project: tilde(cwd), cwdActual: null, sessionId: null, resumed: false, context: null, cleared: true, handoff })
}

export const hasActiveChat = () => [...runs.values()].some(run => run.isChat && ACTIVE.has(run.status))

export async function createRun(body) {
  const agent = body?.agent
  if (!PERMISSIONS[agent]) throw httpError(400, 'Pick an agent')
  const files = await checkAttachments(body.attachments)
  const prompt = String(body.prompt || '').trim() || (files.length ? 'Look at the attached files.' : '')
  if (!prompt) throw httpError(400, 'Write a prompt')
  if (prompt.length > 100000) throw httpError(400, 'Prompt is too long')
  const permission = PERMISSIONS[agent].includes(body.permission) ? body.permission : 'auto'
  const model = body.model ? String(body.model).trim() : ''
  const effort = EFFORTS[agent].includes(body.effort) ? body.effort : ''
  if (model && !MODEL_PATTERN.test(model)) throw httpError(400, 'Bad model name')
  const resume = body.resume ? String(body.resume) : null
  if (resume && !/^[\w-]{6,80}$/.test(resume)) throw httpError(400, 'Bad session id')
  const cwd = await validDir(body.project)
  await checkBudget()
  const { providers } = await listProviders()
  const provider = providers.find(p => p.id === body.providerId && p.agent === agent) || providers.find(p => p.agent === agent && p.builtin && !p.local)
  const run = {
    id: newId(),
    agent,
    providerId: provider.id,
    providerName: provider.name,
    model,
    effort,
    permission,
    worktree: Boolean(body.worktree) && !resume,
    cwd,
    project: tilde(cwd),
    isChat: cwd === placeOf('chats'),
    title: clip(String(body.title || prompt).split('\n')[0], 90),
    source: body.source && typeof body.source === 'object' ? { kind: String(body.source.kind || ''), label: clip(body.source.label, 200), file: body.source.file || null, line: body.source.line ?? null, page: clip(body.source.page, 40) } : null,
    status: 'queued',
    sessionId: resume,
    resumed: Boolean(resume),
    costVersion: COST_VERSION,
    cwdActual: null,
    turns: 0,
    cost: 0,
    tokens: emptyTokens(),
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    error: null,
    pending: withSpokenNote(prompt, body.spoken),
    pendingFiles: files
  }
  runs.set(run.id, run)
  emit(run, { kind: 'user', text: clip(prompt, 20000), files: fileRefs(files) })
  update(run, {})
  queue.push(run.id)
  pump()
  return publicRun(run)
}

async function startFresh(run) {
  if (ACTIVE.has(run.status)) throw httpError(409, 'Wait for the turn to end')
  const handoff = shortHandoff(await readEvents(run.id), run.agent)
  if (ACTIVE.has(run.status)) throw httpError(409, 'Wait for the turn to end')
  if (!handoff) throw httpError(409, 'Nothing to carry over yet')
  emit(run, { kind: 'status', text: 'Fresh start · a short summary goes with your next message' })
  update(run, { sessionId: null, resumed: false, context: null, cleared: true, handoff })
  return publicRun(run)
}

function handleHubCommand(run, prompt) {
  const m = /^\/([a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(prompt)
  if (!m) return null
  const cmd = m[1].toLowerCase()
  const arg = (m[2] || '').trim()
  if (cmd === 'stop') {
    if (ACTIVE.has(run.status)) return stopRun(run.id)
    emit(run, { kind: 'status', text: 'Not running' })
    return publicRun(run)
  }
  if (cmd === 'status') {
    const total = run.tokens.input + run.tokens.output + run.tokens.cacheRead + run.tokens.cacheWrite
    const parts = [
      run.agent,
      run.liveModel || run.model || 'default model',
      `perm: ${run.permission}`,
      run.effort ? `effort: ${run.effort}` : null,
      total ? `${total.toLocaleString()} tokens` : null,
      run.cost ? `$${run.cost.toFixed(4)}` : null,
      run.sessionId ? `session: ${run.sessionId.slice(0, 12)}` : 'new session'
    ].filter(Boolean)
    emit(run, { kind: 'status', text: parts.join(' · ') })
    return publicRun(run)
  }
  if (cmd === 'fresh') return startFresh(run)
  if (cmd === 'clear') {
    if (ACTIVE.has(run.status)) throw httpError(409, 'Stop the run before clearing the session')
    run.sessionId = null
    run.resumed = false
    run.context = null
    run.cleared = true
    run.handoff = null
    emit(run, { kind: 'status', text: 'Session cleared · next message starts fresh' })
    update(run, {})
    return publicRun(run)
  }
  if (cmd === 'model') {
    if (!arg) {
      emit(run, { kind: 'status', text: `Model: ${run.liveModel || run.model || 'default'} (use /model <name> or /model default)` })
      return publicRun(run)
    }
    const next = arg.toLowerCase() === 'default' ? '' : arg
    if (next && !MODEL_PATTERN.test(next)) throw httpError(400, 'Bad model name')
    update(run, { model: next })
    emit(run, { kind: 'status', text: `Model set to ${next || 'default'} (applies on next turn)` })
    return publicRun(run)
  }
  if (cmd === 'effort') {
    const allowed = EFFORTS[run.agent] || []
    if (!arg) {
      emit(run, { kind: 'status', text: `Effort: ${run.effort || 'default'} (${allowed.join(', ')})` })
      return publicRun(run)
    }
    const next = arg.toLowerCase() === 'default' ? '' : arg.toLowerCase()
    if (next && !allowed.includes(next)) throw httpError(400, `Use one of: ${allowed.join(', ')}`)
    update(run, { effort: next })
    emit(run, { kind: 'status', text: `Think level set to ${next || 'default'} (applies on next turn)` })
    return publicRun(run)
  }
  if (cmd === 'permission' || cmd === 'mode') {
    const allowed = PERMISSIONS[run.agent] || []
    if (!arg) {
      emit(run, { kind: 'status', text: `Permission: ${run.permission} (${allowed.join(', ')})` })
      return publicRun(run)
    }
    if (!allowed.includes(arg)) throw httpError(400, `Use one of: ${allowed.join(', ')}`)
    update(run, { permission: arg })
    emit(run, { kind: 'status', text: `Permission set to ${arg} (applies on next turn)` })
    return publicRun(run)
  }
  return null
}

export async function reply(id, text, attachments, spoken = false) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  const busy = ACTIVE.has(run.status)
  const files = await checkAttachments(attachments)
  const prompt = String(text || '').trim() || (files.length ? 'Look at the attached files.' : '')
  if (!prompt) throw httpError(400, 'Write a message')
  if (prompt.length > 100000) throw httpError(400, 'Message is too long')
  if (!files.length && prompt.startsWith('/')) {
    const handled = handleHubCommand(run, prompt)
    if (handled) return handled
  }
  if (!busy && !run.sessionId && !run.cleared) throw httpError(409, 'No session to continue')
  if (!busy) await checkBudget()
  if (busy) {
    const told = withSpokenNote(prompt, spoken)
    const live = sendLive(run, told, files)
    if (!live) run.inbox = [...(run.inbox || []), { text: told, files }]
    emit(run, { kind: 'user', text: clip(prompt, 20000), files: fileRefs(files), queued: !live })
    update(run, {})
    return publicRun(run)
  }
  await followChats(run)
  run.cleared = false
  continueRun(run, prompt, files, { spoken })
  return publicRun(run)
}

function continueRun(run, prompt, files = [], { allowOnce = null, spoken = false } = {}) {
  clearAsks(run)
  run.allowOnce = allowOnce
  emit(run, { kind: 'user', text: clip(prompt, 20000), files: fileRefs(files) })
  run.pending = withSpokenNote(prompt, spoken)
  run.pendingFiles = files
  update(run, { status: 'queued', error: null, endedAt: null })
  queue.push(run.id)
  pump()
}

const killGroup = killTree

export function stopRun(id) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (run.status === 'queued') {
    if (queue.includes(id)) queue.splice(queue.indexOf(id), 1)
    run.inbox = []
    emit(run, { kind: 'status', text: 'Stopped' })
    update(run, { status: 'stopped', endedAt: Date.now() })
    return publicRun(run)
  }
  const child = procs.get(id)
  if (!child) throw httpError(409, 'Run is not running')
  run.stopping = true
  killGroup(child.pid, 'SIGINT')
  setTimeout(() => procs.has(id) && killGroup(child.pid, 'SIGTERM'), 4000).unref()
  setTimeout(() => procs.has(id) && killGroup(child.pid, 'SIGKILL'), 10000).unref()
  return publicRun(run)
}

export async function deleteRun(id) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (ACTIVE.has(run.status)) throw httpError(409, 'Stop the run first')
  runs.delete(id)
  await writes.get(id)
  writes.delete(id)
  await Promise.all([fsp.rm(metaFile(id), { force: true }), fsp.rm(eventsFile(id), { force: true })])
  broadcast({ type: 'run.delete', id })
  return { ok: true }
}

export function listRuns() {
  return [...runs.values()].sort((a, b) => b.createdAt - a.createdAt).map(publicRun)
}

const PAGE_TURNS = 15
const PAGE_EVENTS = 600

export async function getRun(id, before) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  const all = await readEvents(id)
  const cut = Number.parseInt(before, 10)
  const end = cut >= 0 && cut < all.length ? cut : all.length
  let from = end
  let turns = 0
  while (from > 0 && end - from < PAGE_EVENTS) {
    from--
    if (all[from].kind === 'user' && ++turns >= PAGE_TURNS) break
  }
  return { run: publicRun(run), events: all.slice(from, end), from }
}

export async function editAndResend(id, { t, text, spoken }) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (ACTIVE.has(run.status)) throw httpError(409, 'Stop the run before editing a message')
  const prompt = String(text || '').trim()
  if (!prompt) throw httpError(400, 'Write a message')
  if (prompt.length > 100000) throw httpError(400, 'Message is too long')
  await checkBudget()
  await followChats(run)
  const all = await readEvents(id)
  const targetT = Number(t)
  let idx = -1
  if (Number.isFinite(targetT)) {
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].kind === 'user' && all[i].t === targetT) {
        idx = i
        break
      }
    }
  }
  if (idx < 0) {
    for (let i = all.length - 1; i >= 0; i--) {
      if (all[i].kind === 'user') {
        idx = i
        break
      }
    }
  }
  if (idx < 0) throw httpError(404, 'Message not found')
  const orig = all[idx]
  const kept = all.slice(0, idx)
  await fsp.mkdir(RUNS_DIR, { recursive: true })
  await fsp.writeFile(eventsFile(id), kept.length ? `${kept.map(e => JSON.stringify(e)).join('\n')}\n` : '')
  const handoff = fullHandoff(kept, run.agent, run.agent)
  const nextEvent = { kind: 'user', text: clip(prompt, 20000), ...(orig.files?.length ? { files: orig.files } : {}), t: Date.now() }
  await fsp.appendFile(eventsFile(id), `${JSON.stringify(nextEvent)}\n`)
  clearAsks(run)
  run.allowOnce = null
  run.sessionId = null
  run.resumed = false
  run.context = null
  run.cleared = false
  run.handoff = handoff
  run.pending = withSpokenNote(prompt, spoken)
  run.pendingFiles = orig.files || []
  broadcast({ type: 'run.reset', id, events: [...kept, nextEvent] })
  update(run, { status: 'queued', error: null, endedAt: null, ...(idx === 0 ? { title: clip(prompt, 80) } : {}) })
  queue.push(run.id)
  pump()
  return publicRun(run)
}

export async function configureRun(id, body) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  const agent = body?.agent || run.agent
  if (!PERMISSIONS[agent]) throw httpError(400, 'Pick an agent')
  const switching = agent !== run.agent
  if (switching && ACTIVE.has(run.status)) throw httpError(409, 'Wait for the turn to end')
  const model = body.model != null ? String(body.model).trim() : switching ? '' : run.model
  if (model && !MODEL_PATTERN.test(model)) throw httpError(400, 'Bad model name')
  const effort = body.effort != null ? String(body.effort) : switching ? '' : run.effort
  if (effort && !EFFORTS[agent].includes(effort)) throw httpError(400, 'Bad think level')
  const patch = { model, effort, liveModel: model === run.model && !switching ? run.liveModel : null }
  if (switching) {
    clearAsks(run)
    const { providers } = await listProviders()
    const provider = providers.find(p => p.id === body.providerId && p.agent === agent) || providers.find(p => p.agent === agent && p.builtin && !p.local)
    const handoff = fullHandoff(await readEvents(id), run.agent, agent)
    Object.assign(patch, {
      agent,
      providerId: provider.id,
      providerName: provider.name,
      permission: PERMISSIONS[agent].includes(body.permission) ? body.permission : 'auto',
      sessionId: null,
      resumed: false,
      context: null,
      cleared: true,
      handoff: handoff || run.handoff || null
    })
    emit(run, { kind: 'status', text: `Switched ${AGENT_NAMES[run.agent]} → ${AGENT_NAMES[agent]} · chat goes with your next message` })
  } else if (model !== run.model || effort !== run.effort) {
    emit(run, { kind: 'status', text: `${model || 'Default model'}${effort ? ` · ${effort}` : ''} · applies next turn` })
  }
  update(run, patch)
  return publicRun(run)
}

export const runOptions = async () => ({ permissions: PERMISSIONS, efforts: EFFORTS, ...(await listProviders()), maxParallel: (await getSettings()).maxParallel })

async function isAgentProcess(pid) {
  const { stdout } = await run$('ps', ['-p', String(pid), '-o', 'command=']).catch(() => ({ stdout: '' }))
  return /\b(claude|codex|agy|antigravity)\b/.test(stdout)
}

export async function initRuns() {
  await fsp.mkdir(RUNS_DIR, { recursive: true })
  await loadPrices()
  codexDefault = (await listProviders()).defaults.codex
  const files = await fsp.readdir(RUNS_DIR).catch(() => [])
  for (const f of files.filter(f => f.endsWith('.json'))) {
    const run = await readJson(path.join(RUNS_DIR, f), null)
    if (!run?.id) continue
    if (ACTIVE.has(run.status)) {
      if (run.pid && await isAgentProcess(run.pid)) killGroup(run.pid, 'SIGTERM')
      run.status = 'interrupted'
      run.endedAt = Date.now()
      run.asks = []
      save(run)
    }
    runs.set(run.id, run)
  }
  for (const run of runs.values()) repairCost(run).catch(() => {})
  for (const run of [...runs.values()].filter(r => r.sessionId && r.context?.ttl === undefined).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)) refreshContext(run)
  await startEngine({ targets: idleClaudeRuns, ping: pingRun, patch: update })
}
