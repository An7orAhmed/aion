const SHADOW_SIZE = 2048

const LIGHTING = `
  uniform vec3 uEye;
  uniform vec3 uLight;
  uniform mat3 uView;
  uniform mat4 uLightVp;
  uniform highp sampler2DShadow uShadow;

  float lit(vec3 at) {
    vec3 p = (uLightVp * vec4(at, 1.0)).xyz * 0.5 + 0.5;
    if (any(greaterThan(abs(p - 0.5), vec3(0.499)))) return 1.0;
    float sum = 0.0;
    for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) sum += texture(uShadow, vec3(p.xy + vec2(x, y) * ${(1.3 / SHADOW_SIZE).toFixed(6)}, p.z - 0.0012));
    return sum / 9.0;
  }

  vec3 shade(vec3 color, float metal, float rough, vec3 normal, vec3 at) {
    vec3 base = pow(color, vec3(2.2));
    vec3 toEye = normalize(uEye - at);
    vec3 n = normalize(normal);
    if (dot(n, toEye) < 0.0) n = -n;
    float shadow = lit(at + n * 0.03);
    float facing = max(dot(n, uLight), 0.0) * shadow;
    vec3 halfway = normalize(uLight + toEye);
    float power = mix(420.0, 10.0, sqrt(rough));
    float glint = pow(max(dot(n, halfway), 0.0), power) * (power + 8.0) / 60.0 * facing;
    vec3 r = uView * reflect(-toEye, n);
    vec3 up = uView * n;
    vec3 sky = mix(vec3(0.05, 0.055, 0.065), vec3(0.62, 0.68, 0.76), smoothstep(-0.6, 0.95, r.y));
    sky += vec3(1.5) * smoothstep(0.72 - rough * 0.5, 0.98, dot(r, normalize(vec3(-0.35, 0.55, 0.75)))) * (1.0 - rough * 0.75);
    vec3 f0 = mix(vec3(0.04), base, metal);
    vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - max(dot(n, toEye), 0.0), 5.0) * (1.0 - rough) * 0.7;
    vec3 ambient = mix(vec3(0.2, 0.2, 0.22), vec3(0.42, 0.44, 0.47), up.y * 0.5 + 0.5) * (0.72 + 0.28 * shadow);
    vec3 result = base * (1.0 - metal) * (ambient + facing * 1.05) + fresnel * (sky * (0.45 + 0.55 * shadow) + glint) * mix(0.4, 1.0, metal);
    result = result / (1.0 + max(max(result.r, max(result.g, result.b)) - 0.8, 0.0));
    return pow(result, vec3(1.0 / 2.2));
  }
`

const HEAD = '#version 300 es\nprecision highp float;\n'

const CLIP = `
  uniform vec4 uClip;
  void clip(vec3 at) { if (dot(at, uClip.xyz) > uClip.w) discard; }
`

const LINE_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  uniform mat4 uVp;
  uniform vec3 uOffset;
  out vec3 vPos;
  void main() {
    vPos = aPos + uOffset;
    gl_Position = uVp * vec4(vPos, 1.0);
    gl_Position.z -= 0.0004 * gl_Position.w;
  }`

const LINE_FS = `${HEAD}${CLIP}
  in vec3 vPos;
  uniform vec4 uInk;
  out vec4 color;
  void main() {
    clip(vPos);
    color = vec4(uInk.rgb * uInk.a, uInk.a);
  }`

const LIVE_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec4 aColor;
  layout(location=2) in vec3 aFlow;
  uniform mat4 uVp;
  out vec4 vColor;
  out vec3 vFlow;
  void main() {
    vColor = aColor;
    vFlow = aFlow;
    gl_Position = uVp * vec4(aPos, 1.0);
    gl_Position.z -= 0.0002 * gl_Position.w;
  }`

const LIVE_FS = `${HEAD}
  in vec4 vColor;
  in vec3 vFlow;
  uniform float uGap;
  out vec4 color;
  void main() {
    float away = abs(fract((vFlow.x - vFlow.y) / uGap) - 0.5);
    float soft = max(fwidth(vFlow.x) / uGap, 0.001);
    float dot = vFlow.z * (1.0 - smoothstep(0.17 - soft, 0.17 + soft, away));
    color = vec4(mix(vColor.rgb, vec3(1.0), dot * 0.9), max(vColor.a, dot * 0.95 * step(0.02, vColor.a)));
    color.rgb *= color.a;
  }`

