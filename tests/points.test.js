import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const { tools } = await import('../apps/safety/server/index.js')

const write = (project, files) => {
  fs.mkdirSync(project, { recursive: true })
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(`${project}/${name}`, text)
  return project
}

test('points: no double, oldest go, bad input is refused', async () => {
  const project = write(inHome('many'), { 'a.txt': '0' })
  const first = await tools.save({ project })
  assert.equal((await tools.save({ project })).point, first.point)
  for (let i = 1; i <= 31; i++) {
    write(project, { 'a.txt': String(i) })
    await tools.save({ project })
  }
  const { points } = await tools.points({ project })
  assert.equal(points.length, 30)
  assert.ok(!points.some(item => item.point === first.point))
  await assert.rejects(tools.undo({ project, point: '--all' }), /No point/)
  await assert.rejects(tools.save({ project: process.env.HOME }), /project folder/)
  await assert.rejects(tools.save({ project: '/' }), /project folder/)
})
