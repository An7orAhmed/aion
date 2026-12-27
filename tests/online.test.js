import { inHome, whenUp } from './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const research = (await import('../apps/research/server/index.js')).tools
const medical = (await import('../apps/medical/server/index.js')).tools
const doi = '10.1038/nature14539'

test('online', { concurrency: 5, skip: process.env.OFFLINE && 'offline', timeout: 50000 }, async t => {
  const online = (name, work) => t.test(name, whenUp(work))
  await Promise.all([
    online('papers', async () => assert.ok((await research.papers({ q: 'buck converter efficiency', from: 2020, limit: 3, sort: 'relevance' })).every(item => item.title && item.year >= 2020))),
    online('preprints', async () => assert.ok((await research.preprints({ q: 'language model', limit: 2 }))[0].link.includes('arxiv.org'))),
    online('cite', async () => assert.match(await research.cite({ doi, style: 'apa' }), /LeCun.*2015.*Deep learning/s)),
    online('crossref, one call at a time', async () => {
      assert.equal((await research.paper({ doi })).title, 'Deep learning')
      await assert.rejects(research.paper({ doi: '10.1000/no-such-paper-xyz' }), /No paper/)
      const file = inHome('refs.bib')
      assert.equal((await research.keep({ doi, file })).papers, 1)
      assert.equal((await research.keep({ doi, file })).added, false)
    }),
    online('pubmed', async () => {
      const [{ id }] = await medical.papers({ q: 'metformin kidney disease', limit: 2 })
      assert.ok((await medical.abstract({ id })).length > 100)
    }),
    online('drug', async () => {
      for (const name of ['metformin', 'lisinopril', 'amlodipine']) {
        const { drug, warning } = await medical.drug({ name, part: 'interactions' })
        assert.ok(drug.toLowerCase().startsWith(name) && !warning, drug)
      }
      for (const [brand, generic] of [['Tylenol', /acetaminophen/i], ['Lipitor', /atorvastatin/i], ['Advil', /ibuprofen/i], ['insulin', /insulin \w+/i], ['paracetamol', /acetaminophen/i]]) assert.match((await medical.drug({ name: brand, part: 'overview' })).drug, generic)
      assert.match((await medical.drug({ name: 'Augmentin', part: 'overview' })).warning, /clavulan/i)
    }),
    online('reactions', async () => assert.ok((await medical.reactions({ name: 'ibuprofen' })).reactions.length > 5)),
    online('trials', async () => assert.match((await medical.trials({ condition: 'type 2 diabetes', open: true, limit: 2 }))[0].id, /^NCT/))
  ])
})
