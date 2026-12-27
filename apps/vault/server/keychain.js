import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const TOOL = '/usr/bin/security'
const SERVICE = 'aion-vault'
const MISSING = 44

function feed(line) {
  return new Promise((resolve, reject) => {
    const child = spawn(TOOL, ['-i'], { stdio: ['pipe', 'ignore', 'pipe'] })
    let problem = ''
    child.stderr.on('data', data => (problem += data))
    child.stdin.on('error', () => {})
    child.on('error', reject)
    child.on('close', code => code || problem ? reject(new Error('The keychain did not take the secret')) : resolve())
    child.stdin.end(`${line}\n`)
  })
}

export function createKeychain({ file } = {}) {
  const place = file ? [file] : []
  const missing = name => error => {
    throw new Error(error.code === MISSING ? `${name} is not in the keychain` : `The keychain did not open for ${name}. Is it locked?`)
  }
  return {
    set: async (name, value) => {
      const hex = Buffer.from(Buffer.from(value, 'utf8').toString('base64')).toString('hex')
      await feed(['add-generic-password', '-U', '-a', name, '-s', SERVICE, '-l', `"AION ${name}"`, '-X', hex, ...place.map(item => `"${item}"`)].join(' '))
    },
    get: async name => {
      const { stdout } = await run(TOOL, ['find-generic-password', '-a', name, '-s', SERVICE, '-w', ...place]).catch(missing(name))
      return Buffer.from(stdout.trim(), 'base64').toString('utf8')
    },
    remove: async name => {
      await run(TOOL, ['delete-generic-password', '-a', name, '-s', SERVICE, ...place]).catch(missing(name))
    }
  }
}
