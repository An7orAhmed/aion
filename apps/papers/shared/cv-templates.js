export const CV_TEMPLATES = [
  { id: 'classic', label: 'Classic', tag: 'ATS clean', photo: false },
  { id: 'modern', label: 'Modern', tag: 'Accent bar', photo: true },
  { id: 'executive', label: 'Executive', tag: 'Two column', photo: true },
  { id: 'minimal', label: 'Minimal', tag: 'Editorial', photo: false },
  { id: 'tech', label: 'Tech', tag: 'Engineer', photo: true }
]

export const CV_ACCENTS = [
  { id: 'blue', label: 'Blue', hex: '#2468d8', soft: '#eef4fd', dark: '#1a4999' },
  { id: 'slate', label: 'Slate', hex: '#334155', soft: '#f1f5f9', dark: '#1e293b' },
  { id: 'emerald', label: 'Emerald', hex: '#0f766e', soft: '#ecfdf5', dark: '#115e59' },
  { id: 'amber', label: 'Amber', hex: '#b45309', soft: '#fffbeb', dark: '#92400e' },
  { id: 'crimson', label: 'Crimson', hex: '#be123c', soft: '#fff1f2', dark: '#9f1239' },
  { id: 'violet', label: 'Violet', hex: '#6d28d9', soft: '#f5f3ff', dark: '#5b21b6' }
]

export const CV_PHOTO_MODES = ['auto', 'show', 'hide']
export const CV_TEMPLATE_IDS = CV_TEMPLATES.map(({ id }) => id)
export const CV_ACCENT_IDS = CV_ACCENTS.map(({ id }) => id)

const TEMPLATE_MAP = Object.fromEntries(CV_TEMPLATES.map(item => [item.id, item]))
const ACCENT_MAP = Object.fromEntries(CV_ACCENTS.map(item => [item.id, item]))
const DATA_PHOTO = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]{16,3000000}$/
const LOCAL_PHOTO = /^\/api\/personal\/picture\?kind=profile(?:&at=\d+)?$/

