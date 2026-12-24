import { Screen } from './screen.js'

const LINE_HEIGHT = 17
const PROBE = 100
const KEYS = { Enter: '\r', Tab: '\t', Escape: '\x1b', Backspace: '\x7f', Delete: '\x1b[3~', Insert: '\x1b[2~', PageUp: '\x1b[5~', PageDown: '\x1b[6~', F1: '\x1bOP', F2: '\x1bOQ', F3: '\x1bOR', F4: '\x1bOS', F5: '\x1b[15~', F6: '\x1b[17~', F7: '\x1b[18~', F8: '\x1b[19~', F9: '\x1b[20~', F10: '\x1b[21~', F11: '\x1b[23~', F12: '\x1b[24~' }
const ARROWS = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' }
const OPTION_KEYS = { ArrowLeft: '\x1bb', ArrowRight: '\x1bf', Backspace: '\x1b\x7f', Enter: '\x1b\r' }
const COMMAND_KEYS = { ArrowLeft: '\x01', ArrowRight: '\x05', Backspace: '\x15' }
const CONTROL_KEYS = { ' ': '\0', '@': '\0', '[': '\x1b', '\\': '\x1c', ']': '\x1d', '^': '\x1e', _: '\x1f', '/': '\x1f' }
const HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;' }
const OFF_GRID = /[^\x20-˿─-▟]/

function colorOf(color) {
  if (typeof color === 'string') return color
  if (color < 16) return `var(--ansi-${color})`
  if (color > 231) return `rgb(${Array(3).fill((color - 232) * 10 + 8).join(',')})`
  const level = step => step ? step * 40 + 55 : 0
  const index = color - 16
  return `rgb(${level(Math.floor(index / 36))},${level(Math.floor(index / 6) % 6)},${level(index % 6)})`
}

const cssCache = new WeakMap()

function cssOf(style) {
  if (cssCache.has(style)) return cssCache.get(style)
  const fg = style.fg === null ? null : colorOf(style.bold && style.fg < 8 ? style.fg + 8 : style.fg)
  const bg = style.bg === null ? null : colorOf(style.bg)
  const front = style.inverse ? bg || 'var(--term-bg)' : fg
  const back = style.inverse ? fg || 'var(--term-fg)' : bg
  const lines = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean).join(' ')
  const css = [
    front && `color:${front}`,
    back && `background:${back}`,
    style.bold && 'font-weight:600',
    style.dim && 'opacity:.6',
    style.italic && 'font-style:italic',
    style.hidden && 'visibility:hidden',
    lines && `text-decoration:${lines}`
  ].filter(Boolean).join(';')
  cssCache.set(style, css)
  return css
}

function cellHtml(row, x) {
  const char = row.chars[x]
  if (!OFF_GRID.test(char)) return HTML[char] || char
  return `<b class="${row.chars[x + 1] === '' ? 'wide' : ''}">${char.replace(/[&<>]/g, c => HTML[c])}</b>`
}

function rowHtml(row, cols) {
  let html = ''
  let end = Math.min(cols, row.chars.length)
  while (end > 0 && row.chars[end - 1] === ' ' && !cssOf(row.styles[end - 1])) end--
  for (let x = 0; x < end;) {
    const style = row.styles[x]
    let run = ''
    for (; x < end && row.styles[x] === style; x++) run += cellHtml(row, x)
    const css = cssOf(style)
    html += css ? `<span style="${css}">${run}</span>` : run
  }
  return html
}

export class TerminalView {
  constructor(host, { onInput, onResize, onTitle }) {
    this.host = host
    this.onInput = onInput
    this.onResize = onResize
    this.elements = new WeakMap()
    this.rendered = 0
    this.frame = 0
    host.innerHTML = '<div class="term-history"></div><div class="term-screen"><div class="term-rows"></div><i class="term-cursor"></i><textarea class="term-input" data-nodraft aria-label="Terminal" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false"></textarea></div><span class="term-probe"></span>'
    this.history = host.querySelector('.term-history')
    this.rowsBox = host.querySelector('.term-rows')
    this.screenBox = host.querySelector('.term-screen')
    this.cursor = host.querySelector('.term-cursor')
    this.input = host.querySelector('.term-input')
    this.probe = host.querySelector('.term-probe')
    this.probe.textContent = 'W'.repeat(PROBE)
    this.screen = new Screen(80, 24, { onReply: data => this.isLive && onInput(data), onTitle })
    this.isLive = false
    this.bind()
    new ResizeObserver(() => this.fit()).observe(host)
  }