const FLOOR_VS = `${HEAD}
  uniform mat4 uVp;
  uniform vec3 uCenter;
  uniform float uReach;
  out vec2 vAt;
  void main() {
    vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
    vAt = corner * uReach;
    gl_Position = uVp * vec4(uCenter + vec3(vAt, 0.0), 1.0);
  }`

const FLOOR_FS = `${HEAD}
  in vec2 vAt;
  uniform vec3 uInk;
  uniform vec2 uHalf;
  uniform float uReach;
  uniform float uSoft;
  out vec4 color;
  float lines(float gap) {
    vec2 at = vAt / gap;
    vec2 width = fwidth(at);
    vec2 near = abs(fract(at - 0.5) - 0.5) / width;
    return (1.0 - min(min(near.x, near.y), 1.0)) * (1.0 - smoothstep(0.15, 0.5, max(width.x, width.y)));
  }
  void main() {
    float fade = 1.0 - smoothstep(0.45, 1.0, length(vAt) / uReach);
    float grid = max(lines(10.0) * 0.1, lines(50.0) * 0.2) * fade;
    float away = length(max(abs(vAt) - uHalf + uSoft * 0.4, 0.0)) / uSoft;
    float shadow = 0.34 * exp(-away * away * 1.6) * fade;
    float alpha = shadow + grid * (1.0 - shadow);
    color = vec4(uInk * grid * (1.0 - shadow), alpha);
  }`

const SOLID_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec3 aNormal;
  layout(location=2) in vec3 aColor;
  layout(location=3) in vec2 aSurface;
  layout(location=4) in float aId;
  uniform mat4 uVp;
  uniform vec3 uOffset;
  out vec3 vPos;
  out vec3 vNormal;
  out vec3 vColor;
  out vec2 vSurface;
  flat out float vId;
  void main() {
    vPos = aPos + uOffset;
    vNormal = aNormal;
    vColor = aColor;
    vSurface = aSurface;
    vId = aId;
    gl_Position = uVp * vec4(aPos + uOffset, 1.0);
  }`

const SOLID_FS = `${HEAD}${LIGHTING}${CLIP}
  in vec3 vPos;
  in vec3 vNormal;
  in vec3 vColor;
  in vec2 vSurface;
  flat in float vId;
  uniform float uHover;
  uniform float uPicked;
  uniform vec3 uAccent;
  uniform vec4 uCap;
  uniform float uAlpha;
  uniform float uFill;
  uniform float uTinted;
  uniform sampler2D uTints;
  out vec4 color;
  void main() {
    clip(vPos);
    if (uCap.a > 0.5 && !gl_FrontFacing) {
      float stripe = smoothstep(0.42, 0.5, abs(fract((gl_FragCoord.x + gl_FragCoord.y) / 16.0) - 0.5));
      color = vec4(uCap.rgb * (1.0 - 0.22 * stripe), 1.0);
      return;
    }
    vec3 shaded = shade(vColor, vSurface.x, vSurface.y, vNormal, vPos);
    vec3 facing = uView * normalize(vNormal);
    shaded += (1.0 - shaded) * vColor * uFill * max(dot(gl_FrontFacing ? facing : -facing, vec3(0.62, -0.1, 0.77)), 0.0);
    if (uTinted > 0.5 && vId >= 0.0) {
      vec4 own = texelFetch(uTints, ivec2(int(vId + 0.5), 0), 0);
      shaded = mix(shaded, own.rgb * (0.55 + 0.45 * max(dot(gl_FrontFacing ? facing : -facing, vec3(0.3, 0.4, 0.87)), 0.0)), own.a);
    }
    float tint = vId < 0.0 ? 0.0 : abs(vId - uPicked) < 0.5 ? 0.5 : abs(vId - uHover) < 0.5 ? 0.24 : 0.0;
    color = vec4(mix(shaded, uAccent, tint), 1.0) * uAlpha;
  }`

const FACE_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  layout(location=1) in float aSide;
  layout(location=2) in vec2 aUv;
  uniform mat4 uVp;
  uniform vec3 uOffset;
  out vec3 vPos;
  out vec2 vUv;
  flat out float vSide;
  void main() {
    vPos = aPos + uOffset;
    vUv = aUv;
    vSide = aSide;
    gl_Position = uVp * vec4(aPos + uOffset, 1.0);
  }`

