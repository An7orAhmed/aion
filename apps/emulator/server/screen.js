import { httpError } from '../../../core/files.js'

const MOST = 200
const SHOWN = 60
const CHANGED = 40
const GONE = 6
const LABEL = 100
const SETTLE_MS = 3000
const SCROLLS = 12
const TAPPABLE = new Set(['button', 'link', 'field', 'switch', 'choice', 'slider', 'row', 'tab'])
const CLOSES = new Set(['done', 'hide keyboard', 'dismiss'])
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export const plain = text => String(text ?? '').replace(/\s+/g, ' ').trim()
const low = text => plain(text).toLowerCase()
const short = text => text.length > LABEL ? `${text.slice(0, LABEL)}…` : text
export const canTap = ({ kind }) => TAPPABLE.has(kind)
const middle = ([x, y, width, height]) => ({ x: Math.round(x + width / 2), y: Math.round(y + height / 2) })

const faceOf = ({ kind, label, name, hint }) => `${kind}|${label || hint || name || ''}`

export function lineOf({ kind, label, value, hint, name, on, off, focus, secret, away }) {
  const title = label || (hint && `"${hint}"`) || (name && `[${name}]`) || '(no name)'
  const facts = [value && (secret ? '= ••••' : `= ${short(plain(value))}`), on && '(on)', off && '(disabled)', focus && '(focus)', away && '(out of view)']
  return [kind, short(plain(title)), ...facts].filter(Boolean).join(' ')
}

const wordsOf = item => low([item.kind, item.label, item.secret ? '' : item.value, item.hint, item.name].filter(Boolean).join(' '))
export const searches = find => String(find ?? '').split(',').map(low).filter(Boolean).map(text => text.split(' '))
export const fits = (item, wanted) => {
  const text = wordsOf(item)
  return wanted.some(words => words.every(word => text.includes(word)))
}

export class Screen {
  constructor(driver) {
    this.driver = driver
    this.ids = new Map()
    this.now = null
    this.tail = Promise.resolve()
  }

  inTurn(work) {
    const next = this.tail.then(work, work)
    this.tail = next.catch(() => {})
    return next
  }

  async read() {
    const seen = await this.driver.look()
    const { width, height } = seen.size
    const bottom = seen.keyboard ?? height
    const counts = new Map()
    const items = seen.items.map(item => {
      const face = faceOf(item)
      const nth = (counts.get(face) || 0) + 1
      counts.set(face, nth)
      const key = `${face}|${nth}`
      if (!this.ids.has(key)) this.ids.set(key, `e${this.ids.size + 1}`)
      const { x, y } = middle(item.box)
      return { ...item, id: this.ids.get(key), away: item.away || x < 0 || y < 0 || x > width || y > bottom }
    })
    return (this.now = { ...seen, items, bottom, at: Date.now() })
  }

  async settled() {
    await this.driver.settle?.()
    let last = await this.read()
    if (this.driver.isSlow) return last
    for (const end = Date.now() + SETTLE_MS; Date.now() < end;) {
      await pause(120)
      const next = await this.read()
      if (this.print(next) === this.print(last)) return next
      last = next
    }
    return last
  }

  print = ({ place, items }) => [place, ...items.map(item => `${item.id} ${lineOf(item)} ${item.box}`)].join('\n')
  recent = async () => this.now && Date.now() - this.now.at < (this.driver.isSlow ? 8000 : 700) ? this.now : this.read()

  headOf = ({ place, title, notes = [] }) => [[place, title && `"${short(plain(title))}"`].filter(Boolean).join(' '), ...notes].join('\n')

  list(seen, { find, all, from = 0, limit = SHOWN } = {}) {
    const wanted = searches(find)
    const found = seen.items.filter(item => wanted.length ? fits(item, wanted) : all || !item.away)
    const part = found.slice(from, from + Math.min(limit, MOST))
    const left = found.length - from - part.length
    const away = wanted.length || all ? 0 : seen.items.length - found.length
    return [
      this.headOf(seen),
      ...part.map(item => `${item.id} ${lineOf(item)}`),
      !part.length && (wanted.length ? 'Nothing like this on the screen' : 'Nothing readable here, use emulator.shot'),
      left > 0 && `${left} more, use from=${from + part.length} or find`,
      away > 0 && `${away} out of view, use find, all=yes or emulator.scroll`
    ].filter(Boolean).join('\n')
  }

  look = input => this.inTurn(async () => this.list(await this.read(), input))

  pick(seen, target) {
    const wanted = low(target)
    if (/^e\d+$/.test(wanted)) {
      const item = seen.items.find(({ id }) => id === wanted)
      if (!item) throw httpError(409, `${wanted} is not on the screen now, look again`)
      return item
    }
    const names = ({ label, hint, name }) => [label, hint, name].filter(Boolean).map(low)
    const exact = seen.items.filter(item => names(item).includes(wanted))
    const near = exact.length ? exact : seen.items.filter(item => names(item).some(text => text.includes(wanted)))
    const usable = near.filter(item => canTap(item) && !item.off)
    const list = usable.length ? usable : near
    const shown = list.filter(({ away }) => !away)
    const best = shown.length ? shown : list
    if (best.length === 1) return best[0]
    if (!best.length) throw httpError(404, `"${plain(target)}" is not on the screen`)
    throw httpError(409, `${best.length} things fit "${plain(target)}", use the id:\n${best.slice(0, 8).map(item => `${item.id} ${lineOf(item)}`).join('\n')}`)
  }

  async find(target) {
    const seen = await this.recent()
    try {
      return this.pick(seen, target)
    } catch (error) {
      if (Date.now() - seen.at < 100) throw error
      return this.pick(await this.read(), target)
    }
  }

