import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const { createPersonal } = await import('../apps/personal/server/personal.js')
const { cvOf } = await import('../apps/personal/server/cv.js')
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
    ['__proto__', { name: 'x' }, /"kind" is one of/], ['posts', { text: 'x', status: 'gone' }, /Status is one of idea/], ['posts', { text: 'x', date: '2026-02-31' }, /Date looks like/],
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
  await Promise.all(Array.from({ length: 40 }, (_, i) => me.save({ kind: 'posts', item: { text: `Post ${i}` } })))
  assert.equal((await me.look()).posts.length, 40)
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
  await has('.me-skill', 'Soldering')

  const { id } = await tool('save', { kind: 'cvs', item: { name: 'Main' } })
  await tool('save', { kind: 'work', item: { role: 'Maker', place: 'Lab', from: '2024-03' } })
  await click('.me-tabs a', 'CVs')
  await has('.me-card', 'Main')
  await click('[data-act=mePdf]')
  const { cvs: [cv] } = await until(async () => {
    const found = await tool('look', { kind: 'cvs' })
    return found.cvs[0].pdf && found
  }, 'the PDF', 40)
  const text = await pdfText(cv.pdf.replace('~', process.env.HOME))
  for (const part of ['Test <b>Person', 'Maker', 'Mar 2024 to now', 'Soldering']) assert.ok(text.includes(part), part)
  assert.equal(cv.id, id)

  await tool('save', { kind: 'posts', item: { text: 'First post', status: 'planned', date: '2020-01-01' } })
  await click('.me-tabs a', 'Posts')
  await has('.me-column[data-status=planned] .chip.warn', 'Due')
  await click('.me-column[data-status=planned] [data-act=meNext]')
  await has('.me-column[data-status=posted] .me-card', 'First post')
  await click('.me-card [data-act=meRemove]')
  await click('.modal #ok')
  await until(() => page.run('return !document.querySelector(".me-card")'), 'the empty board')
  assert.equal((await tool('look', { kind: 'posts' })).posts.length, 0)
})
