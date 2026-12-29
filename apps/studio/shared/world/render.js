import { add, clamp, cross, dot, flatView, halton, lookFrom, onDisc, perspective, scaled, sub, times, unit } from './math.js'
import { STRIDE } from './mesh.js'
import { ADD_PIXEL, BACK_PIXEL, BODY_PIXEL, BODY_VERTEX, DOWN_PIXEL, FLAT_VERTEX, FLOOR_VERTEX, LAST_PIXEL, SHADOW_PIXEL, SHADOW_VERTEX, UP_PIXEL } from './shaders.js'

export const COPY_SIZE = 26
const KEY_MAP = 2048
const DOME_MAP = 1024
const LAMP_MAP = 1024
const PROBE = 160
const PROBE_LEVELS = 6
const BLOOMS = 6
const FACES = [[[1, 0, 0], [0, 0, -1], [0, -1, 0]], [[-1, 0, 0], [0, 0, 1], [0, -1, 0]], [[0, 1, 0], [1, 0, 0], [0, 0, 1]], [[0, -1, 0], [1, 0, 0], [0, 0, -1]], [[0, 0, 1], [1, 0, 0], [0, -1, 0]], [[0, 0, -1], [-1, 0, 0], [0, -1, 0]]]

function inverseOf(m) {
  const out = new Array(16)
  const wide = Array.from({ length: 4 }, (_, row) => [m[row], m[row + 4], m[row + 8], m[row + 12], ...[0, 1, 2, 3].map(i => i === row ? 1 : 0)])
  for (let i = 0; i < 4; i++) {
    const best = [i, i + 1, i + 2, i + 3].filter(row => row < 4).sort((a, b) => Math.abs(wide[b][i]) - Math.abs(wide[a][i]))[0]
    ;[wide[i], wide[best]] = [wide[best], wide[i]]
    const lead = wide[i][i]
    for (let k = 0; k < 8; k++) wide[i][k] /= lead
    for (let row = 0; row < 4; row++) {
      if (row === i) continue
      const part = wide[row][i]
      for (let k = 0; k < 8; k++) wide[row][k] -= part * wide[i][k]
    }
  }
  for (let row = 0; row < 4; row++) for (let column = 0; column < 4; column++) out[column * 4 + row] = wide[row][4 + column]
  return out
}

