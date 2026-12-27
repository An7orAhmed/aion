import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { httpError } from '../../../core/files.js'

const run = promisify(execFile)
const DOCK = 'com.apple.dock'
const FINDER = 'com.apple.finder'
const ALL = 'NSGlobalDomain'
const SHOTS = 'com.apple.screencapture'

export const TWEAKS = [
  { id: 'dockhide', group: 'Dock', icon: 'out', name: 'Hide the Dock', keys: [[DOCK, 'autohide', true, false]], restart: 'Dock' },
  { id: 'dockfast', group: 'Dock', icon: 'zap', name: 'Dock opens at once', keys: [[DOCK, 'autohide-delay', 0.01, 0.2], [DOCK, 'autohide-time-modifier', 0.15, 0.5]], restart: 'Dock' },
  { id: 'recents', group: 'Dock', icon: 'history', name: 'No recent apps', keys: [[DOCK, 'show-recents', false, true]], restart: 'Dock' },
  { id: 'intoicon', group: 'Dock', icon: 'shrink', name: 'Minimize into the app icon', keys: [[DOCK, 'minimize-to-application', true, false]], restart: 'Dock' },
  { id: 'spaces', group: 'Dock', icon: 'columns', name: 'Keep the order of Spaces', keys: [[DOCK, 'mru-spaces', false, true]], restart: 'Dock' },
  { id: 'hidden', group: 'Finder', icon: 'eye', name: 'Show hidden files', keys: [[FINDER, 'AppleShowAllFiles', true, false]], restart: 'Finder' },
  { id: 'endings', group: 'Finder', icon: 'file', name: 'Show file endings', keys: [[ALL, 'AppleShowAllExtensions', true, false]], restart: 'Finder' },
  { id: 'pathbar', group: 'Finder', icon: 'folder', name: 'Path bar', keys: [[FINDER, 'ShowPathbar', true, false]], restart: 'Finder' },
  { id: 'statusbar', group: 'Finder', icon: 'list', name: 'Status bar', keys: [[FINDER, 'ShowStatusBar', true, false]], restart: 'Finder' },
  { id: 'foldersfirst', group: 'Finder', icon: 'layers', name: 'Folders first', keys: [[FINDER, '_FXSortFoldersFirst', true, false]], restart: 'Finder' },
  { id: 'nodsstore', group: 'Finder', icon: 'cloud', name: 'No .DS_Store on network disks', keys: [['com.apple.desktopservices', 'DSDontWriteNetworkStores', true, false]], login: true },
  { id: 'repeat', group: 'Keyboard', icon: 'rocket', name: 'Fast key repeat', keys: [[ALL, 'KeyRepeat', 2, 6], [ALL, 'InitialKeyRepeat', 15, 25]], login: true },
  { id: 'hold', group: 'Keyboard', icon: 'code', name: 'Repeat a held letter', keys: [[ALL, 'ApplePressAndHoldEnabled', false, true]], login: true },
  { id: 'spelling', group: 'Keyboard', icon: 'pencil', name: 'No auto correct', keys: [[ALL, 'NSAutomaticSpellingCorrectionEnabled', false, true]], login: true },
  { id: 'quotes', group: 'Keyboard', icon: 'quote', name: 'Plain quotes and dashes', keys: [[ALL, 'NSAutomaticQuoteSubstitutionEnabled', false, true], [ALL, 'NSAutomaticDashSubstitutionEnabled', false, true]], login: true },
  { id: 'steady', group: 'Mouse', icon: 'pointer', name: 'No pointer acceleration', keys: [[ALL, 'com.apple.mouse.linear', true, false]], login: true },
  { id: 'shadow', group: 'Screenshots', icon: 'image', name: 'No window shadow', keys: [[SHOTS, 'disable-shadow', true, false]] },
  { id: 'thumbnail', group: 'Screenshots', icon: 'camera', name: 'No floating preview', keys: [[SHOTS, 'show-thumbnail', false, true]] },
  { id: 'jpg', group: 'Screenshots', icon: 'images', name: 'Save as JPG', keys: [[SHOTS, 'type', 'jpg', 'png']] }
]

const typed = value => typeof value === 'boolean' ? ['-bool', String(value)] : Number.isInteger(value) ? ['-int', String(value)] : typeof value === 'number' ? ['-float', String(value)] : ['-string', value]
const like = (text, sample) => typeof sample === 'boolean' ? ['1', 'true', 'yes'].includes(text.toLowerCase()) : typeof sample === 'number' ? Number(text) : text
const same = (value, wanted) => typeof wanted === 'number' ? Math.abs(value - wanted) < 1e-6 : value === wanted
const keyOf = ([domain, key]) => `${domain} ${key}`

export function createTweaks({ store, place = domain => domain, restart = name => run('/usr/bin/killall', [name]).catch(() => {}) }) {
  const defaults = (...args) => run('/usr/bin/defaults', args)
  const read = async ([domain, key, wanted]) => {
    const text = await defaults('read', place(domain), key).then(({ stdout }) => stdout.trim(), () => null)
    return text === null ? null : like(text, wanted)
  }
  const write = ([domain, key], value) => value === null ? defaults('delete', place(domain), key).catch(() => {}) : defaults('write', place(domain), key, ...typed(value))
  const isOn = async ({ keys }) => (await Promise.all(keys.map(async item => same((await read(item)) ?? item[3], item[2])))).every(Boolean)

  const list = () => Promise.all(TWEAKS.map(async ({ keys, restart: _, ...tweak }) => ({ ...tweak, on: await isOn({ keys }) })))

  async function set({ id, on }) {
    const tweak = TWEAKS.find(item => item.id === id)
    if (!tweak) throw httpError(404, `No tweak ${id}`)
    const { keys, login } = tweak
    if (await isOn(tweak) === Boolean(on)) return { id, on: Boolean(on), changed: false }
    if (on) {
      const before = await Promise.all(keys.map(read))
      await store.change(saved => keys.forEach((item, i) => (saved[keyOf(item)] = before[i])))
      for (const item of keys) await write(item, item[2])
    } else {
      const saved = await store.load()
      for (const item of keys) {
        const before = saved[keyOf(item)]
        await write(item, before === undefined || same(before, item[2]) ? item[3] : before)
      }
      await store.change(all => keys.forEach(item => delete all[keyOf(item)]))
    }
    if (tweak.restart) await restart(tweak.restart)
    if (await isOn(tweak) !== Boolean(on)) throw httpError(500, 'macOS did not keep this setting')
    return { id, on: Boolean(on), changed: true, ...(login ? { note: 'Works after you sign in to the Mac again' } : {}) }
  }
  return { list, set }
}