const FACE_FS = `${HEAD}${LIGHTING}${CLIP}
  in vec3 vPos;
  in vec2 vUv;
  flat in float vSide;
  uniform sampler2D uColor;
  uniform sampler2D uSurface;
  uniform vec2 uTexel;
  uniform float uDim;
  uniform float uMapped;
  uniform sampler2D uMap;
  out vec4 color;
  void main() {
    clip(vPos);
    vec3 surface = texture(uSurface, vUv).rgb;
    if (surface.b > 0.5) discard;
    float dx = texture(uSurface, vUv + vec2(uTexel.x, 0.0)).g - texture(uSurface, vUv - vec2(uTexel.x, 0.0)).g;
    float dy = texture(uSurface, vUv + vec2(0.0, uTexel.y)).g - texture(uSurface, vUv - vec2(0.0, uTexel.y)).g;
    vec3 normal = normalize(vec3(-dx * 0.9, dy * 0.9, vSide));
    color = vec4(shade(texture(uColor, vUv).rgb, surface.r, mix(0.34, 0.24, surface.r), normal, vPos), 1.0);
    color.rgb = mix(color.rgb, vec3(dot(color.rgb, vec3(0.3, 0.59, 0.11)) * 0.35 + 0.04), uDim);
    if (uMapped > 0.5) color.rgb = mix(color.rgb, texture(uMap, vUv).rgb, 0.88);
  }`

