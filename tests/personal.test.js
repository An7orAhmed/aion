import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const { createPersonal } = await import('../apps/personal/server/personal.js')
const { cvOf } = await import('../apps/personal/server/cv.js')
const { CV_TEMPLATE_IDS, renderCvDocument, renderCvMarkup, safePhotoSrc } = await import('../apps/papers/shared/cv-templates.js')
const { timeOf } = await import('../apps/personal/shared/time.js')
const { pdfText } = await import('../apps/documents/server/index.js').then(({ tools }) => ({ pdfText: async file => (await tools.read({ file, from: 0, size: 9000, language: 'en-US' })).text }))

let count = 0
const fresh = (more = {}) => {
  const file = inHome(`personal-${++count}/data.json`)
  return { file, ...createPersonal({ file, folder: () => inHome(`out-${count}`), call: async () => ({}), ...more }) }
}

test('entries are added, changed by field and removed', async () => {
  const me = fresh()
  const first = await me.save({ kind: 'skills', item: { name: ' C++ ', group: 'Firmware', level: '9' } })
  assert.deepEqual([first.name, first.level], ['C++', 5])
  await me.save({ kind: 'skills', item: { id: first.id, level: 2 } })
  const { skills: [saved] } = await me.look({ kind: 'skills' })
  assert.deepEqual([saved.name, saved.group, saved.level], ['C++', 'Firmware', 2])
  const cv = await me.save({ kind: 'cvs', item: { name: 'Main', skills: [first.id] } })
  await me.remove({ kind: 'skills', id: first.id })
  const all = await me.look()
  assert.deepEqual([all.skills, all.cvs.find(({ id }) => id === cv.id).skills], [[], []])
  await assert.rejects(me.remove({ kind: 'skills', id: first.id }), { status: 404 })
})

test('bad input is refused with the reason and nothing is lost', async () => {
  const me = fresh()
  const wrong = [
    ['skills', {}, /Skill is missing/], ['skills', { name: 'x', color: 'red' }, /"color" is not in skills\. Fields: name/], ['nope', { name: 'x' }, /"kind" is one of/],
    ['__proto__', { name: 'x' }, /"kind" is one of/], ['posts', { text: 'x' }, /"kind" is one of/], ['letters', { company: 'x', status: 'gone' }, /Status is one of draft/], ['letters', { company: 'x', date: '2026-02-31' }, /Date looks like/],
    ['sites', { name: 'x', url: 'javascript:alert(1)' }, /Address is a web address/], ['work', { role: 'x', from: '2024-13' }, /From looks like/], ['work', { role: 'x', from: '2024-05', to: '2024-01' }, /To is before From/], ['work', null, /"item" is an object/]
  ]
  for (const [kind, item, reason] of wrong) await assert.rejects(me.save({ kind, item }), error => error.status === 400 && reason.test(error.message), `${kind} ${JSON.stringify(item)}`)
  assert.equal((await me.save({ kind: 'sites', item: { name: 'Me', url: 'example.com:8080/a' } })).url, 'https://example.com:8080/a')
  assert.equal((await me.save({ kind: 'work', item: { role: 'x', from: '2024-05', to: '2024' } })).to, '2024')
  fs.writeFileSync(me.file, '{broken')
  await assert.rejects(me.save({ kind: 'skills', item: { name: 'x' } }))
  assert.equal(fs.readFileSync(me.file, 'utf8'), '{broken')
})

test('many saves at once all arrive', async () => {
  const me = fresh()
  await Promise.all(Array.from({ length: 40 }, (_, i) => me.save({ kind: 'skills', item: { name: `Skill ${i}` } })))
  assert.equal((await me.look()).skills.length, 40)
})

