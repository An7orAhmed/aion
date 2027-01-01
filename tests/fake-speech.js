import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { fakeWasm } from './fake-wasm.js'
import { inHome } from './home.js'
import { MODELS, speechFile } from '../apps/voice/server/models.js'

const PROGRAM = `#!/bin/sh
here="$(dirname "$0")"
case "$*" in
  *--help*) exit 0 ;;
  *-dl*) echo "auto-detected language: $(cat "$here/language")" >&2; exit 0 ;;
esac
echo "$*" >> "$here/asked"
while [ $# -gt 0 ]; do
  [ "$1" = "-f" ] && cat "$here/said" > "$2.txt"
  shift
done
`

const bin = name => inHome(`.local/bin/${name}`)
export const says = (text, language = 'en (p = 0.98)') => {
  fs.writeFileSync(bin('said'), `${text}\n`)
  fs.writeFileSync(bin('language'), language)
  fs.mkdirSync(path.dirname(speechFile('banglaEngine')), { recursive: true })
  fs.writeFileSync(speechFile('banglaEngine'), fakeWasm(text, { size: MODELS.banglaEngine.size }))
}
export const askedWith = () => fs.readFileSync(bin('asked'), 'utf8')

export function fakeSpeech({ models = ['base', 'best', 'bangla', 'banglaPauses'] } = {}) {
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  if (!process.env.PATH.startsWith(inHome('.local/bin'))) process.env.PATH = `${inHome('.local/bin')}:${process.env.PATH}`
  fs.writeFileSync(bin('whisper-cli'), PROGRAM, { mode: 0o755 })
  for (const name of models) {
    fs.mkdirSync(path.dirname(speechFile(name)), { recursive: true })
    fs.writeFileSync(speechFile(name), gzipSync('model'))
    fs.truncateSync(speechFile(name), MODELS[name].size)
  }
  says('Hello there')
}

export const FAKE_CLAUDE = `#!/bin/sh
IFS= read -r line
printf "%s\\n" "$line" >> "$(dirname "$0")/prompts"
exit 0
`

export const FAKE_MICROPHONE = `
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: Object.assign(new EventTarget(), {
    enumerateDevices: async () => window.asked ? window.microphones || [] : [],
    async getUserMedia({ audio }) {
      if (window.denied) throw new DOMException('No', 'NotAllowedError')
      window.asked = audio
      const context = new AudioContext()
      const tone = new OscillatorNode(context, { frequency: 400 })
      const gate = new GainNode(context, { gain: 0 })
      for (let i = 0; i < 200; i++) gate.gain.setValueAtTime(i % 4 === 3 ? 0.0002 : 0.3, context.currentTime + i * 0.12)
      const out = context.createMediaStreamDestination()
      tone.connect(gate).connect(out)
      tone.start()
      return window.stream = out.stream
    }
  }) })`
