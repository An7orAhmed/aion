import { clamp, mix, randomFrom, seedOf } from '../world/math.js'
import { timeOf } from '../world/spec.js'

const CUT_S = 0.24
const STAGGER = 0.028
const out = k => 1 - (1 - clamp(k)) ** 4
const back = k => clamp(k) >= 1 ? 1 : 1 + 2.4 * (clamp(k) - 1) ** 3 + 1.4 * (clamp(k) - 1) ** 2
const inward = k => clamp(k) ** 3
const make = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) })
const drawn = (tag, facts) => {
  const item = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(facts)) item.setAttribute(key, value)
  return item
}
const lettersOf = text => [...new Intl.Segmenter('bn', { granularity: 'grapheme' }).segment(text)].map(({ segment }) => segment)

function splitText(text, by) {
  const box = make('span', 'f-text')
  const bits = []
  let isMarked = false
  for (const word of text.split(/(\s+)/)) {
    if (!word.trim()) {
      box.append(/\n/.test(word) ? document.createElement('br') : ' ')
      continue
    }
    if (word.startsWith('*')) isMarked = true
    const holder = make('span', `f-word${isMarked ? ' f-mark' : ''}`)
    const clean = word.replaceAll('*', '')
    if (/.\*/.test(word)) isMarked = false
    for (const bit of by === 'letters' ? lettersOf(clean) : [clean]) {
      const piece = make('span', 'f-bit', bit)
      bits.push(piece)
      holder.append(piece)
    }
    box.append(holder)
  }
  return { box, bits }
}

function enterBits(bits, how, age, stagger) {
  bits.forEach((bit, i) => {
    const k = (age - i * stagger) / 0.42
    if (how === 'none') return
    if (how === 'type') bit.style.opacity = k > 0 ? 1 : 0
    else if (how === 'fade') bit.style.opacity = clamp(k)
    else if (how === 'pop') bit.style.transform = `scale(${Math.max(0, back(k))})`
    else if (how === 'slam') {
      bit.style.transform = `scale(${mix(2.6, 1, out(k * 1.5))})`
      bit.style.opacity = clamp(k * 5)
    } else if (how === 'slide') {
      bit.style.transform = `translateX(${(1 - out(k)) * -1.2}em)`
      bit.style.opacity = clamp(k * 2.4)
    } else {
      bit.style.transform = `translateY(calc(${1 - out(k)} * (115% + .5em)))`
      bit.style.opacity = k > 0 ? 1 : 0
    }
  })
}

