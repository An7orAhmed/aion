import { CHAR_WIDTH } from './print.js'

const POINTS = 72 / 25.4
const CURVE = 0.5523
const CAPTION_SIZE = 2.5
const CAPTION_COLOR = '#777777'
const WIN_ANSI = { '€': 128, '‚': 130, 'ƒ': 131, '„': 132, '…': 133, '†': 134, '‡': 135, '‰': 137, '‹': 139, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153, '›': 155 }
const SYMBOLS = { 'Ω': 87, 'Δ': 68, 'Σ': 83, 'Φ': 70, 'α': 97, 'β': 98, 'π': 112, 'θ': 113, 'λ': 108, 'φ': 102, '→': 174, '←': 172, '↑': 173, '↓': 175, '↔': 171, '≤': 163, '≥': 179, '≠': 185, '≈': 187, '∞': 165, '√': 214, '−': 45 }
const SAME = { '\u2126': 'Ω', '\u03bc': 'µ' }

const num = value => String(Math.round(value * 10000) / 10000)
const xml = text => text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
const rgb = hex => [1, 3, 5].map(at => num(parseInt(hex.slice(at, at + 2), 16) / 255)).join(' ')
const hexByte = code => code.toString(16).padStart(2, '0')

function textRuns(text) {
  const runs = []
  ;[...text].forEach((source, index) => {
    const char = SAME[source] || source
    const point = char.codePointAt(0)
    const symbol = SYMBOLS[char]
    const code = symbol ?? WIN_ANSI[char] ?? ((point >= 32 && point < 127) || (point > 160 && point < 256) ? point : 63)
    const font = symbol ? 'F2' : 'F1'
    const last = runs.at(-1)
    if (last && last.font === font && font === 'F1') last.hex += hexByte(code)
    else runs.push({ font, index, hex: hexByte(code) })
  })
  return runs
}

function textCommands({ x, y, text, size, fill, flip }, up = -1) {
  const way = flip ? -1 : 1
  return textRuns(text).map(run => `BT ${rgb(fill)} rg /${run.font} ${num(size)} Tf ${way} 0 0 ${up} ${num(x + way * run.index * size * CHAR_WIDTH)} ${num(y)} Tm <${run.hex}> Tj ET`).join('\n')
}

function circlePath({ x, y, r }) {
  const c = r * CURVE
  const curve = (...values) => `${values.map(num).join(' ')} c`
  return [
    `${num(x + r)} ${num(y)} m`,
    curve(x + r, y + c, x + c, y + r, x, y + r),
    curve(x - c, y + r, x - r, y + c, x - r, y),
    curve(x - r, y - c, x - c, y - r, x, y - r),
    curve(x + c, y - r, x + r, y - c, x + r, y),
    'h'
  ].join(' ')
}

const ringPath = (ring, closed) => ring.map(([x, y], index) => `${num(x)} ${num(y)} ${index ? 'l' : 'm'}`).join(' ') + (closed ? ' h' : '')

function pdfCommands(op) {
  if (op.t === 'text') return textCommands(op)
  const path = op.t === 'circle' ? circlePath(op) : op.rings.map(ring => ringPath(ring, op.closed)).join('\n')
  return op.fill ? `${rgb(op.fill)} rg ${path} f*` : `${rgb(op.stroke)} RG ${num(op.width)} w ${path} S`
}

async function deflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

function placement({ x, y, scale, mirror }, frame) {
  return { a: mirror ? -scale : scale, e: mirror ? x + scale * (frame.x + frame.w) : x - scale * frame.x, f: y - scale * frame.y }
}

