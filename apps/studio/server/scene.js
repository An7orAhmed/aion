const LOOKS = {
  dark: { bg: '#0d1117', bg2: '#17233a', text: '#f4f7fb', muted: '#a9b6c8', accent: '#4cc2ff' },
  light: { bg: '#f7f9fc', bg2: '#dfe9f7', text: '#142033', muted: '#51607a', accent: '#0a6fd6' }
}
const escape = text => String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

const RUNTIME = `
const aion = { ready: null, stage: null, seconds: 0, watchers: [], on: work => aion.watchers.push(work) }
aion.show = async ({ time, caption, word, frame }) => {
  const film = document.getElementById('aion-film')
  if (frame && film) {
    film.src = frame
    await film.decode()
  }
  const label = document.getElementById('aion-caption')
  if (label && label.firstChild.textContent !== caption) {
    label.firstChild.replaceChildren(...caption.trim().split(/(\\s+)/).map((text, i) => i % 2 ? text : Object.assign(document.createElement('i'), { textContent: text })))
    label.hidden = !caption
  }
  if (label) [...label.firstChild.children].forEach((item, i) => item.classList.toggle('lit', i === word))
  for (const item of document.getAnimations()) {
    item.pause()
    item.currentTime = time * 1000
  }
  for (const work of aion.watchers) await work(time)
  if (aion.draw) aion.draw(time)
  if (aion.drawFlat) aion.drawFlat(time)
}
aion.moving = time => Boolean(aion.draw || aion.drawFlat) || aion.watchers.length > 0 || document.getAnimations().some(item => item.effect.getComputedTiming().endTime > time * 1000)
`

const lightOf = hex => [1, 3, 5].reduce((sum, at, i) => sum + (parseInt(hex.slice(at, at + 2), 16) / 255) ** 2.2 * [0.2126, 0.7152, 0.0722][i], 0)
const between = (a, b, k) => `#${[1, 3, 5].map(at => Math.round(parseInt(a.slice(at, at + 2), 16) * (1 - k) + parseInt(b.slice(at, at + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`
const longHex = hex => hex.length === 4 ? `#${[...hex.slice(1)].map(char => char + char).join('')}` : hex

const DARK_LIGHTS = ['dramatic', 'product', 'night', 'neon', 'space', 'sunset']
function inkOver({ world, back }) {
  if (!world) return '#ffffff'
  const last = [world.light].flat().at(-1)
  const tone = world.back || back
  const isDark = tone?.startsWith('#') ? lightOf(longHex(tone)) < 0.3 : DARK_LIGHTS.includes(last?.preset || last) || Boolean(world.floor) || last === 'day'
  return isDark ? '#ffffff' : '#11161d'
}

export function paletteOf({ bg, accent, text, panel }) {
  const [base, spot] = [longHex(bg), longHex(accent)]
  const ink = text ? longHex(text) : lightOf(base) > 0.2 ? '#11161d' : '#f6f8fb'
  return { bg: base, bg2: panel ? longHex(panel) : between(between(base, ink, 0.1), spot, 0.12), text: ink, muted: between(ink, base, 0.35), accent: spot }
}

