import { randomFrom } from './math.js'

const DARK = '#22262e'
const box = (size, at, color, more = {}) => ({ shape: 'box', size, at, color, ...more })
const rod = (wide, tall, at, color, more = {}) => ({ shape: 'cylinder', size: [wide, tall, wide], at, color, ...more })
const ball = (size, at, color, more = {}) => ({ shape: 'sphere', size, at, color, ...more })
const both = make => [-1, 1].flatMap(make)
const window = (x, y, z, size, color = '#9fc4dd', more = {}) => box([size[0], size[1], 0.03], [x, y, z], color, { material: 'gloss', ...more })

export const PERSON_POSES = ['stand', 'walk', 'run', 'wave', 'point', 'sit', 'cheer', 'sad']
function person(color, { pose = 'stand', skin = '#c98d68', hair = '#241a15', legs = '#2f3b52' } = {}) {
  const poses = { stand: [4, 4, 0, 0, 6], walk: [0, 0, 0, 0, 6], wave: [4, 0, 0, 0, 160], point: [4, 82, 0, 0, 4], sit: [30, 30, 85, 85, 6], cheer: [0, 0, 0, 0, 165], run: [0, 0, 0, 0, 10], sad: [-5, -5, 0, 0, 3] }
  const [left, right, legLeft, legRight, lift] = poses[pose] || poses.stand
  const stride = (side, wide) => pose === 'walk' ? { swing: [side * wide, 5.4] } : pose === 'run' ? { swing: [side * wide * 1.6, 10.5] } : {}
  const arm = (side, turned, name) => ({ name, ...stride(side, 26), ...(pose === 'wave' && side > 0 ? { swing: [0, 7, 0, 13] } : {}), at: [side * 0.215, 1.4, 0], turn: [-turned, 0, side * (pose === 'wave' && side < 0 ? 6 : lift)], parts: [
    { shape: 'capsule', size: [0.105, 0.58, 0.105], at: [0, -0.55, 0], color, material: 'fabric' },
    ball(0.115, [0, -0.63, 0], skin, { material: 'skin' })
  ] })
  const leg = (side, turned, name) => ({ name, at: [side * 0.095, 0.8, 0], turn: [-turned, 0, 0], ...stride(-side, 28), parts: [
    { shape: 'capsule', size: [0.15, 0.78, 0.15], at: [0, -0.74, 0], color: legs, material: 'fabric' },
    box([0.13, 0.09, 0.28], [0, -0.8, 0.05], '#f2f2f2', { round: 0.04, material: 'rubber' })
  ] })
  return [
    { name: 'body', shape: 'capsule', size: [0.4, 0.74, 0.27], at: [0, 0.74, 0], color, material: 'fabric' },
    { name: 'head', at: [0, 1.46, 0], turn: [pose === 'sad' ? 22 : 0, 0, 0], parts: [
      rod(0.11, 0.12, [0, -0.05, 0], skin, { material: 'skin' }),
      ball([0.25, 0.3, 0.26], [0, 0.02, 0], skin, { material: 'skin' }),
      ball([0.275, 0.24, 0.285], [0, 0.125, -0.022], hair, { material: 'satin' }),
      ...both(side => [ball(0.032, [side * 0.052, 0.155, 0.115], '#16181c', { material: 'gloss' })]),
      ball([0.03, 0.035, 0.035], [0, 0.115, 0.125], skin, { material: 'skin' })
    ] },
    arm(-1, left, 'arm left'), arm(1, right, 'arm right'), leg(-1, legLeft, 'leg left'), leg(1, legRight, 'leg right')
  ]
}

const wheel = (size, wide) => ({ name: 'wheel', roll: size / 2, parts: [
  { shape: 'cylinder', size: [size, wide, size], at: [0, -size / 2, 0], turn: [0, 0, 90], material: 'rubber', round: 0.05 },
  { shape: 'cylinder', size: [size * 0.62, wide * 1.06, size * 0.62], at: [0, -size * 0.31, 0], turn: [0, 0, 90], material: 'steel' },
  { shape: 'cylinder', size: [size * 0.16, wide * 1.12, size * 0.16], at: [0, -size * 0.08, 0], turn: [0, 0, 90], color: DARK },
  ...[0, 60, 120].map(turn => ({ turn: [turn, 0, 0], parts: [box([wide * 1.1, size * 0.09, size * 0.56], [0, -size * 0.045, 0], '#3a3f47', { material: 'steel' })] }))
] })

