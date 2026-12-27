import path from 'node:path'
import { execFile } from 'node:child_process'
import { DATA_DIR } from '../../../core/files.js'
import { IS_MAC } from '../../../core/platform.js'
import { createStore } from '../../../core/store.js'
import { createKeychain } from './keychain.js'
import { createVault } from './vault.js'

const ASK_SECONDS = 240
const SCRIPT = ['on run {message}', `set answer to display dialog message default answer "" with title "AION Vault" with hidden answer buttons {"Cancel", "Save"} default button "Save" cancel button "Cancel" giving up after ${ASK_SECONDS}`, 'if gave up of answer then return ""', 'return text returned of answer', 'end run']

const ask = message => new Promise(resolve => {
  execFile('/usr/bin/osascript', [...SCRIPT.flatMap(line => ['-e', line]), message], (error, stdout) => resolve(error ? null : stdout.replace(/\n$/, '')))
})

const vault = createVault({ store: createStore(path.join(DATA_DIR, 'vault.json'), []), keychain: createKeychain(), ask })
const onMac = work => (...input) => {
  if (!IS_MAC) throw new Error('The vault uses the macOS keychain, other systems are not ready')
  return work(...input)
}

export const secretFor = onMac(vault.secretFor)
export const tools = { list: vault.list, add: onMac(vault.add), remove: onMac(vault.remove), run: onMac(vault.run) }