  bind() {
    const { host, input } = this
    host.addEventListener('keydown', event => this.onKey(event))
    input.addEventListener('input', event => event.isComposing || this.flushInput())
    input.addEventListener('compositionend', () => this.flushInput())
    host.addEventListener('paste', event => {
      event.preventDefault()
      this.paste(event.clipboardData.getData('text/plain'))
    })
    host.addEventListener('mousedown', event => this.onMouse(event, 'M'))
    host.addEventListener('mousemove', event => event.buttons && this.screen.modes.mouse >= 1002 && this.onMouse(event, 'M', 32))
    host.addEventListener('mouseup', event => {
      if (!this.onMouse(event, 'm') && getSelection().isCollapsed) this.focus()
    })
    host.addEventListener('wheel', event => this.onWheel(event), { passive: false })
  }

  focus() {
    this.input.focus({ preventScroll: true })
  }

  send(data) {
    this.host.scrollTop = this.host.scrollHeight
    this.onInput(data)
  }

  flushInput() {
    const { value } = this.input
    this.input.value = ''
    if (value) this.send(value.replace(/\n/g, '\r'))
  }

  paste(text) {
    const clean = text.replace(/\r?\n/g, '\r').replaceAll('\x1b', '')
    if (clean) this.send(this.screen.modes.paste ? `\x1b[200~${clean}\x1b[201~` : clean)
    this.focus()
  }

  keyData(event) {
    const { key, ctrlKey, altKey, metaKey, shiftKey } = event
    if (metaKey) return COMMAND_KEYS[key]
    if (altKey && !ctrlKey && OPTION_KEYS[key]) return OPTION_KEYS[key]
    if (key === 'Tab' && shiftKey) return '\x1b[Z'
    if (ARROWS[key]) {
      const modifier = 1 + (shiftKey ? 1 : 0) + (altKey ? 2 : 0) + (ctrlKey ? 4 : 0)
      if (modifier > 1) return `\x1b[1;${modifier}${ARROWS[key]}`
      return `\x1b${this.screen.modes.appCursor ? 'O' : '['}${ARROWS[key]}`
    }
    if (KEYS[key]) return KEYS[key]
    if (!ctrlKey || altKey || (shiftKey && /^[cv]$/i.test(key))) return
    return /^[a-z]$/i.test(key) ? String.fromCharCode(key.toUpperCase().charCodeAt(0) - 64) : CONTROL_KEYS[key]
  }

