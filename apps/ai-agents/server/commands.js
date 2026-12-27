import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand } from '../../../core/files.js'
import { listSkills, frontmatter } from './skills.js'

const HUB_COMMANDS = [
  { name: 'status', desc: 'Show model, mode, tokens, cost and session info', source: 'hub', instant: true },
  { name: 'stop', desc: 'Stop the current running turn', source: 'hub', instant: true },
  { name: 'clear', desc: 'Start a fresh session in this chat', source: 'hub', instant: true },
  { name: 'fresh', desc: 'New session with a short summary of this chat', source: 'hub', instant: true },
  { name: 'model', args: '<model>', desc: 'Switch model for the next turn (or default)', source: 'hub' },
  { name: 'effort', args: '<level>', desc: 'Set think level for the next turn', source: 'hub' },
  { name: 'permission', args: '<mode>', desc: 'Change permission mode for the next turn', source: 'hub' }
]

const BUILTIN_COMMANDS = {
  claude: [
    { name: 'compact', args: '[focus]', desc: 'Summarize conversation to free context', source: 'builtin' },
    { name: 'init', desc: 'Initialize project CLAUDE.md instructions', source: 'builtin' },
    { name: 'review', desc: 'Review current code changes', source: 'builtin' },
    { name: 'security-review', desc: 'Audit pending changes for security issues', source: 'builtin' },
    { name: 'pr-comments', desc: 'Inspect pull request comments', source: 'builtin' }
  ],
  codex: [
    { name: 'compact', desc: 'Summarize conversation to free context', source: 'builtin' },
    { name: 'review', args: '[target]', desc: 'Review uncommitted changes or a branch', source: 'builtin' },
    { name: 'diff', desc: 'Show git diff of current changes', source: 'builtin' },
    { name: 'init', desc: 'Create AGENTS.md instructions for this repo', source: 'builtin' },
    { name: 'plan', args: '[task]', desc: 'Plan step-by-step before editing', source: 'builtin' }
  ],
  antigravity: [
    { name: 'plan', args: '[task]', desc: 'Plan step-by-step before execution', source: 'builtin' },
    { name: 'compact', desc: 'Summarize conversation to free context', source: 'builtin' },
    { name: 'goal', args: '<goal>', desc: 'Run thoroughly until the goal is achieved', source: 'builtin' },
    { name: 'boost', args: '<task>', desc: 'Deep thinking, planning and rigorous verification', source: 'builtin' },
    { name: 'grill-me', args: '[topic]', desc: 'Align on design decisions via interview', source: 'builtin' },
    { name: 'learn', desc: 'Persist a lesson or workflow for future tasks', source: 'builtin' },
    { name: 'schedule', args: '<when>', desc: 'Run on a recurring schedule or one-time timer', source: 'builtin' },
    { name: 'browser', args: '[task]', desc: 'Web browsing and interactive app testing', source: 'builtin' },
    { name: 'teamwork', args: '<task>', desc: 'Coordinate multiple agents on a large project', source: 'builtin' }
  ]
}

async function readMdCommands(dir, source = 'custom') {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const files = entries.filter(e => e.isFile() && e.name.endsWith('.md'))
  return Promise.all(files.map(async e => {
    const text = await fsp.readFile(path.join(dir, e.name), 'utf8').catch(() => '')
    const meta = frontmatter(text)
    const firstLine = text.replace(/^---[\s\S]*?---\s*/, '').split('\n').map(l => l.replace(/^#+\s*/, '').trim()).find(Boolean) || ''
    return {
      name: e.name.replace(/\.md$/i, ''),
      desc: (meta.description || firstLine).slice(0, 120),
      source
    }
  }))
}

async function customCommands(agent, project) {
  const dirs = []
  if (agent === 'claude') {
    dirs.push([expand('~/.claude/commands'), 'custom'])
    if (project) dirs.push([path.join(expand(project), '.claude', 'commands'), 'project'])
  } else if (agent === 'codex') {
    dirs.push([expand('~/.codex/prompts'), 'custom'])
  } else if (agent === 'antigravity') {
    dirs.push([expand('~/.gemini/antigravity-cli/commands'), 'custom'])
    if (project) dirs.push([path.join(expand(project), '.agents', 'commands'), 'project'])
  }
  const lists = await Promise.all(dirs.map(([d, src]) => readMdCommands(d, src)))
  return lists.flat()
}

async function readSkillDir(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const out = await Promise.all(entries.filter(e => e.isDirectory() || e.isSymbolicLink()).map(async e => {
    const text = await fsp.readFile(path.join(dir, e.name, 'SKILL.md'), 'utf8').catch(() => '')
    if (!text) return null
    const meta = frontmatter(text)
    return { name: meta.name || e.name, desc: (meta.description || '').slice(0, 120), source: 'skill' }
  }))
  return out.filter(Boolean)
}

export async function listCommands({ agent = 'claude', project = '' } = {}) {
  const seen = new Set()
  const out = []
  const add = item => {
    const key = String(item.name || '').trim().toLowerCase()
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ name: item.name, args: item.args || '', desc: item.desc || '', source: item.source || 'builtin', instant: Boolean(item.instant) })
  }

  for (const c of HUB_COMMANDS) add(c)
  for (const c of BUILTIN_COMMANDS[agent] || []) add(c)

  const [custom, skills, shared] = await Promise.all([
    customCommands(agent, project),
    listSkills().catch(() => []),
    readSkillDir(expand('~/.agents/skills'))
  ])
  for (const c of custom) add(c)
  for (const s of skills) {
    if (s.agent === agent || (agent === 'antigravity' && s.agent === 'gemini')) {
      add({ name: s.name, desc: (s.description || '').slice(0, 120), source: 'skill' })
    }
  }
  for (const s of shared) add(s)
  return out
}