const MOODS = {
  calm: { eye: [0.075, 0.1] }, happy: { arc: 1 }, sad: { eye: [0.09, 0.055], tilt: -24, color: '#5d8dff', head: 16 },
  angry: { eye: [0.11, 0.055], tilt: 26, color: '#ff3b24', head: 6 }, scared: { eye: [0.105, 0.13], shiver: 1.6 }, surprised: { eye: [0.11, 0.14], head: -8 }, asleep: { eye: [0.1, 0.014], head: 14 }
}
export const ROBOT_MOODS = Object.keys(MOODS)
export const ROBOT_POSES = { stand: [0, 0, 10, 10], walk: [0, 0, 8, 8], run: [0, 0, 12, 12], wave: [0, 0, 10, 150], point: [0, 84, 10, 6], cheer: [0, 0, 155, 155], fists: [48, 48, 24, 24], sad: [-6, -6, 3, 3], hide: [128, 128, -22, -22] }

function robot(color, { pose = 'stand', mood = 'calm', eyes } = {}) {
  const [left, right, liftLeft, liftRight] = ROBOT_POSES[pose] || ROBOT_POSES.stand
  const { eye = [0.075, 0.1], arc, tilt = 0, color: feeling = '#28d7ff', head = 0, shiver } = MOODS[mood] || MOODS.calm
  const light = eyes || feeling
  const pace = { walk: 5.4, run: 11 }[pose]
  const stride = (side, wide) => pace ? { swing: [side * wide * (pace > 6 ? 1.5 : 1), pace] } : pose === 'cheer' ? { swing: [0, 9, 0, side * 9] } : pose === 'wave' && side > 0 ? { swing: [0, 7, 0, 14] } : {}
  const eyeOf = side => arc
    ? { shape: 'tube', path: [-1, -0.6, 0, 0.6, 1].map(x => [side * 0.1 + x * 0.05, 0.215 + 0.045 * (1 - x * x), 0.222]), thick: 0.024, color: light, glow: 4 }
    : { at: [side * 0.1, 0.24, 0.215], turn: [0, 0, side * tilt], parts: [ball([eye[0], eye[1], 0.03], [0, -eye[1] / 2, 0], light, { glow: 4 })] }
  const arm = (side, turned, lift) => ({ name: side < 0 ? 'arm left' : 'arm right', at: [side * 0.38, 0.92, 0], turn: [-turned, 0, side * lift], ...stride(side, 30), parts: [
    ball(0.17, [0, -0.09, 0], DARK), { shape: 'capsule', size: [0.12, 0.44, 0.12], at: [0, -0.46, 0], color, material: 'gloss' }, ball(pose === 'fists' ? 0.18 : 0.14, [0, -0.54, 0], DARK, { material: 'rubber' })
  ] })
  const leg = side => ({ name: side < 0 ? 'leg left' : 'leg right', at: [side * 0.16, 0.44, 0], ...(pace ? stride(-side, 28) : {}), parts: [
    { shape: 'capsule', size: [0.17, 0.4, 0.17], at: [0, -0.38, 0], color: DARK }, box([0.22, 0.1, 0.32], [0, -0.44, 0.04], color, { material: 'gloss', round: 0.045 })
  ] })
  return [
    { name: 'body', shape: 'box', size: [0.62, 0.6, 0.44], at: [0, 0.42, 0], color, material: 'gloss', round: 0.14 },
    { name: 'heart', shape: 'cylinder', size: [0.2, 0.03, 0.2], at: [0, 0.64, 0.22], turn: [90, 0, 0], color: light, glow: mood === 'asleep' ? 0.3 : 3 },
    { name: 'head', at: [0, 1.02, 0], turn: [head, 0, 0], ...(shiver ? { swing: [shiver, 41, 0, shiver] } : {}), parts: [
      rod(0.16, 0.08, [0, -0.03, 0], DARK),
      box([0.56, 0.4, 0.42], [0, 0.04, 0], color, { material: 'gloss', round: 0.15 }),
      box([0.44, 0.24, 0.04], [0, 0.12, 0.195], '#0c1118', { material: 'gloss', round: 0.018 }),
      ...both(side => [eyeOf(side)]),
      rod(0.02, 0.1, [0, 0.43, 0], DARK), ball(0.06, [0, 0.52, 0], '#ff8a3c', { glow: 2 })
    ] },
    arm(-1, left, liftLeft), arm(1, right, liftRight), leg(-1), leg(1)
  ]
}

