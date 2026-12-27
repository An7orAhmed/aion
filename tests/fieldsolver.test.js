import assert from 'node:assert/strict'
import test from 'node:test'
import { near } from './home.js'
import { solveLine, widthFor } from '../apps/circuit/shared/fieldsolver.js'

const microstrip = (u, er) => {
  const a = 1 + Math.log((u ** 4 + (u / 52) ** 2) / (u ** 4 + 0.432)) / 49 + Math.log(1 + (u / 18.1) ** 3) / 18.7
  const b = 0.564 * ((er - 0.9) / (er + 3)) ** 0.053
  const eff = (er + 1) / 2 + (er - 1) / 2 * (1 + 10 / u) ** (-a * b)
  const f = 6 + (2 * Math.PI - 6) * Math.exp(-((30.666 / u) ** 0.7528))
  return { ohms: 376.73 / (2 * Math.PI) * Math.log(f / u + Math.sqrt(1 + 4 / u ** 2)) / Math.sqrt(eff), er: eff }
}
const mean = (a, b) => {
  while (Math.abs(a - b) > 1e-12) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]
  return a
}
const elliptic = k => Math.PI / 2 / mean(1, Math.sqrt(1 - k * k))
const ratio = k => elliptic(k) / elliptic(Math.sqrt(1 - k * k))
const THIN = 0.0005

test('microstrip agrees with Hammerstad and Jensen', () => {
  for (const [width, h, er] of [[0.1, 0.2, 4.4], [0.38, 0.2, 4.4], [2.9, 1.5, 4.5], [0.25, 1.5, 4.5]]) {
    const wanted = microstrip(width / h, er)
    const got = solveLine({ width, copper: THIN, below: { h, er, plane: true } })
    near(got.ohms, wanted.ohms, 0.02)
    near(got.er, wanted.er, 0.02)
  }
})
test('stripline agrees with the exact answer', () => {
  for (const [width, h] of [[0.1, 0.2], [0.3, 0.2]]) {
    const wanted = 30 * Math.PI / Math.sqrt(4.4) / ratio(Math.tanh(Math.PI * width / (4 * h)))
    const got = solveLine({ width, copper: THIN, below: { h, er: 4.4, plane: true }, above: { h, er: 4.4, plane: true } })
    near(got.ohms, wanted, 0.02)
    near(got.er, 4.4, 0.001)
  }
})
test('coplanar line over ground agrees with the closed form', () => {
  const [width, gap, h, er] = [1, 0.3, 1.5, 4.5]
  const outer = width + 2 * gap
  const free = ratio(width / outer)
  const backed = ratio(Math.tanh(Math.PI * width / (4 * h)) / Math.tanh(Math.PI * outer / (4 * h)))
  const eff = (free + er * backed) / (free + backed)
  const got = solveLine({ width, copper: THIN, below: { h, er, plane: true }, left: gap, right: gap })
  near(got.ohms, 60 * Math.PI / Math.sqrt(eff) / (free + backed), 0.03)
})
test('published JLCPCB widths give their impedance', () => {
  const mask = { t: 0.01524, er: 3.8 }
  for (const [ohms, width, h, er, pair] of [[50, 0.296, 0.18034, 4.4], [50, 0.138, 0.0889, 4.1], [50, 0.188, 0.1164, 4.16], [90, 0.19, 0.18034, 4.4, 0.127], [100, 0.138, 0.18034, 4.4, 0.127]]) near(solveLine({ width, copper: 0.04064, below: { h, er, plane: true }, mask, pair }).ohms, ohms, 0.02)
})
test('far tracks of a pair are two single lines, a width is found back', () => {
  const line = { width: 0.3, copper: 0.035, below: { h: 0.2, er: 4.4, plane: true } }
  near(solveLine({ ...line, pair: 4 }).ohms, 2 * solveLine(line).ohms, 0.01)
  near(widthFor(solveLine(line).ohms, line), 0.3, 0.01)
  assert.equal(widthFor(400, line), null)
})
