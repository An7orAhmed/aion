import { whenUp } from './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { WEIGHTS } from '../apps/chemistry/server/elements.js'
import { fetchJson } from '../core/web.js'
const load = async id => (await import(`../apps/${id}/server/index.js`)).tools
const [sources, research, chemistry] = await Promise.all(['sources', 'research', 'chemistry'].map(load))
const doi = '10.1038/nature14539'

test('sources online', { concurrency: 6, skip: process.env.OFFLINE && 'offline', timeout: 90000 }, async t => {
  await Promise.all(Object.entries({
    datasets: async () => assert.ok((await sources.datasets({ q: 'battery degradation', limit: 3 })).every(({ title, link }) => title && link)),
    code: async () => assert.ok((await sources.code({ q: 'field oriented control', language: 'C', limit: 3 })).every(({ language, link }) => language === 'C' && link.includes('github.com'))),
    answers: async () => assert.ok((await sources.answers({ q: 'buck converter ringing', site: 'electronics', limit: 2 }))[0].answer.length > 50),
    wiki: async () => {
      assert.match((await sources.wiki({ q: 'yield strength', language: 'en', size: 800 })).title, /Yield/)
      await assert.rejects(sources.wiki({ q: 'x', language: 'evil.com/', size: 800 }), /language/)
    },
    constant: async () => {
      const get = async name => (await sources.constant({ name })).found[0]
      assert.deepEqual([(await get('speed of light in vacuum')).value, (await get('elementary charge')).value], [299792458, 1.602176634e-19])
      const mass = await get('electron mass')
      assert.ok(Math.abs(mass.value / 9.1093837e-31 - 1) < 1e-6 && mass.unit === 'kg' && mass['give or take'] < 1e-38, JSON.stringify(mass))
      assert.equal((await get('fine-structure constant')).unit, 'none')
    },
    climate: async () => {
      const { rows } = await sources.climate({ latitude: 23.8, longitude: 90.4 })
      assert.ok(rows[0].at(-1) > 4 && rows[0].at(-1) < 5.5 && rows[0].length === 14)
    },
    figures: async () => assert.ok((await sources.figures({ country: 'BD;IN', what: 'population', years: 3 })).countries.Bangladesh['2023'] > 1.6e8),
    patent: async () => {
      const found = await sources.patent({ number: 'US 7,777,777 B2', size: 500 })
      assert.ok(found.title && found.inventors.length && found.claims.length > 200, JSON.stringify(found))
    },
    'research trend, related and check': async () => {
      assert.ok(Object.keys((await research.trend({ q: 'perovskite solar cell', from: 2020 })).years).length > 4)
      assert.ok((await research.related({ doi, way: 'after', limit: 3 })).total > 10000)
      assert.ok((await research.related({ doi, way: 'before', limit: 3 })).papers.length === 3)
      const { papers, safe } = await research.check({ dois: [doi, '10.1016/S0140-6736(97)11096-0', '10.1000/no-such-paper-xyz'] })
      assert.ok(!papers[0].retracted && papers[1].retracted && papers[2].problem && !safe)
    },
    compound: async () => {
      const found = await chemistry.compound({ name: 'acetone' })
      assert.ok(found.formula === 'C3H6O' && found.signal === 'Danger' && found.dangers.some(line => line.includes('H225')) && found['boiling point'])
      await assert.rejects(chemistry.compound({ name: 'no such thing xyz' }), /knows no/)
    },
    crystal: async () => assert.ok((await chemistry.crystal({ formula: 'TiO2', limit: 3 })).crystals[0]['band gap eV'] > 1),
    'element weights': async () => {
      const { Table } = await fetchJson('https://pubchem.ncbi.nlm.nih.gov/rest/pug/periodictable/JSON')
      const known = new Map(Table.Row.map(({ Cell }) => [Cell[1], Cell[3]]))
      const lastDigit = text => 10 ** -(text.split('.')[1]?.length || 0)
      const wrong = [...WEIGHTS].filter(([name, weight]) => Math.abs(weight - known.get(name)) > (Number.isInteger(weight) ? 0.5 : Math.max(0.0051, 1.001 * lastDigit(known.get(name))))).map(([name, weight]) => `${name} ${weight} ${known.get(name)}`)
      assert.deepEqual(wrong, [])
    }
  }).map(([name, work]) => t.test(name, whenUp(work))))
})
