import { inHome } from './home.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import test from 'node:test'
const { tools } = await import('../apps/documents/server/index.js')
const { zip } = await import('../apps/documents/server/zip.js')
const { markdownHtml } = await import('../apps/documents/server/page.js')
const usual = { from: 0, size: 8000, language: 'eng' }

test('markdown', () => {
  const html = markdownHtml('# Hi\n\n- a\n  - b\n- [x] c\n\n| A | B |\n|---|---|\n| 1 | **2** |\n\n```\n<x>\n```\n\n[bad](javascript:alert(1)) <script>')
  for (const part of ['<h1>Hi</h1>', '<li>a<ul><li>b</li></ul></li>', '☑ c', '<td><b>2</b></td>', '<pre>&lt;x&gt;</pre>', '&lt;script&gt;']) assert.ok(html.includes(part), part)
  assert.ok(!html.includes('javascript:'))
})
test('word and slides', async () => {
  const word = inHome('a.docx')
  fs.writeFileSync(word, zip([['word/document.xml', '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title</w:t></w:r></w:p><w:p><w:r><w:t>A &amp; </w:t></w:r><w:r><w:t xml:space="preserve">B</w:t></w:r></w:p>']]))
  assert.equal((await tools.read({ file: word, ...usual })).text, '# Title\nA & B')
  const slides = inHome('a.pptx')
  fs.writeFileSync(slides, zip([10, 2].map(n => [`ppt/slides/slide${n}.xml`, `<a:p><a:r><a:t>Page ${n}</a:t></a:r></a:p>`])))
  const { text, pages } = await tools.read({ file: slides, ...usual })
  assert.equal(pages, 2)
  assert.ok(text.indexOf('Page 2') < text.indexOf('Page 10'))
})
test('excel opens in other tools', async () => {
  const out = inHome('a.xlsx')
  await tools.sheet({ rows: [{ part: 'R1', qty: 2 }, { part: 'C1', note: 'x' }], out, name: 'A/B' })
  execFileSync('unzip', ['-t', out])
  assert.match((await tools.read({ file: out, ...usual })).text, /part\tqty\tnote\nR1\t2/)
})
test('pdf round trip with paging', { timeout: 60000 }, async () => {
  const out = inHome('a.pdf')
  await tools.write({ markdown: `# Motor report\n\nMaximum voltage is 48 V\n\n${'More words here. '.repeat(20)}`, out, title: 'Report' })
  const first = await tools.read({ file: out, ...usual, size: 20 })
  assert.match(first.next, /from=20/)
  assert.match((await tools.find({ file: out, words: 'maximum voltage', language: 'eng' }))[0].text, /48 V/)
  execFileSync('pdftoppm', ['-r', '150', '-png', '-singlefile', out, inHome('scan')])
  assert.match((await tools.read({ file: inHome('scan.png'), ...usual })).text, /Motor report/)
})
test('clear errors', async () => {
  await assert.rejects(tools.read({ file: inHome('no.pdf'), ...usual }), /No file/)
  fs.writeFileSync(inHome('a.bin'), Buffer.from([0, 1, 2]))
  await assert.rejects(tools.read({ file: inHome('a.bin'), ...usual }), /Cannot read .bin/)
})