const textLayer = (className, normal) => ({ text, in: how = normal }) => {
  const { box, bits } = splitText(text, how === 'letters' || how === 'type' ? 'letters' : 'words')
  box.classList.add(className, ...(['letters', 'words', 'rise'].includes(how) ? ['f-masked'] : []))
  return { box, draw: age => enterBits(bits, how, age, how === 'letters' || how === 'type' ? STAGGER : how === 'rise' ? 0 : 0.075) }
}
const itemsLayer = (className, build) => layer => {
  const box = make('div', className)
  const rows = layer.items.map((item, i) => {
    const row = build(item, i, layer)
    box.append(row)
    return row
  })
  return { box, draw: (age, left, cues) => rows.forEach((row, i) => {
    const k = (age - (cues?.[i] ?? i * 0.16)) / 0.4
    row.style.opacity = clamp(k * 3)
    row.style.transform = `translateY(${(1 - out(k)) * 1.1}em) scale(${mix(0.92, 1, back(k))})`
  }) }
}
const shortOf = (value, target) => {
  const digits = Number.isInteger(target) ? 0 : Math.min(3, String(target).split('.')[1].length)
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

const BUILD = {
  title: textLayer('f-title', 'letters'),
  note: textLayer('f-note', 'words'),
  mark: textLayer('f-badge', 'pop'),
  chips: itemsLayer('f-chips', item => make('span', 'f-chip', item)),
  list: itemsLayer('f-list', item => make('div', 'f-row', item)),
  quote: ({ text, by }) => {
    const { box, bits } = splitText(text, 'words')
    box.classList.add('f-quote')
    const who = by && make('div', 'f-by', by)
    if (who) box.append(who)
    return { box, draw: age => {
      enterBits(bits, 'fade', age, 0.09)
      if (who) who.style.opacity = clamp((age - bits.length * 0.09) / 0.4)
    } }
  },
  lower: ({ text, by }) => {
    const box = make('div', 'f-lower')
    box.append(make('b', '', text), ...(by ? [make('span', '', by)] : []))
    return { box, draw: (age, left) => (box.style.clipPath = `inset(0 ${(1 - Math.min(out(age / 0.5), out(left / 0.3))) * 100}% 0 0)`) }
  },
  count: ({ to, from = 0, unit: suffix = '', text }) => {
    const box = make('div', 'f-count')
    const number = make('b', '')
    box.append(number, ...(text ? [make('span', '', text)] : []))
    return { box, draw: age => {
      number.textContent = shortOf(mix(from, to, out(age / 1.3)), to) + suffix
      box.style.opacity = clamp(age / 0.15)
      box.style.transform = `scale(${mix(0.8, 1, back(age / 0.4))})`
    } }
  },
  ring: ({ to, text, unit: suffix = '%' }) => {
    const box = make('div', 'f-ring')
    const svg = drawn('svg', { viewBox: '0 0 100 100' })
    const circle = { cx: 50, cy: 50, r: 43, fill: 'none', 'stroke-width': 9 }
    const arc = drawn('circle', { ...circle, class: 'f-line', pathLength: 100, transform: 'rotate(-90 50 50)', 'stroke-linecap': 'round' })
    svg.append(drawn('circle', { ...circle, class: 'f-track' }), arc)
    const number = make('b', '')
    box.append(svg, number, ...(text ? [make('span', '', text)] : []))
    return { box, draw: age => {
      const now = clamp(to / 100) * out(age / 1.3)
      arc.setAttribute('stroke-dasharray', `${Math.max(0.01, now * 100)} 200`)
      number.textContent = shortOf(to * out(age / 1.3), to) + suffix
      box.style.opacity = clamp(age / 0.2)
    } }
  },
  bars: ({ items, unit: suffix = '' }) => {
    const box = make('div', 'f-bars')
    const most = Math.max(...items.map(({ value }) => Math.abs(value))) || 1
    const rows = items.map(({ name, value }) => {
      const row = make('div', `f-bar${Math.abs(value) === most ? ' f-most' : ''}`)
      const [fill, number] = [make('i', ''), make('b', '')]
      const track = make('div', 'f-slot')
      track.append(fill)
      row.append(make('span', '', name), track, number)
      box.append(row)
      return { row, fill, number, value }
    })
    return { box, draw: age => rows.forEach(({ row, fill, number, value }, i) => {
      const k = out((age - i * 0.12) / 0.9)
      fill.style.width = `${Math.abs(value) / most * 100 * k}%`
      number.textContent = shortOf(value * k, value) + suffix
      row.style.opacity = clamp((age - i * 0.12) / 0.2)
    }) }
  },
  line: ({ items, text }) => {
    const box = make('div', 'f-chart')
    const [low, high] = [Math.min(...items), Math.max(...items)]
    const spots = items.map((value, i) => [4 + i / Math.max(1, items.length - 1) * 192, 92 - (value - low) / (high - low || 1) * 80])
    const svg = drawn('svg', { viewBox: '0 0 200 100' })
    const path = `M${spots.map(spot => spot.map(value => value.toFixed(2)).join(' ')).join('L')}`
    const line = drawn('path', { d: path, class: 'f-line', fill: 'none', 'stroke-width': 2.2, pathLength: 100, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' })
    const area = drawn('path', { d: `${path}L196 100L4 100Z`, class: 'f-area' })
    const dot = drawn('circle', { r: 3.4, class: 'f-dot' })
    svg.append(...[25, 50, 75].map(y => drawn('path', { d: `M4 ${y}H196`, class: 'f-grid' })), area, line, dot)
    box.append(svg, ...(text ? [make('span', '', text)] : []))
    return { box, draw: age => {
      const k = clamp(age / 1.5) * (spots.length - 1)
      const i = Math.min(spots.length - 2, Math.floor(k))
      const [a, b] = [spots[Math.max(0, i)], spots[Math.max(0, i) + 1] || spots[0]]
      const spot = a.map((value, n) => mix(value, b[n], k - i))
      dot.setAttribute('cx', spot[0])
      dot.setAttribute('cy', spot[1])
      line.style.clipPath = area.style.clipPath = `inset(-10% ${100 - spot[0] / 2}% -10% 0)`
      line.style.transformBox = area.style.transformBox = 'view-box'
      line.style.clipPath += ' view-box'
      area.style.clipPath += ' view-box'
      box.style.opacity = clamp(age / 0.2)
    } }
  },
  steps: ({ items }) => {
    const box = make('div', 'f-steps')
    const nodes = items.map((item, i) => {
      const node = make('div', 'f-step', item)
      if (i) box.append(make('i', 'f-arrow'))
      box.append(node)
      return node
    })
    const arrows = [...box.querySelectorAll('.f-arrow')]
    return { box, draw: (age, left, cues) => {
      const at = i => cues?.[i] ?? i * 0.45
      nodes.forEach((node, i) => {
        const k = (age - at(i)) / 0.4
        node.style.opacity = clamp(k * 3)
        node.style.transform = `scale(${mix(0.6, 1, back(k))})`
        node.classList.toggle('f-now', age >= at(i) && (i === nodes.length - 1 || age < at(i + 1)))
      })
      arrows.forEach((arrow, i) => arrow.style.setProperty('--k', out((age - at(i + 1) + 0.2) / 0.3)))
    } }
  },
  versus: ({ items: [first, second = ''] }) => {
    const box = make('div', 'f-versus')
    const [a, b, middle] = [make('div', 'f-side', first), make('div', 'f-side f-other', second), make('b', '', 'VS')]
    box.append(a, middle, b)
    return { box, draw: age => {
      a.style.transform = `translateX(${(1 - out(age / 0.5)) * -130}%)`
      b.style.transform = `translateX(${(1 - out(age / 0.5)) * 130}%)`
      middle.style.transform = `scale(${Math.max(0, back((age - 0.35) / 0.4))})`
      a.style.opacity = b.style.opacity = clamp(age / 0.1)
    } }
  },
  code: ({ text }) => {
    const box = make('pre', 'f-code')
    const letters = lettersOf(text)
    const pace = Math.max(26, letters.length / 5)
    const [shown, rest] = [make('span', ''), make('span', 'f-unseen')]
    const caret = make('i', 'f-caret')
    box.append(shown, caret, rest)
    return { box, draw: age => {
      const count = Math.floor(clamp(age * pace, 0, letters.length))
      shown.textContent = letters.slice(0, count).join('')
      rest.textContent = letters.slice(count).join('')
      caret.style.opacity = count < letters.length || age % 0.9 < 0.5 ? 1 : 0
      box.style.opacity = clamp(age / 0.2)
    } }
  },
  picture: ({ file, size = 60, in: how = 'pop' }, { pictures }) => {
    const box = Object.assign(make('img', 'f-picture'), { src: pictures[file] })
    box.style.width = `${size}vw`
    return { box, draw: age => {
      enterBits([box], how, age, 0)
      box.style.transform += ` rotate(${Math.sin(age * 0.7) * 0.6}deg) scale(${1 + age * 0.006})`
    } }
  },
  draw: ({ path, size = 40, color }) => {
    const svg = drawn('svg', { class: 'f-draw' })
    const line = drawn('path', { d: path, class: 'f-line', fill: 'none', pathLength: 100, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
    svg.append(line)
    svg.style.width = `${size}vw`
    return { box: svg, ready: () => {
      const { x, y, width, height } = line.getBBox()
      const thick = Math.max(width, height) * 0.022
      svg.setAttribute('viewBox', [x - thick, y - thick, width + thick * 2, height + thick * 2].join(' '))
      line.setAttribute('stroke-width', thick)
      if (color) line.style.stroke = color
    }, draw: age => line.setAttribute('stroke-dasharray', `${Math.max(0.01, out(age / 1.6) * 100)} 200`) }
  }
}

function backdropOf(kind, seed) {
  const canvas = make('canvas', 'f-back')
  canvas.width = innerWidth
  canvas.height = innerHeight
  const pen = canvas.getContext('2d')
  const color = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  const [bg, panel, accent] = ['--bg', '--panel', '--accent'].map(color)
  const random = randomFrom(seed)
  const spots = Array.from({ length: 5 }, () => [random(), random(), random()])
  const [wide, tall] = [canvas.width, canvas.height]
  const unitSize = Math.min(wide, tall)
  const glow = (x, y, size, tone, power) => {
    const light = pen.createRadialGradient(x, y, 0, x, y, size)
    light.addColorStop(0, tone)
    light.addColorStop(1, `${tone.slice(0, 7)}00`)
    pen.globalAlpha = power
    pen.fillStyle = light
    pen.fillRect(0, 0, wide, tall)
    pen.globalAlpha = 1
  }
  return { canvas, draw: time => {
    pen.fillStyle = bg
    pen.fillRect(0, 0, wide, tall)
    if (kind === 'plain') return
    glow(wide * (0.5 + 0.2 * Math.sin(time * 0.3)), tall * 0.35, unitSize * 1.2, panel, 0.95)
    if (kind === 'aurora') spots.forEach(([x, y, u], i) => glow(wide * (x + 0.16 * Math.sin(time * (0.35 + u * 0.3) + i)), tall * (y + 0.14 * Math.cos(time * (0.3 + u * 0.3) + i * 2)), unitSize * (0.4 + u * 0.5), i % 2 ? accent : panel, i % 2 ? 0.34 : 0.9))
    pen.strokeStyle = pen.fillStyle = accent
    if (kind === 'grid' || kind === 'dots') {
      const gap = unitSize / 13
      const move = time * gap * 0.22 % gap
      pen.globalAlpha = 0.17
      pen.lineWidth = unitSize / 700
      for (let x = -gap + move; x < wide + gap; x += gap) for (let y = -gap + move; y < tall + gap; y += gap) {
        pen.beginPath()
        if (kind === 'dots') {
          pen.arc(x, y, unitSize * 0.0034 * (1.4 + Math.sin(x * 0.004 + y * 0.006 - time * 2)), 0, 7)
          pen.fill()
        } else {
          pen.rect(x, y, gap, gap)
          pen.stroke()
        }
      }
    }
    if (kind === 'rays') {
      pen.globalAlpha = 0.09
      for (let i = 0; i < 14; i++) {
        const turn = i / 14 * 2 * Math.PI + time * 0.12
        pen.beginPath()
        pen.moveTo(wide / 2, tall / 2)
        pen.arc(wide / 2, tall / 2, wide + tall, turn, turn + Math.PI / 14)
        pen.fill()
      }
    }
    if (kind === 'waves' || kind === 'rings') {
      pen.globalAlpha = 0.2
      pen.lineWidth = unitSize / 420
      for (let i = 0; i < 12; i++) {
        pen.beginPath()
        if (kind === 'rings') pen.arc(wide / 2, tall / 2, ((i + time * 0.5 % 1) / 12) * Math.hypot(wide, tall) / 2, 0, 7)
        else for (let x = 0; x <= wide; x += wide / 60) pen.lineTo(x, tall * (0.2 + i * 0.055) + Math.sin(x / wide * 7 + time * 0.9 + i * 0.35) * tall * 0.045 * (1 + i * 0.1))
        pen.stroke()
      }
    }
    if (kind === 'paper') {
      const paper = randomFrom(seed + Math.floor(time * 8))
      for (let i = 0; i < 700; i++) {
        pen.globalAlpha = 0.05
        pen.fillRect(paper() * wide, paper() * tall, paper() * unitSize * 0.008, unitSize * 0.0012)
      }
    }
    pen.globalAlpha = 1
  } }
}

const CUT_MOVES = {
  whip: k => ({ transform: `translateX(${k * -100}%) skewX(${Math.sin(Math.abs(k) * Math.PI) * 7}deg)` }),
  'whip up': k => ({ transform: `translateY(${k * -100}%)` }),
  zoom: k => ({ transform: `scale(${k > 0 ? 1 + k * 2.4 : 1 + k * 0.55})`, opacity: 1 - Math.abs(k) ** 2 }),
  spin: k => ({ transform: `rotate(${k * 75}deg) scale(${1 + Math.abs(k) * 1.6})`, opacity: 1 - Math.abs(k) ** 3 }),
  iris: k => ({ clipPath: `circle(${(1 - Math.abs(k)) * 75}% at 50% 50%)` })
}

export function openFlat({ layers = [], back: backKind, cutIn, cutOut, fx = [], beat, seconds, cues = [], pictures = {}, seed = 1 }, holder) {
  const clock = { seconds, cues }
  const stage = document.getElementById('aion-stage')
  const backdrop = backKind && !backKind.startsWith('#') ? backdropOf(backKind, seed) : null
  if (backdrop) stage.prepend(backdrop.canvas)
  const places = new Map()
  const placeOf = at => {
    const key = Array.isArray(at) ? at.join() : at
    if (!places.has(key)) {
      const box = make('div', Array.isArray(at) ? 'f-place f-free' : `f-place f-${key.replace(' ', ' f-')}`)
      if (Array.isArray(at)) Object.assign(box.style, { left: `${at[0]}%`, top: `${at[1]}%` })
      holder.append(box)
      places.set(key, box)
    }
    return places.get(key)
  }
  const built = layers.map(layer => {
    const { show, size, color, font, at = show === 'lower' ? 'bottom left' : show === 'title' || show === 'note' ? 'top' : 'center' } = layer
    const from = timeOf(layer.time ?? 0, clock)
    const until = timeOf(layer.until ?? 'end+9', clock)
    const item = BUILD[show](layer, { pictures })
    if (size && !['picture', 'draw'].includes(show)) item.box.style.fontSize = `${size}vmin`
    if (color) item.box.style.color = color
    if (font) item.box.classList.add(`f-font-${font}`)
    placeOf(at).append(item.box)
    item.ready?.()
    const isSpoken = layer.items && cues.length === layer.items.length && layer.time === undefined
    return { ...item, from, until, cues: isSpoken ? cues.map(cue => cue - from) : null }
  })
  for (const box of holder.querySelectorAll('.f-title')) {
    const widest = Math.max(...[...box.querySelectorAll('.f-word')].map(word => word.offsetWidth))
    const room = box.parentElement.clientWidth
    if (widest > room) box.style.fontSize = `${parseFloat(getComputedStyle(box).fontSize) * room / widest * 0.98}px`
  }

  const veil = make('div', 'f-veil')
  document.body.append(veil)
  const overs = Object.fromEntries(fx.filter(name => ['leak', 'bars', 'scan', 'grain', 'vignette'].includes(name)).map(name => {
    const box = make('div', `f-over f-fx-${name}`)
    document.body.append(box)
    return [name, box]
  }))
  const random = seedOf('fx') + seed

  const cutState = time => {
    const [first, last] = [time / CUT_S, (seconds - time) / CUT_S]
    if (cutIn && cutIn !== 'cut' && first < 1) return { kind: cutIn, k: -inward(1 - first), raw: 1 - first }
    if (cutOut && cutOut !== 'cut' && last < 1) return { kind: cutOut, k: inward(1 - last), raw: 1 - last }
    return null
  }
  const notes = () => {
    const shown = built.filter(({ box }) => box.style.visibility !== 'hidden').map(({ box }, i) => ({ name: layers[built.findIndex(item => item.box === box)].show, box: box.getBoundingClientRect(), i }))
    const found = shown.filter(({ box }) => box.left < -2 || box.top < -2 || box.right > innerWidth + 2 || box.bottom > innerHeight + 2).map(({ name }) => `${name} is cut off at the edge, make it smaller or shorter`)
    for (const a of shown) for (const b of shown) if (a.i < b.i && Math.min(a.box.right, b.box.right) - Math.max(a.box.left, b.box.left) > 4 && Math.min(a.box.bottom, b.box.bottom) - Math.max(a.box.top, b.box.top) > 4) found.push(`${a.name} lies over ${b.name}, use another place or time`)
    return found
  }
  return { notes, draw: time => {
    backdrop?.draw(time)
    for (const { box, draw, from, until, cues: spoken } of built) {
      const [age, left] = [time - from, until - time]
      const isShown = age >= 0 && left > 0
      box.style.visibility = isShown ? 'visible' : 'hidden'
      if (!isShown) continue
      draw(age, left, spoken)
      if (left < 0.22) box.style.opacity = left / 0.22
      else if (!box.style.opacity || box.style.opacity === '0') box.style.opacity = ''
    }
    const now = { transform: '', opacity: '', clipPath: '' }
    const moves = []
    if (fx.includes('beat') && beat) moves.push(`scale(${1 + 0.022 * Math.exp(-(time % beat) * 9)})`)
    if (fx.includes('shake')) {
      const power = beat ? Math.exp(-(time % beat) * 7) : 0.6
      moves.push(`translate(${Math.sin(time * 61) * 0.5 * power}vmin,${Math.cos(time * 53) * 0.5 * power}vmin) scale(1.02)`)
    }
    veil.style.opacity = 0
    veil.style.clipPath = ''
    const cut = cutState(time)
    const isGlitch = cut?.kind === 'glitch' || fx.includes('glitch') && randomFrom(random + Math.floor(time * 5))() > 0.86
    if (cut) {
      const { kind, k, raw } = cut
      if (CUT_MOVES[kind]) {
        const move = CUT_MOVES[kind](k)
        if (move.transform) moves.unshift(move.transform)
        Object.assign(now, { ...move, transform: '' })
      }
      if (kind === 'fade' || kind === 'flash') {
        veil.style.background = kind === 'fade' ? 'var(--bg)' : '#fff'
        veil.style.opacity = kind === 'fade' ? raw : raw ** 2 * 0.85
      }
      if (kind === 'wipe' || kind === 'slices') {
        veil.style.background = 'var(--accent)'
        veil.style.opacity = 1
        const share = clamp(raw * 1.05) * 100
        const isLeaving = k > 0
        const bars = kind === 'wipe' ? 1 : 7
        const shape = Array.from({ length: bars }, (_, i) => {
          const own = clamp(share * 1.5 - i / bars * 50, 0, 100)
          const [y1, y2] = [i / bars * 100, (i + 1) / bars * 100 + 0.2]
          const [x1, x2] = isLeaving ? [0, own] : [100 - own, 100]
          return `M${x1 * innerWidth / 100} ${y1 * innerHeight / 100}H${x2 * innerWidth / 100}V${y2 * innerHeight / 100}H${x1 * innerWidth / 100}Z`
        }).join('')
        veil.style.clipPath = `path("${shape}")`
      }
    }
    if (isGlitch) {
      const jump = randomFrom(random + Math.floor(time * 24))
      const [a, b] = [jump() * 80, 8 + jump() * 30]
      moves.push(`translateX(${(jump() - 0.5) * 7}vmin) skewX(${(jump() - 0.5) * 5}deg)`)
      now.clipPath = jump() > 0.5 ? `inset(${a}% 0 ${Math.max(0, 100 - a - b)}% 0)` : ''
      veil.style.background = `linear-gradient(90deg,#ff004c55,#00e5ff55)`
      veil.style.opacity = 0.7
    }
    now.transform = moves.join(' ')
    Object.assign(stage.style, now)
    if (overs.leak) overs.leak.style.transform = `translateX(${Math.sin(time * 0.7 + seed) * 45}%) rotate(18deg)`
    if (overs.scan) overs.scan.style.backgroundPositionY = `${time * 40 % 8}px`
    if (overs.grain) overs.grain.style.backgroundPosition = `${randomFrom(random + Math.floor(time * 15))() * 200}px ${randomFrom(random + 9 + Math.floor(time * 15))() * 200}px`
  } }
}
