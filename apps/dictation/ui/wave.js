const BARS = 21
const FALL = 0.86
const RISE = 0.45
const REST = 0.12

export const waveHtml = (bars = BARS) => `<span class="dict-wave" aria-hidden="true">${'<i></i>'.repeat(bars)}</span>`
const loudness = peak => Math.min(1, Math.sqrt(peak * 3))
const clock = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

export function drawWave({ host, startedAt, onGone }) {
  let heard = 0
  let level = 0
  let frame = 0
  const bars = [...host.querySelectorAll('.dict-wave i')]
  const time = host.querySelector('.dict-time')
  const middle = (bars.length - 1) / 2
  const draw = now => {
    if (!host.isConnected) return onGone()
    level += (heard - level) * RISE
    heard *= FALL
    host.style.setProperty('--level', level.toFixed(3))
    bars.forEach((bar, i) => {
      const bell = Math.exp(-(((i - middle) / (middle * 0.6)) ** 2))
      const dance = 0.6 + 0.4 * Math.sin(now / (90 + (i * 37) % 50) + i * 1.7)
      bar.style.transform = `scaleY(${(REST + (1 - REST) * level * bell * dance).toFixed(3)})`
    })
    if (time) time.textContent = clock(now - startedAt())
    frame = requestAnimationFrame(draw)
  }
  frame = requestAnimationFrame(draw)
  return {
    push: peak => (heard = Math.max(heard, loudness(peak))),
    stop() {
      cancelAnimationFrame(frame)
      host.style.removeProperty('--level')
    }
  }
}