export async function renderPdf({ forms }, layout, title, { print = false } = {}) {
  const encoder = new TextEncoder()
  const objects = []
  const reserve = () => objects.push(null)
  const set = (id, text) => { objects[id - 1] = [encoder.encode(text)] }
  const setStream = async (id, dict, text) => {
    const data = await deflate(encoder.encode(text))
    objects[id - 1] = [encoder.encode(`<< ${dict} /Filter /FlateDecode /Length ${data.length} >>\nstream\n`), data, encoder.encode('\nendstream')]
  }
  const [catalog, tree, info, courier, symbol] = Array.from({ length: 5 }, reserve)
  set(courier, '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>')
  set(symbol, '<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>')
  const fonts = `/Font << /F1 ${courier} 0 R /F2 ${symbol} 0 R >>`
  const items = layout.pages.flatMap(page => page.items)
  const formIds = new Map()
  for (const name of new Set(items.map(item => item.form))) {
    const { clip, ops } = forms[name]
    const id = reserve()
    formIds.set(name, id)
    const box = [clip.x, clip.y, clip.x + clip.w, clip.y + clip.h].map(num).join(' ')
    await setStream(id, `/Type /XObject /Subtype /Form /BBox [${box}] /Group << /S /Transparency >> /Resources << ${fonts} >>`, ['1 J 1 j', ...ops.map(pdfCommands)].join('\n'))
  }
  const alphas = [...new Set(items.map(item => item.alpha))]
  const states = `/ExtGState << ${alphas.map((alpha, index) => `/A${index} << /ca ${num(alpha)} /CA ${num(alpha)} >>`).join(' ')} >>`
  const xobjects = `/XObject << ${[...formIds].map(([, id]) => `/X${id} ${id} 0 R`).join(' ')} >>`
  const pageIds = []
  for (const page of layout.pages) {
    const [width, height] = page.paper
    const [pageId, contentId] = [reserve(), reserve()]
    pageIds.push(pageId)
    const draws = page.items.map(item => {
      const { a, e, f } = placement(item, item.frame || layout.frame)
      const matrix = [a * POINTS, 0, 0, -item.scale * POINTS, e * POINTS, (height - f) * POINTS].map(num).join(' ')
      return `q /A${alphas.indexOf(item.alpha)} gs ${matrix} cm /X${formIds.get(item.form)} Do Q`
    })
    const caption = page.plain ? '' : textCommands({ x: 8 * POINTS, y: 4 * POINTS, text: page.title, size: CAPTION_SIZE * POINTS, fill: CAPTION_COLOR }, 1)
    const marks = page.marks?.length ? `q 1 J ${num(POINTS)} 0 0 ${num(-POINTS)} 0 ${num(height * POINTS)} cm ${page.marks.map(op => pdfCommands(op)).join('\n')} Q` : ''
    await setStream(contentId, '', [...draws, marks, caption].join('\n'))
    set(pageId, `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${num(width * POINTS)} ${num(height * POINTS)}] /Resources << ${fonts} ${states} ${xobjects} >> /Contents ${contentId} 0 R >>`)
  }
  set(tree, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] >>`)
  set(catalog, `<< /Type /Catalog /Pages ${tree} 0 R${layout.actual ? ' /ViewerPreferences << /PrintScaling /None >>' : ''}${print ? ' /OpenAction << /S /Named /N /Print >>' : ''} >>`)
  const utf16 = [0xfeff, ...Array.from({ length: title.length }, (_, index) => title.charCodeAt(index))].map(code => code.toString(16).padStart(4, '0')).join('')
  set(info, `<< /Title <${utf16}> /Producer (Agent Hub) >>`)

  const chunks = [encoder.encode('%PDF-1.4\n'), new Uint8Array([37, 226, 227, 207, 211, 10])]
  let size = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const write = chunk => {
    chunks.push(chunk)
    size += chunk.length
  }
  const offsets = objects.map((parts, index) => {
    const offset = size
    write(encoder.encode(`${index + 1} 0 obj\n`))
    parts.forEach(write)
    write(encoder.encode('\nendobj\n'))
    return offset
  })
  const start = size
  write(encoder.encode(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`))
  return new Blob(chunks, { type: 'application/pdf' })
}

function svgShape(op) {
  if (op.t === 'text') return `<text transform="translate(${num(op.x)} ${num(op.y)})${op.flip ? ' scale(-1 1)' : ''}" font-size="${num(op.size)}" textLength="${num([...op.text].length * op.size * CHAR_WIDTH)}" fill="${op.fill}">${xml(op.text)}</text>`
  const paint = op.fill ? `fill="${op.fill}" fill-rule="evenodd"` : `fill="none" stroke="${op.stroke}" stroke-width="${num(op.width)}"`
  if (op.t === 'circle') return `<circle cx="${num(op.x)}" cy="${num(op.y)}" r="${num(op.r)}" ${paint}/>`
  return `<path ${paint} d="${op.rings.map(ring => `M${ring.map(point => point.map(num).join(' ')).join('L')}${op.closed ? 'Z' : ''}`).join('')}"/>`
}

const svgId = form => `print-${form.replace('.', '-')}`

export const formsSvg = ({ forms }) => `<svg class="cv-pdf-defs" aria-hidden="true"><defs>${Object.entries(forms).map(([name, { clip, ops }]) => `<clipPath id="${svgId(name)}-clip"><rect x="${num(clip.x)}" y="${num(clip.y)}" width="${num(clip.w)}" height="${num(clip.h)}"/></clipPath><g id="${svgId(name)}" clip-path="url(#${svgId(name)}-clip)" stroke-linecap="round" stroke-linejoin="round">${ops.map(svgShape).join('')}</g>`).join('')}</defs></svg>`

export const pageSvg = (page, { frame }) => `<svg class="cv-pdf-page" viewBox="0 0 ${page.paper.join(' ')}" role="img" aria-label="${xml(page.title)}">${page.items.map(item => {
  const { a, e, f } = placement(item, item.frame || frame)
  return `<use href="#${svgId(item.form)}" opacity="${item.alpha}" transform="matrix(${[a, 0, 0, item.scale, e, f].map(num).join(' ')})"/>`
}).join('')}${(page.marks || []).map(svgShape).join('')}${page.plain ? '' : `<text x="8" y="${page.paper[1] - 4}" font-size="${CAPTION_SIZE}" fill="${CAPTION_COLOR}">${xml(page.title)}</text>`}</svg>`