export function sceneHtml({ scene, look, palette, font, flat, width, height, world, seconds, cues, captions, words: isLit, picture }) {
  const color = palette || LOOKS[look]
  const isLayered = Boolean(flat || world)
  const isOver = Boolean(world || scene.clip || scene.picture)
  const points = scene.points || []
  const room = world && (world.input.world.room || (width > height * 1.2 ? 'left' : 'top'))
  const delays = points.map((_, i) => cues.length === points.length ? cues[i] : i * seconds * 0.8 / points.length)
  const words = `${scene.title ? `<h1>${escape(scene.title)}</h1>` : ''}${scene.text ? `<p>${escape(scene.text)}</p>` : ''}${points.length ? `<ul>${points.map((point, i) => `<li style="animation-delay:${delays[i].toFixed(3)}s">${escape(point)}</li>`).join('')}</ul>` : ''}`
  const body = scene.html ?? `<main class="${world ? `world ${room}` : scene.clip ? 'over' : picture && words ? 'two' : 'one'}">${words ? `<section>${words}</section>` : ''}${picture ? `<figure><img src="${picture}"></figure>` : ''}</main>`
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; font-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<style>
:root{--bg:${color.bg};--panel:${color.bg2};--text:${color.text};--muted:${color.muted};--accent:${color.accent};font-size:${height / 45}px}
*{box-sizing:border-box}
html,body{margin:0;width:100vw;height:100vh;overflow:hidden}
body{background:radial-gradient(circle at 75% 15%,var(--panel),var(--bg) 65%);color:var(--text);font-family:"Avenir Next","Kohinoor Bangla","Noto Sans Bengali",system-ui,sans-serif}
main{position:absolute;inset:0;padding:4rem 5rem 8rem;display:grid;align-items:center;gap:4rem}
main.one{justify-items:center;text-align:center}
main.two{grid-template-columns:1fr 1fr}
main.over{align-items:start;text-shadow:0 .1rem .8rem #000;color:#fff}
main.world{color:#fff;text-shadow:0 .1rem .3rem rgba(0,0,0,.55),0 0 2.4rem rgba(0,0,0,.6);z-index:1}
main.world p{color:#eef2f7}
main.world.left section{max-width:36vw}
main.world.right{justify-items:end}
main.world.right section{max-width:36vw}
main.world.top,main.world.none{align-items:start;justify-items:center;text-align:center}
#aion-world{position:fixed;inset:0;width:100vw;height:100vh;z-index:-1;image-rendering:pixelated}
.aion-tag{position:fixed;left:0;top:0;padding:.45rem 1rem;border-radius:.6rem;background:rgba(10,14,20,.82);color:#fff;font-size:1.6rem;font-weight:600;white-space:nowrap}
.aion-tag::before{content:"";position:absolute;background:rgba(255,255,255,.9)}
.aion-tag.right::before{right:100%;top:50%;width:2.6rem;height:.16rem}
.aion-tag.left::before{left:100%;top:50%;width:2.6rem;height:.16rem}
.aion-tag.up::before{top:100%;left:50%;height:2.6rem;width:.16rem}
h1{font-size:4rem;line-height:1.15;margin:0 0 1.2rem;animation:rise .6s cubic-bezier(.2,.8,.2,1) both}
p{font-size:2rem;line-height:1.45;margin:0;color:var(--muted);animation:rise .6s .2s cubic-bezier(.2,.8,.2,1) both}
.over p{color:#fff}
ul{list-style:none;margin:1rem 0 0;padding:0;text-align:left;display:inline-block}
li{font-size:2.1rem;line-height:1.4;margin:.9rem 0;padding-left:2.2rem;position:relative;animation:rise .5s cubic-bezier(.2,.8,.2,1) both}
li::before{content:"";position:absolute;left:0;top:.95rem;width:1rem;height:1rem;border-radius:50%;background:var(--accent)}
figure{margin:0;min-height:0;height:100%;width:100%;display:grid;place-items:center;overflow:hidden}
figure img{max-width:100%;max-height:100%;object-fit:contain;border-radius:1rem;animation:rise .7s cubic-bezier(.2,.8,.2,1) both}
#aion-film{position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:#000}
#aion-caption{position:fixed;left:0;right:0;bottom:2.6rem;text-align:center;z-index:2147483647}
#aion-caption span{display:inline-block;max-width:80%;padding:.5rem 1.2rem;border-radius:.7rem;background:rgba(0,0,0,.74);color:#fff;font:600 1.8rem/1.4 "Avenir Next","Kohinoor Bangla","Noto Sans Bengali",system-ui,sans-serif}
#aion-caption i{font-style:normal}
${flat ? `${flat.style}:root{--over:${inkOver(scene)};--shade:${lightOf(isOver ? inkOver(scene) : color.text) > 0.4 ? 'rgba(0,0,0,.55)' : 'rgba(255,255,255,.6)'}}` : isLayered ? '#aion-stage{position:fixed;inset:0;overflow:hidden}' : ''}
${scene.back?.startsWith('#') ? `body{background:${scene.back}}` : ''}
${isLit ? '#aion-caption .lit{color:#ffd54a}' : ''}
@keyframes rise{from{opacity:0;transform:translateY(2rem)}}
</style><script>${RUNTIME}aion.seconds=${Number(seconds)}</script></head><body class="${height > width ? 'tall' : 'wide'}">${isLayered ? '<div id="aion-stage">' : ''}${world ? `<canvas id="aion-world"></canvas><script>${world.code}
aion.ready = aionWorld(${JSON.stringify(world.input).replaceAll('<', '\\u003c')}, document.getElementById('aion-world'))</script>` : ''}${scene.clip ? '<img id="aion-film">' : ''}${body}${flat ? `<div id="aion-flat" class="${isOver ? 'over' : 'plain'}"></div><script>${flat.code}
aionFlat(${JSON.stringify(flat.input).replaceAll('<', '\\u003c')})</script>` : ''}${isLayered ? '</div>' : ''}${captions ? '<div id="aion-caption" hidden><span></span></div>' : ''}</body></html>`
}
