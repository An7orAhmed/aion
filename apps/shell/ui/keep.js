const DB = 'aion-keep'
const TABLE = 'big'
const MARK = { isBig: true }
const SMALL_CHARS = 500000

const done = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
})

let opened
function openBig() {
  opened ??= (() => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(TABLE)
    return done(request)
  })().catch(error => {
    opened = null
    throw error
  })
  return opened
}
const inBig = async (mode, work) => done(work((await openBig()).transaction(TABLE, mode).objectStore(TABLE)))
const browserBig = {
  get: key => inBig('readonly', table => table.get(key)),
  put: (key, value) => inBig('readwrite', table => table.put(value, key)),
  drop: key => inBig('readwrite', table => table.delete(key))
}

export function createKeep(key, { small = localStorage, big = browserBig } = {}) {
  let turn = Promise.resolve()
  let hasBig = false
  const inTurn = work => {
    const next = turn.then(work)
    turn = next.catch(() => {})
    return next
  }
  const read = () => {
    try {
      return JSON.parse(small.getItem(key))
    } catch {
      return null
    }
  }
  const dropBig = () => {
    if (!hasBig) return
    hasBig = false
    inTurn(() => big.drop(key)).catch(() => {})
  }
  return {
    read() {
      const value = read()
      hasBig = Boolean(value?.isBig)
      return hasBig ? null : value
    },
    readBig: () => hasBig ? inTurn(() => big.get(key)).then(value => value ?? null) : Promise.resolve(null),
    async write(value) {
      const text = JSON.stringify(value)
      try {
        if (text.length > SMALL_CHARS) throw new Error('Too large')
        small.setItem(key, text)
        dropBig()
      } catch {
        hasBig = true
        await inTurn(() => big.put(key, value))
        if (hasBig) small.setItem(key, JSON.stringify(MARK))
      }
    },
    drop() {
      small.removeItem(key)
      dropBig()
    }
  }
}