export function openRenderer(canvas, { width, height }) {
  canvas.width = width
  canvas.height = height
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' })
  if (!gl) throw new Error('This computer cannot draw 3D, WebGL 2 is missing')
  if (!gl.getExtension('EXT_color_buffer_float') || !gl.getExtension('EXT_float_blend')) throw new Error('This computer cannot draw 3D, its graphics chip has no float pictures')
  gl.getExtension('OES_texture_float_linear')
  const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic')

  const build = (vertex, pixel) => {
    const id = gl.createProgram()
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, pixel]]) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      gl.attachShader(id, shader)
    }
    gl.linkProgram(id)
    if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(`3D shader: ${gl.getAttachedShaders(id).map(shader => gl.getShaderInfoLog(shader)).join(' ') || gl.getProgramInfoLog(id)}`)
    const places = new Map()
    const at = name => places.has(name) ? places.get(name) : places.set(name, gl.getUniformLocation(id, name)).get(name)
    return { id, at }
  }
  const programs = { body: build(BODY_VERTEX, BODY_PIXEL), floor: build(FLOOR_VERTEX, BODY_PIXEL), shadow: build(SHADOW_VERTEX, SHADOW_PIXEL), back: build(FLAT_VERTEX, BACK_PIXEL), add: build(FLAT_VERTEX, ADD_PIXEL), down: build(FLAT_VERTEX, DOWN_PIXEL), up: build(FLAT_VERTEX, UP_PIXEL), last: build(FLAT_VERTEX, LAST_PIXEL) }

  const texture = (kind, format, wide, tall, { levels = 1, filter = gl.LINEAR, small = filter, compare = false, depth = 0 } = {}) => {
    const id = gl.createTexture()
    gl.bindTexture(kind, id)
    if (depth) gl.texStorage3D(kind, levels, format, wide, tall, depth)
    else gl.texStorage2D(kind, levels, format, wide, tall)
    gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, small)
    gl.texParameteri(kind, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(kind, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (compare) gl.texParameteri(kind, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    return id
  }
  const target = (wide, tall, { format = gl.RGBA16F, depth = false } = {}) => {
    const id = gl.createFramebuffer()
    const color = texture(gl.TEXTURE_2D, format, wide, tall)
    const depthMap = depth && texture(gl.TEXTURE_2D, gl.DEPTH_COMPONENT24, wide, tall, { filter: gl.NEAREST })
    gl.bindFramebuffer(gl.FRAMEBUFFER, id)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0)
    if (depth) gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depthMap, 0)
    return { id, color, depth: depthMap, width: wide, height: tall }
  }
  const shadowTarget = (size, layers = 0) => {
    const kind = layers ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D
    const map = texture(kind, gl.DEPTH_COMPONENT24, size, size, { compare: true, depth: layers })
    const ids = Array.from({ length: layers || 1 }, (_, layer) => {
      const id = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, id)
      if (layers) gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, map, 0, layer)
      else gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map, 0)
      gl.drawBuffers([gl.NONE])
      gl.readBuffer(gl.NONE)
      return id
    })
    return { map, ids, size }
  }

  const scene = target(width, height, { depth: true })
  const copy = target(width, height)
  const mirror = target(Math.ceil(width / 2), Math.ceil(height / 2), { depth: true })
  const sum = target(width, height, { format: gl.RGBA32F })
  const blooms = Array.from({ length: BLOOMS }, (_, i) => target(Math.max(2, width >> i + 1), Math.max(2, height >> i + 1)))
  const maps = { key: shadowTarget(KEY_MAP), dome: shadowTarget(DOME_MAP), lamps: shadowTarget(LAMP_MAP, 4) }
  const probes = []
  const probeDepth = gl.createRenderbuffer()
  gl.bindRenderbuffer(gl.RENDERBUFFER, probeDepth)
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, PROBE, PROBE)
  const empty = gl.createVertexArray()
  const white = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, white)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]))
  const noCube = texture(gl.TEXTURE_CUBE_MAP, gl.RGBA16F, 1, 1)

  const addProbe = () => {
    const map = texture(gl.TEXTURE_CUBE_MAP, gl.RGBA16F, PROBE, PROBE, { levels: PROBE_LEVELS, small: gl.LINEAR_MIPMAP_LINEAR })
    const ids = FACES.map((_, face) => {
      const id = gl.createFramebuffer()
      gl.bindFramebuffer(gl.FRAMEBUFFER, id)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, map, 0)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, probeDepth)
      return id
    })
    probes.push({ map, ids })
    return probes.length - 1
  }

  const upload = data => {
    const buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    return buffer
  }
  const batch = ({ buffer, count, picture = null, isGlass = false, probe = -1, most }) => {
    const array = gl.createVertexArray()
    const copies = gl.createBuffer()
    gl.bindVertexArray(array)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    let offset = 0
    ;[3, 3, 2, 3].forEach((size, i) => {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, STRIDE * 4, offset * 4)
      offset += size
    })
    gl.bindBuffer(gl.ARRAY_BUFFER, copies)
    gl.bufferData(gl.ARRAY_BUFFER, most * COPY_SIZE * 4, gl.DYNAMIC_DRAW)
    ;[4, 4, 4, 4, 4, 4, 2].reduce((from, size, i) => {
      gl.enableVertexAttribArray(4 + i)
      gl.vertexAttribPointer(4 + i, size, gl.FLOAT, false, COPY_SIZE * 4, from * 4)
      gl.vertexAttribDivisor(4 + i, 1)
      return from + size
    }, 0)
    gl.bindVertexArray(null)
    const made = { array, count, picture, isGlass, probe, shown: 0 }
    made.fill = (data, shown) => {
      made.shown = shown
      gl.bindBuffer(gl.ARRAY_BUFFER, copies)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, shown * COPY_SIZE)
    }
    return made
  }
  const picture = image => {
    const id = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, id)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    if (anisotropy) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    return id
  }

  const bind = (program, name, slot, kind, id) => {
    gl.activeTexture(gl.TEXTURE0 + slot)
    gl.bindTexture(kind, id)
    gl.uniform1i(program.at(name), slot)
  }
  const into = ({ id, width: wide, height: tall }) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, id)
    gl.viewport(0, 0, wide, tall)
  }
  const flat = () => {
    gl.bindVertexArray(empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const drawBatches = list => {
    for (const { array, count, shown } of list) {
      if (!shown) continue
      gl.bindVertexArray(array)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, count, shown)
    }
  }

  const drawShadow = (id, size, view, batches, pass) => {
    into({ id, width: size, height: size })
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.useProgram(programs.shadow.id)
    gl.uniformMatrix4fv(programs.shadow.at('uView'), false, view)
    gl.uniform1f(programs.shadow.at('uPass'), pass)
    drawBatches(batches)
  }

  const setSky = (program, look, time) => {
    const { at } = program
    gl.uniform3fv(at('uLow'), look.low)
    gl.uniform3fv(at('uHigh'), look.high)
    gl.uniform3fv(at('uKeyDir'), look.keyDir)
    gl.uniform3fv(at('uKeyColor'), look.keyColor)
    gl.uniform3fv(at('uBack'), look.back || [0, 0, 0])
    gl.uniform3fv(at('uFloorEdge'), look.floorEdge)
    gl.uniform1f(at('uHasBack'), look.back ? 1 : 0)
    gl.uniform4fv(at('uSky'), [look.clouds, look.sun, look.stars, look.moon])
    gl.uniform1f(at('uTime'), time)
    gl.uniform3fv(at('uBoxDir'), look.boxDirs)
    gl.uniform3fv(at('uBoxColor'), look.boxColors)
    gl.uniform2fv(at('uBoxSize'), look.boxSizes)
  }

  const setBody = (program, { look, light, eye, camera, view, time, pass, size, mirrored = false, mirrorOn = false, isProbe = false }) => {
    const { at } = program
    gl.useProgram(program.id)
    setSky(program, look, time)
    gl.uniformMatrix4fv(at('uView'), false, view)
    gl.uniformMatrix4fv(at('uCam'), false, camera)
    gl.uniform3fv(at('uEye'), eye)
    gl.uniform3fv(at('uKeyDir'), light.keyDir)
    gl.uniform3fv(at('uDomeDir'), light.domeDir)
    gl.uniform3fv(at('uDomeColor'), light.domeColor)
    gl.uniform3fv(at('uBounce'), look.bounce)
    gl.uniform3fv(at('uFloorLit'), look.floorLit)
    gl.uniform3fv(at('uFogColor'), look.fogColor)
    gl.uniform3fv(at('uCenter'), light.center)
    gl.uniformMatrix4fv(at('uKeyView'), false, light.keyView)
    gl.uniformMatrix4fv(at('uDomeView'), false, light.domeView)
    gl.uniform1i(at('uLamps'), light.lamps.length)
    light.lamps.forEach(({ view: lampView, from, aim, color, wide, cone, onFloor }, i) => {
      gl.uniformMatrix4fv(at(`uLampView[${i}]`), false, lampView)
      gl.uniform4fv(at(`uLampAt[${i}]`), [...from, wide])
      gl.uniform4fv(at(`uLampAim[${i}]`), [...aim, cone])
      gl.uniform4fv(at(`uLampColor[${i}]`), [...color, onFloor])
    })
    gl.uniform2fv(at('uScreen'), size)
    const facts = { uPass: pass, uHasFloor: look.floor ? 1 : 0, uIsFloor: program === programs.floor ? 1 : 0, uIsMirror: mirrored ? 1 : 0, uMirrorOn: mirrorOn ? 1 : 0, uKeySoft: look.soft, uFog: look.fog, uSpan: light.span, uKeyTexel: 1 / KEY_MAP, uDomeTexel: 1 / DOME_MAP, uIsProbe: isProbe ? 1 : 0, uAmbient: 0.05, uHasPicture: 0, uHasProbe: 0 }
    for (const [name, value] of Object.entries(facts)) gl.uniform1f(at(name), value)
    bind(program, 'uKeyMap', 0, gl.TEXTURE_2D, maps.key.map)
    bind(program, 'uDomeMap', 1, gl.TEXTURE_2D, maps.dome.map)
    bind(program, 'uLampMap', 2, gl.TEXTURE_2D_ARRAY, maps.lamps.map)
    bind(program, 'uPicture', 3, gl.TEXTURE_2D, white)
    bind(program, 'uCopy', 4, gl.TEXTURE_2D, white)
    bind(program, 'uMirror', 5, gl.TEXTURE_2D, mirrorOn ? mirror.color : white)
    bind(program, 'uProbe', 6, gl.TEXTURE_CUBE_MAP, noCube)
  }
  const drawBodies = (list, input, usesProbes = true) => {
    if (!list.some(({ shown }) => shown)) return
    const program = programs.body
    setBody(program, input)
    if (input.copied) bind(program, 'uCopy', 4, gl.TEXTURE_2D, copy.color)
    for (const item of list) {
      if (!item.shown) continue
      const hasProbe = usesProbes && item.probe >= 0
      gl.uniform1f(program.at('uHasPicture'), item.picture ? 1 : 0)
      gl.uniform1f(program.at('uHasProbe'), hasProbe ? 1 : 0)
      bind(program, 'uPicture', 3, gl.TEXTURE_2D, item.picture || white)
      bind(program, 'uProbe', 6, gl.TEXTURE_CUBE_MAP, hasProbe ? probes[item.probe].map : noCube)
      drawBatches([item])
    }
  }
  const drawFloor = input => {
    const { look, light } = input
    if (!look.floor || input.eye[1] < 0) return
    const { at } = programs.floor
    setBody(programs.floor, input)
    gl.uniform3fv(at('uCenter'), light.center)
    gl.uniform1f(at('uReach'), light.span * 60)
    gl.uniform1f(at('uUnit'), light.unit)
    gl.uniform4fv(at('uTone'), [...look.floor.color, 1])
    gl.uniform4fv(at('uLook'), [look.floor.rough, look.floor.metal, look.floor.glow || 0, look.floor.pattern])
    gl.uniform4fv(at('uMore'), [look.floor.bump, look.floor.coat, look.floor.soft, 0])
    gl.bindVertexArray(empty)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
  const drawBack = ({ look, view, eye, time, alpha = 1 }) => {
    gl.useProgram(programs.back.id)
    setSky(programs.back, look, time)
    gl.uniformMatrix4fv(programs.back.at('uUnview'), false, inverseOf(view))
    gl.uniform3fv(programs.back.at('uEye'), eye)
    gl.uniform3fv(programs.back.at('uFogColor'), look.fogColor)
    gl.uniform1f(programs.back.at('uFog'), look.fog)
    gl.uniform1f(programs.back.at('uAlpha'), alpha)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(false)
    flat()
    gl.depthMask(true)
    gl.depthFunc(gl.LESS)
  }

  const lightsFor = ({ look, center, span, unit: size, pass, count, batches }) => {
    const nudge = i => [halton(pass + 1, i), halton(pass + 1, i + (i === 2 ? 1 : 2))]
    const [a, b] = onDisc(...nudge(2))
    const side = unit(cross(Math.abs(look.keyDir[1]) > 0.98 ? [1, 0, 0] : [0, 1, 0], look.keyDir))
    const over = cross(look.keyDir, side)
    const keyDir = unit(add(look.keyDir, add(scaled(side, a * look.soft), scaled(over, b * look.soft))))
    const viewOf = (dir, depth) => times(flatView(span, span * depth), lookFrom(add(center, dir), center).matrix)
    const [u, v] = [(pass + 0.5) / count, halton(pass + 1, 3)]
    const rise = 0.04 + 0.96 * u
    const reach = Math.sqrt(1 - rise * rise)
    const domeDir = [Math.cos(v * 2 * Math.PI) * reach, rise, Math.sin(v * 2 * Math.PI) * reach]
    const light = { center, span, unit: size, keyDir, domeDir, domeColor: look.domeOf(domeDir), keyView: viewOf(keyDir, 2), domeView: viewOf(domeDir, 2), lamps: [] }
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(1.2, 2)
    drawShadow(maps.key.ids[0], KEY_MAP, light.keyView, batches, pass)
    drawShadow(maps.dome.ids[0], DOME_MAP, light.domeView, batches, pass)
    light.lamps = look.lamps.map((lamp, i) => {
      const [x, y] = onDisc(halton(pass + 1, 5), halton(pass + 1, 7))
      const axis = lookFrom(lamp.at, lamp.aim)
      const from = add(lamp.at, add(scaled(axis.right, x * lamp.size * 0.5), scaled(axis.up, y * lamp.size * 0.5)))
      const away = Math.hypot(...sub(lamp.aim, from))
      const view = times(perspective(Math.tan(lamp.cone * Math.PI / 360) * 1.04, 1, Math.max(away * 0.02, 0.002), away * 6 + span * 2), lookFrom(from, lamp.aim).matrix)
      drawShadow(maps.lamps.ids[i], LAMP_MAP, view, batches, pass)
      return { view, from, aim: unit(sub(lamp.aim, from)), color: lamp.color, onFloor: lamp.onFloor, wide: lamp.size, cone: Math.cos(lamp.cone * Math.PI / 360) }
    })
    gl.disable(gl.POLYGON_OFFSET_FILL)
    return light
  }

  const drawProbes = (spots, given) => {
    const { look } = given
    const base = { ...given, light: { ...given.light, domeDir: [0, 1, 0], domeColor: scaled(look.domeOf([0, 1, 0]), 0.5) } }
    for (const [i, { center, skip }] of spots.entries()) {
      const { map, ids } = probes[i]
      for (const [face, [way, right, up]] of FACES.entries()) {
        const back = scaled(way, -1)
        const camera = [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, center), -dot(up, center), -dot(back, center), 1]
        const view = times(perspective(1, 1, base.light.span * 0.002, base.light.span * 80), camera)
        into({ id: ids[face], width: PROBE, height: PROBE })
        gl.clearColor(0, 0, 0, 0)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        const input = { ...base, view, camera, eye: center, size: [PROBE, PROBE], isProbe: true }
        drawBodies(base.solid.filter(item => !skip.has(item)), input, false)
        drawFloor(input)
      }
      gl.activeTexture(gl.TEXTURE6)
      gl.bindTexture(gl.TEXTURE_CUBE_MAP, map)
      gl.generateMipmap(gl.TEXTURE_CUBE_MAP)
    }
  }

  const drawSample = ({ look, pose, shift, center, span, unit: size, batches, time, pass, count, spots, near, far }) => {
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    const solid = batches.filter(({ isGlass }) => !isGlass)
    const glass = batches.filter(({ isGlass }) => isGlass)
    const light = lightsFor({ look, center, span, unit: size, pass, count, batches })
    const aspect = width / height
    const wobble = [halton(pass + 1, 2) - 0.5, halton(pass + 1, 3) - 0.5]
    const base = lookFrom(pose.eye, pose.target, pose.tilt)
    const lens = pose.blur * pose.focus * 0.016
    const [dx, dy] = onDisc((pass + 0.5) / count, halton(pass + 1, 2)).map(value => value * lens)
    const eye = add(pose.eye, add(scaled(base.right, dx), scaled(base.up, dy)))
    const camera = [...base.matrix]
    ;[camera[12], camera[13], camera[14]] = [-dot(base.right, eye), -dot(base.up, eye), -dot(base.back, eye)]
    const slide = [shift[0] + wobble[0] * 2 / width + dx / (pose.focus * pose.tangent * aspect), shift[1] + wobble[1] * 2 / height + dy / (pose.focus * pose.tangent)]
    const project = perspective(pose.tangent, aspect, near, far, slide)
    const view = times(project, camera)
    const input = { look, light, eye, camera, view, time, pass, size: [width, height], solid }
    if (!pass) drawProbes(spots, input)

    const mirrorOn = Boolean(look.floor?.isShiny) && eye[1] > 0
    if (mirrorOn) {
      const flip = [1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
      const flipped = times(view, flip)
      into(mirror)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      drawBodies([...solid, ...glass], { ...input, view: flipped, camera: times(camera, flip), eye: [eye[0], -eye[1], eye[2]], size: [mirror.width, mirror.height], mirrored: true })
    }

    into(scene)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    drawBodies(solid, input)
    drawFloor({ ...input, mirrorOn })
    drawBack(input)
    if (glass.some(({ shown }) => shown)) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, scene.id)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, copy.id)
      gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST)
      into(scene)
      drawBodies(glass, { ...input, copied: true })
    }

    into(sum)
    if (!pass) {
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
    }
    gl.disable(gl.DEPTH_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(programs.add.id)
    bind(programs.add, 'uColor', 0, gl.TEXTURE_2D, scene.color)
    bind(programs.add, 'uDepth', 1, gl.TEXTURE_2D, scene.depth)
    gl.uniform2fv(programs.add.at('uTexel'), [1 / width, 1 / height])
    gl.uniform1f(programs.add.at('uPass'), pass)
    gl.uniform4fv(programs.add.at('uLens'), [near, far, pose.focus, lens / (pose.focus * pose.tangent) * height / 2 * 1.5 / Math.sqrt(count)])
    flat()
    gl.disable(gl.BLEND)
  }

  const finish = ({ count, gain, bloom, grade, vignette }) => {
    gl.disable(gl.DEPTH_TEST)
    let from = sum
    blooms.forEach((to, i) => {
      into(to)
      gl.useProgram(programs.down.id)
      bind(programs.down, 'uColor', 0, gl.TEXTURE_2D, from.color)
      gl.uniform2fv(programs.down.at('uTexel'), [1 / from.width, 1 / from.height])
      gl.uniform1f(programs.down.at('uFirst'), i ? 0 : gain / count)
      flat()
      from = to
    })
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE)
    gl.useProgram(programs.up.id)
    for (let i = blooms.length - 1; i > 0; i--) {
      into(blooms[i - 1])
      bind(programs.up, 'uColor', 0, gl.TEXTURE_2D, blooms[i].color)
      gl.uniform2fv(programs.up.at('uTexel'), [1 / blooms[i].width, 1 / blooms[i].height])
      flat()
    }
    gl.disable(gl.BLEND)
    into({ id: null, width, height })
    gl.useProgram(programs.last.id)
    bind(programs.last, 'uColor', 0, gl.TEXTURE_2D, sum.color)
    bind(programs.last, 'uBloomMap', 1, gl.TEXTURE_2D, blooms[0].color)
    for (const [name, value] of Object.entries({ uGain: gain, uCount: count, uBloom: bloom / gain, uVignette: vignette })) gl.uniform1f(programs.last.at(name), value)
    gl.uniform3fv(programs.last.at('uGrade'), grade)
    flat()
  }

  const brightness = count => {
    const [wide, tall] = [64, 36]
    const small = brightness.target ||= target(wide, tall, { format: gl.RGBA32F })
    into(small)
    gl.disable(gl.DEPTH_TEST)
    gl.useProgram(programs.up.id)
    bind(programs.up, 'uColor', 0, gl.TEXTURE_2D, sum.color)
    gl.uniform2fv(programs.up.at('uTexel'), [1 / wide / 2, 1 / tall / 2])
    flat()
    const data = new Float32Array(wide * tall * 4)
    gl.readPixels(0, 0, wide, tall, gl.RGBA, gl.FLOAT, data)
    return Array.from({ length: wide * tall }, (_, i) => clamp((data[i * 4] * 0.2126 + data[i * 4 + 1] * 0.7152 + data[i * 4 + 2] * 0.0722) / count, 1e-4, 60))
  }

  const check = () => {
    const problem = gl.getError()
    if (gl.isContextLost()) throw new Error('The graphics chip stopped, draw it again')
    if (problem) throw new Error(`3D drawing failed with ${problem}`)
  }

  return { upload, batch, picture, addProbe, drawSample, finish, brightness, check }
}
