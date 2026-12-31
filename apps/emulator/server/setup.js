import fs from 'node:fs'
import { httpError } from '../../../core/files.js'
import { IS_MAC, IS_WIN, which } from '../../../core/platform.js'
import { ANDROID_IMAGE, androidFacts } from './android.js'
import { iosFacts } from './ios.js'

const STUDIO = IS_MAC ? '/Applications/Android Studio.app' : '/opt/android-studio'
const SDK_TOOLS = 'Android Studio › SDK Manager › SDK Tools'

export const kindsOn = isMac => ['android', ...(isMac ? ['ios'] : []), 'web']

export function androidSteps({ hasStudio, hasBrew, hasEmulator, hasMaker, hasDevice, hasImage, installer }) {
  return [
    { title: 'Android Studio', isDone: hasStudio || hasEmulator, url: 'https://developer.android.com/studio', ...(hasBrew ? { cmd: 'brew install --cask android-studio' } : {}) },
    { title: 'Android Emulator', isDone: hasEmulator, hint: SDK_TOOLS },
    { title: 'Command-line Tools', isDone: hasMaker || hasDevice, hint: SDK_TOOLS },
    { title: 'Android image', isDone: hasImage, hint: 'Android Studio › SDK Manager › SDK Platforms', ...(installer ? { cmd: `${installer} "${ANDROID_IMAGE}"` } : {}) }
  ]
}

export function iosSteps({ app, isSetUp, hasIos }) {
  return [
    { title: 'Xcode', isDone: Boolean(app) || isSetUp, url: 'https://apps.apple.com/app/xcode/id497799835' },
    { title: 'Xcode setup', isDone: isSetUp, ...(app ? { cmd: `sudo xcode-select -s "${app}/Contents/Developer" && sudo xcodebuild -license accept && sudo xcodebuild -runFirstLaunch` } : {}) },
    { title: 'iOS simulator', isDone: hasIos, hint: 'Xcode › Settings › Components', ...(isSetUp ? { cmd: 'xcodebuild -downloadPlatform iOS' } : {}) }
  ]
}

const checks = {
  web: async () => ({ steps: [] }),
  async ios() {
    if (!IS_MAC) throw httpError(424, 'The iPhone simulator needs a Mac')
    return { steps: iosSteps(await iosFacts()) }
  },
  async android() {
    const { isRunning, ...facts } = await androidFacts()
    const hasBrew = IS_MAC && (Boolean(await which('brew')) || fs.existsSync('/opt/homebrew/bin/brew'))
    return { isRunning, steps: androidSteps({ ...facts, hasBrew, hasStudio: !IS_WIN && fs.existsSync(STUDIO) }) }
  }
}

export async function setupOf(kind) {
  if (!Object.hasOwn(checks, kind)) throw httpError(400, `kind is ${Object.keys(checks).join(', ')}`)
  const { steps, isRunning = false } = await checks[kind]()
  return { kind, steps, isReady: isRunning || steps.every(({ isDone }) => isDone) }
}