const LABEL_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  layout(location=1) in vec2 aUv;
  uniform mat4 uVp;
  uniform vec3 uOffset;
  out vec2 vUv;
  out vec3 vPos;
  void main() {
    vPos = aPos + uOffset;
    vUv = aUv;
    gl_Position = uVp * vec4(aPos + uOffset, 1.0);
  }`

const LABEL_FS = `${HEAD}${CLIP}
  in vec3 vPos;
  in vec2 vUv;
  uniform sampler2D uAtlas;
  out vec4 color;
  void main() {
    clip(vPos);
    vec4 ink = texture(uAtlas, vUv);
    color = vec4(ink.rgb, ink.a) * 0.88;
  }`

const DEPTH_VS = `${HEAD}
  layout(location=0) in vec3 aPos;
  uniform mat4 uVp;
  uniform vec3 uOffset;
  out vec3 vPos;
  void main() {
    vPos = aPos + uOffset;
    gl_Position = uVp * vec4(vPos, 1.0);
  }`

const DEPTH_FS = `${HEAD}${CLIP}
  in vec3 vPos;
  void main() { clip(vPos); }`

export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const unit = v => {
  const length = Math.hypot(...v) || 1
  return v.map(value => value / length)
}

const multiply = (a, b) => {
  const out = new Float32Array(16)
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) out[column * 4 + row] += a[k * 4 + row] * b[column * 4 + k]
    }
  }
  return out
}

const viewMatrix = ({ right, up, back, eye }) => new Float32Array([
  right[0], up[0], back[0], 0,
  right[1], up[1], back[1], 0,
  right[2], up[2], back[2], 0,
  -dot(right, eye), -dot(up, eye), -dot(back, eye), 1
])

const perspective = (tangent, aspect, near, far) => new Float32Array([
  1 / (tangent * aspect), 0, 0, 0,
  0, 1 / tangent, 0, 0,
  0, 0, (far + near) / (near - far), -1,
  0, 0, 2 * far * near / (near - far), 0
])

const orthographic = (size, depth) => new Float32Array([1 / size, 0, 0, 0, 0, 1 / size, 0, 0, 0, 0, -1 / depth, 0, 0, 0, 0, 1])

function program(gl, vertex, fragment) {
  const built = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type)
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader))
    gl.attachShader(built, shader)
  }
  gl.linkProgram(built)
  if (!gl.getProgramParameter(built, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(built))
  const cache = new Map()
  return { id: built, at: name => cache.has(name) ? cache.get(name) : cache.set(name, gl.getUniformLocation(built, name)).get(name) }
}

export function createRenderer(gl) {
  const programs = { solid: program(gl, SOLID_VS, SOLID_FS), face: program(gl, FACE_VS, FACE_FS), label: program(gl, LABEL_VS, LABEL_FS), depth: program(gl, DEPTH_VS, DEPTH_FS), line: program(gl, LINE_VS, LINE_FS), floor: program(gl, FLOOR_VS, FLOOR_FS), live: program(gl, LIVE_VS, LIVE_FS) }
  const nothing = gl.createVertexArray()
  const meshes = {}
  const textures = {}
  const texels = {}
  const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic')

  const shadowMap = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, shadowMap)
  gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW_SIZE, SHADOW_SIZE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
  const shadowTarget = gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shadowMap, 0)
  gl.drawBuffers([gl.NONE])
  gl.readBuffer(gl.NONE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)

  const setMesh = (name, data, sizes, usage = gl.STATIC_DRAW) => {
    const mesh = meshes[name] ||= { array: gl.createVertexArray(), buffer: gl.createBuffer() }
    const stride = sizes.reduce((sum, size) => sum + size, 0)
    gl.bindVertexArray(mesh.array)
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data instanceof Float32Array ? data : new Float32Array(data), usage)
    let offset = 0
    sizes.forEach((size, index) => {
      gl.enableVertexAttribArray(index)
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride * 4, offset * 4)
      offset += size
    })
    gl.bindVertexArray(null)
    mesh.count = data.length / stride
  }

  const setTexture = (name, image) => {
    const texture = textures[name] ||= gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, name === 'atlas')
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    if (anisotropy) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
    texels[name] = [1 / image.width, 1 / image.height]
  }

  const setColors = (name, colors, width, filter) => {
    const texture = textures[name] ||= gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, colors.length / 4 / width, 0, gl.RGBA, gl.UNSIGNED_BYTE, colors)
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, filter)
    for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE)
  }

  const drawMesh = (name, first = 0, count = meshes[name]?.count, mode = gl.TRIANGLES) => {
    if (!count) return
    gl.bindVertexArray(meshes[name].array)
    gl.drawArrays(mode, first, count)
  }

  const bind = (unitIndex, texture, location) => {
    gl.activeTexture(gl.TEXTURE0 + unitIndex)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.uniform1i(location, unitIndex)
  }

  const render = ({ camera, radius, showParts, hover, picked, accent, bodies = [], showBoard = true, boardOffset = [0, 0, 0], clip = [0, 0, 0, 1], cap = [0, 0, 0], fill = 0, floor = null, live = null }) => {
    const { right, up, back, eye, distance, tangent, aspect } = camera
    const light = unit([0, 1, 2].map(k => right[k] * -0.5 + up[k] * 0.62 + back[k] * 0.72))
    const lightRight = unit(cross(up, light))
    const lightView = viewMatrix({ right: lightRight, up: cross(light, lightRight), back: light, eye: [0, 0, 0] })
    const lightVp = multiply(orthographic(radius, radius * 1.5), lightView)
    const nearest = Math.hypot(...eye) - radius
    const view = viewMatrix(camera)
    const vp = multiply(perspective(tangent, aspect, Math.max(distance * 0.03, nearest, 0.2), Math.hypot(...eye) + radius * 1.1), view)

    const solid = bodies.filter(body => body.alpha === 1)
    const clear = bodies.filter(body => body.alpha < 1)

    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.bindFramebuffer(gl.FRAMEBUFFER, shadowTarget)
    gl.viewport(0, 0, SHADOW_SIZE, SHADOW_SIZE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(1.5, 2)
    gl.useProgram(programs.depth.id)
    gl.uniformMatrix4fv(programs.depth.at('uVp'), false, lightVp)
    gl.uniform4fv(programs.depth.at('uClip'), clip)
    gl.uniform3fv(programs.depth.at('uOffset'), boardOffset)
    if (showBoard) {
      drawMesh('faces')
      drawMesh('walls')
      if (showParts) drawMesh('parts')
    }
    for (const body of solid) {
      gl.uniform3fv(programs.depth.at('uOffset'), body.offset)
      drawMesh(body.name)
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)

    const drawLive = name => {
      if (!live || !meshes[name]?.count) return
      gl.enable(gl.BLEND)
      gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      gl.useProgram(programs.live.id)
      gl.uniformMatrix4fv(programs.live.at('uVp'), false, vp)
      gl.uniform1f(programs.live.at('uGap'), live.gap)
      drawMesh(name)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
    }
    const use = shader => {
      gl.useProgram(shader.id)
      gl.uniformMatrix4fv(shader.at('uVp'), false, vp)
      gl.uniform3fv(shader.at('uEye'), eye)
      gl.uniform3fv(shader.at('uLight'), light)
      gl.uniformMatrix3fv(shader.at('uView'), false, [right[0], up[0], back[0], right[1], up[1], back[1], right[2], up[2], back[2]])
      gl.uniformMatrix4fv(shader.at('uLightVp'), false, lightVp)
      gl.uniform4fv(shader.at('uClip'), clip)
      gl.uniform3fv(shader.at('uOffset'), boardOffset)
      bind(0, shadowMap, shader.at('uShadow'))
    }

    use(programs.face)
    gl.uniform1f(programs.face.at('uDim'), live ? live.dim : 0)
    const half = (meshes.faces?.count || 0) / 2
    for (const [index, side] of ['F', 'B'].entries()) {
      if (!showBoard || !textures[`color${side}`]) continue
      const map = live?.isMapped && textures[`map${side}`]
      gl.uniform1f(programs.face.at('uMapped'), map ? 1 : 0)
      bind(3, map || null, programs.face.at('uMap'))
      bind(1, textures[`color${side}`], programs.face.at('uColor'))
      bind(2, textures[`surface${side}`], programs.face.at('uSurface'))
      gl.uniform2fv(programs.face.at('uTexel'), texels[`surface${side}`])
      drawMesh('faces', index * half, half)
    }
    drawLive('live')

    use(programs.solid)
    gl.uniform1f(programs.solid.at('uTinted'), live && textures.tints ? 1 : 0)
    bind(3, textures.tints || null, programs.solid.at('uTints'))
    gl.uniform1f(programs.solid.at('uHover'), hover)
    gl.uniform1f(programs.solid.at('uPicked'), picked)
    gl.uniform3fv(programs.solid.at('uAccent'), accent)
    gl.uniform1f(programs.solid.at('uAlpha'), 1)
    gl.uniform1f(programs.solid.at('uFill'), 0)
    gl.uniform4fv(programs.solid.at('uCap'), [0, 0, 0, 0])
    if (showBoard) {
      drawMesh('walls')
      if (showParts) {
        drawMesh('parts')
        drawLabels(vp, clip, boardOffset)
      }
    }
    drawLive('plane')
    if (!bodies.length) return
    gl.useProgram(programs.solid.id)
    gl.uniform1f(programs.solid.at('uFill'), fill)
    const paint = body => {
      gl.uniform3fv(programs.solid.at('uOffset'), body.offset)
      gl.uniform1f(programs.solid.at('uAlpha'), body.alpha)
      gl.uniform1f(programs.solid.at('uHover'), body.plain ? -1 : hover)
      gl.uniform1f(programs.solid.at('uPicked'), body.plain ? -1 : picked)
      drawMesh(body.name)
    }
    gl.uniform4fv(programs.solid.at('uCap'), [...cap, clip.slice(0, 3).some(Boolean) ? 1 : 0])
    solid.forEach(paint)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    const outline = list => {
      gl.useProgram(programs.line.id)
      gl.uniformMatrix4fv(programs.line.at('uVp'), false, vp)
      gl.uniform4fv(programs.line.at('uClip'), clip)
      for (const { name, offset, ink } of list) {
        if (!ink) continue
        gl.uniform3fv(programs.line.at('uOffset'), offset)
        gl.uniform4fv(programs.line.at('uInk'), ink)
        drawMesh(`${name}-edges`, 0, meshes[`${name}-edges`]?.count, gl.LINES)
      }
    }
    outline(solid)
    if (floor && eye[2] > floor.center[2]) {
      gl.useProgram(programs.floor.id)
      gl.uniformMatrix4fv(programs.floor.at('uVp'), false, vp)
      gl.uniform3fv(programs.floor.at('uCenter'), floor.center)
      gl.uniform3fv(programs.floor.at('uInk'), floor.ink)
      gl.uniform2fv(programs.floor.at('uHalf'), floor.half)
      gl.uniform1f(programs.floor.at('uReach'), floor.reach)
      gl.uniform1f(programs.floor.at('uSoft'), floor.soft)
      gl.bindVertexArray(nothing)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    if (!clear.length) return
    gl.useProgram(programs.solid.id)
    gl.uniform4fv(programs.solid.at('uCap'), [0, 0, 0, 0])
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.CULL_FACE)
    gl.depthMask(false)
    for (const side of [gl.FRONT, gl.BACK]) {
      gl.cullFace(side)
      clear.forEach(paint)
    }
    gl.disable(gl.CULL_FACE)
    outline(clear)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }

  const drawLabels = (vp, clip, offset) => {
    if (!textures.atlas) return
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    gl.useProgram(programs.label.id)
    gl.uniformMatrix4fv(programs.label.at('uVp'), false, vp)
    gl.uniform4fv(programs.label.at('uClip'), clip)
    gl.uniform3fv(programs.label.at('uOffset'), offset)
    bind(1, textures.atlas, programs.label.at('uAtlas'))
    drawMesh('labels')
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }

  return {
    maxTexture: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    setFaces: data => setMesh('faces', data, [3, 1, 2]),
    setWalls: data => setMesh('walls', data, [3, 3, 3, 2, 1]),
    setBody: (name, data, edges) => {
      setMesh(name, data, [3, 3, 3, 2, 1])
      setMesh(`${name}-edges`, edges, [3])
    },
    dropBody: name => {
      for (const key of [name, `${name}-edges`]) {
        if (!meshes[key]) continue
        gl.deleteBuffer(meshes[key].buffer)
        gl.deleteVertexArray(meshes[key].array)
        delete meshes[key]
      }
    },
    setParts: data => setMesh('parts', data, [3, 3, 3, 2, 1]),
    setLive: (name, data) => setMesh(name, data, [3, 4, 3], gl.DYNAMIC_DRAW),
    setTints: colors => setColors('tints', colors, colors.length / 4, gl.NEAREST),
    setFaceMap: (side, colors, width) => setColors(`map${side}`, colors, width, gl.LINEAR),
    setLabels: (data, atlas) => {
      setMesh('labels', data, [3, 2])
      setTexture('atlas', atlas)
    },
    setFaceImages: (side, color, surface) => {
      setTexture(`color${side}`, color)
      if (surface) setTexture(`surface${side}`, surface)
    },
    render
  }
}

export function packLabels(labels) {
  const size = 2048
  const row = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  ctx.font = '600 44px ui-monospace, "SF Mono", Menlo, monospace'
  ctx.textBaseline = 'middle'
  const slots = new Map()
  const vertices = []
  let [x, y] = [0, 0]
  for (const label of labels) {
    const text = label.text.slice(0, 24)
    const key = `${label.color}|${text}`
    if (!slots.has(key)) {
      const width = Math.ceil(ctx.measureText(text).width) + 12
      if (x + width > size) [x, y] = [0, y + row]
      if (y + row > size) break
      ctx.fillStyle = label.color
      ctx.fillText(text, x + 6, y + row / 2)
      slots.set(key, { x, y, width })
      x += width
    }
    const slot = slots.get(key)
    const scale = Math.min(label.w / slot.width, label.h / (row * 0.72), 2.4 / row)
    const [halfW, halfH] = [slot.width * scale / 2, row * scale / 2]
    const corner = (sx, sy) => [...label.point(sx * halfW, sy * halfH), (slot.x + (sx + 1) / 2 * slot.width) / size, (slot.y + (sy + 1) / 2 * row) / size]
    const [a, b, c, d] = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    vertices.push(...a, ...b, ...c, ...a, ...c, ...d)
  }
  return { vertices, canvas }
}