  async reveal(target) {
    const item = await this.find(target)
    if (item.ref && this.driver.reveal) return this.driver.reveal(item)
    const found = await this.bring(item)
    if (!found.away) return middle(found.box)
    const close = this.now.keyboard && this.now.items.find(({ kind, label, box }) => kind === 'button' && CLOSES.has(low(label)) && Math.abs(box[1] - this.now.keyboard) < 80)
    if (close) {
      await this.driver.tap({ ...middle(close.box), how: 'press' })
      await this.settled()
      const free = await this.bring(this.pick(this.now, item.id))
      if (!free.away) return middle(free.box)
    }
    throw httpError(409, this.now.keyboard ? `The keyboard covers "${item.label}". Close it with key=enter or its own button` : `Cannot scroll to "${item.label}"`)
  }

  async bring(item) {
    for (let i = 0; item.away && i < SCROLLS; i++) {
      const { x, y } = middle(item.box)
      const { size, bottom } = this.now
      const to = y > bottom ? 'down' : y < 0 ? 'up' : x > size.width ? 'right' : 'left'
      const before = String(item.box)
      await this.driver.scroll(to, this.area())
      item = this.pick(await this.read(), item.id)
      if (String(item.box) === before) break
    }
    return item
  }

  area = () => ({ x: 0, y: 0, width: this.now.size.width, height: this.now.bottom })

  act(work) {
    return this.inTurn(async () => {
      const before = await this.recent()
      await work(before)
      return this.changes(before, await this.settled())
    })
  }

  changes(before, after) {
    const linesOf = seen => new Map(seen.items.filter(({ away }) => !away).map(item => [`${item.id} ${lineOf(item)}`, item]))
    const [old, now] = [linesOf(before), linesOf(after)]
    const fresh = [...now.keys()].filter(line => !old.has(line))
    const gone = [...old].filter(([line]) => !now.has(line)).filter(([, { id }]) => !fresh.some(line => line.startsWith(`${id} `))).map(([, item]) => lineOf(item))
    const head = this.headOf(after)
    if (!fresh.length && !gone.length) return head === this.headOf(before) ? 'Nothing changed on the screen' : head
    return [
      head,
      ...fresh.slice(0, CHANGED).map(line => `+ ${line}`),
      fresh.length > CHANGED && `${fresh.length - CHANGED} more new, use emulator.look`,
      ...gone.slice(0, GONE).map(line => `- ${line}`),
      gone.length > GONE && `${gone.length - GONE} more gone`
    ].filter(Boolean).join('\n')
  }

  press({ what, at, how = 'press' }) {
    const targets = String(what ?? '').split(',').map(plain).filter(Boolean)
    if (!targets.length && !at) throw httpError(400, 'Give "what" to press, or "at" like 120,400')
    return this.act(async () => {
      if (at) {
        const [x, y] = at
        if (![x, y].every(Number.isFinite)) throw httpError(400, '"at" looks like 120,400')
        return this.driver.tap({ x, y, how })
      }
      for (const target of targets) {
        await this.driver.tap({ ...await this.reveal(target), how })
        await pause(80)
      }
    })
  }

  write({ what, text, enter }) {
    return this.act(async () => {
      const item = what ? await this.find(what) : null
      if (item && this.driver.choose && await this.driver.choose(item, text)) return
      for (let tries = 0; ; tries++) {
        if (item && (tries || !item.focus || !this.driver.keepsCursor)) await this.driver.tap({ ...await this.reveal(item.id), how: 'press' })
        try {
          await this.driver.write(text, item)
          break
        } catch (error) {
          if (!item || tries || !/cursor/.test(error.message)) throw error
          await this.read()
        }
      }
      if (enter) await this.driver.key('enter')
    })
  }

  scroll({ to = 'down', what, find }) {
    return this.act(async () => {
      const wanted = searches(find)
      const boxOf = async () => {
        if (!what) return this.area()
        const [x, y, width, height] = (await this.find(what)).box
        return { x, y, width, height }
      }
      if (!wanted.length) return this.driver.scroll(to, await boxOf())
      let last = ''
      for (let i = 0; i <= SCROLLS; i++) {
        const seen = i ? await this.settled() : await this.read()
        if (seen.items.some(item => !item.away && fits(item, wanted))) return
        const print = this.print(seen)
        if (print === last) break
        last = print
        await this.driver.scroll(to, await boxOf())
      }
      throw httpError(404, `Scrolled ${to}, "${find}" did not show up`)
    })
  }

  key = ({ key }) => this.act(() => this.driver.key(key))
  open = ({ what, fresh }) => this.inTurn(async () => {
    await this.driver.open(what, { fresh })
    return this.list(await this.settled(), { limit: CHANGED })
  })

  mode = input => this.inTurn(async () => {
    await this.driver.mode(input)
    return this.headOf(await this.settled())
  })

  wait = ({ find, gone = false, seconds = 15 }) => this.inTurn(async () => {
    const wanted = searches(find)
    if (!wanted.length) throw httpError(400, 'Give the words to wait for')
    const end = Date.now() + Math.min(Math.max(seconds, 0), 90) * 1000
    while (true) {
      const seen = await this.read()
      const found = seen.items.filter(item => !item.away && fits(item, wanted))
      if (gone ? !found.length : found.length) return gone ? 'It is gone' : found.slice(0, 10).map(item => `${item.id} ${lineOf(item)}`).join('\n')
      if (Date.now() >= end) {
        const isBelow = !gone && seen.items.some(item => fits(item, wanted))
        throw httpError(408, isBelow ? `"${find}" is there but out of view, use scroll with find` : `"${find}" is ${gone ? 'still there' : 'not there'} after ${seconds} s`)
      }
      await pause(this.driver.isSlow ? 50 : 250)
    }
  })
}
