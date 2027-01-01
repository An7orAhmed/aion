import { $, $$, ago, bytes, esc, run, safeHref } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { shareSlot } from '../../share/ui/index.js'
import { hasMeta } from '../../share/shared/meta.js'
import { cacheHtml, flagHtml } from './cards.js'
import { clock, coverOf, LIBRARY, mainOf, rawUrl, readLines, readMeta, workTitle } from './library.js'

const TOKEN = /(https?:\/\/[^\s<>()]+)|((?<![:\d])(?:\d{1,2}:)?\d{1,2}:\d{2}(?![:\d]))|((?:^|(?<=[\s(]))#[\p{L}\p{M}\p{N}_]+)/gu
const SHORT_DESC_LINES = 4
const SHORT_DESC_CHARS = 260

const saveLink = (item, label, cover) => item ? `<a class="btn" href="${rawUrl(item.name)}&dl=1" data-act="saveFile" data-path="${esc(`${LIBRARY}/${item.name}`)}" draggable="true" data-drag="${esc(item.name)}"${cover ? ` data-cover="${esc(cover.name)}"` : ''}>${icon('download')}${label}</a>` : ''

const lineHtml = ({ text, start }) => `<button class="work-line" data-start="${start}"><time>${clock(start)}</time><span>${esc(text)}</span></button>`

function toSeconds(token) {
  const parts = token.split(':').map(Number)
  if (parts.length === 2 && parts[1] < 60) return parts[0] * 60 + parts[1]
  if (parts.length === 3 && parts[1] < 60 && parts[2] < 60) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return null
}

function formatDescription(text) {
  let out = ''
  let at = 0
  for (const hit of text.matchAll(TOKEN)) {
    const [full, rawUrlText, timeText, hashText] = hit
    out += esc(text.slice(at, hit.index))
    if (rawUrlText) {
      const clean = rawUrlText.replace(/[.,;:!?)]+$/, '')
      const tail = rawUrlText.slice(clean.length)
      const href = safeHref(clean)
      out += href ? `<a class="work-link" href="${esc(href)}" target="_blank" rel="noreferrer">${esc(clean)}</a>${esc(tail)}` : esc(rawUrlText)
    } else if (timeText) {
      const seconds = toSeconds(timeText)
      out += seconds == null ? esc(timeText) : `<button type="button" class="work-ts" data-start="${seconds}">${esc(timeText)}</button>`
    } else if (hashText) {
      out += `<span class="work-hash">${esc(hashText)}</span>`
    } else {
      out += esc(full)
    }
    at = hit.index + full.length
  }
  return out + esc(text.slice(at))
}

function copyBtn(kind, label, glyph = 'copy') {
  return `<button type="button" class="btn sm" data-copy="${kind}">${icon(glyph)}${label}</button>`
}

function metaHtml(meta, hasThumb) {
  const copies = [
    meta.title ? copyBtn('title', 'Title') : '',
    meta.description ? copyBtn('description', 'Description') : '',
    meta.tags.length ? copyBtn('tags', 'Tags') : '',
    meta.hashtags.length ? copyBtn('hashtags', 'Hashtags') : '',
    meta.facebook ? copyBtn('facebook', 'Facebook', 'facebook') : '',
    meta.linkedin ? copyBtn('linkedin', 'LinkedIn', 'linkedin') : '',
    hasThumb ? copyBtn('thumbnail', 'Thumbnail', 'image') : ''
  ].filter(Boolean)
  const isLong = meta.description && (meta.description.split('\n').length > SHORT_DESC_LINES || meta.description.length > SHORT_DESC_CHARS)
  const desc = meta.description ? `<div class="work-desc${isLong ? ' collapsed' : ''}">${formatDescription(meta.description)}</div>${isLong ? '<button type="button" class="work-toggle" aria-expanded="false">Show more</button>' : ''}` : ''
  const chips = [
    ...meta.hashtags.map(tag => `<span class="work-tag hash">${esc(tag)}</span>`),
    ...meta.tags.map(tag => `<span class="work-tag">${esc(tag)}</span>`)
  ]
  const tags = chips.length ? `<div class="work-tags${meta.description ? '' : ' solo'}">${chips.join('')}</div>` : ''
  return `${copies.length ? `<div class="work-meta-head">${copies.join('')}</div>` : ''}${desc}${tags}`
}

export function watchHtml(work) {
  const { name, video, audio, at } = work
  const cover = coverOf(work)
  return `<div class="watch-box"><div class="watch">
    <section class="work-player" data-name="${esc(name)}">
      ${video ? `<video controls autoplay playsinline${cover ? ` poster="${rawUrl(cover.name)}"` : ''} src="${rawUrl(video.name)}"></video>` : `<div class="work-sound">${icon('volume')}<audio controls autoplay src="${rawUrl(audio.name)}"></audio></div>`}
      <h2>${esc(workTitle(work))}</h2>
      <div class="watch-acts"><span class="muted">${ago(at)} · ${bytes(mainOf(work).size)}</span>
        ${video ? shareSlot(`${LIBRARY}/${video.name}`) : ''}${flagHtml(work, 'btn', true)}${cacheHtml(work, 'btn work-cache-btn', true)}${saveLink(video, 'Video', cover)}${saveLink(audio, 'Voice')}<button class="btn icon" data-act="workMenu" data-name="${esc(name)}" title="More" aria-label="More">${icon('more')}</button></div>
      <div class="work-meta" hidden></div>
      <details class="work-script" open hidden><summary>${icon('list')}Script</summary><div class="work-lines"></div></details>
    </section>
    <aside class="works beside" aria-label="More videos"></aside>
  </div></div>`
}

export async function bindMeta(work, main, onCopyThumb) {
  let meta
  try {
    meta = await readMeta(work)
  } catch {
    const player = $('.work-player', main)
    if (player?.dataset.name !== work.name) return
    const box = $('.work-meta', player)
    box.innerHTML = '<p class="muted work-meta-err">Could not load video details</p>'
    box.hidden = false
    return
  }
  const player = $('.work-player', main)
  if (!hasMeta(meta) || player?.dataset.name !== work.name) return
  if (meta.title) $('h2', player).textContent = meta.title
  const box = $('.work-meta', player)
  box.innerHTML = metaHtml(meta, Boolean(work.cover || work.video))
  box.hidden = false
  const sound = $('video, audio', player)
  const values = {
    title: [meta.title, 'Title copied'],
    description: [meta.description, 'Description copied'],
    tags: [meta.tags.join(', '), 'Tags copied'],
    hashtags: [meta.hashtags.join(' '), 'Hashtags copied'],
    facebook: [meta.facebook, 'Facebook text copied'],
    linkedin: [meta.linkedin, 'LinkedIn text copied']
  }
  box.addEventListener('click', ({ target }) => {
    const ts = target.closest('.work-ts')
    if (ts && sound) {
      sound.currentTime = Number(ts.dataset.start)
      sound.play().catch(() => {})
      return
    }
    const toggle = target.closest('.work-toggle')
    if (toggle) {
      const desc = $('.work-desc', box)
      const isOpen = !desc.classList.toggle('collapsed')
      toggle.textContent = isOpen ? 'Show less' : 'Show more'
      toggle.setAttribute('aria-expanded', String(isOpen))
      return
    }
    const copy = target.closest('[data-copy]')
    if (copy) {
      if (copy.dataset.copy === 'thumbnail') {
        onCopyThumb?.(work).catch(() => {})
        return
      }
      const entry = values[copy.dataset.copy]
      if (entry?.[0]) run(navigator.clipboard.writeText(entry[0]), entry[1]).catch(() => {})
    }
  })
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
