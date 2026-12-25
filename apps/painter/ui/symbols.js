import { icon } from '../../shell/ui/icons.js'

const fromIcon = name => icon(name).replace(/^<svg[^>]*>|<\/svg>$/g, '')

const ICON_SETS = {
  Marks: ['check', 'x', 'alert', 'helpCircle', 'star', 'heart', 'target', 'bookmark', 'flame', 'zap', 'bulb', 'eye'],
  Tech: ['laptop', 'monitor', 'phone', 'globe', 'cloud', 'db', 'cpu', 'wifi', 'usb', 'code', 'terminal', 'branch'],
  Things: ['users', 'person', 'home', 'store', 'cart', 'folder', 'file', 'msg', 'lock', 'settings', 'clock', 'truck']
}

const DRAWN_SETS = {
  Flow: {
    cylinder: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/>',
    process: '<path d="M2 5h20v14H2zM6 5v14M18 5v14"/>',
    document: '<path d="M3 4h18v14c-5-3-8 4-18 1z"/>',
    data: '<path d="M7 5h15l-5 14H2z"/>',
    hexagon: '<path d="M7 4h10l5 8-5 8H7l-5-8z"/>',
    bubble: '<path d="M3 4h18v12H11l-5 5v-5H3z"/>'
  },
  Circuit: {
    resistor: '<path d="M1 12h4l1.5-4 3 8 3-8 3 8 1.5-4H23"/>',
    capacitor: '<path d="M1 12h9M14 12h9M10 5v14M14 5v14"/>',
    inductor: '<path d="M1 14h3a2.6 2.6 0 0 1 5.3 0 2.6 2.6 0 0 1 5.3 0 2.6 2.6 0 0 1 5.3 0H23"/>',
    diode: '<path d="M1 12h7M16 12h7M8 6v12l8-6zM16 6v12"/>',
    led: '<path d="M1 14h7M16 14h7M8 8v12l8-6zM16 8v12M13 6l3-4M16 2h-2.4M16 2v2.4M18 7l3-4M21 3h-2.4M21 3v2.4"/>',
    transistor: '<circle cx="13" cy="12" r="9"/><path d="M1 12h8M9 6.5v11M9 10l8-5.5V1M9 14l8 5.5V23M17 19.5l-3.2-.5M17 19.5l-1.4-2.9"/>',
    source: '<path d="M12 1v8M12 15v8M5 9h14M8.5 15h7"/>',
    ground: '<path d="M12 2v10M4 12h16M7 16h10M10 20h4"/>',
    switch: '<circle cx="6" cy="14" r="1.5"/><circle cx="18" cy="14" r="1.5"/><path d="M1 14h3.5M19.5 14H23M7.2 13.2L17 7"/>',
    lamp: '<circle cx="12" cy="12" r="7"/><path d="M1 12h4M19 12h4M7 7l10 10M17 7L7 17"/>',
    opamp: '<path d="M5 3v18l15-9zM1 8h4M1 16h4M20 12h3M7 8h3M7 16h3M8.5 14.5v3"/>',
    chip: '<path d="M6 3h12v18H6zM2 7h4M2 12h4M2 17h4M18 7h4M18 12h4M18 17h4"/><circle cx="9" cy="6" r=".6"/>'
  }
}

export const SYMBOL_GROUPS = [
  ...Object.entries(DRAWN_SETS).map(([label, set]) => ({ label, names: Object.keys(set) })),
  ...Object.entries(ICON_SETS).map(([label, names]) => ({ label, names }))
]

const PATHS = new Map([
  ...Object.values(DRAWN_SETS).flatMap(set => Object.entries(set)),
  ...Object.values(ICON_SETS).flat().map(name => [name, fromIcon(name)])
])

export const hasSymbol = name => PATHS.has(name)
export const symbolPath = name => PATHS.get(name) || ''
