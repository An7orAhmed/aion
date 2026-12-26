const LOOKS = {
  dark: { bg: '#0d1117', bg2: '#17233a', text: '#f4f7fb', muted: '#a9b6c8', accent: '#4cc2ff' },
  light: { bg: '#f7f9fc', bg2: '#dfe9f7', text: '#142033', muted: '#51607a', accent: '#0a6fd6' }
}
const escape = text => String(text).replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`)

const RUNTIME = `
const aion = { seconds: 0, watchers: [], on: work => aion.watchers.push(work) }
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
}
aion.moving = time => aion.watchers.length > 0 || document.getAnimations().some(item => item.effect.getComputedTiming().endTime > time * 1000)
`

export function sceneHtml({ scene, look, height, seconds, cues, captions, words: isLit, picture }) {
  const color = LOOKS[look]
  const points = scene.points || []
  const delays = points.map((_, i) => cues.length === points.length ? cues[i] : i * seconds * 0.8 / points.length)
  const words = `${scene.title ? `<h1>${escape(scene.title)}</h1>` : ''}${scene.text ? `<p>${escape(scene.text)}</p>` : ''}${points.length ? `<ul>${points.map((point, i) => `<li style="animation-delay:${delays[i].toFixed(3)}s">${escape(point)}</li>`).join('')}</ul>` : ''}`
  const body = scene.html ?? `<main class="${scene.clip ? 'over' : picture && words ? 'two' : 'one'}">${words ? `<section>${words}</section>` : ''}${picture ? `<figure><img src="${picture}"></figure>` : ''}</main>`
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
${isLit ? '#aion-caption .lit{color:#ffd54a}' : ''}
@keyframes rise{from{opacity:0;transform:translateY(2rem)}}
</style><script>${RUNTIME}aion.seconds=${Number(seconds)}</script></head><body>${scene.clip ? '<img id="aion-film">' : ''}${body}${captions ? '<div id="aion-caption" hidden><span></span></div>' : ''}</body></html>`
}
