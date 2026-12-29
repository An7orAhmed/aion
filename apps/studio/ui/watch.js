import { $, $$, ago, bytes, esc } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { youtubeSlot } from '../../youtube/ui/index.js'
import { flagHtml } from './cards.js'
import { clock, LIBRARY, mainOf, rawUrl, readLines, titleOf } from './library.js'

const saveLink = (item, label) => item ? `<a class="btn" href="${rawUrl(item.name)}&dl=1" download>${icon('download')}${label}</a>` : ''

const lineHtml = ({ text, start }) => `<button class="work-line" data-start="${start}"><time>${clock(start)}</time><span>${esc(text)}</span></button>`

export function watchHtml(work) {
  const { name, video, audio, at } = work
  return `<div class="watch-box"><div class="watch">
    <section class="work-player" data-name="${esc(name)}">
      ${video ? `<video controls autoplay playsinline src="${rawUrl(video.name)}"></video>` : `<div class="work-sound">${icon('volume')}<audio controls autoplay src="${rawUrl(audio.name)}"></audio></div>`}
      <h2>${esc(titleOf(name))}</h2>
      <div class="watch-acts"><span class="muted">${ago(at)} · ${bytes(mainOf(work).size)}</span>
        ${video ? youtubeSlot(`${LIBRARY}/${video.name}`) : ''}${flagHtml(work, 'btn')}${saveLink(video, 'Video')}${saveLink(audio, 'Voice')}<button class="btn icon" data-act="workMenu" data-name="${esc(name)}" title="More" aria-label="More">${icon('more')}</button></div>
      <details class="work-script" open hidden><summary>${icon('list')}Script</summary><div class="work-lines"></div></details>
    </section>
    <aside class="works beside" aria-label="More videos"></aside>
  </div></div>`
}

export async function bindScript(work, main) {
  const lines = await readLines(work).catch(() => [])
  const player = $('.work-player', main)
  if (!lines.length || player?.dataset.name !== work.name) return
  const sound = $('video, audio', player)
  const list = $('.work-lines', player)
  list.innerHTML = lines.map(lineHtml).join('')
  $('.work-script', player).hidden = false
  const rows = $$('.work-line', list)
  let active = -1

  function follow() {
    const next = lines.findLastIndex(({ start }) => start <= sound.currentTime + 0.05)
    if (next === active) return
    rows[active]?.classList.remove('on')
    rows[next]?.classList.add('on')
    active = next
    if (next >= 0 && !list.matches(':hover')) list.scrollTop = rows[next].offsetTop - list.clientHeight / 3
  }

  list.addEventListener('click', ({ target }) => {
    const row = target.closest('.work-line')
    if (!row) return
    sound.currentTime = Number(row.dataset.start)
    sound.play().catch(() => {})
  })
  sound.addEventListener('timeupdate', follow)
  sound.addEventListener('seeked', follow)
}
