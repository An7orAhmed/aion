(() => {
  if (window.top !== window || window.aionEye) return
  const problems = []
  const isShown = el => el.checkVisibility ? el.checkVisibility() : el.getClientRects().length > 0
  const MOST = 60
  const note = text => problems.length < MOST && !problems.includes(text) && problems.push(String(text).slice(0, 300))
  const plain = text => String(text ?? '').replace(/\s+/g, ' ').trim()
  const show = value => value instanceof Error ? value.message : typeof value === 'object' ? (() => { try { return JSON.stringify(value) } catch { return String(value) } })() : String(value)

  addEventListener('error', event => {
    const { target, message, filename, lineno } = event
    if (target instanceof Element) return note(`did not load: ${target.src || target.href}`)
    note(`error: ${message}${filename ? ` (${filename.split('/').pop()}:${lineno})` : ''}`)
  }, true)
  addEventListener('unhandledrejection', ({ reason }) => note(`error: ${show(reason)}`))
  const usualError = console.error
  console.error = (...parts) => {
    note(`console: ${parts.map(show).join(' ')}`)
    usualError.apply(console, parts)
  }
  const usualFetch = window.fetch
  window.fetch = async (...input) => {
    const address = input[0]?.url || input[0]
    try {
      const answer = await usualFetch(...input)
      if (answer.status >= 400) note(`${answer.status} ${address}`)
      return answer
    } catch (error) {
      if (error.name !== 'AbortError') note(`no answer: ${address}`)
      throw error
    }
  }
  const usualSend = XMLHttpRequest.prototype.send
  XMLHttpRequest.prototype.send = function (...input) {
    this.addEventListener('loadend', () => this.status >= 400 && note(`${this.status} ${this.responseURL}`))
    return usualSend.apply(this, input)
  }
  if (!window.aionKeepsLinks) {
    window.open = address => {
      if (address) location.href = address
      return window
    }
    addEventListener('click', ({ target }) => target.closest?.('a[target]')?.removeAttribute('target'), true)
  }

  const refs = new Map()
  const known = new WeakMap()
  let count = 0
  const refOf = el => {
    if (!known.has(el)) {
      known.set(el, ++count)
      refs.set(count, new WeakRef(el))
    }
    return known.get(el)
  }
  const ROLES = { button: 'button', link: 'link', tab: 'tab', switch: 'switch', checkbox: 'switch', radio: 'switch', option: 'button', menuitem: 'button', textbox: 'field', searchbox: 'field', combobox: 'choice', slider: 'slider' }
  const INPUTS = { checkbox: 'switch', radio: 'switch', range: 'slider', button: 'button', submit: 'button', reset: 'button', image: 'button', file: 'button', hidden: null }

  const kindOf = (el, style) => {
    const role = ROLES[el.getAttribute('role')]
    if (el.tagName === 'INPUT') return el.type in INPUTS ? INPUTS[el.type] : 'field'
    if (el.tagName === 'TEXTAREA' || el.isContentEditable && !el.parentElement?.isContentEditable) return 'field'
    if (role) return role
    if (el.tagName === 'SELECT') return 'choice'
    if (el.tagName === 'BUTTON' || el.tagName === 'SUMMARY') return 'button'
    if (el.tagName === 'A' && el.hasAttribute('href')) return 'link'
    if (el.tagName === 'IFRAME') return 'frame'
    if (el.tagName === 'IMG') return 'image'
    const over = el.parentElement && getComputedStyle(el.parentElement).cursor
    return el.onclick || (style.cursor === 'pointer' && over !== 'pointer' && el.tagName !== 'LABEL' && el !== document.body) ? 'button' : null
  }
  const byIds = ids => ids ? ids.split(/\s+/).map(id => document.getElementById(id)?.textContent).join(' ') : ''
  const labelOf = (el, kind) => {
    const given = plain(el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby')) || el.alt)
    if (given) return given
    if (kind === 'field' || kind === 'choice' || kind === 'slider' || kind === 'switch') return plain(el.labels?.[0]?.innerText || (kind === 'switch' ? el.innerText : '') || el.title)
    return plain(el.innerText || (el.tagName === 'INPUT' ? el.value || el.type : '') || el.querySelector?.('img[alt], svg[aria-label]')?.getAttribute('alt') || el.querySelector?.('svg title')?.textContent || el.title || (kind === 'frame' ? el.src : ''))
  }
  const round = ({ x, y, width, height }) => [x, y, width, height].map(Math.round)

  const read = () => {
    const items = []
    const add = (el, kind, label, box) => {
      const isField = kind === 'field'
      const value = kind === 'choice' ? el.selectedOptions?.[0]?.text ?? el.innerText : isField ? el.value ?? el.innerText : kind === 'slider' ? el.value : ''
      items.push({
        ref: refOf(el), kind, label: label.slice(0, 200), name: el.id || el.getAttribute('data-testid') || el.name || '', box, value: plain(value).slice(0, 200), hint: el.placeholder || '',
        on: Boolean(el.checked) || ['aria-checked', 'aria-selected', 'aria-pressed'].some(name => el.getAttribute(name) === 'true'), off: Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true',
        focus: document.activeElement === el, secret: el.type === 'password', isInline: kind === 'link' && getComputedStyle(el).display === 'inline'
      })
    }
    const walk = (el, inside) => {
      if (el.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD)$/.test(el.tagName) || el.inert || el.getAttribute('aria-hidden') === 'true') return
      const style = getComputedStyle(el)
      if (style.display === 'none') return
      const isSeen = style.visibility === 'visible' && Number(style.opacity) > 0.01
      if (Number(style.opacity) <= 0.01 && !(el.tagName === 'INPUT')) return
      const rect = el.getBoundingClientRect()
      const kind = kindOf(el, style)
      const target = el.tagName === 'INPUT' && /checkbox|radio/.test(el.type) && el.labels?.[0] || el
      const box = round(target === el ? rect : target?.getBoundingClientRect() || rect)
      const hasSize = box[2] > 0 && box[3] > 0
      if (kind && hasSize && (isSeen || target !== el)) {
        const label = labelOf(el, kind)
        if (kind !== 'image' || label) add(el, kind, label, box)
        if (kind === 'field' || kind === 'choice' || kind === 'frame' || kind === 'image') return
      } else if (!kind && isSeen && hasSize && !inside) {
        const own = [...el.childNodes].filter(({ nodeType }) => nodeType === 3).map(({ data }) => data).join(' ')
        if (plain(own)) {
          const isWhole = !el.querySelector('a, button, input, select, textarea, [role], [onclick]')
          const text = plain(isWhole ? el.innerText : own)
          if (text) add(el, /^H[1-6]$/.test(el.tagName) ? 'heading' : 'text', text, box)
          if (isWhole) return
        }
      }
      const isPart = inside || Boolean(kind)
      for (const child of [...(el.shadowRoot?.children || []), ...el.children]) walk(child, isPart)
    }
    if (document.body) walk(document.body, false)
    return { items, title: document.title, address: location.href, width: innerWidth, height: innerHeight }
  }

  const elementOf = ref => {
    const el = refs.get(ref)?.deref()
    if (!el?.isConnected) throw new Error('This is not on the page now, look again')
    return el
  }

  const reveal = async ref => {
    const found = elementOf(ref)
    const el = /checkbox|radio/.test(found.type) && found.labels?.[0] || found
    const isIn = ({ top, left, bottom, right }) => top >= 0 && left >= 0 && bottom <= innerHeight && right <= innerWidth
    if (!isIn(el.getBoundingClientRect())) {
      el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      await new Promise(resolve => setTimeout(resolve, 60))
    }
    const [first = el.getBoundingClientRect()] = el.getClientRects()
    const [x, y] = [first.x + first.width / 2, first.y + first.height / 2]
    let top = document.elementFromPoint(x, y)
    while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y)
    const isSame = top && (el.contains(top) || top.contains(el) || [...(found.labels || [])].some(label => label.contains(top)))
    if (!isSame) throw new Error(`${top ? `"${plain(top.innerText || top.id || top.tagName).slice(0, 60)}" lies on top of it` : 'It is outside the page'}, a user cannot press it`)
    return { x, y }
  }

  const choose = (ref, text) => {
    const el = elementOf(ref)
    if (el.tagName === 'SELECT') {
      const wanted = plain(text).toLowerCase()
      const option = [...el.options].find(item => plain(item.text).toLowerCase() === wanted || item.value.toLowerCase() === wanted)
      if (!option) throw new Error(`No choice "${text}". There is: ${[...el.options].slice(0, 20).map(item => plain(item.text)).join(', ')}`)
      el.value = option.value
    } else if (el.tagName === 'INPUT' && /^(range|date|time|month|week|color|datetime-local)$/.test(el.type)) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, text)
    } else return false
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }))
    return true
  }

  const selectAll = async ref => {
    const wanted = ref && elementOf(ref)
    for (let i = 0; wanted && document.activeElement !== wanted && i < 40; i++) await new Promise(resolve => setTimeout(resolve, 25))
    if (wanted) await new Promise(resolve => setTimeout(resolve, 80))
    const el = document.activeElement
    if (wanted && el !== wanted && !wanted.contains(el)) throw new Error('The cursor is in another field')
    if (el?.select) el.select()
    else if (el?.isContentEditable) getSelection().selectAllChildren(el)
    else throw new Error('No field has the cursor')
  }

  const type = async (ref, text) => {
    await selectAll(ref)
    document.execCommand(text ? 'insertText' : 'delete', false, text)
    const el = document.activeElement
    if (el.value === undefined || el.value === text) return
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, text)
    for (const kind of ['input', 'change']) el.dispatchEvent(new Event(kind, { bubbles: true }))
  }

  const scroll = ({ to, x, y, width, height }) => {
    const [dx, dy] = { down: [0, 1], up: [0, -1], right: [1, 0], left: [-1, 0] }[to]
    const moves = el => dy ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1
    const isBox = el => /auto|scroll/.test(getComputedStyle(el)[dy ? 'overflowY' : 'overflowX']) && moves(el)
    let el = document.elementFromPoint(x + width / 2, y + height / 2)
    while (el && !isBox(el)) el = el.parentElement
    if (!el && dy && !moves(document.scrollingElement)) el = [...document.querySelectorAll('*')].filter(isBox).sort((a, b) => b.clientHeight * b.clientWidth - a.clientHeight * a.clientWidth)[0]
    ;(el || document.scrollingElement).scrollBy({ left: dx * (el?.clientWidth || innerWidth) * 0.8, top: dy * (el?.clientHeight || innerHeight) * 0.8, behavior: 'instant' })
  }

  const wheel = ({ x, y, dx, dy }) => {
    let el = document.elementFromPoint(x, y)
    const moves = item => (dy && /auto|scroll/.test(getComputedStyle(item).overflowY) && item.scrollHeight > item.clientHeight) || (dx && /auto|scroll/.test(getComputedStyle(item).overflowX) && item.scrollWidth > item.clientWidth)
    while (el && !moves(el)) el = el.parentElement
    ;(el || document.scrollingElement)?.scrollBy({ left: dx, top: dy, behavior: 'instant' })
  }

  const layout = () => {
    const found = []
    const page = document.scrollingElement
    if (page.scrollWidth > innerWidth + 1) {
      const widest = [...document.body.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth + 1 && isShown(el)).slice(0, 3).map(el => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : el.classList[0] ? `.${el.classList[0]}` : ''))
      found.push(`the page is ${page.scrollWidth} wide on a ${innerWidth} screen, it scrolls sideways: ${widest.join(', ')}`)
    }
    for (const img of document.images) if (img.complete && !img.naturalWidth && img.src) found.push(`picture is broken: ${img.src.slice(0, 120)}`)
    for (const el of document.body.querySelectorAll('*')) {
      if (found.length > 30 || el.children.length || !plain(el.textContent)) continue
      const style = getComputedStyle(el)
      if (/hidden|clip/.test(style.overflowX) && style.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 4 && isShown(el)) found.push(`text is cut: "${plain(el.textContent).slice(0, 60)}"`)
    }
    if (!document.querySelector('meta[name=viewport]')) found.push('no viewport meta tag, a real phone shows the page small')
    return found
  }

  const eye = { read, reveal, choose, selectAll, type, scroll, wheel, layout, problems: () => problems }
  Object.defineProperty(window, 'aionEye', { value: Object.freeze(eye) })
})()
