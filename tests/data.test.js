import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
const { tools } = await import('../apps/data/server/index.js')
const documents = (await import('../apps/documents/server/index.js')).tools

const csv = inHome('sales.csv')
fs.writeFileSync(csv, '\uFEFFcity;total;note\nDhaka;10;"a; ""b"""\nKhulna;5;\nDhaka;7.5;"two\nlines"\n')

test('csv with quotes, line breaks and semicolons', async () => {
  const [table] = await tools.tables({ file: csv })
  assert.deepEqual([table.rows, table.columns], [3, ['city: text', 'total: number', 'note: text']])
  assert.equal(table.sample[0].note, 'a; "b"')
  assert.deepEqual(await tools.query({ file: csv, sql: 'select city, sum(total) as sum from t group by city order by 1', limit: 10 }), [{ city: 'Dhaka', sum: 17.5 }, { city: 'Khulna', sum: 5 }])
})
test('only reads', async () => {
  for (const sql of ['drop table t', "attach '/tmp/x.db' as x", 'update t set city = 1']) await assert.rejects(tools.query({ file: csv, sql, limit: 5 }), /Only SELECT/)
  const file = inHome('live.db')
  const db = new DatabaseSync(file)
  db.exec("create table people (name text, age int); insert into people values ('A', 30)")
  db.close()
  assert.deepEqual(await tools.query({ file, sql: 'select * from people', limit: 5 }), [{ name: 'A', age: 30 }])
  await assert.rejects(tools.query({ file, sql: "with x as (select 1) insert into people select 'B', 2", limit: 5 }), /readonly/)
  await assert.rejects(tools.query({ file: csv, sql: 'select nope from t', limit: 5 }), /Tables: t\(city, total, note\)/)
})
test('excel made by Documents reads back', async () => {
  const out = inHome('parts.xlsx')
  await documents.sheet({ rows: [['Part', 'Qty'], ['NE555 & <co>', 10], ['', 2.5]], out, name: 'Parts' })
  assert.deepEqual(await tools.query({ file: out, sql: 'select * from t', limit: 9 }), [{ Part: 'NE555 & <co>', Qty: 10 }, { Part: '', Qty: 2.5 }])
})
test('statistics', () => {
  const { mean, median, deviation } = tools.stats({ values: [2, 4, 4, 4, 5, 5, 7, 9] })
  assert.deepEqual([mean, median], [5, 4.5])
  near(deviation, 2.13809)
  const { t, p, freedom } = tools.compare({ a: [27.5, 21, 19, 23.6, 17, 17.9, 16.9, 20.1, 21.9, 22.6, 23.1, 19.6, 19, 21.7, 21.4], b: [27.1, 22, 20.8, 23.4, 23.4, 23.5, 25.8, 22, 24.8, 20.2, 21.9, 22.1, 22.9, 30.5, 24.7] })
  near(t, -2.86941, 0.001)
  near(freedom, 27.89)
  near(p, 0.0077544, 0.001)
  const line = tools.fit({ x: [1, 2, 3, 4, 5], y: [2, 4, 5, 4, 5] })
  assert.deepEqual([line.slope, line.start, line.r2], [0.6, 2.2, 0.6])
  near(line.p, 0.124, 0.02)
})
test('charts of every kind', async () => {
  for (const kind of ['line', 'bar', 'scatter']) {
    const out = inHome(`${kind}.svg`)
    await tools.chart({ kind, title: 'A & B', labels: ['1', '2', '3'], series: { one: [1, -2, 3], two: [2, null, 1] }, out })
    const svg = fs.readFileSync(out, 'utf8')
    assert.ok(svg.includes('A &amp; B') && !/NaN|Infinity|undefined/.test(svg), kind)
  }
  await assert.rejects(tools.chart({ kind: 'bar', title: 'x', labels: ['a'], series: { one: [1, 2] }, out: inHome('x.svg') }), /needs 1 numbers/)
})
test('long decimals stay numbers, long ids stay text', async () => {
  const { readTables } = await import('../apps/data/server/table.js')
  const file = inHome('long.csv')
  fs.writeFileSync(file, 'x,id\n0.12345678901234567,12345678901234567890\n')
  const [{ rows }] = await readTables(file)
  assert.deepEqual(rows, [[0.12345678901234567, '12345678901234567890']])
})
