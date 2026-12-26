import { icon } from '../../shell/ui/icons.js'

const cut = (type, more) => ({ type, op: 'cut', ...more })
const add = (type, more) => ({ type, op: 'add', ...more })

const GROUPS = [
  ['Controls', [
    ['button', 'button', 'Button', { type: 'button' }],
    ['key', 'square', 'Square key', { type: 'button', size: [14, 14], radius: 2, rise: 2.5 }],
    ['keypad', 'grid', 'Keypad', { type: 'button', name: 'Keypad', size: [11, 11], radius: 2, repeat: [3, 4, 15, 15] }],
    ['dpad', 'plus', 'D pad', { type: 'button', name: 'D pad', form: 'cross', size: [24, 24], radius: 1.5, rise: 3 }],
    ['knob', 'knob', 'Knob', { type: 'knob' }],
    ['slider', 'slider', 'Slider', { type: 'slider' }],
    ['joystick', 'joystick', 'Joystick', { type: 'joystick' }],
    ['rocker', 'power', 'Rocker', { type: 'port', port: 'rocker-19x13' }],
    ['toggle', 'gauge', 'Toggle', { type: 'port', port: 'toggle-6' }]
  ]],
  ['Screen and light', [
    ['display', 'monitor', 'Display', { type: 'display' }],
    ['oled', 'monitor', 'OLED 0.96', { type: 'display', model: 'oled-0.96' }],
    ['lcd', 'monitor', 'LCD 16×2', { type: 'display', model: 'lcd-1602' }],
    ['led', 'bulb', 'Light pipe', { type: 'led' }],
    ['led-5', 'sun', 'LED 5 mm', { type: 'port', port: 'led-5' }]
  ]],
  ['Ports and air', [
    ['usb-c', 'usb', 'USB C', { type: 'port', port: 'usb-c' }],
    ['dc-jack', 'zap', 'DC jack', { type: 'port', port: 'dc-jack' }],
    ['audio', 'headphones', 'Audio', { type: 'port', port: 'audio-3.5' }],
    ['gland', 'cable', 'Cable gland', { type: 'port', port: 'gland-pg7' }],
    ['fan', 'flower', 'Fan 40', { type: 'port', port: 'fan-40' }],
    ['speaker', 'volume', 'Speaker', cut('vent', { name: 'Speaker', size: [30, 30], pattern: 'hex', hole: 2.4, bar: 1.4 })]
  ]],
  ['Depth and body', [
    ['pocket', 'pocket', 'Pocket', cut('box', { name: 'Pocket', size: [30, 18], radius: 2, depth: 1 })],
    ['raised', 'layers', 'Raised pad', add('box', { name: 'Raised pad', size: [30, 18], radius: 2, depth: 1.5, bevel: 0.5 })],
    ['groove', 'minus', 'Groove', cut('box', { name: 'Groove', size: [50, 1.6], radius: 0.8, depth: 0.8 })],
    ['hatch', 'hatch', 'Hatch', { type: 'hatch' }],
    ['handle', 'handle', 'Handle', { type: 'handle' }],
    ['post', 'post', 'Standoff', { type: 'post' }],
    ['strap', 'link', 'Strap slots', cut('box', { name: 'Strap slots', size: [4, 26], radius: 2, repeat: [2, 1, 40, 0] })]
  ]]
]

export const LIBRARY = Object.fromEntries(GROUPS.flatMap(([, entries]) => entries.map(([id, , , preset]) => [`lib-${id}`, preset])))

export const libraryHtml = () => GROUPS.map(([title, entries]) => `<div class="cs-lib-h">${title}</div><div class="cs-lib-g">${entries.map(([id, glyph, label]) => `<button type="button" data-lib="lib-${id}">${icon(glyph)}<span>${label}</span></button>`).join('')}</div>`).join('')
