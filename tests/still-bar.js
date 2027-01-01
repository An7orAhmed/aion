export const stillBar = bar => `
  const bar = document.querySelector(${JSON.stringify(bar)})
  const spots = () => [bar, ...bar.querySelectorAll('button, select, input')].map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height].map(Math.round).join(' ') }).join('|')
  const readouts = [...bar.querySelectorAll('.cv-sim-read')]
  const moved = []
  for (const width of ['', '900px', '640px', '400px']) {
    bar.style.width = width
    const shapes = new Set()
    for (const [time, pace] of [['1 s', ''], ['35.52 s', '690 ms/s'], ['999.9 ms', '1 s/s'], ['', '']]) {
      readouts[0].textContent = time
      readouts[1].textContent = pace
      shapes.add(spots())
    }
    if (shapes.size !== 1) moved.push(width || 'full')
  }
  bar.style.width = ''
  const last = [...bar.querySelectorAll('.cv-sim-read, select, input, [data-layer], [data-view], [data-winopen]')].filter(el => el.offsetParent).slice(-2)
  return { moved, count: readouts.length, isLast: last.every(el => readouts.includes(el)) }`
