import { $, esc } from '../../shell/ui/core.js'
import { colorOf, isPowered, isScreen, lcdSize, textOf } from '../shared/sim/displays.js'

export const LIGHTS = { red: '#ff4d4d', green: '#4ade80', blue: '#5b9dff', yellow: '#facc15', white: '#f5f7ff', ir: '#9f5bff', uv: '#a78bfa', black: '#d7e3c4' }
const SEGMENTS = {
  a: 'M14 8H46', b: 'M49 11V45', c: 'M49 51V85', d: 'M14 88H46', e: 'M11 51V85', f: 'M11 11V45', g: 'M14 48H46', dp: 'M60 88h.1'
}
const DARK = 0.25
const DOT = 5

function paintDots(canvas, width, height, isLit, color) {
  if (canvas.width !== width * DOT || canvas.height !== height * DOT) Object.assign(canvas, { width: width * DOT, height: height * DOT })
  const context = canvas.getContext('2d')
  context.clearRect(0, 0, canvas.width, canvas.height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const level = isLit(x, y)
      context.globalAlpha = level ? 0.35 + 0.65 * level : 0.1
      context.fillStyle = level ? color : '#8899aa'
      context.beginPath()
      context.arc((x + 0.5) * DOT, (y + 0.5) * DOT, DOT * 0.4, 0, 7)
      context.fill()
    }
  }
}

function paintPixels(canvas, { width, height, pixels }) {
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height })
  const image = new ImageData(new Uint8ClampedArray(pixels.slice().buffer), width, height)
  canvas.getContext('2d').putImageData(image, 0, 0)
}

const faceOf = device => {
  if (device.model === 'lcd_char') {
    const [rows, columns] = lcdSize(device)
    return `<pre class="cv-lcd" style="--rows:${rows};--columns:${columns}"></pre>`
  }
  if (device.model === 'seven_segment') return `<svg class="cv-digit" viewBox="0 0 68 96">${Object.entries(SEGMENTS).map(([name, d]) => `<path data-seg="${name}" d="${d}"/>`).join('')}</svg>`
  return '<canvas></canvas>'
}

export function createScreens(host) {
  let cards = []
  return {
    setup(devices) {
      const shown = devices.filter(isScreen)
      host.innerHTML = shown.map(device => `<figure class="cv-screen" data-screen="${esc(device.name)}"><div>${faceOf(device)}</div><figcaption class="mono">${esc(device.name)}</figcaption></figure>`).join('')
      cards = shown.map((device, index) => ({ device, card: host.children[index] }))
      return shown.length
    },
    update(row, native, screens) {
      for (const { device, card } of cards) {
        const { model, outputs } = device
        const light = outputs.light === undefined ? 1 : Math.min(1, Math.max(0, row[outputs.light]))
        if (model === 'lcd_char') {
          const face = $('.cv-lcd', card)
          const text = isPowered(device, row) ? textOf(device, native).join('\n') : ''
          if (face.textContent !== text) face.textContent = text
          face.style.setProperty('--light', light.toFixed(2))
        } else if (model === 'seven_segment') {
          const color = LIGHTS[colorOf(device)]
          for (const path of card.querySelectorAll('[data-seg]')) {
            const level = Math.min(1, row[outputs[`glow_${path.dataset.seg}`]] || 0)
            path.style.stroke = level > 0.02 ? color : ''
            path.style.opacity = level > 0.02 ? 0.35 + 0.65 * level : ''
          }
        } else if (model === 'dot_matrix') {
          const lines = textOf(device, native)
          const cells = native.subarray(device.native.from, device.native.from + device.native.count)
          paintDots($('canvas', card), lines[0].length, lines.length, (x, y) => cells[y * lines[0].length + x], LIGHTS[colorOf(device)])
        } else if (model === 'led_matrix') {
          paintDots($('canvas', card), 8, 8, (x, y) => Math.min(1, row[outputs[`glow_${y}${x}`]] || 0), LIGHTS[colorOf(device)])
        } else {
          const screen = screens.get(device.index)
          if (screen) paintPixels($('canvas', card), screen)
          $('canvas', card).style.filter = `brightness(${(DARK + (1 - DARK) * light).toFixed(2)})`
        }
      }
    }
  }
}