export const escapeCv = text => String(text ?? '').replace(/[&<>"']/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[mark]))

export const pickTemplate = id => TEMPLATE_MAP[id] || TEMPLATE_MAP.classic
export const pickAccent = id => ACCENT_MAP[id] || ACCENT_MAP.blue

export function safePhotoSrc(src) {
  const value = String(src || '').trim()
  if (!value) return ''
  return DATA_PHOTO.test(value) || LOCAL_PHOTO.test(value) ? value : ''
}

function shouldShowPhoto(template, photoMode, photoSrc) {
  if (!photoSrc || photoMode === 'hide') return false
  if (photoMode === 'show') return true
  return Boolean(template.photo)
}

function entryHtml(entry, isTech) {
  if (typeof entry === 'string') return `<p class="rc-p">${escapeCv(entry)}</p>`
  const { what = '', where = '', when = '', points = [], tags = [] } = entry
  const meta = where ? `<span class="rc-where">${escapeCv(where)}</span>` : ''
  const date = when ? `<span class="rc-when">${escapeCv(when)}</span>` : ''
  const list = points.length ? `<ul class="rc-points">${points.map(point => `<li>${escapeCv(point)}</li>`).join('')}</ul>` : ''
  const chips = isTech && tags.length ? `<div class="rc-tags">${tags.map(tag => `<span class="rc-tag">${escapeCv(tag)}</span>`).join('')}</div>` : ''
  return `<article class="rc-item"><div class="rc-item-top"><div class="rc-item-head"><b>${escapeCv(what)}</b>${meta}</div>${date}</div>${list}${chips}</article>`
}

function sectionHtml({ title, items = [] }, isTech) {
  if (!items.length) return ''
  return `<section class="rc-sec"><h2>${escapeCv(title)}</h2><div class="rc-items">${items.map(item => entryHtml(item, isTech)).join('')}</div></section>`
}

function skillsHtml({ skills = [], skillGroups = [] }, templateId) {
  if (!skills.length) return ''
  if (templateId === 'executive' && skillGroups.length) {
    return `<section class="rc-sec"><h2>Skills</h2>${skillGroups.map(({ group, items }) => `<div class="rc-sg"><h3>${escapeCv(group)}</h3><div class="rc-bars">${items.map(({ name, level }) => `<div class="rc-bar"><span>${escapeCv(name)}</span><i class="rc-track"><em style="width:${Math.min(5, Math.max(1, Number(level) || 3)) * 20}%"></em></i></div>`).join('')}</div></div>`).join('')}</section>`
  }
  if ((templateId === 'tech' || templateId === 'modern') && skillGroups.length) {
    return `<section class="rc-sec"><h2>Skills</h2><div class="rc-sgrid">${skillGroups.map(({ group, items }) => `<div class="rc-sgroup"><h3>${escapeCv(group)}</h3><div class="rc-pills">${items.map(({ name }) => `<span class="rc-pill">${escapeCv(name)}</span>`).join('')}</div></div>`).join('')}</div></section>`
  }
  if (templateId === 'modern' || templateId === 'tech') {
    return `<section class="rc-sec"><h2>Skills</h2><div class="rc-pills">${skills.map(name => `<span class="rc-pill">${escapeCv(name)}</span>`).join('')}</div></section>`
  }
  return `<section class="rc-sec"><h2>Skills</h2><p class="rc-skills-line">${skills.map(escapeCv).join(', ')}</p></section>`
}

function photoHtml(src, name) {
  return src ? `<img class="rc-photo" src="${escapeCv(src)}" alt="${escapeCv(name)}">` : ''
}

export function renderCvMarkup(cv = {}, options = {}) {
  const tpl = pickTemplate(options.template || cv.template)
  const acc = pickAccent(options.accent || cv.accent)
  const photoMode = CV_PHOTO_MODES.includes(options.photoMode || cv.photoMode) ? (options.photoMode || cv.photoMode) : 'auto'
  const photoSrc = shouldShowPhoto(tpl, photoMode, safePhotoSrc(options.photo ?? cv.photo)) ? safePhotoSrc(options.photo ?? cv.photo) : ''
  const name = cv.name || 'Your Name'
  const title = cv.title || ''
  const about = cv.about || ''
  const contact = Array.isArray(cv.contact) ? cv.contact.filter(Boolean) : []
  const sections = Array.isArray(cv.sections) ? cv.sections : []
  const skills = Array.isArray(cv.skills) ? cv.skills : []
  const skillGroups = Array.isArray(cv.skillGroups) ? cv.skillGroups : []
  const isTech = tpl.id === 'tech'
  const styleVar = `--rc-accent:${acc.hex};--rc-soft:${acc.soft};--rc-dark:${acc.dark}`

  if (tpl.id === 'executive') {
    const sideTitles = new Set(['Education', 'Certificates'])
    const mainSecs = sections.filter(({ title: head }) => !sideTitles.has(head))
    const sideSecs = sections.filter(({ title: head }) => sideTitles.has(head))
    const contactHtml = contact.length ? `<section class="rc-sec"><h2>Contact</h2><ul class="rc-contact-list">${contact.map(item => `<li>${escapeCv(item)}</li>`).join('')}</ul></section>` : ''
    return `<div class="rc-sheet" data-tpl="executive" style="${styleVar}">
      <div class="rc-exec-grid">
        <aside class="rc-side">
          ${photoHtml(photoSrc, name)}
          <div class="rc-side-id"><h1>${escapeCv(name)}</h1>${title ? `<p class="rc-role">${escapeCv(title)}</p>` : ''}</div>
          ${contactHtml}
          ${sideSecs.map(sec => sectionHtml(sec, false)).join('')}
          ${skillsHtml({ skills, skillGroups }, 'executive')}
        </aside>
        <main class="rc-main">
          ${about ? `<section class="rc-sec rc-about-sec"><h2>Summary</h2><p class="rc-about">${escapeCv(about)}</p></section>` : ''}
          ${mainSecs.map(sec => sectionHtml(sec, false)).join('')}
        </main>
      </div>
    </div>`
  }

  const contactRow = contact.length ? `<div class="rc-contact">${contact.map(item => `<span>${escapeCv(item)}</span>`).join('')}</div>` : ''
  const head = `<header class="rc-head ${photoSrc ? 'has-photo' : ''}">
    <div class="rc-id">
      <h1>${escapeCv(name)}</h1>
      ${title ? `<p class="rc-role">${escapeCv(title)}</p>` : ''}
      ${contactRow}
    </div>
    ${photoHtml(photoSrc, name)}
  </header>`

  const summary = about ? `<section class="rc-sec rc-about-sec">${tpl.id === 'classic' ? '' : '<h2>Profile</h2>'}<p class="rc-about">${escapeCv(about)}</p></section>` : ''
  const body = `${summary}${sections.map(sec => sectionHtml(sec, isTech)).join('')}${skillsHtml({ skills, skillGroups }, tpl.id)}`
  return `<div class="rc-sheet" data-tpl="${tpl.id}" style="${styleVar}">${head}<div class="rc-body">${body}</div></div>`
}

export const CV_SHEET_CSS = `
.rc-sheet{--rc-accent:#2468d8;--rc-soft:#eef4fd;--rc-dark:#1a4999;display:block;width:100%;background:#fff;color:#18191b;font:13.5px/1.5 -apple-system,"Segoe UI",Roboto,"Inter","Noto Sans",sans-serif;box-sizing:border-box;text-align:left;overflow-wrap:anywhere}
.rc-sheet *,.rc-sheet *::before,.rc-sheet *::after{box-sizing:border-box}
.rc-sheet h1{margin:0;font-size:26px;line-height:1.15;letter-spacing:-.02em;color:#111214}
.rc-sheet h2{margin:0 0 8px;font-size:12.5px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--rc-accent);break-after:avoid}
.rc-sheet h3{margin:0 0 4px;font-size:11.5px;font-weight:650;color:#3f434a;display:block;text-transform:none;letter-spacing:0}
.rc-sheet p{margin:0}
.rc-head{display:flex;align-items:center;justify-content:space-between;gap:18px;margin-bottom:16px}
.rc-id{flex:1;min-width:0}
.rc-role{margin-top:3px;font-size:14.5px;font-weight:500;color:#4a4e57}
.rc-contact{display:flex;flex-wrap:wrap;gap:4px 12px;margin-top:8px;font-size:12px;color:#4a4e57}
.rc-contact span{position:relative}
.rc-photo{width:76px;height:76px;border-radius:50%;object-fit:cover;flex:none;border:2px solid var(--rc-soft)}
.rc-body{display:flex;flex-direction:column;gap:14px}
.rc-sec{display:flex;flex-direction:column;gap:4px}
.rc-about{color:#2c2f36;font-size:13px;line-height:1.55}
.rc-items{display:flex;flex-direction:column;gap:10px}
.rc-item{break-inside:avoid}
.rc-item-top{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.rc-item-head{flex:1;min-width:0}
.rc-item-head b{font-size:13.5px;font-weight:650;color:#111214}
.rc-where{color:#4a4e57;font-size:13px}
.rc-where::before{content:" · ";color:#9aa0aa}
.rc-when{flex:none;font-size:11.5px;font-weight:500;color:#5a606c;white-space:nowrap}
.rc-points{margin:4px 0 0;padding-left:16px;color:#2c2f36;font-size:12.6px;line-height:1.48}
.rc-points li{margin-bottom:2px}
.rc-skills-line{font-size:12.6px;line-height:1.55;color:#2c2f36}
.rc-pills{display:flex;flex-wrap:wrap;gap:5px}
.rc-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:var(--rc-soft);color:var(--rc-dark);font-size:11.5px;font-weight:500}
.rc-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}
.rc-tag{padding:1px 6px;border-radius:4px;background:#f3f4f6;border:1px solid #e5e7eb;color:#374151;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace}
.rc-sgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px}
.rc-sgroup{break-inside:avoid}

.rc-sheet[data-tpl="classic"]{padding:28px 32px}
.rc-sheet[data-tpl="classic"] .rc-head{padding-bottom:12px;border-bottom:2px solid var(--rc-accent)}
.rc-sheet[data-tpl="classic"] h2{padding-bottom:4px;border-bottom:1px solid #e2e4e8;color:#111214}
.rc-sheet[data-tpl="classic"] .rc-contact span:not(:last-child)::after{content:" ·";margin-left:10px;color:#b0b5be}

.rc-sheet[data-tpl="modern"]{padding:0 0 26px}
.rc-sheet[data-tpl="modern"] .rc-head{margin:0 0 18px;padding:24px 30px;background:linear-gradient(135deg,var(--rc-accent),var(--rc-dark));color:#fff}
.rc-sheet[data-tpl="modern"] .rc-head h1,.rc-sheet[data-tpl="modern"] .rc-role,.rc-sheet[data-tpl="modern"] .rc-contact{color:#fff}
.rc-sheet[data-tpl="modern"] .rc-role{opacity:.92}
.rc-sheet[data-tpl="modern"] .rc-contact span{padding:2px 8px;border-radius:999px;background:rgba(255,255,255,.16);font-size:11.5px}
.rc-sheet[data-tpl="modern"] .rc-photo{width:82px;height:82px;border:3px solid rgba(255,255,255,.45)}
.rc-sheet[data-tpl="modern"] .rc-body{padding:0 30px}
.rc-sheet[data-tpl="modern"] h2{display:flex;align-items:center;gap:8px;padding-left:10px;border-left:3px solid var(--rc-accent)}

.rc-sheet[data-tpl="executive"]{padding:0}
.rc-exec-grid{display:grid;grid-template-columns:230px minmax(0,1fr);min-height:100%}
.rc-side{padding:24px 18px;background:var(--rc-soft);border-right:1px solid rgba(15,23,42,.08);display:flex;flex-direction:column;gap:14px}
.rc-side .rc-photo{width:88px;height:88px;border:3px solid #fff;box-shadow:0 4px 12px rgba(0,0,0,.1)}
.rc-side-id h1{font-size:21px;color:var(--rc-dark)}
.rc-side-id .rc-role{font-size:12.5px;color:#334155;margin-top:3px}
.rc-side h2{font-size:11px;margin-bottom:6px;padding-bottom:3px;border-bottom:1px solid rgba(15,23,42,.12)}
.rc-contact-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:4px;font-size:11.5px;color:#334155}
.rc-side .rc-item-top{flex-direction:column;gap:1px}
.rc-side .rc-where::before{content:"";margin:0}
.rc-side .rc-where{display:block;font-size:11.5px}
.rc-side .rc-points{font-size:11.5px;padding-left:14px}
.rc-sg{margin-bottom:6px}
.rc-bars{display:flex;flex-direction:column;gap:4px}
.rc-bar{display:flex;flex-direction:column;gap:2px;font-size:11.2px;color:#1e293b}
.rc-track{display:block;height:4px;border-radius:99px;background:rgba(15,23,42,.12);overflow:hidden}
.rc-track em{display:block;height:100%;border-radius:99px;background:var(--rc-accent)}
.rc-main{padding:24px 26px;display:flex;flex-direction:column;gap:14px}
.rc-main h2{padding-bottom:4px;border-bottom:1.5px solid var(--rc-soft)}

.rc-sheet[data-tpl="minimal"]{padding:30px 34px;font-family:-apple-system,"Segoe UI",Roboto,"Inter",sans-serif}
.rc-sheet[data-tpl="minimal"] .rc-head{margin-bottom:18px;padding-bottom:14px;border-bottom:1px solid #e5e7eb}
.rc-sheet[data-tpl="minimal"] h1{font-family:Georgia,"Times New Roman",serif;font-weight:700;font-size:28px;letter-spacing:-.01em}
.rc-sheet[data-tpl="minimal"] .rc-role{font-size:14px;color:var(--rc-accent);font-weight:500}
.rc-sheet[data-tpl="minimal"] h2{font-size:11px;letter-spacing:.14em;color:#6b7280;margin-bottom:8px}
.rc-sheet[data-tpl="minimal"] .rc-sec{padding-top:10px;border-top:1px solid #f0f1f3}
.rc-sheet[data-tpl="minimal"] .rc-about-sec{padding-top:0;border-top:0}
.rc-sheet[data-tpl="minimal"] .rc-contact span:not(:last-child)::after{content:" /";margin-left:10px;color:#d1d5db}

.rc-sheet[data-tpl="tech"]{padding:22px 26px}
.rc-sheet[data-tpl="tech"] .rc-head{padding:16px 18px;border-radius:10px;background:#111318;color:#f4f5f7;margin-bottom:16px;border-left:4px solid var(--rc-accent)}
.rc-sheet[data-tpl="tech"] .rc-head h1{color:#fff;font-size:23px}
.rc-sheet[data-tpl="tech"] .rc-role{color:#a8b3cf;font:500 12.5px/1.4 ui-monospace,Menlo,Consolas,monospace;margin-top:4px}
.rc-sheet[data-tpl="tech"] .rc-contact{color:#d1d6e3;font:11.2px/1.4 ui-monospace,Menlo,Consolas,monospace;gap:4px 10px}
.rc-sheet[data-tpl="tech"] .rc-photo{width:70px;height:70px;border-radius:10px;border:2px solid var(--rc-accent)}
.rc-sheet[data-tpl="tech"] h2{font:700 11.5px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.08em;color:var(--rc-accent);padding-bottom:4px;border-bottom:1px dashed #d5d9e2}
.rc-sheet[data-tpl="tech"] .rc-when{font:500 11px/1.3 ui-monospace,Menlo,Consolas,monospace;padding:1px 6px;border-radius:4px;background:var(--rc-soft);color:var(--rc-dark)}
.rc-sheet[data-tpl="tech"] .rc-pill{border-radius:5px;font:500 11px/1.35 ui-monospace,Menlo,Consolas,monospace}

@media print{
  @page{size:A4;margin:12mm}
  body{margin:0;padding:0;max-width:none}
  .rc-sheet{width:100%}
  .rc-sheet[data-tpl="classic"],.rc-sheet[data-tpl="minimal"],.rc-sheet[data-tpl="tech"]{padding:0}
  .rc-sheet[data-tpl="modern"]{padding:0}
  .rc-sheet[data-tpl="modern"] .rc-head{border-radius:8px;padding:18px 22px}
  .rc-sheet[data-tpl="modern"] .rc-body{padding:0 2px}
  .rc-sheet[data-tpl="executive"] .rc-exec-grid{grid-template-columns:205px minmax(0,1fr)}
  .rc-sheet[data-tpl="executive"] .rc-side{padding:16px 14px;border-radius:8px}
  .rc-sheet[data-tpl="executive"] .rc-main{padding:8px 0 8px 18px}
}
`

export function renderCvDocument(cv, options = {}) {
  const title = `CV ${String(cv?.name || '').replace(/\s+/g, ' ').trim()}`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeCv(title)}</title><style>html,body{margin:0;padding:0;background:#fff}${CV_SHEET_CSS}</style></head>
<body>${renderCvMarkup(cv, options)}</body></html>`
}