test('a CV takes the profile, the picked entries and the newest first', () => {
  const work = [{ id: 'a', group: 'job', role: 'Old', place: 'A', from: '2020', to: '2022', points: [] }, { id: 'b', group: 'job', role: 'Now', place: 'B', from: '2022-03', to: '', points: ['Built it'] }, { id: 'c', group: 'education', role: 'BSc', place: 'C', from: '2015', to: '2019', points: [] }]
  const skills = [{ id: 's1', name: 'C', level: 2 }, { id: 's2', name: 'Rust', level: 5 }]
  const projects = [{ id: 'p', name: 'Idea', status: 'idea', about: '', stack: [] }, { id: 'q', name: 'AION', status: 'live', about: 'One\nplace', stack: ['Node'], link: 'https://www.example.com/' }]
  const data = { profile: { name: 'Test Person', title: 'Engineer', email: 'me@example.com', github: 'https://github.com/x' }, work, skills, projects }
  const all = cvOf(data, { title: 'Lead' })
  assert.deepEqual([all.title, all.contact, all.skills], ['Lead', ['me@example.com', 'github.com/x'], ['Rust', 'C']])
  assert.deepEqual(all.sections.map(({ title, items }) => [title, ...items.map(({ what }) => what)]), [['Experience', 'Now', 'Old'], ['Projects', 'AION'], ['Education', 'BSc']])
  assert.deepEqual(all.sections[1].items[0], { what: 'AION', where: 'example.com', points: ['One place', 'Node'] })
  assert.deepEqual(cvOf(data, { skills: ['s1'], work: ['c'] }).skills, ['C'])
  assert.deepEqual([timeOf(work[1]), timeOf({ from: '2024', to: '', group: 'certificate' })], ['Mar 2022 to now', '2024'])
})

test('CV templates validate choices, escape HTML and block unsafe photo URLs', async () => {
  const me = fresh()
  await assert.rejects(me.save({ kind: 'cvs', item: { name: 'Bad', template: 'fancy' } }), { status: 400 })
  await assert.rejects(me.save({ kind: 'cvs', item: { name: 'Bad', accent: 'neon' } }), { status: 400 })
  await assert.rejects(me.save({ kind: 'cvs', item: { name: 'Bad', photo: 'always' } }), { status: 400 })
  const saved = await me.save({ kind: 'cvs', item: { name: 'Eng', template: 'executive', accent: 'emerald', photo: 'show' } })
  assert.deepEqual([saved.template, saved.accent, saved.photo], ['executive', 'emerald', 'show'])

  for (const bad of ['javascript:alert(1)', 'https://evil.test/a.jpg', 'data:image/svg+xml;base64,PHN2Zz4=', '/api/personal/picture?kind=sites&id=1']) {
    assert.equal(safePhotoSrc(bad), '', bad)
  }
  assert.equal(safePhotoSrc('/api/personal/picture?kind=profile&at=123'), '/api/personal/picture?kind=profile&at=123')
  const okData = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/'
  assert.equal(safePhotoSrc(okData), okData)

  for (const tpl of CV_TEMPLATE_IDS) {
    const html = renderCvMarkup({
      name: 'Antor <script>alert(1)</script>',
      title: 'Engineer "quote"',
      about: '<b>Raw</b>',
      contact: ['me@example.com'],
      sections: [{ title: 'Experience', items: [{ what: 'Dev', where: 'Lab', when: '2024', points: ['<img src=x onerror=1>'] }] }],
      skills: ['C++'],
      skillGroups: [{ group: 'Embedded', items: [{ name: 'C++', level: 5 }] }],
      template: tpl,
      accent: 'emerald',
      photoMode: 'show',
      photo: 'javascript:alert(1)'
    })
    assert.ok(html.includes(`data-tpl="${tpl}"`), tpl)
    assert.ok(!html.includes('<script>') && !html.includes('<img src=x') && !html.includes('javascript:alert') && html.includes('&lt;script&gt;') && html.includes('&lt;img src=x onerror=1&gt;'), tpl)
  }
  const doc = renderCvDocument({ name: 'Test', template: 'tech', accent: 'violet', photoMode: 'show', photo: okData })
  assert.ok(doc.includes('data-tpl="tech"') && doc.includes(okData))
})

