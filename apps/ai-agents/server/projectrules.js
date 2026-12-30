import fsp from 'node:fs/promises'
import path from 'node:path'
import { HOME, exists, expand, tilde } from '../../../core/files.js'
import { readSkills } from './skills.js'

const MAX_CHARS = 16000
const RULE_FILES = ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md']
const SKILL_FOLDERS = ['.claude/skills', '.agents/skills']
const READS_ITSELF = {
  claude: { files: ['CLAUDE.md', 'CLAUDE.local.md'], skills: '.claude/skills', memory: true },
  codex: { files: ['AGENTS.md'], skills: '.agents/skills' },
  antigravity: { files: ['AGENTS.md', 'GEMINI.md'], skills: '.agents/skills' }
}
const MEMORY_ROOT = expand('~/.claude/projects')

async function read(file) {
  try {
    return (await fsp.readFile(file, 'utf8')).trim()
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return ''
    return `Could not read ${tilde(file)}: ${error.code}`
  }
}

function foldersOf(cwd) {
  const folders = []
  for (let folder = path.resolve(cwd); ; folder = path.dirname(folder)) {
    folders.unshift(folder)
    if (exists(path.join(folder, '.git'))) return folders
    if (folder === HOME || folder === path.dirname(folder)) return [path.resolve(cwd)]
  }
}

const short = (file, text) => text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}\n… read the rest in ${tilde(file)}` : text
const importsOnly = text => text.split('\n').every(line => !line.trim() || /^@\S+$/.test(line.trim()))

async function ruleParts(folder, agent, own) {
  const texts = new Map(await Promise.all(RULE_FILES.map(async name => [name, await read(path.join(folder, name))])))
  const seen = own.files.map(name => texts.get(name)).join('\n')
  const claudeFallsBack = agent === 'claude' && !texts.get('CLAUDE.md')
  return RULE_FILES
    .filter(name => !own.files.includes(name) && !importsOnly(texts.get(name)))
    .filter(name => !seen.includes(`@${name}`) && !seen.includes(`@./${name}`) && !(claudeFallsBack && name === 'AGENTS.md'))
    .map(name => {
      const file = path.join(folder, name)
      return `Project rules from ${tilde(file)}:\n${short(file, texts.get(name))}`
    })
}

async function memoryPart(folders) {
  for (const folder of [...folders].reverse()) {
    const dir = path.join(MEMORY_ROOT, folder.replace(/[^A-Za-z0-9]/g, '-'), 'memory')
    const names = (await fsp.readdir(dir).catch(() => [])).filter(name => name.endsWith('.md') && name !== 'MEMORY.md').sort()
    if (!names.length) continue
    const texts = await Promise.all(names.map(name => read(path.join(dir, name))))
    return [`Project memory, what the user decided before, from ${tilde(dir)}. Read only, keep new project facts in the plan of the project:\n${short(dir, texts.join('\n\n'))}`]
  }
  return []
}

async function skillPart(folders, own) {
  const places = folders.flatMap(folder => SKILL_FOLDERS.map(name => ({ name, dir: path.join(folder, name) })))
  const lists = await Promise.all(places.map(async ({ name, dir }) => (await readSkills(dir)).map(skill => ({ ...skill, known: name === own.skills }))))
  const known = new Set(lists.flat().filter(skill => skill.known).map(({ name }) => name))
  const missing = new Map(lists.flat().filter(({ name }) => !known.has(name)).map(skill => [skill.name, skill]))
  if (!missing.size) return []
  return [`Project skills. Read the file of a skill before work it fits:\n${[...missing.values()].map(({ name, description, path: file }) => `- ${name}: ${description} (${file})`).join('\n')}`]
}

export async function projectRules({ cwd, agent }) {
  const own = READS_ITSELF[agent]
  if (!own || !cwd) return ''
  const folders = foldersOf(cwd)
  const parts = await Promise.all([
    ...folders.map(folder => ruleParts(folder, agent, own)),
    own.memory ? [] : memoryPart(folders),
    skillPart(folders, own)
  ])
  return parts.flat().join('\n\n')
}
