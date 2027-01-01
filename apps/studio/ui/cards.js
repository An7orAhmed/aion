import { $$, ago, bytes, esc } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { clock, coverOf, LIBRARY, mainOf, pageUrl, rawUrl, thumbUrl, workTitle } from './library.js'

const TALL_THUMB_WIDTH = 1600
const PREVIEW_WAIT_MS = 400
const MIME = { mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav' }
const lengths = new Map()
const stamp = ({ name, mtime }) => `${name} ${mtime}`
const mimeOf = name => MIME[name.split('.').pop()?.toLowerCase()] || 'application/octet-stream'
let waiting = null
let shown = null

const timeHtml = file => {
  const seconds = lengths.get(stamp(file))
  return `<span class="work-time" data-file="${esc(file.name)}" data-stamp="${esc(stamp(file))}" ${seconds ? '' : 'hidden'}>${seconds ? clock(Math.round(seconds)) : ''}</span>`
}

const flagFace = (isUploaded, labeled) => ({
  html: labeled ? `${icon(isUploaded ? 'check' : 'upload')}<span>${isUploaded ? 'Uploaded' : 'Mark uploaded'}</span>` : icon(isUploaded ? 'check' : 'upload'),
  title: isUploaded ? 'Uploaded, press to remove the mark' : 'Mark as uploaded'
})

export function flagHtml({ name, video, isUploaded = false }, classes = 'work-flag', labeled = false) {
  if (!video) return ''
  const { html, title } = flagFace(isUploaded, labeled)
  return `<button class="${classes}" data-act="workUploaded" data-name="${esc(name)}"${labeled ? ' data-labeled="1"' : ''} aria-pressed="${isUploaded}" title="${title}" aria-label="${title}">${html}</button>`
}

export function cacheHtml({ name, video, resourceBytes = 0 }, classes = 'work-cache', labeled = false) {
  if (!video || !resourceBytes) return ''
  const size = bytes(resourceBytes)
  const title = `Cache resources (${size}), press to clear`
  const html = labeled ? `${icon('broom')}<span>${size}</span>` : icon('broom')
  return `<button class="${classes}" data-act="workClean" data-name="${esc(name)}" title="${title}" aria-label="${title}">${html}</button>`
}

export function drawFlags({ name, isUploaded }) {
  for (const flag of $$('[data-act="workUploaded"]').filter(({ dataset }) => dataset.name === name)) {
    const { html, title } = flagFace(isUploaded, Boolean(flag.dataset.labeled))
    flag.innerHTML = html
    flag.title = title
    flag.setAttribute('aria-label', title)
    flag.setAttribute('aria-pressed', isUploaded)
  }
}

export function cardHtml(work, isTallFace = false) {
  const { name, video, tallCover, at } = work
  const cover = coverOf(work)
  const main = mainOf(work)
  const picture = isTallFace ? tallCover || video : work.cover || video
  const title = esc(workTitle(work))
  const badges = `${cacheHtml(work)}${flagHtml(work)}`
  return `<article class="work" data-name="${esc(name)}">
    <a class="work-face" href="${pageUrl(name)}" draggable="true" data-drag="${esc(main.name)}"${cover ? ` data-cover="${esc(cover.name)}"` : ''} aria-label="Play ${title}" ${video ? `data-film="${esc(video.name)}"` : ''}>${picture ? `<img loading="lazy" draggable="false" alt="" src="${thumbUrl(picture, isTallFace && tallCover ? TALL_THUMB_WIDTH : undefined)}">` : icon('volume')}${timeHtml(main)}</a>
    ${badges ? `<div class="work-badges">${badges}</div>` : ''}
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

export function bindDragOut(host) {
  host.addEventListener('dragstart', event => {
    const source = event.target.closest('[data-drag]')
    if (!source) return
    stopPreview()
    const file = source.dataset.drag
    const cover = source.dataset.cover || ''
    if (typeof window.__aionDragFile === 'function') {
      event.preventDefault()
      window.__aionDragFile(`${LIBRARY}/${file}`, cover ? `${LIBRARY}/${cover}` : null).catch(() => {})
      return
    }
    const url = `${location.origin}${rawUrl(file)}&dl=1`
    const base = file.split('/').pop()
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData('DownloadURL', `${mimeOf(file)}:${base}:${url}`)
    event.dataTransfer.setData('text/uri-list', url)
    const img = source.querySelector('img')
    if (img?.complete && img.naturalWidth > 0) event.dataTransfer.setDragImage(img, img.clientWidth / 2, img.clientHeight / 2)
  })
}