test('analyze extracts real skills from projects and runs, dedupes, respects deleted skills and ignores symlinks', async () => {
  const appDir = inHome('proj-web')
  const fwDir = inHome('proj-fw')
  const secretFile = inHome('secret-outside.json')
  fs.mkdirSync(appDir, { recursive: true })
  fs.mkdirSync(fwDir, { recursive: true })
  fs.writeFileSync(secretFile, JSON.stringify({ dependencies: { three: '1.0.0' } }))
  fs.writeFileSync(`${appDir}/package.json`, JSON.stringify({ dependencies: { typescript: '5.0.0', express: '5.0.0' } }))
  fs.writeFileSync(`${fwDir}/platformio.ini`, '[env:esp32]\nplatform = espressif32\nboard = esp32dev\n')
  fs.writeFileSync(`${fwDir}/board.ahpcb`, '{}')
  fs.symlinkSync(secretFile, `${fwDir}/package.json`)

  const projects = [
    { path: '~/proj-web', name: 'proj-web', types: ['next', 'node'] },
    { path: '~/proj-fw', name: 'proj-fw', types: ['platformio'] }
  ]
  const runs = [
    { id: 'r1', project: '~/proj-fw', status: 'done' },
    { id: 'r2', project: '~/proj-fw', status: 'done' },
    { id: 'r3', project: '~/proj-fw', status: 'done' },
    { id: 'r4', project: '~/proj-web', status: 'running' }
  ]
  const me = fresh({ homeProjects: async () => projects, homeRuns: async () => runs })
  await me.save({ kind: 'skills', item: { name: 'Node.js & Express', group: 'Web & Backend', level: 4 } })

  const preview = await me.analyze({ apply: false })
  assert.equal(preview.projects, 2)
  assert.equal(preview.runs, 3)
  assert.ok(preview.skills.includes('TypeScript') && preview.skills.includes('PlatformIO') && preview.skills.includes('PCB Design'))
  assert.ok(!preview.skills.includes('Node.js') && !preview.skills.includes('Express') && !preview.skills.includes('Three.js'))
  assert.equal((await me.look({ kind: 'skills' })).skills.length, 1)

  const applied = await me.analyze({ apply: true })
  assert.ok(applied.addedSkills >= 4)
  const after = (await me.look()).skills
  const pio = after.find(({ name }) => name === 'PlatformIO')
  assert.equal(pio.level, 4)
  const ts = after.find(({ name }) => name === 'TypeScript')
  assert.equal(ts.level, 3)

  await me.remove({ kind: 'skills', id: ts.id })
  const again = await me.analyze({ apply: true })
  assert.equal(again.addedSkills, 0)
  assert.ok(!(await me.look()).skills.some(({ name }) => name === 'TypeScript'))
})

test('files keep their name, never replace another and stay in the folder', async () => {
  const me = fresh()
  const { id } = await me.save({ kind: 'cvs', item: { name: 'Main' } })
  const bytes = Buffer.from('hello')
  const one = await me.attach({ kind: 'cvs', id, name: '../../My CV.pdf', bytes })
  const two = await me.attach({ kind: 'cvs', id, name: 'My CV.pdf', bytes })
  assert.match(one.file, /^~\/out-\d+\/My CV\.pdf$/)
  assert.match(two.file, /My CV 2\.pdf$/)
  await assert.rejects(me.attach({ kind: 'cvs', id, name: 'run.sh', bytes }), /Use \.pdf/)
  await assert.rejects(me.attach({ kind: 'cvs', id: 'x', name: 'a.pdf', bytes }), { status: 404 })
})

