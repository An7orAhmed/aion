export function zoomable(stage, pic, label) {
  const v = { s: 1, x: 0, y: 0, fit: 1, fitted: true }
  const apply = () => {
    pic.style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.s})`
    stage.classList.toggle('zoomed', !v.fitted)
    if (label) label.textContent = v.fitted ? 'Fit' : `${Math.round((v.s / v.fit) * 100)}%`
  }
  const fit = () => {
    const w = pic.naturalWidth
    const h = pic.naturalHeight
    if (!w || !stage.clientWidth) return
    v.fit = Math.min(stage.clientWidth / w, stage.clientHeight / h, 1)
    v.s = v.fit
    v.x = (stage.clientWidth - w * v.s) / 2
    v.y = (stage.clientHeight - h * v.s) / 2
    v.fitted = true
    apply()
  }
  const upgrade = () => {
    const src = pic.dataset.full
    if (!src) return
    delete pic.dataset.full
    const big = new Image()
    big.onload = () => {
      const ratio = pic.naturalWidth / big.naturalWidth
      pic.src = src
      v.s *= ratio
      v.fit *= ratio
      apply()
    }
    big.src = src
  }
  const zoomAt = (s, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) => {
    s = Math.min(Math.max(s, v.fit), v.fit * 20, 8)
    if (s <= v.fit * 1.001) return fit()
    v.x = cx - ((cx - v.x) * s) / v.s
    v.y = cy - ((cy - v.y) * s) / v.s
    v.s = s
    v.fitted = false
    upgrade()
    apply()
  }
  const point = e => {
    const r = stage.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  pic.addEventListener('load', () => v.fitted && fit())
  if (pic.complete) requestAnimationFrame(fit)
  const ro = new ResizeObserver(() => v.fitted && fit())
  ro.observe(stage)
  stage.addEventListener('wheel', e => {
    e.preventDefault()
    if (!e.deltaY) return
    zoomAt(v.s * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), ...point(e))
  }, { passive: false })
  stage.addEventListener('dblclick', e => (v.fitted ? zoomAt(v.fit * 3, ...point(e)) : fit()))
  stage.addEventListener('pointerdown', e => {
    if (v.fitted || e.button) return
    const start = [e.clientX - v.x, e.clientY - v.y]
    stage.setPointerCapture(e.pointerId)
    stage.classList.add('panning')
    const move = m => {
      v.x = m.clientX - start[0]
      v.y = m.clientY - start[1]
      apply()
    }
    const up = () => {
      stage.classList.remove('panning')
      stage.removeEventListener('pointermove', move)
    }
    stage.addEventListener('pointermove', move)
    stage.addEventListener('pointerup', up, { once: true })
    stage.addEventListener('pointercancel', up, { once: true })
  })
  return {
    in: () => zoomAt(v.s * 1.5),
    out: () => zoomAt(v.s / 1.5),
    fit,
    stop: () => ro.disconnect()
  }
}
