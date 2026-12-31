import { inHome } from './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { zip } from '../apps/documents/server/zip.js'
import { makeSheet } from '../apps/documents/server/office.js'
import { fileKind } from '../apps/files/shared/kinds.js'
import { readCells } from '../apps/documents/server/show.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF'

const write = (name, content) => {
  const file = inHome(name)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  return file
}

test('kinds and tables', () => {
  assert.deepEqual(['a.PNG', 'b.md', 'c.pdf', 'd.docx', 'e.csv', 'f.ahpcb', 'g.js', 'Makefile'].map(fileKind), ['image', 'note', 'pdf', 'document', 'table', 'design', 'other', 'other'])
  assert.deepEqual(readCells('a,"b, ""c"""\r\n1,"two\nlines"\n\n', ','), [['a', 'b, "c"'], ['1', 'two\nlines']])
})

test('any supported file opens in an AION app', { skip: NO_BROWSER, timeout: 120000 }, async t => {
  write('Downloads/my notes/read me.md', '# Hello\n')
  write('Downloads/pic.png', PNG)
  write('Downloads/paper.pdf', PDF)
  write('Downloads/table.csv', 'Part,Qty\nNE555,10\n')
  write('Downloads/book.xlsx', makeSheet([['Part', 'Qty'], ['LM358', 7]], 'Stock'))
  write('Downloads/letter.docx', zip([['word/document.xml', '<w:document><w:p><w:r><w:t>Dear &lt;b&gt;reader</w:t></w:r></w:p></w:document>']]))
  write('Downloads/blob.dat', Buffer.from([1, 0, 2, 0]))
  write('Downloads/broken.docx', 'no zip')
  write('Downloads/.hidden/a.txt', 'secret')
  write('Downloads/credentials.txt', 'secret')
  write('Library/a.txt', 'secret')
  write('Library/deep.txt', 'secret')
  fs.symlinkSync(inHome('Library/a.txt'), inHome('Downloads/link.txt'))
  write('.aion/attachments/1234abcd-shot.png', PNG)
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const get = (part, file, options) => fetch(`${aion.url}/api/open${part}?path=${encodeURIComponent(file)}`, options)
  const put = (file, content, headers = { 'x-aion': '1' }) => fetch(`${aion.url}/api/open/text`, { method: 'PUT', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ path: file, content }) })

  await t.test('closed places stay closed', async () => {
    for (const file of ['~/Library/a.txt', '~/Downloads/link.txt', '~/Downloads/.hidden/a.txt', '~/Downloads/credentials.txt', '~/Downloads/../Library/deep.txt', '/etc/hosts']) {
      for (const part of ['', '/text', '/raw']) assert.equal((await get(part, file)).status, 403, `${part} ${file}`)
      assert.equal((await put(file, 'x')).status, 403, file)
    }
    assert.equal((await get('/text', 'relative.txt')).status, 400)
    assert.equal((await put('~/Downloads/new.txt', 'x')).status, 404)
    assert.equal((await put('~/Downloads/my notes/read me.md', 'x', {})).status, 403)
    const launch = await fetch(`${aion.url}/api/open/show`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: '~/Downloads/blob.dat', how: 'open' }) })
    assert.equal(launch.status, 400)
  })
  await t.test('raw files stream in parts', async () => {
    const part = await get('/raw', '~/Downloads/paper.pdf', { headers: { range: 'bytes=0-3' } })
    assert.deepEqual([part.status, part.headers.get('content-type'), await part.text()], [206, 'application/pdf', '%PDF'])
  })

  await page.go(`${aion.url}/#/home`)
  const isTrue = (code, what) => until(() => page.run(`return Boolean(${code})`), what)
  const open = (file, options = { newWindow: true }) => page.run(`const { openFile } = await import('/apps/shell/ui/shared.js'); await openFile(${JSON.stringify(file)}, ${JSON.stringify(options)})`)
  const view = file => `document.querySelector('.file-view[data-file-path="${file}"]')`

  await t.test('picture, PDF, table, sheet and Word', async () => {
    await open('~/Downloads/pic.png')
    await isTrue(`${view('~/Downloads/pic.png')}?.querySelector('.md-pvimg')?.naturalWidth === 1`, 'the picture')
    await open('~/Downloads/paper.pdf')
    await isTrue(`${view('~/Downloads/paper.pdf')}?.querySelector('iframe')`, 'the PDF')
    await open('~/Downloads/table.csv')
    await isTrue(`${view('~/Downloads/table.csv')}?.querySelector('.fv-table')?.textContent.includes('NE555')`, 'the table')
    await open('~/Downloads/book.xlsx')
    await isTrue(`${view('~/Downloads/book.xlsx')}?.querySelector('.fv-table .num')?.textContent === '7'`, 'the sheet')
    await open('~/Downloads/letter.docx')
    await isTrue(`${view('~/Downloads/letter.docx')}?.querySelector('.fv-page')?.textContent.includes('Dear <b>reader')`, 'the letter')
  })
  await t.test('files without a preview say so', async () => {
    await open('~/Downloads/blob.dat')
    await isTrue(`${view('~/Downloads/blob.dat')}?.textContent.includes('No preview')`, 'the note')
    await open('~/Downloads/broken.docx')
    await isTrue(`${view('~/Downloads/broken.docx')}?.textContent.includes('damaged')`, 'the reason')
  })
  await t.test('Markdown opens in Notepad and saves', async () => {
    await open('~/Downloads/my notes/read me.md')
    const pad = '.note-drawer[data-note-path="~/Downloads/my notes/read me.md"]'
    await isTrue(`document.querySelector('${pad} textarea')?.value.includes('Hello')`, 'the note')
    await page.run(`const box = document.querySelector('${pad}'); const field = box.querySelector('textarea'); field.value = '# Changed'; field.dispatchEvent(new Event('input', { bubbles: true })); box.querySelector('[data-do=save]').click()`)
    await until(() => fs.readFileSync(inHome('Downloads/my notes/read me.md'), 'utf8') === '# Changed', 'the saved note')
  })
  await t.test('one window for one file', async () => {
    await open('~/Downloads/pic.png')
    assert.equal(await page.run('return document.querySelectorAll(\'.file-view[data-file-path="~/Downloads/pic.png"]\').length'), 1)
  })
  await t.test('paths and attachments in a chat', async () => {
    const refs = text => page.run(`const { md, linkPaths } = await import('/apps/shell/ui/md.js'); const box = document.createElement('div'); return [md, linkPaths].map(draw => { box.innerHTML = draw(${JSON.stringify(text)}); return [...box.querySelectorAll('.md-file-ref')].map(ref => ref.dataset.fileRef) })`)
    assert.deepEqual(await refs('Saved to ~/Downloads/pic.png.'), [['~/Downloads/pic.png'], ['~/Downloads/pic.png']])
    assert.deepEqual((await refs('See `~/Downloads/my notes/read me.md`'))[0], ['~/Downloads/my notes/read me.md'])
    assert.deepEqual((await refs('[a](<~/Downloads/my notes/a & b.pdf>) [b](~/Downloads/my%20notes/b.pdf)'))[0], ['~/Downloads/my notes/a & b.pdf', '~/Downloads/my notes/b.pdf'])
    assert.deepEqual(await refs('https://a.com/b.png `cat /a/b.txt /c/d.txt` and/or 1/2'), [[], ['/a/b.txt', '/c/d.txt']])
    const shot = inHome('.aion/attachments/1234abcd-shot.png')
    await page.run(`const { filesHtml } = await import('/apps/ai-agents/ui/attach.js'); document.querySelector('#main').insertAdjacentHTML('beforeend', '<div id="chat">' + filesHtml([{ path: ${JSON.stringify(shot)}, name: 'shot.png', image: true }]) + '<code class="md-file-ref" data-file-ref="~/Downloads/table.csv">x</code></div>'); document.querySelectorAll('.file-view [data-act=close]').forEach(button => button.click()); document.querySelector('#chat .att-img').click(); document.querySelector('#chat .md-file-ref').click()`)
    await isTrue(view('~/.aion/attachments/1234abcd-shot.png'), 'the attachment')
    await isTrue(view('~/Downloads/table.csv'), 'the file of the answer')
  })
  await t.test('a table starts at the left edge', async () => {
    await isTrue(`${view('~/Downloads/table.csv')}?.querySelector('.fv-table')`, 'the table')
    const [sheet, table] = await page.run(`const box = ${view('~/Downloads/table.csv')}; return ['.fv-sheet', '.fv-table'].map(name => Math.round(box.querySelector(name).getBoundingClientRect().left))`)
    assert.ok(table - sheet <= 1 && sheet - await page.run(`return Math.round(${view('~/Downloads/table.csv')}.getBoundingClientRect().left)`) <= 2, `${sheet} ${table}`)
  })
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
})
