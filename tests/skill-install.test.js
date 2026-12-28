import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { readSource, findRepoSkills, installFromRepo, installFiles } from '../apps/ai-agents/server/skillinstall.js'

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const skillText = (name, description = `Use ${name}`) => `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n`

function makeRepo() {
  const dir = inHome('repo-src')
  write(path.join(dir, 'skills/pdf-tools/SKILL.md'), skillText('pdf-tools', 'Read and write PDF files'))
  write(path.join(dir, 'skills/pdf-tools/scripts/run.py'), 'print(1)\n')
  write(path.join(dir, '.claude/skills/review/SKILL.md'), skillText('review'))
  write(path.join(dir, 'README.md'), '# skills\n')
  fs.symlinkSync('/etc/hosts', path.join(dir, 'skills/pdf-tools/hosts'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'skills')
  return `file://${dir}`
}

test('reads git sources', () => {
  assert.deepEqual(readSource('anthropics/skills'), { url: 'https://github.com/anthropics/skills.git', branch: null, sub: '' })
  assert.deepEqual(readSource('https://github.com/anthropics/skills/tree/main/skills/pdf'), { url: 'https://github.com/anthropics/skills.git', branch: 'main', sub: 'skills/pdf' })
  assert.deepEqual(readSource('git@github.com:me/kit.git'), { url: 'git@github.com:me/kit.git', branch: null, sub: '' })
  for (const bad of ['', '-upload-pack=touch /tmp/x', 'https://x.com/a b', 'ftp://x/y', 'https://github.com/a/b/tree/main/../../etc']) assert.throws(() => readSource(bad), /git|path/i, bad)
})

test('installs picked skills from a repo into picked agents', async () => {
  const url = makeRepo()
  const found = await findRepoSkills({ url })
  assert.deepEqual(found.skills.map(s => s.name).sort(), ['pdf-tools', 'review'])
  assert.equal(found.skills.find(s => s.name === 'pdf-tools').description, 'Read and write PDF files')

  const pdf = found.skills.find(s => s.name === 'pdf-tools').rel
  const results = await installFromRepo({ repo: found.id, skills: [pdf], targets: ['claude', 'codex'] })
  assert.deepEqual(results.map(r => [r.agent, r.skill, r.ok]), [['claude', 'pdf-tools', true], ['codex', 'pdf-tools', true]])
  for (const root of ['.claude/skills', '.codex/skills']) {
    assert.match(fs.readFileSync(inHome(`${root}/pdf-tools/SKILL.md`), 'utf8'), /Read and write PDF/)
    assert.ok(fs.existsSync(inHome(`${root}/pdf-tools/scripts/run.py`)))
    assert.ok(!fs.existsSync(inHome(`${root}/pdf-tools/hosts`)), 'links are not copied')
  }
  assert.ok(!fs.existsSync(inHome('.gemini/skills/pdf-tools')))
  assert.ok(!fs.existsSync(inHome('.claude/skills/review')))
  await assert.rejects(installFromRepo({ repo: found.id, skills: [pdf], targets: ['claude'] }), /Find the repo again/)

  const again = await findRepoSkills({ url })
  const twice = await installFromRepo({ repo: again.id, skills: [pdf], targets: ['claude'] })
  assert.deepEqual(twice, [{ agent: 'claude', skill: 'pdf-tools', ok: false, error: 'Already exists' }])
})

test('refuses bad repo input', async () => {
  const found = await findRepoSkills({ url: makeRepoOnce() })
  await assert.rejects(installFromRepo({ repo: '../x', skills: ['.'], targets: ['claude'] }), /Find the repo again/)
  await assert.rejects(installFromRepo({ repo: found.id, skills: ['../../etc'], targets: ['claude'] }), /not in this repo/)
  await assert.rejects(installFromRepo({ repo: found.id, skills: [found.skills[0].rel], targets: [] }), /Pick at least one agent/)
  await assert.rejects(installFromRepo({ repo: found.id, skills: [found.skills[0].rel], targets: ['nobody'] }), /No skills folder for nobody/)
})

let made = null
const makeRepoOnce = () => made ??= fs.existsSync(inHome('repo-src')) ? `file://${inHome('repo-src')}` : makeRepo()

test('installs skills from md files', async () => {
  const results = await installFiles({
    targets: ['claude', 'gemini'],
    files: [
      { name: 'commit-helper.md', text: skillText('commit-helper', 'Write commit messages') },
      { name: 'Tidy Notes.md', text: '# Tidy notes\n\nClean up meeting notes into short lists.\n' }
    ]
  })
  assert.equal(results.filter(r => r.ok).length, 4)
  const plain = fs.readFileSync(inHome('.gemini/skills/tidy-notes/SKILL.md'), 'utf8')
  assert.match(plain, /^---\nname: tidy-notes\ndescription: Clean up meeting notes into short lists\.\n---\n\n# Tidy notes/)
  assert.match(fs.readFileSync(inHome('.claude/skills/commit-helper/SKILL.md'), 'utf8'), /Write commit messages/)

  await assert.rejects(installFiles({ targets: ['claude'], files: [{ name: 'a.txt', text: 'x' }] }), /Only \.md files/)
  await assert.rejects(installFiles({ targets: ['claude'], files: [{ name: 'SKILL.md', text: '# x' }] }), /needs a name/)
  await assert.rejects(installFiles({ targets: ['claude'], files: [{ name: 'big.md', text: 'x'.repeat(600000) }] }), /too big/)
  await assert.rejects(installFiles({ targets: ['claude'], files: [] }), /Add at least one/)
})

test('the Skills page adds from git and from md files', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const url = makeRepoOnce()
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  for (const bin of ['claude', 'codex']) fs.writeFileSync(inHome(`.local/bin/${bin}`), '#!/bin/sh\n', { mode: 0o755 })
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/#/skills`)
  await until(() => page.run('return Boolean(document.querySelector("[data-act=skillAdd]"))'), 'the page')
  await page.run('document.querySelector("[data-act=skillAdd]").click()')
  await until(() => page.run('const chips = [...document.querySelectorAll(".modal #targets .chip")]; return ["claude", "codex"].every(id => chips.some(({ dataset }) => dataset.id === id)) && chips.every(({ classList }) => classList.contains("on"))'), 'all agents picked')
  await page.run(`const input = document.querySelector(".modal #url"); input.value = ${JSON.stringify(url)}; document.querySelector(".modal #find").click()`)
  await until(() => page.run('return document.querySelectorAll(".modal #picks .chip").length === 2'), 'the repo skills')
  await page.run('document.querySelector(".modal #targets .chip[data-id=codex]").click(); [...document.querySelectorAll(".modal #picks .chip.on")].filter(c => !c.dataset.rel.includes("review")).forEach(c => c.click()); document.querySelector(".modal #ok").click()')
  await until(() => fs.existsSync(inHome('.claude/skills/review/SKILL.md')), 'the git skill')
  assert.ok(!fs.existsSync(inHome('.codex/skills/review')))

  await until(() => page.run('return Boolean(document.querySelector("[data-act=skillAdd]")) && !document.querySelector(".modal")'), 'the modal closed')
  await page.run('document.querySelector("[data-act=skillAdd]").click()')
  await until(() => page.run('return Boolean(document.querySelector(".modal [data-tab=files]"))'), 'the modal')
  await page.run(`document.querySelector(".modal [data-tab=files]").click()
    const data = new DataTransfer()
    data.items.add(new File(["# From page\\n\\nMade on the page.\\n"], "from-page.md", { type: "text/markdown" }))
    const input = document.querySelector(".modal #md")
    input.files = data.files
    input.dispatchEvent(new Event("change"))`)
  await until(() => page.run('return !document.querySelector(".modal #ok").disabled'), 'the file')
  await page.run('document.querySelector(".modal #ok").click()')
  await until(() => fs.existsSync(inHome('.codex/skills/from-page/SKILL.md')), 'the md skill')
  assert.match(fs.readFileSync(inHome('.claude/skills/from-page/SKILL.md'), 'utf8'), /description: Made on the page\./)
})
