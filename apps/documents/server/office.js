import { unzip, zip } from './zip.js'

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const plain = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, code) => code[0] === '#' ? String.fromCodePoint(code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : NAMED[code] ?? all)
const escape = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[mark]))
const texts = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'g'))].map(([, text]) => plain(text)).join('')
const numberIn = name => Number(/(\d+)\.xml$/.exec(name)?.[1])

export function readWord(bytes) {
  const xml = unzip(bytes).read('word/document.xml')
  const lines = xml.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br[^>]*\/>/g, '<w:t>\n</w:t>')
  return lines.split(/<\/w:p>/).map(part => `${/<w:pStyle w:val="Heading(\d)"/.exec(part)?.[1] ? `${'#'.repeat(Number(/Heading(\d)/.exec(part)[1]))} ` : ''}${texts(part, 'w:t')}${/<\/w:tc>\s*$/.test(part) ? '\t' : ''}`).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function readSlides(bytes) {
  const file = unzip(bytes)
  return file.names.filter(name => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => numberIn(a) - numberIn(b)).map((name, i) => `Slide ${i + 1}\n${file.read(name).split('</a:p>').map(part => texts(part, 'a:t')).filter(Boolean).join('\n')}`).join('\f')
}

const columnOf = place => [...place.replace(/\d/g, '')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1
const letterOf = column => column < 26 ? String.fromCharCode(65 + column) : letterOf(Math.floor(column / 26) - 1) + letterOf(column % 26)

export function readSheets(bytes) {
  const file = unzip(bytes)
  const shared = file.read('xl/sharedStrings.xml').split('</si>').map(part => texts(part, 't'))
  const links = new Map([...file.read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => [/\sId="([^"]+)"/.exec(tag)[1], /\sTarget="([^"]+)"/.exec(tag)[1]]))
  return [...file.read('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)].map(([tag]) => {
    const target = links.get(/r:id="([^"]+)"/.exec(tag)[1])
    const xml = file.read(target.startsWith('/') ? target.slice(1) : `xl/${target}`)
    const rows = [...xml.matchAll(/<row[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, cells = '']) => {
      const row = []
      for (const [, facts, body = ''] of cells.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const kind = /\bt="(\w+)"/.exec(facts)?.[1]
        const raw = kind === 'inlineStr' ? texts(body, 't') : texts(body, 'v')
        const column = /\br="([A-Z]+\d+)"/.exec(facts)
        row[column ? columnOf(column[1]) : row.length] = kind === 's' ? shared[Number(raw)] : kind === 'b' ? raw === '1' : kind || raw === '' ? raw : Number(raw)
      }
      return Array.from(row, cell => cell ?? '')
    })
    return { name: plain(/name="([^"]*)"/.exec(tag)[1]), rows: rows.filter(row => row.some(cell => cell !== '')) }
  })
}

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const TYPES = 'http://schemas.openxmlformats.org'

function cell(value, column, row) {
  const place = `r="${letterOf(column)}${row + 1}"${row ? '' : ' s="1"'}`
  if (value === null || value === undefined || value === '') return ''
  if (typeof value === 'number' && Number.isFinite(value)) return `<c ${place}><v>${value}</v></c>`
  return `<c ${place} t="inlineStr"><is><t xml:space="preserve">${escape(typeof value === 'object' ? JSON.stringify(value) : value)}</t></is></c>`
}

export function makeSheet(rows, name) {
  const widths = rows[0].map((_, column) => Math.min(60, Math.max(8, ...rows.slice(0, 200).map(row => String(row[column] ?? '').length + 2))))
  const body = rows.map((row, i) => `<row r="${i + 1}">${row.map((value, column) => cell(value, column, i)).join('')}</row>`).join('')
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${TYPES}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${TYPES}/package/2006/relationships"><Relationship Id="rId1" Type="${TYPES}/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${TYPES}/spreadsheetml/2006/main" xmlns:r="${TYPES}/officeDocument/2006/relationships"><sheets><sheet name="${escape(name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31)) || 'Sheet1'}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${TYPES}/package/2006/relationships"><Relationship Id="rId1" Type="${TYPES}/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${TYPES}/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${TYPES}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`],
    ['xl/worksheets/sheet1.xml', `${HEAD}<worksheet xmlns="${TYPES}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')}</cols><sheetData>${body}</sheetData></worksheet>`]
  ])
}
