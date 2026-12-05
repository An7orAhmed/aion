import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, expand, httpError } from './files.js'
import { IS_WIN, IS_MAC } from './platform.js'

const run = promisify(execFile)
const TOOL_TTL = 60000
const ARDUINO_IDE = '/Applications/Arduino IDE.app/Contents/Resources/app'
const SEARCH = ['~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map(expand)
const TOOLS = {
  pio: { bins: ['pio', 'platformio'], dirs: [IS_WIN ? '~/.platformio/penv/Scripts' : '~/.platformio/penv/bin'] },
  arduino: { bins: ['arduino-cli'], dirs: [`${ARDUINO_IDE}/lib/backend/resources`, `${ARDUINO_IDE}/node_modules/arduino-ide-extension/build`] },
  idf: { bins: ['idf.py'], dirs: [] },
  west: { bins: ['west'], dirs: ['~/zephyrproject/.venv/bin'] }
}
const IDF_HOMES = [process.env.IDF_PATH, '~/esp/esp-idf', '~/esp/v5.4/esp-idf', '~/esp/v5.3/esp-idf'].filter(Boolean)
const SERIAL = /^(\/dev\/[\w.-]+|COM\d{1,3})$/
let toolCache = { at: 0, value: null }

const exists = (dir, name) => fs.existsSync(path.join(dir, name))
const readText = file => fsp.readFile(file, 'utf8').catch(() => '')
const quote = bin => /[\s'"]/.test(bin) ? `"${bin}"` : !IS_WIN && bin.startsWith(HOME + '/') ? `~${bin.slice(HOME.length)}` : bin

async function findBin(bins, dirs) {
  const exts = IS_WIN ? ['.exe', '.cmd', ''] : ['']
  const all = [...dirs.map(expand), ...(process.env.PATH || '').split(path.delimiter), ...SEARCH]
  for (const dir of [...new Set(all)].filter(Boolean)) {
    for (const bin of bins) {
      for (const ext of exts) {
        const full = path.join(dir, bin + ext)
        if (await fsp.access(full, fs.constants.X_OK).then(() => true, () => false)) return full
      }
    }
  }
  return null
}

async function idfExport() {
  for (const home of IDF_HOMES) {
    const script = path.join(expand(home), IS_WIN ? 'export.bat' : 'export.sh')
    if (fs.existsSync(script)) return script
  }
  return null
}

async function lookup() {
  const entries = await Promise.all(Object.entries(TOOLS).map(async ([id, t]) => [id, await findBin(t.bins, t.dirs)]))
  const tools = Object.fromEntries(entries)
  if (!tools.idf) {
    const script = await idfExport()
    if (script) tools.idf = IS_WIN ? `"${script}" && idf.py` : `. "${script}" >/dev/null && idf.py`
  } else tools.idf = 'idf.py'
  return tools
}

export async function embeddedTools() {
  if (toolCache.value && Date.now() - toolCache.at < TOOL_TTL) return toolCache.value
  const tools = await lookup()
  toolCache = { at: Date.now(), value: { tools, stamp: Object.values(tools).map(Boolean).join('') } }
  return toolCache.value
}

const fw = (id, label, cmd, extra = {}) => ({ id, label, cmd, group: 'firmware', ...extra })

function pioCommands(pio, ini) {
  const envs = [...ini.matchAll(/^\[env:([^\]\s]+)\]/gm)].map(m => m[1]).slice(0, 4)
  const targets = envs.length > 1 ? envs.map(e => [` -e ${e}`, ` ${e}`, `:${e}`]) : [['', '', '']]
  const commands = targets.flatMap(([flag, name, key]) => [
    fw(`pio:build${key}`, `build${name}`, `${pio} run${flag}`),
    fw(`pio:flash${key}`, `flash${name}`, `${pio} run${flag} -t upload`, { serial: '--upload-port' })
  ])
  commands.push(
    fw('pio:monitor', 'serial monitor', `${pio} device monitor`, { long: true, serial: '--port' }),
    fw('pio:clean', 'clean', `${pio} run -t clean`, { group: 'setup' })
  )
  return commands
}

async function arduinoCommands(cli, dir) {
  const yaml = await readText(path.join(dir, 'sketch.yaml'))
  const fqbn = yaml.match(/^default_fqbn:\s*(\S+)/m)?.[1]
  const board = fqbn ? ` --fqbn ${fqbn}` : ''
  return [
    fw('arduino:build', 'build', `${cli} compile${board} .`),
    fw('arduino:flash', 'flash', `${cli} compile${board} --upload .`, { serial: '-p' }),
    fw('arduino:boards', 'boards', `${cli} board list`, { group: 'setup' })
  ]
}

const idfCommands = idf => [
  fw('idf:build', 'build', `${idf} build`),
  fw('idf:flash', 'flash', `${idf} flash`, { serial: '-p' }),
  fw('idf:size', 'size', `${idf} size`, { group: 'task' }),
  fw('idf:clean', 'clean', `${idf} fullclean`, { group: 'setup' })
]

const westCommands = west => [
  fw('west:build', 'build', `${west} build`),
  fw('west:flash', 'flash', `${west} flash`),
  fw('west:clean', 'clean', `${west} build -t pristine`, { group: 'setup' })
]

export async function embeddedInfo(dir, names) {
  const { tools } = await embeddedTools()
  const out = { types: [], commands: [], tools: [] }
  const add = (type, tool, via, bin, make) => {
    out.types.push(type)
    out.tools.push({ name: tool, via, missing: !bin })
    if (bin) out.commands.push(...make(bin))
  }
  const ini = await readText(path.join(dir, 'platformio.ini'))
  if (ini) {
    add('platformio', 'pio', 'platformio.ini', tools.pio && quote(tools.pio), pio => pioCommands(pio, ini))
    return out
  }
  const cmake = exists(dir, 'CMakeLists.txt') ? await readText(path.join(dir, 'CMakeLists.txt')) : ''
  if (/IDF_PATH|project\.cmake/.test(cmake) || exists(dir, 'sdkconfig')) {
    add('esp-idf', 'idf.py', 'CMakeLists.txt', tools.idf, idfCommands)
    return out
  }
  if (/find_package\(Zephyr/.test(cmake) || (cmake && exists(dir, 'prj.conf'))) {
    add('zephyr', 'west', 'prj.conf', tools.west && quote(tools.west), westCommands)
    return out
  }
  const sketch = names.find(n => n === `${path.basename(dir)}.ino`) || names.find(n => n.endsWith('.ino'))
  if (sketch) {
    const cli = tools.arduino && quote(tools.arduino)
    out.types.push('arduino')
    out.tools.push({ name: 'arduino-cli', via: sketch, missing: !cli })
    if (cli) out.commands.push(...await arduinoCommands(cli, dir))
  }
  return out
}

export function serialFlag(command, port) {
  if (!command.serial || !port) return ''
  if (!SERIAL.test(port)) throw httpError(400, 'Bad serial port')
  return ` ${command.serial} ${port}`
}

export async function serialPorts() {
  if (IS_WIN) {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', '[System.IO.Ports.SerialPort]::GetPortNames()'], { timeout: 8000 }).catch(() => ({ stdout: '' }))
    return [...new Set(stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean))].map(id => ({ id, name: id }))
  }
  const names = await fsp.readdir('/dev').catch(() => [])
  const pattern = IS_MAC ? /^cu\.(usb|SLAB|wch|SiLabs|CP210|ch34)/i : /^tty(USB|ACM)\d+$/
  return names.filter(n => pattern.test(n)).sort().map(n => ({ id: `/dev/${n}`, name: n.replace(/^cu\./, '') }))
}
