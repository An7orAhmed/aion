(() => {
  if (window !== top || location.hostname !== 'localhost') return
  const shown = new Map()
  let count = 0
  class Notice extends EventTarget {
    static permission = 'granted'
    static requestPermission = async () => 'granted'
    constructor(title, { body = '', tag } = {}) {
      super()
      this.id = String(tag || `notice${++count}`)
      shown.set(this.id, this)
      window.__TAURI_INTERNALS__.invoke('notify', { id: this.id, title: String(title), body: String(body) }).catch(() => this.close())
    }
    close() {
      shown.delete(this.id)
    }
  }
  Object.defineProperty(window, 'Notification', { value: Notice, configurable: true })
  Object.defineProperty(window, '__aionNoticeClick', { value: id => shown.get(id)?.onclick?.() })
  Object.defineProperty(window, '__aionDragFile', { value: (path, image = null) => window.__TAURI_INTERNALS__.invoke('drag_file', { path: String(path), image: image ? String(image) : null }) })
})()
