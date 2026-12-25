const MAX_SCROLLBACK = 3000
const MAX_PENDING = 65536
const PLAIN = { fg: null, bg: null, bold: false, dim: false, italic: false, underline: false, inverse: false, hidden: false, strike: false }
const CSI = /\x1b\[([<=>?]?)([\d;:]*)([ -/]*)([@-~])/y
const CSI_PART = /^\x1b\[[<=>?]?[\d;:]*[ -/]*$/
const CONTROL = /[\x00-\x1f\x7f]/g
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-꓏가-힣豈-﫿︰-﹯＀-｠￠-￦\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u
const JOINING = /[\p{Mn}\p{Me}​-‍︀-️]/u
const LINES = { j: '┘', k: '┐', l: '┌', m: '└', n: '┼', q: '─', t: '├', u: '┤', v: '┴', w: '┬', x: '│', a: '▒', '`': '◆', f: '°', g: '±', '~': '·', o: '⎺', s: '⎽', y: '≤', z: '≥', '|': '≠' }

const styles = new Map()

function styleOf(style) {
  const key = Object.values(style).join('|')
  if (!styles.has(key)) styles.set(key, Object.freeze(style))
  return styles.get(key)
}

const DEFAULT = styleOf({ ...PLAIN })

export class Screen {
  constructor(cols, rows, { onReply, onTitle } = {}) {
    this.cols = cols
    this.rows = rows
    this.onReply = onReply
    this.onTitle = onTitle
    this.scrollback = []
    this.total = 0
    this.lowest = 0
    this.reset()
  }

  reset() {
    this.style = DEFAULT
    this.main = this.blankRows()
    this.lines = this.main
    this.isAlt = false
    this.x = 0
    this.y = 0
    this.top = 0
    this.bottom = this.rows - 1
    this.wrapNext = false
    this.saved = null
    this.savedMain = null
    this.charsets = [false, false]
    this.charset = 0
    this.pending = ''
    this.lastChar = ' '
    this.modes = { wrap: true, cursor: true, appCursor: false, paste: false, origin: false, insert: false, mouse: 0, mouseSgr: false }
  }

  blankRow() {
    const style = this.style.bg === null ? DEFAULT : styleOf({ ...PLAIN, bg: this.style.bg })
    return { chars: Array(this.cols).fill(' '), styles: Array(this.cols).fill(style), dirty: true }
  }

  blankRows() {
    return Array.from({ length: this.rows }, () => this.blankRow())
  }

  clearScrollback() {
    this.scrollback = []
    this.total = 0
    this.lowest = 0
  }

  pushScrollback(row) {
    this.scrollback.push(row)
    this.total++
    if (this.scrollback.length > MAX_SCROLLBACK * 1.2) this.scrollback.splice(0, this.scrollback.length - MAX_SCROLLBACK)
  }

  popScrollback() {
    const row = this.scrollback.pop()
    if (row) this.lowest = Math.min(this.lowest, --this.total)
    return row
  }

  resize(cols, rows) {
    if (cols === this.cols && rows === this.rows) return
    const style = this.style
    this.style = DEFAULT
    this.cols = cols
    for (const row of new Set([...this.main, ...this.lines, ...this.scrollback.slice(-rows)])) {
      while (row.chars.length < cols) {
        row.chars.push(' ')
        row.styles.push(DEFAULT)
      }
      row.dirty = true
    }
    this.rows = rows
    const cursor = this.isAlt ? this.savedMain : this
    this.fitRows(this.main, cursor, true)
    if (this.isAlt) this.fitRows(this.lines, this, false)
    this.top = 0
    this.bottom = rows - 1
    this.x = Math.min(this.x, cols - 1)
    this.wrapNext = false
    this.style = style
  }

  fitRows(lines, cursor, keepsHistory) {
    while (lines.length > this.rows) {
      if (cursor.y < lines.length - 1) lines.pop()
      else {
        const row = lines.shift()
        if (keepsHistory) this.pushScrollback(row)
        cursor.y--
      }
    }
    while (lines.length < this.rows) {
      const row = keepsHistory && this.popScrollback()
      if (row) {
        lines.unshift(row)
        cursor.y++
      } else lines.push(this.blankRow())
    }
  }

  write(data) {
    const text = this.pending + data
    this.pending = ''
    let at = 0
    while (at < text.length) {
      CONTROL.lastIndex = at
      const next = CONTROL.exec(text)?.index ?? text.length
      if (next > at) this.print(text.slice(at, next))
      at = next
      if (at >= text.length) return
      if (text[at] !== '\x1b') this.control(text.charCodeAt(at++))
      else {
        const length = this.escape(text, at)
        if (!length && text.length - at < MAX_PENDING) {
          this.pending = text.slice(at)
          return
        }
        at += length || 1
      }
    }
  }

  print(text) {
    const lineDrawing = this.charsets[this.charset]
    for (const raw of text) this.put(lineDrawing ? LINES[raw] || raw : raw)
  }

  put(char) {
    const code = char.codePointAt(0)
    if (code > 0x2ff && JOINING.test(char)) return this.join(char)
    const width = code > 0x10ff && WIDE.test(char) ? 2 : 1
    if (this.wrapNext || (width === 2 && this.x === this.cols - 1 && this.modes.wrap)) {
      this.x = 0
      this.lineFeed()
    }
    const row = this.lines[this.y]
    if (this.modes.insert) this.shiftCells(width)
    this.splitWide(row, this.x)
    this.splitWide(row, this.x + width)
    row.chars[this.x] = char
    row.styles[this.x] = this.style
    if (width === 2 && this.x + 1 < this.cols) {
      row.chars[this.x + 1] = ''
      row.styles[this.x + 1] = this.style
    }
    row.dirty = true
    this.lastChar = char
    this.x += width
    if (this.x >= this.cols) {
      this.x = this.cols - 1
      this.wrapNext = this.modes.wrap
    }
  }

  splitWide(row, x) {
    if (x > 0 && x < this.cols && row.chars[x] === '') {
      row.chars[x - 1] = ' '
      row.chars[x] = ' '
    }
  }

  join(char) {
    const row = this.lines[this.y]
    let x = this.wrapNext ? this.x : this.x - 1
    if (row.chars[x] === '') x--
    if (x < 0) return
    row.chars[x] += char
    row.dirty = true
  }

  control(code) {
    if (code === 8) this.moveTo(this.x - 1, this.y)
    else if (code === 9) this.moveTo((this.x >> 3) + 1 << 3, this.y)
    else if (code >= 10 && code <= 12) this.lineFeed()
    else if (code === 13) this.moveTo(0, this.y)
    else if (code === 14) this.charset = 1
    else if (code === 15) this.charset = 0
  }

  moveTo(x, y) {
    this.x = Math.max(0, Math.min(this.cols - 1, x))
    this.y = Math.max(0, Math.min(this.rows - 1, y))
    this.wrapNext = false
  }

  lineFeed() {
    this.wrapNext = false
    if (this.y === this.bottom) this.scrollUp(1)
    else if (this.y < this.rows - 1) this.y++
  }

  reverseFeed() {
    this.wrapNext = false
    if (this.y === this.top) this.scrollDown(1)
    else if (this.y > 0) this.y--
  }

  scrollUp(count, top = this.top) {
    for (let i = Math.min(count, this.bottom - top + 1); i > 0; i--) {
      const [row] = this.lines.splice(top, 1)
      if (!this.isAlt && top === 0) this.pushScrollback(row)
      this.lines.splice(this.bottom, 0, this.blankRow())
    }
  }

  scrollDown(count, top = this.top) {
    for (let i = Math.min(count, this.bottom - top + 1); i > 0; i--) {
      this.lines.splice(this.bottom, 1)
      this.lines.splice(top, 0, this.blankRow())
    }
  }

  deleteLines(count) {
    if (this.y < this.top || this.y > this.bottom) return
    for (let i = Math.min(count, this.bottom - this.y + 1); i > 0; i--) {
      this.lines.splice(this.y, 1)
      this.lines.splice(this.bottom, 0, this.blankRow())
    }
  }

  erase(row, from, to) {
    const blank = this.blankRow().styles[0]
    const end = to >= this.cols ? row.chars.length : to
    for (let x = from; x < end; x++) {
      row.chars[x] = ' '
      row.styles[x] = blank
    }
    row.dirty = true
  }

  eraseLine(mode) {
    this.erase(this.lines[this.y], mode ? 0 : this.x, mode === 1 ? this.x + 1 : this.cols)
  }

  eraseScreen(mode) {
    if (mode === 3) return this.clearScrollback()
    if (mode !== 2) this.eraseLine(mode)
    const from = mode ? 0 : this.y + 1
    const to = mode === 1 ? this.y : this.rows
    for (let y = from; y < to; y++) this.erase(this.lines[y], 0, this.cols)
  }

  shiftCells(count) {
    const row = this.lines[this.y]
    const blank = this.blankRow()
    const amount = Math.min(count, this.cols - this.x)
    row.chars.splice(this.cols - amount, amount)
    row.styles.splice(this.cols - amount, amount)
    row.chars.splice(this.x, 0, ...blank.chars.slice(0, amount))
    row.styles.splice(this.x, 0, ...blank.styles.slice(0, amount))
    row.dirty = true
  }

  deleteCells(count) {
    const row = this.lines[this.y]
    const blank = this.blankRow()
    const amount = Math.min(count, this.cols - this.x)
    row.chars.splice(this.x, amount)
    row.styles.splice(this.x, amount)
    row.chars.splice(this.cols - amount, 0, ...blank.chars.slice(0, amount))
    row.styles.splice(this.cols - amount, 0, ...blank.styles.slice(0, amount))
    row.dirty = true
  }

  saveCursor() {
    this.saved = { x: this.x, y: this.y, style: this.style, charsets: [...this.charsets], charset: this.charset }
  }

  restoreCursor() {
    const { x = 0, y = 0, style = DEFAULT, charsets = [false, false], charset = 0 } = this.saved || {}
    Object.assign(this, { style, charsets: [...charsets], charset })
    this.moveTo(x, y)
  }

  setAlt(on) {
    if (on === this.isAlt) return
    this.isAlt = on
    if (on) {
      this.savedMain = { x: this.x, y: this.y, style: this.style }
      this.lines = this.blankRows()
    } else {
      this.lines = this.main
      this.style = this.savedMain.style
      this.moveTo(this.savedMain.x, this.savedMain.y)
    }
    this.top = 0
    this.bottom = this.rows - 1
  }

  escape(text, at) {
    const kind = text[at + 1]
    if (kind === undefined) return 0
    if (kind === '[') {
      CSI.lastIndex = at
      const match = CSI.exec(text)
      if (match) {
        this.csi(match[1], match[2], match[3], match[4])
        return match[0].length
      }
      return CSI_PART.test(text.slice(at, at + 256)) ? 0 : 2
    }
    if (']PX^_'.includes(kind)) return this.stringSequence(text, at, kind)
    if ('()*+-./# %'.includes(kind)) {
      if (text[at + 2] === undefined) return 0
      if (kind === '(' || kind === ')') this.charsets[kind === '(' ? 0 : 1] = text[at + 2] === '0'
      return 3
    }
    if (kind === '7') this.saveCursor()
    else if (kind === '8') this.restoreCursor()
    else if (kind === 'D') this.lineFeed()
    else if (kind === 'E') {
      this.x = 0
      this.lineFeed()
    } else if (kind === 'M') this.reverseFeed()
    else if (kind === 'c') this.reset()
    return 2
  }

  stringSequence(text, at, kind) {
    const bell = text.indexOf('\x07', at)
    const end = text.indexOf('\x1b\\', at + 2)
    if (bell < 0 && end < 0) return 0
    const usesBell = bell >= 0 && (end < 0 || bell < end)
    const stop = usesBell ? bell : end
    const [, code, value] = text.slice(at + 2, stop).match(/^(\d+);([\s\S]*)$/) || []
    if (kind === ']' && (code === '0' || code === '2')) this.onTitle?.(value)
    return stop - at + (usesBell ? 1 : 2)
  }

  csi(prefix, raw, middle, final) {
    if (final === 'm' && !prefix && !middle) return this.setStyle(raw)
    const params = raw.split(';').map(Number)
    const first = params[0] || 0
    const count = Math.max(1, first)
    if (prefix === '?' && (final === 'h' || final === 'l')) return params.forEach(mode => this.setMode(mode, final === 'h'))
    if (prefix === '>' && final === 'c') return this.onReply?.('\x1b[>0;276;0c')
    if (middle === '!' && final === 'p') {
      this.style = DEFAULT
      this.top = 0
      this.bottom = this.rows - 1
      Object.assign(this.modes, { cursor: true, origin: false, insert: false, appCursor: false, wrap: true })
      return
    }
    if (prefix || middle) return
    const originY = this.modes.origin ? this.top : 0
    switch (final) {
      case 'A': return this.moveTo(this.x, Math.max(this.y >= this.top ? this.top : 0, this.y - count))
      case 'B': case 'e': return this.moveTo(this.x, Math.min(this.y <= this.bottom ? this.bottom : this.rows - 1, this.y + count))
      case 'C': case 'a': return this.moveTo(this.x + count, this.y)
      case 'D': return this.moveTo(this.x - count, this.y)
      case 'E': return this.moveTo(0, this.y + count)
      case 'F': return this.moveTo(0, this.y - count)
      case 'G': case '`': return this.moveTo(count - 1, this.y)
      case 'H': case 'f': return this.moveTo(Math.max(1, params[1] || 1) - 1, count - 1 + originY)
      case 'd': return this.moveTo(this.x, count - 1 + originY)
      case 'I': return this.moveTo((this.x >> 3) + count << 3, this.y)
      case 'Z': return this.moveTo((this.x + 7 >> 3) - count << 3, this.y)
      case 'J': return this.eraseScreen(first)
      case 'K': return this.eraseLine(first)
      case 'L': return this.y >= this.top && this.y <= this.bottom ? this.scrollDown(count, this.y) : undefined
      case 'M': return this.deleteLines(count)
      case 'P': return this.deleteCells(count)
      case '@': return this.shiftCells(count)
      case 'X': return this.erase(this.lines[this.y], this.x, Math.min(this.cols, this.x + count))
      case 'S': return this.scrollUp(count)
      case 'T': return this.scrollDown(count)
      case 'b': return this.print(this.lastChar.repeat(Math.min(count, this.cols * this.rows)))
      case 's': return this.saveCursor()
      case 'u': return this.restoreCursor()
      case 'r': return this.setRegion(count - 1, (params[1] || this.rows) - 1)
      case 'h': case 'l':
        if (params.includes(4)) this.modes.insert = final === 'h'
        return
      case 'c': return this.onReply?.('\x1b[?62;22c')
      case 'n':
        if (first === 5) this.onReply?.('\x1b[0n')
        if (first === 6) this.onReply?.(`\x1b[${this.y - originY + 1};${this.x + 1}R`)
    }
  }

  setRegion(top, bottom) {
    const last = Math.min(bottom, this.rows - 1)
    if (top >= last) return
    this.top = top
    this.bottom = last
    this.moveTo(0, this.modes.origin ? top : 0)
  }

  setMode(mode, on) {
    const { modes } = this
    if (mode === 1) modes.appCursor = on
    else if (mode === 6) {
      modes.origin = on
      this.moveTo(0, on ? this.top : 0)
    } else if (mode === 7) modes.wrap = on
    else if (mode === 25) modes.cursor = on
    else if (mode === 47 || mode === 1047 || mode === 1049) this.setAlt(on)
    else if (mode === 1000 || mode === 1002 || mode === 1003) modes.mouse = on ? mode : 0
    else if (mode === 1006) modes.mouseSgr = on
    else if (mode === 2004) modes.paste = on
  }

  setStyle(raw) {
    const style = { ...this.style }
    const groups = raw.split(';')
    for (let i = 0; i < groups.length; i++) {
      const [code, ...sub] = groups[i].split(':').map(Number)
      if (!code) Object.assign(style, PLAIN)
      else if (code === 1) style.bold = true
      else if (code === 2) style.dim = true
      else if (code === 3) style.italic = true
      else if (code === 4) style.underline = sub[0] !== 0
      else if (code === 7) style.inverse = true
      else if (code === 8) style.hidden = true
      else if (code === 9) style.strike = true
      else if (code === 21) style.underline = true
      else if (code === 22) style.bold = style.dim = false
      else if (code === 23) style.italic = false
      else if (code === 24) style.underline = false
      else if (code === 27) style.inverse = false
      else if (code === 28) style.hidden = false
      else if (code === 29) style.strike = false
      else if (code >= 30 && code <= 37) style.fg = code - 30
      else if (code >= 40 && code <= 47) style.bg = code - 40
      else if (code >= 90 && code <= 97) style.fg = code - 82
      else if (code >= 100 && code <= 107) style.bg = code - 92
      else if (code === 39) style.fg = null
      else if (code === 49) style.bg = null
      else if (code === 38 || code === 48 || code === 58) {
        const isIndexed = Number(sub.length ? sub[0] : groups[i + 1]) === 5
        const values = sub.length ? sub.slice(isIndexed ? 1 : -3) : groups.slice(i + 2, i + (isIndexed ? 3 : 5)).map(Number)
        if (!sub.length) i += isIndexed ? 2 : 4
        const color = isIndexed ? values[0] & 255 : `rgb(${values.map(v => v & 255).join(',')})`
        if (code === 38) style.fg = color
        if (code === 48) style.bg = color
      }
    }
    this.style = styleOf(style)
  }
}
