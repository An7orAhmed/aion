export const line = (...pts) => ({ t: 'line', pts })
export const rect = (x, y, w, h) => ({ t: 'rect', x, y, w, h })
export const circle = (x, y, r) => ({ t: 'circle', x, y, r })
export const through = (num, x, y, size = 1.7, drill = 1) => ({ num: String(num), x, y, w: size, h: size, drill, shape: num === 1 ? 'rect' : 'circle' })
