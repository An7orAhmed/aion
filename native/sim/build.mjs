import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const HERE = import.meta.dirname
const ROOT = path.join(HERE, '../..')
const ENGINE = path.join(HERE, 'engine')
const PRESETS = path.join(HERE, 'library/presets')
const OUT = path.join(ROOT, 'apps/circuit/vendor/sim')
const PRESET_FILE = path.join(ROOT, 'apps/circuit/library/sim/presets.json')
const STAMP = path.join(OUT, 'build.json')
const WASM = path.join(ENGINE, 'target/wasm32-unknown-unknown/release/sim_wasm.wasm')
const INPUT = /\.(rs|toml|lock|vams|json)$/
const SKIPPED = new Set(['target', 'tests', 'examples', 'fixtures'])

const listInputs = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  if (SKIPPED.has(entry.name)) return []
  const file = path.join(dir, entry.name)
  if (entry.isDirectory()) return listInputs(file)
  return INPUT.test(entry.name) ? [file] : []
})

export function sourceHash() {
  const hash = createHash('sha256')
  for (const file of listInputs(HERE).sort()) hash.update(path.relative(HERE, file)).update('\0').update(fs.readFileSync(file)).update('\0')
  return hash.digest('hex')
}

export const builtHash = () => fs.existsSync(STAMP) ? JSON.parse(fs.readFileSync(STAMP, 'utf8')).source : ''

function readPresets() {
  const all = fs.readdirSync(PRESETS).sort().flatMap(name => JSON.parse(fs.readFileSync(path.join(PRESETS, name), 'utf8')))
  return all.map(({ name, model, params }) => ({ name, model, params }))
}

function build() {
  const cargoHome = process.env.CARGO_HOME || path.join(os.homedir(), '.cargo')
  const sysroot = execFileSync('rustc', ['--print', 'sysroot'], { encoding: 'utf8' }).trim()
  const hidden = [[ENGINE, 'engine'], [cargoHome, 'cargo'], [sysroot, 'rust']].map(([from, to]) => `--remap-path-prefix=${from}=${to}`)
  const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: hidden.join('\x1f') }
  const run = (command, args) => execFileSync(command, args, { cwd: ENGINE, env, stdio: 'inherit' })
  run('cargo', ['build', '--release', '--locked', '--target', 'wasm32-unknown-unknown', '-p', 'sim-wasm'])
  fs.mkdirSync(OUT, { recursive: true })
  run('wasm-bindgen', [WASM, '--target', 'web', '--no-typescript', '--out-dir', OUT, '--out-name', 'engine'])
  fs.mkdirSync(path.dirname(PRESET_FILE), { recursive: true })
  fs.writeFileSync(PRESET_FILE, `[\n${readPresets().map(preset => JSON.stringify(preset)).join(',\n')}\n]\n`)
  fs.writeFileSync(STAMP, `${JSON.stringify({ source: sourceHash() })}\n`)
}

if (process.argv[1] === import.meta.filename) {
  if (!process.argv.includes('--force') && builtHash() === sourceHash()) console.log('Simulator is up to date')
  else {
    build()
    console.log('Simulator built')
  }
}