test('the page works with real clicks', { skip: NO_BROWSER, timeout: 120000 }, async t => {
  const aion = await startAion()
  const page = await startBrowser()
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const tool = async (name, input) => {
    const res = await fetch(`${aion.url}/api/tools/personal.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ input }) })
    const out = await res.json()
    if (!res.ok) throw new Error(out.error)
    return out.result
  }
  const has = (selector, text = '') => until(() => page.run(`return [...document.querySelectorAll(${JSON.stringify(selector)})].some(item => item.textContent.includes(${JSON.stringify(text)}))`), `${selector} ${text}`)
  const click = (selector, text = '') => has(selector, text).then(() => page.run(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(item => item.textContent.includes(${JSON.stringify(text)})).click()`))
  const fill = values => page.run(`for (const [name, value] of Object.entries(${JSON.stringify(values)})) document.querySelector('.modal [name="' + name + '"]').value = value`)
  const save = async () => {
    await click('.modal .btn.primary')
    await until(() => page.run('return !document.querySelector(".modal")'), 'the saved form')
  }

  await page.go(`${aion.url}/#/personal`)
  await has('#nav-personal', 'Personal')
  assert.equal(await page.run('const ids = [...document.querySelectorAll("#side a.nav")].map(item => item.id); return ids.indexOf("nav-personal") - ids.indexOf("nav-business")'), 1)
  await click('[data-act=meEdit]')
  await fill({ name: 'Test <b>Person', title: 'Engineer', email: 'me@example.com' })
  await save()
  await has('.me-head', 'Test <b>Person')

  await click('.me-tabs a', 'Skills')
  await click('[data-act=meAdd]')
  await click('.modal .btn.primary')
  await has('.modal .me-problem', 'Skill is missing')
  await fill({ name: 'Soldering', group: 'Hardware' })
  await save()
  await has('.me-skill-card', 'Hardware')
  await has('.me-skill', 'Soldering')
  await click('[data-act=meSkillFilter][data-level="3"]')
  await has('.me-skill', 'Soldering')
  await click('[data-act=meSkillFilter][data-level="all"]')

  const { id } = await tool('save', { kind: 'cvs', item: { name: 'Main' } })
  await tool('save', { kind: 'work', item: { role: 'Maker', place: 'Lab', from: '2024-03' } })
  await click('.me-tabs a', 'CVs')
  await has('.me-card', 'Main')
  await has('.me-greet')
  await has('.me-cv-stage .rc-sheet')
  await click('[data-act=mePreview]')
  await has('.me-pv-modal .rc-sheet', 'Test <b>Person')
  await click('.me-pv-modal [data-tpl=executive]')
  await click('.me-pv-modal [data-acc=emerald]')
  await until(() => page.run('return document.querySelector(".me-pv-modal .rc-sheet")?.dataset.tpl === "executive"'), 'executive template preview')
  await until(async () => {
    const { cvs: [found] } = await tool('look', { kind: 'cvs' })
    return found.template === 'executive' && found.accent === 'emerald'
  }, 'saved template and accent')
  await click('.me-pv-modal [data-act=close]')
  await until(() => page.run('return !document.querySelector(".me-pv-modal")'), 'closed preview')
  await click('[data-act=mePdf]')
  const { cvs: [cv] } = await until(async () => {
    const found = await tool('look', { kind: 'cvs' })
    return found.cvs[0].pdf && found
  }, 'the PDF', 40)
  const text = await pdfText(cv.pdf.replace('~', process.env.HOME))
  for (const part of ['Test <b>Person', 'Maker', 'Mar 2024 to now', 'Soldering']) assert.ok(text.includes(part), part)
  assert.equal(cv.id, id)

  assert.equal(await page.run('return [...document.querySelectorAll(".me-tabs a")].some(item => item.textContent.includes("Posts"))'), false)
  await assert.rejects(tool('save', { kind: 'posts', item: { text: 'First post' } }))
  await page.run('location.hash = "#/personal/posts"')
  await has('.me-tabs a.on', 'CVs')

  await tool('save', { kind: 'letters', item: { company: 'Acme', role: 'Engineer', status: 'draft', text: 'Hello' } })
  await click('.me-tabs a', 'Cover letters')
  await has('.me-card', 'Acme, Engineer')
  await click('.me-card [data-act=meRemove]')
  await click('.modal #ok')
  await until(() => page.run('return !document.querySelector(".me-card")'), 'the empty list')
  assert.equal((await tool('look', { kind: 'letters' })).letters.length, 0)
})
