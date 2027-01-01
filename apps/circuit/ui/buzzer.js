const VOLUME = 0.06
const TONE = 2300
const LEAST = 0.01
const FADE = 0.02

export function createBuzzer() {
  let context = null
  const voices = new Map()
  const silence = () => {
    for (const { oscillator } of voices.values()) oscillator.stop()
    voices.clear()
  }
  return {
    silence,
    play(sounds) {
      for (const { name, level, tone } of sounds) {
        let voice = voices.get(name)
        if (!voice && level <= LEAST) continue
        context ||= new AudioContext()
        if (context.state === 'suspended') context.resume()
        if (!voice) {
          const [oscillator, gain] = [context.createOscillator(), context.createGain()]
          oscillator.type = 'square'
          gain.gain.value = 0
          oscillator.connect(gain).connect(context.destination)
          oscillator.start()
          voices.set(name, voice = { oscillator, gain })
        }
        voice.oscillator.frequency.value = tone || TONE
        voice.gain.gain.setTargetAtTime(level > LEAST ? VOLUME * Math.min(1, level) : 0, context.currentTime, FADE)
      }
    },
    close() {
      silence()
      context?.close()
      context = null
    }
  }
}