  onKey(event) {
    if (event.ctrlKey && event.code === 'Backquote') return
    event.stopPropagation()
    if (event.isComposing || event.keyCode === 229) return
    if (event.metaKey && event.key === 'k') {
      event.preventDefault()
      return this.clear()
    }
    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'c') {
      event.preventDefault()
      return navigator.clipboard.writeText(getSelection().toString())
    }
    if (event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown')) {
      event.preventDefault()
      return this.host.scrollBy(0, (event.key === 'PageUp' ? -1 : 1) * this.host.clientHeight * .9)
    }
    const data = this.keyData(event)
    if (data === undefined) {
      if (!event.metaKey && event.key.length === 1) this.focus()
      return
    }
    event.preventDefault()
    this.focus()
    this.send(data)
  }

  cellAt(event) {
    const box = this.rowsBox.getBoundingClientRect()
    const limit = (value, max) => Math.max(1, Math.min(max, Math.floor(value) + 1))
    return [limit((event.clientX - box.left) / this.cellWidth, this.screen.cols), limit((event.clientY - box.top) / LINE_HEIGHT, this.screen.rows)]
  }

  onMouse(event, final, extra = 0) {
    const { mouse, mouseSgr } = this.screen.modes
    if (!mouse || !mouseSgr || event.shiftKey) return false
    event.preventDefault()
    this.focus()
    this.onInput(`\x1b[<${event.button + extra};${this.cellAt(event).join(';')}${final}`)
    return true
  }

  onWheel(event) {
    const { modes, isAlt } = this.screen
    const reportsMouse = modes.mouse && modes.mouseSgr
    if (event.shiftKey || event.ctrlKey || (!reportsMouse && !isAlt)) return
    event.preventDefault()
    this.wheel = (this.wheel || 0) + (event.deltaMode ? event.deltaY * LINE_HEIGHT : event.deltaY)
    const steps = Math.trunc(this.wheel / LINE_HEIGHT)
    if (!steps) return
    this.wheel -= steps * LINE_HEIGHT
    const isUp = steps < 0
    const arrow = `\x1b${modes.appCursor ? 'O' : '['}${isUp ? 'A' : 'B'}`
    const data = reportsMouse ? `\x1b[<${isUp ? 64 : 65};${this.cellAt(event).join(';')}M` : arrow
    this.onInput(data.repeat(Math.min(10, Math.abs(steps))))
  }

  fit() {
    const width = this.host.clientWidth
    const height = this.host.clientHeight
    this.cellWidth = this.probe.getBoundingClientRect().width / PROBE
    if (!width || height < LINE_HEIGHT * 2 || !this.cellWidth) return
    const style = getComputedStyle(this.host)
    const cols = Math.max(10, Math.floor((width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) / this.cellWidth))
    const rows = Math.max(2, Math.floor((height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / LINE_HEIGHT))
    if (cols === this.screen.cols && rows === this.screen.rows) return
    this.screen.resize(cols, rows)
    this.isStuck = true
    this.schedule()
    this.onResize({ cols, rows })
  }

  size() {
    return { cols: this.screen.cols, rows: this.screen.rows }
  }

  reset() {
    this.isLive = false
    this.screen.clearScrollback()
    this.screen.reset()
    this.schedule()
  }

  clear() {
    this.screen.clearScrollback()
    this.schedule()
    this.onInput('\x0c')
  }

  write(data) {
    this.screen.write(data)
    this.schedule()
  }

  schedule() {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  elementOf(row) {
    let element = this.elements.get(row)
    if (!element) {
      element = document.createElement('div')
      element.className = 'term-row'
      this.elements.set(row, element)
      row.dirty = true
    }
    if (row.dirty) {
      element.innerHTML = rowHtml(row, this.screen.cols)
      row.dirty = false
    }
    return element
  }

  paintHistory() {
    const { scrollback, total, lowest } = this.screen
    for (let extra = this.rendered - lowest; extra > 0 && this.history.lastChild; extra--) this.history.lastChild.remove()
    const added = Math.min(total - Math.min(this.rendered, lowest), scrollback.length)
    if (added > 0) {
      if (added === scrollback.length) this.history.replaceChildren()
      this.history.append(...scrollback.slice(-added).map(row => this.elementOf(row)))
    }
    while (this.history.childElementCount > scrollback.length) this.history.firstChild.remove()
    this.rendered = total
    this.screen.lowest = total
  }

  paint() {
    const { screen, host } = this
    const isAtBottom = this.isStuck || host.scrollHeight - host.scrollTop - host.clientHeight < LINE_HEIGHT * 1.5
    this.isStuck = false
    this.history.hidden = screen.isAlt
    this.paintHistory()
    const elements = screen.lines.map(row => this.elementOf(row))
    const isSame = elements.length === this.rowsBox.childElementCount && elements.every((element, i) => element === this.rowsBox.children[i])
    if (!isSame) this.rowsBox.replaceChildren(...elements)
    this.cursor.hidden = !screen.modes.cursor
    const place = `translate(${screen.x * this.cellWidth}px,${screen.y * LINE_HEIGHT}px)`
    this.cursor.style.transform = place
    this.cursor.style.width = `${this.cellWidth}px`
    this.input.style.transform = place
    if (isAtBottom) host.scrollTop = host.scrollHeight
  }
}
