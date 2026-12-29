import { $$, ago, bytes, esc } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { clock, mainOf, pageUrl, rawUrl, thumbUrl, titleOf } from './library.js'

const PREVIEW_WAIT_MS = 400
const lengths = new Map()
const stamp = ({ name, mtime }) => `${name} ${mtime}`
let waiting = null
let shown = null

const timeHtml = file => {
  const seconds = lengths.get(stamp(file))
  return `<span class="work-time" data-file="${esc(file.name)}" data-stamp="${esc(stamp(file))}" ${seconds ? '' : 'hidden'}>${seconds ? clock(Math.round(seconds)) : ''}</span>`
}

export function cardHtml(work) {
  const { name, video, at } = work
  const main = mainOf(work)
  const title = esc(titleOf(name))
  return `<article class="work" data-name="${esc(name)}">
    <a class="work-face" href="${pageUrl(name)}" aria-label="Play ${title}" ${video ? `data-film="${esc(video.name)}"` : ''}>${video ? `<img loading="lazy" alt="" src="${thumbUrl(video)}">` : icon('volume')}${timeHtml(main)}</a>
    <div class="work-foot">
      <a class="work-about" href="${pageUrl(name)}" tabindex="-1"><b title="${title}">${title}</b><small>${ago(at)} · ${bytes(main.size)}</small></a>
      <button class="work-more" data-act="workMenu" data-name="${esc(name)}" title="More" aria-label="More for ${title}">${icon('more')}</button>
    </div>
  </article>`
}

function readLength(badge) {
  const { file, stamp: key } = badge.dataset
  const probe = document.createElement('video')
  const finish = () => {
    if (Number.isFinite(probe.duration)) {
      lengths.set(key, probe.duration)
      badge.textContent = clock(Math.round(probe.duration))
      badge.hidden = false
    }
    probe.onloadedmetadata = probe.onerror = null
    probe.removeAttribute('src')
    probe.load()
  }
  probe.preload = 'metadata'
  probe.muted = true
  probe.onloadedmetadata = probe.onerror = finish
  probe.src = rawUrl(file)
}

const seen = new IntersectionObserver(entries => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue
    seen.unobserve(target)
    readLength(target.querySelector('.work-time'))
  }
})

export function showLengths(host) {
  seen.disconnect()
  for (const badge of $$('.work-time[hidden]', host)) seen.observe(badge.parentElement)
}

function stopPreview() {
  clearTimeout(waiting)
  const film = shown?.querySelector('video')
  if (film) {
    film.removeAttribute('src')
    film.load()
    film.remove()
  }
  shown = null
}

function startPreview(face) {
  const film = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, src: rawUrl(face.dataset.film) })
  film.onplaying = () => film.classList.add('on')
  face.querySelector('img').after(film)
  film.play().catch(() => {})
}

export function bindPreviews(host) {
  stopPreview()
  host.addEventListener('pointerover', ({ target, pointerType }) => {
    const face = target.closest('.work-face[data-film]')
    if (face === shown) return
    stopPreview()
    if (!face || pointerType !== 'mouse' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    shown = face
    waiting = setTimeout(() => face.isConnected && startPreview(face), PREVIEW_WAIT_MS)
  })
  host.addEventListener('pointerleave', stopPreview)
}