function litWindows(lit, seed) {
  if (!lit) return []
  const { share = 0.4, until, color = '#ffc46b' } = typeof lit === 'object' ? lit : { share: lit === true ? 0.4 : lit }
  const random = randomFrom(seed)
  return [0, 90, 180, 270].map(turn => ({ turn: [0, turn, 0], ...(until === undefined ? {} : { exit: `fade ${until}` }), parts: Array.from({ length: 32 }, (_, i) => i).filter(() => random() < share).map(i => box([0.43, 0.63, 0.03], [(i % 4 - 1.5) * 0.6, 0.4 + Math.floor(i / 4) * 0.82, 1.305], color, { glow: 1.1 + random() * 1.4 })) }))
}

export const KITS = {
  person: { tall: 1.78, color: '#2a7fd4', make: person },
  tree: { tall: 3, color: '#4b8b34', make: color => [
    { shape: 'cone', top: 0.55, size: [0.34, 1.5, 0.34], material: 'bark' },
    ...[[0, 1.05, 0, 1.7], [0.55, 1.15, 0.2, 1.1], [-0.5, 1.2, -0.25, 1.2], [0.12, 1.75, -0.15, 1.25], [-0.15, 1.1, 0.55, 1.05]].map(([x, y, z, size]) => ({ shape: 'rock', size, at: [x, y, z], color, material: 'leaves' }))
  ] },
  pine: { tall: 3.4, color: '#2f6b41', make: color => [
    { shape: 'cylinder', size: [0.24, 0.8, 0.24], material: 'bark' },
    ...[[0.5, 1.7, 1.15], [1.2, 1.35, 1.05], [1.85, 1.02, 0.95], [2.45, 0.7, 0.95]].map(([y, wide, tall]) => ({ shape: 'cone', size: [wide, tall, wide], at: [0, y, 0], color, material: 'leaves' }))
  ] },
  bush: { tall: 0.8, color: '#4f8f39', make: color => [[0, 0, 0.8], [0.4, 0.1, 0.6], [-0.38, -0.08, 0.62]].map(([x, z, size]) => ({ shape: 'rock', size, at: [x, -0.08, z], color, material: 'leaves' })) },
  rock: { tall: 0.6, color: '#8b8881', make: color => [{ shape: 'rock', size: [0.9, 0.62, 0.75], at: [0, -0.02, 0], color, material: 'stone' }] },
  cloud: { tall: 0.9, color: '#ffffff', make: color => [[0, 0, 0, 0.9], [0.55, 0, 0.1, 0.66], [-0.58, 0, 0, 0.62], [0.2, 0, 0.3, 0.6], [1, 0, 0, 0.42], [-1, 0, 0.05, 0.4]].map(([x, y, z, size]) => ball(size, [x, y, z], color, { material: 'snow' })) },
  house: { tall: 3.1, color: '#f0e6d6', make: (color, { roof = '#a4432f' } = {}) => [
    box([3, 1.9, 2.4], [0, 0, 0], color, { material: 'matte', round: 0.02 }),
    { shape: 'extrude', path: 'M0 100 L170 0 L340 100 Z', size: [3.5, 1.25, 2.8], at: [0, 1.88, 0], color: roof, material: 'brick' },
    box([0.62, 1.2, 0.06], [0, 0, 1.21], '#6b4128', { material: 'wood', round: 0.02 }),
    ball(0.07, [0.2, 0.55, 1.27], '#d9a441', { material: 'gold' }),
    ...both(side => [box([0.78, 0.78, 0.05], [side * 0.92, 0.72, 1.2], '#ffffff', { round: 0.01 }), window(side * 0.92, 0.78, 1.225, [0.66, 0.66], '#ffd58a', { glow: 0.6 })]),
    box([0.36, 0.9, 0.36], [0.9, 2.25, -0.4], roof, { material: 'brick', round: 0.01 })
  ] },
  building: { tall: 7, color: '#aeb8c4', make: (color, { lit, seed = 1 } = {}) => [
    box([2.6, 7, 2.6], [0, 0, 0], color, { material: 'concrete', round: 0.03 }),
    ...[0, 90, 180, 270].map(turn => ({ turn: [0, turn, 0], parts: [{ ...window(0, 0, 1.3, [0.42, 0.62], '#8fb6d6'), repeat: { count: [4, 8, 1], step: [0.6, 0.82, 0] }, at: [0, 0.4, 1.3] }] })),
    box([1, 0.35, 1], [0.4, 7, -0.3], '#7f8894', { material: 'concrete' }),
    ...litWindows(lit, seed)
  ] },
  car: { tall: 1.42, color: '#c1121f', make: color => [
    { shape: 'extrude', path: 'M4 62 Q2 40 14 36 L96 30 L132 6 Q138 2 150 2 L232 2 Q246 2 256 10 L288 32 L330 38 Q346 41 346 58 L346 66 Q346 74 336 74 L14 74 Q5 74 4 62 Z', size: [4.2, 0.98, 1.72], at: [0, 0.3, 0], color, material: 'carpaint', round: 0.1 },
    ...both(side => [{ shape: 'extrude', path: 'M0 30 L34 2 Q38 0 44 0 L112 0 Q120 0 126 5 L152 30 Z', size: [1.75, 0.34, 0.03], at: [0.27, 0.9, side * 0.862], color: '#10151c', material: 'gloss' }]),
    { shape: 'box', size: [0.04, 0.42, 1.38], at: [-0.72, 0.86, 0], turn: [0, 0, -52], color: '#10151c', material: 'gloss' },
    { shape: 'box', size: [0.04, 0.42, 1.38], at: [1.2, 0.87, 0], turn: [0, 0, 51], color: '#10151c', material: 'gloss' },
    ...both(side => [ball([0.16, 0.13, 0.34], [-2.01, 0.62, side * 0.58], '#fff6da', { glow: 1.6 }), box([0.08, 0.1, 0.4], [2.035, 0.63, side * 0.56], '#e01b12', { glow: 0.9, round: 0.03 })]),
    ...both(side => [-1.28, 1.3].map(x => ({ at: [x, 0.36, side * 0.76], turn: [0, 90, 0], parts: [wheel(0.7, 0.24)] })))
  ] },
  table: { tall: 0.75, color: '#b07a45', make: color => [
    box([1.7, 0.06, 0.85], [0, 0.69, 0], color, { material: 'wood', round: 0.02 }),
    ...both(x => both(z => [rod(0.06, 0.7, [x * 0.76, 0, z * 0.35], DARK, { material: 'iron' })]))
  ] },
  chair: { tall: 0.92, color: '#d98b3a', make: color => [
    box([0.48, 0.07, 0.46], [0, 0.43, 0], color, { material: 'fabric', round: 0.03 }),
    box([0.46, 0.42, 0.06], [0, 0.5, -0.21], color, { material: 'fabric', round: 0.03 }),
    ...both(x => both(z => [rod(0.035, 0.44, [x * 0.2, 0, z * 0.19], '#5b3822', { material: 'wood' })]))
  ] },
  lamp: { tall: 1.6, color: '#ffe2ae', make: color => [
    rod(0.36, 0.04, [0, 0, 0], DARK, { material: 'iron' }), rod(0.03, 1.3, [0, 0.03, 0], DARK, { material: 'iron' }),
    { shape: 'cone', top: 0.6, size: [0.46, 0.34, 0.46], at: [0, 1.26, 0], color, glow: 2.2 }
  ] },
  laptop: { tall: 0.24, color: '#c9ccd1', make: (color, { picture } = {}) => [
    box([0.34, 0.014, 0.24], [0, 0, 0], color, { material: 'aluminium', round: 0.006 }),
    box([0.29, 0.003, 0.1], [0, 0.0135, -0.04], '#1b1d21', { round: 0.001 }),
    { ...box([0.0162, 0.003, 0.0162], [0, 0.0155, -0.04], '#2b2e34', { round: 0.001 }), repeat: { count: [14, 1, 5], step: [0.0202, 0, 0.0195] } },
    box([0.1, 0.001, 0.06], [0, 0.0138, 0.07], '#aeb2b8', { material: 'satin', round: 0.0004 }),
    { at: [0, 0.012, -0.118], turn: [-16, 0, 0], parts: [
      box([0.34, 0.225, 0.007], [0, 0, 0], color, { material: 'aluminium', round: 0.003 }),
      { shape: 'panel', size: [0.325, 0.205, 0.002], at: [0, 0.012, 0.0036], material: 'screen', color: picture ? '#ffffff' : '#16345c', picture }
    ] }
  ] },
  phone: { tall: 0.15, color: '#23262c', make: (color, { picture } = {}) => [
    { shape: 'panel', size: [0.072, 0.15, 0.008], corner: 0.011, color, material: 'steel' },
    { shape: 'panel', size: [0.0675, 0.1455, 0.0006], corner: 0.0095, at: [0, 0.00225, 0.0041], color: picture ? '#ffffff' : '#1c4a86', material: 'screen', picture },
    { shape: 'panel', size: [0.03, 0.032, 0.0015], corner: 0.008, at: [-0.015, 0.11, -0.0046], color, material: 'gloss' },
    ...[0.12, 0.134].map(y => ({ shape: 'cylinder', size: [0.011, 0.002, 0.011], at: [-0.018, y - 0.006, -0.006], turn: [90, 0, 0], color: '#0b0d10', material: 'gloss' }))
  ] },
  robot: { tall: 1.5, color: '#eef1f5', make: robot }
}
