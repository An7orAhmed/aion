import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { agentList } from './manager.js'
import { AGENTS } from './registry.js'
import { clearSkillsCache, listSkills, readSkills } from './skills.js'
import { copyFilter } from './skillinstall.js'
import { expand } from '../../../core/files.js'

const SHARED_DIR = '~/.agents/skills'
const FOLDER_RX = /^[\w][\w.-]{0,63}$/
const LINK_TYPE = process.platform === 'win32' ? 'junction' : 'dir'

const isInside = (dir, roots) => roots.some(root => dir.startsWith(root + path.sep))
const namesOf = skills => new Set(skills.flatMap(({ name, dir }) => [name, path.basename(dir)]))

async function planShare() {
  clearSkillsCache()
  const installed = new Set((await agentList()).filter(agent => agent.installed).map(({ id }) => id))
  const targets = AGENTS.filter(({ id, skills }) => skills && installed.has(id))
  const [shared, all] = await Promise.all([readSkills(SHARED_DIR, { source: 'shared' }), listSkills()])
  const own = all.filter(({ agent, source }) => source !== 'plugin' && installed.has(agent))
  const folders = [...shared, ...own].map(({ dir }) => expand(dir))
  const roots = [SHARED_DIR, ...targets.map(({ skills }) => skills)].map(expand)
  const unique = new Map()
  for (const { name, dir } of [...shared, ...own]) {
    const src = expand(dir)
    const folder = path.basename(src)
    if (roots.includes(src) || isInside(src, folders) || !FOLDER_RX.test(folder) || unique.has(name)) continue
    unique.set(name, { name, src, folder })
  }
  const home = expand(SHARED_DIR)
  const skills = [...unique.values()]
  const missing = targets.map(({ id, skills: root }) => {
    const has = namesOf(all.filter(({ agent }) => agent === id))
    return { id, root: expand(root), skills: skills.filter(({ name, folder }) => !has.has(name) && !has.has(folder)) }
  })
  return { home, skills, missing }
}

async function keepShared({ src, folder }, home) {
  const kept = path.join(home, folder)
  if (src === kept || fs.existsSync(kept)) return kept
  const part = path.join(home, `.${folder}-${process.pid}.part`)
  await fsp.mkdir(home, { recursive: true })
  try {
    await fsp.cp(await fsp.realpath(src), part, { recursive: true, filter: copyFilter })
    await fsp.rename(part, kept)
  } finally {
    await fsp.rm(part, { recursive: true, force: true })
  }
  return kept
}

async function link(kept, place) {
  const old = await fsp.lstat(place).catch(() => null)
  if (old && (!old.isSymbolicLink() || fs.existsSync(place))) throw new Error('Already exists')
  if (old) await fsp.unlink(place)
  await fsp.mkdir(path.dirname(place), { recursive: true })
  await fsp.symlink(kept, place, LINK_TYPE)
}

const countOf = ({ skills, missing }) => ({ skills: skills.length, agents: missing.map(({ id, skills: list }) => ({ id, missing: list.length })) })

export const shareState = async () => countOf(await planShare())

export async function shareSkills() {
  const { home, missing } = await planShare()
  const results = []
  for (const { id, root, skills } of missing) {
    for (const skill of skills) {
      const problem = await keepShared(skill, home).then(kept => link(kept, path.join(root, skill.folder))).then(() => null, error => error.message)
      results.push({ agent: id, skill: skill.name, ok: !problem, ...(problem ? { error: problem } : {}) })
    }
  }
  clearSkillsCache()
  return results
}
