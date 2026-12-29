const TOP = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2DShadow;\nprecision highp sampler2DArrayShadow;\nprecision highp samplerCube;\n'

const NOISE = `
float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float sum = 0., power = .5; for (int i = 0; i < 4; i++) { sum += noise(p) * power; p = p * 2.03 + 17.1; power *= .5; } return sum; }
float grainAt(vec2 p, float i) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715))) + i * .61803399); }
`

const SKY = `
uniform vec3 uLow, uHigh, uKeyDir, uKeyColor, uBack, uFloorEdge;
uniform vec4 uSky;
uniform float uHasBack, uTime;
uniform vec3 uBoxDir[4], uBoxColor[4];
uniform vec2 uBoxSize[4];
vec3 env(vec3 d, float rough) {
  float h = d.y;
  vec3 c = mix(uLow, uHigh, smoothstep(-.05 - rough * .5, .75 + rough * .25, h));
  if (uSky.x > 0. && rough > .3) c = mix(c, vec3(.72) + uKeyColor * .13, uSky.x * .25 * smoothstep(0., .3, h));
  else if (uSky.x > 0. && h > 0.) {
    vec2 at = d.xz / (h + .16);
    float puff = fbm(vec3(at * 1.5, uTime * .012));
    float cover = smoothstep(.62 - uSky.x * .3, .86 - uSky.x * .22, puff) * smoothstep(.0, .22, h) * (1. - rough * .6);
    float lit = .72 + .5 * smoothstep(.75, .4, fbm(vec3(at * 1.5 - uKeyDir.xz * .16, uTime * .012)));
    c = mix(c, (vec3(.72) + uKeyColor * .13) * lit * (uSky.x > .9 ? .8 : 1.), cover * .88);
  }
  float toKey = max(dot(d, uKeyDir), 0.);
  c += uKeyColor * uSky.y * (.22 * pow(toKey, 10.) + .5 * pow(toKey, 90.) * (1. - rough));
  if (uSky.y > 0. && rough < .3) c += uKeyColor * smoothstep(.99945, .9998, toKey) * 9. * (1. - rough / .3);
  if (uSky.w > 0. && rough < .3) c += vec3(.95, .97, 1.) * smoothstep(.9994, .99965, toKey) * 1.7;
  if (uSky.z > 0. && rough < .3) {
    vec3 cell = d * 330.; vec3 id = floor(cell);
    float star = step(.9982, hash(id)) * smoothstep(.5, .05, length(fract(cell) - .5));
    c += star * (.4 + 2.4 * hash(id + 7.)) * mix(vec3(.75, .85, 1.), vec3(1., .88, .7), hash(id + 3.)) * uSky.z;
  }
  float soft = .03 + rough * .85;
  for (int i = 0; i < 4; i++) {
    if (uBoxSize[i].x <= 0.) continue;
    vec3 z = uBoxDir[i], x = normalize(cross(abs(z.y) > .95 ? vec3(0,0,1) : vec3(0,1,0), z)), y = cross(z, x);
    float front = dot(d, z); if (front <= 0.) continue;
    vec2 p = abs(vec2(dot(d, x), dot(d, y)) / front) - uBoxSize[i];
    float spread = uBoxSize[i].x * uBoxSize[i].y / ((uBoxSize[i].x + soft * .7) * (uBoxSize[i].y + soft * .7));
    c += uBoxColor[i] * smoothstep(soft, -soft, p.x) * smoothstep(soft, -soft, p.y) * spread;
  }
  return c;
}
vec3 backdrop(vec3 d) {
  if (uHasBack < .5) return env(d, 0.);
  return mix(uFloorEdge, uBack * mix(1., .8, smoothstep(.2, 1., d.y)), smoothstep(-.03, .42, d.y));
}
`

export const FLAT_VERTEX = `${TOP}
out vec2 vUv;
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.; vUv = p; gl_Position = vec4(p * 2. - 1., .999999, 1.); }`

const BODY = `
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUv;
layout(location=3) in vec3 aColor;
layout(location=4) in vec4 iX;
layout(location=5) in vec4 iY;
layout(location=6) in vec4 iZ;
layout(location=7) in vec4 iColor;
layout(location=8) in vec4 iLook;
layout(location=9) in vec4 iMore;
layout(location=10) in vec2 iUnit;
uniform mat4 uView;
vec3 worldOf(vec3 p) { return vec3(dot(iX, vec4(p, 1.)), dot(iY, vec4(p, 1.)), dot(iZ, vec4(p, 1.))); }
`

export const SHADOW_VERTEX = `${TOP}${BODY}
flat out float vThin, vSeed; out float vLeft;
void main() { vSeed = fract(sin(dot(vec3(iX.w, iY.w, iZ.w), vec3(12.9, 78.2, 37.7))) * 4375.5); vLeft = iUnit.y - worldOf(aPos).y; vThin = iColor.a * (iMore.w > .5 ? .35 : iMore.w < -.5 ? .4 : 1.) * step(iLook.z, 1.5); gl_Position = uView * vec4(worldOf(aPos), 1.); }`

export const SHADOW_PIXEL = `${TOP}${NOISE}
flat in float vThin, vSeed; in float vLeft;
uniform float uPass;
void main() { if (vLeft < 0.) discard; if (vThin < .999 && vThin < fract(grainAt(gl_FragCoord.xy, uPass) + vSeed) + .001) discard; }`

export const BODY_VERTEX = `${TOP}${BODY}
out vec3 vPos, vNormal, vColor, vLocal, vLocalNormal;
out vec2 vUv;
flat out vec4 vTone, vLook, vMore; flat out float vSeed; out float vLeft;
void main() {
  vSeed = fract(sin(dot(vec3(iX.w, iY.w, iZ.w), vec3(12.9, 78.2, 37.7))) * 4375.5);
  vLeft = iUnit.y - worldOf(aPos).y;
  vPos = worldOf(aPos);
  mat3 turn = transpose(mat3(iX.xyz, iY.xyz, iZ.xyz));
  vNormal = transpose(inverse(turn)) * aNormal;
  vec3 stretch = vec3(length(turn[0]), length(turn[1]), length(turn[2]));
  vLocal = aPos * stretch / iUnit.x;
  vLocalNormal = aNormal;
  vColor = aColor; vUv = aUv; vTone = iColor; vLook = iLook; vMore = iMore;
  gl_Position = uView * vec4(vPos, 1.);
}`

export const FLOOR_VERTEX = `${TOP}
uniform mat4 uView;
uniform vec3 uCenter;
uniform float uReach, uUnit;
uniform vec4 uTone, uLook, uMore;
out vec3 vPos, vNormal, vColor, vLocal, vLocalNormal;
out vec2 vUv;
flat out vec4 vTone, vLook, vMore; flat out float vSeed; out float vLeft;
void main() {
  vSeed = 0.; vLeft = 1e6;
  vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.;
  vPos = vec3(uCenter.x + p.x * uReach, 0., uCenter.z + p.y * uReach);
  vNormal = vLocalNormal = vec3(0, 1, 0); vLocal = vPos / uUnit; vColor = vec3(1); vUv = vec2(-1);
  vTone = uTone; vLook = uLook; vMore = uMore;
  gl_Position = uView * vec4(vPos, 1.);
}`

const PATTERN = `
vec2 sideOf(vec3 p, vec3 n) { vec3 a = abs(n); return a.y > a.x && a.y > a.z ? p.xz : a.x > a.z ? p.zy : p.xy; }
float brickAt(vec2 p, out vec2 id) {
  p *= vec2(4., 11.); id = vec2(0, floor(p.y)); p.x += .5 * mod(id.y, 2.); id.x = floor(p.x);
  vec2 f = abs(fract(p) - .5); return smoothstep(.5, .47, f.x) * smoothstep(.5, .42, f.y);
}
float heightAt(int kind, vec3 p, vec3 n) {
  vec2 q = sideOf(p, n), id;
  if (kind == 1) return noise(vec3(p.x * 5., p.y * 130., p.z * 130.)) * .03 + smoothstep(.0, .015, abs(fract(p.z * 4. + .5) - .5)) * .02;
  if (kind == 2) return fbm(p * 3.) * .3;
  if (kind == 3) return fbm(p * 9.) * .7 + noise(p * 70.) * .16;
  if (kind == 5) return (sin(q.x * 420.) * sin(q.y * 420.) + noise(p * 90.)) * .05;
  if (kind == 6) return fbm(p * 22.) * .5 + noise(p * 120.) * .14;
  if (kind == 7) return (fbm(vec3(p.xz * 2.2 + uTime * .22, uTime * .3)) + .5 * fbm(vec3(p.zx * 5.1 - uTime * .3, uTime * .5))) * .22;
  if (kind == 8) { vec2 f = abs(fract(q * 2.) - .5); return smoothstep(.497, .478, max(f.x, f.y)) * .08; }
  if (kind == 10) return noise(p * 60.) * .09 + noise(p * 130.) * .04;
  if (kind == 11) return brickAt(q, id) * .07 + noise(p * 60.) * .015;
  if (kind == 13) return noise(p * 55.) * .14 + fbm(p * 5.) * .5;
  if (kind == 15) return fbm(vec3(p.x * 26., p.y * 3.5, p.z * 26.)) * .5;
  return 0.;
}
void paint(int kind, vec3 p, vec3 n, inout vec3 color, inout float rough, inout float metal) {
  vec2 q = sideOf(p, n), id;
  if (kind == 1) {
    float plank = floor(p.z * 4.); vec3 w = vec3(p.x + hash(vec3(plank, 3., 1.)) * 9., p.y, p.z);
    vec2 heart = vec2(w.y + .55, fract(w.z * 4.) * .25 - .1) + (vec2(fbm(w * vec3(1.1, 2.5, 2.5)), fbm(w * vec3(1.3, 2.5, 2.5) + 8.)) - .5) * .28;
    float ring = fract(length(heart) * 15.);
    float fibre = noise(vec3(w.x * 5., w.y * 130., w.z * 130.));
    float seam = smoothstep(.0, .012, abs(fract(p.z * 4. + .5) - .5));
    color *= mix(.7, 1.12, smoothstep(0., .6, ring) * smoothstep(1., .82, ring)) * mix(.84, 1.08, fibre) * mix(.88, 1.1, hash(vec3(plank, 1., 2.))) * mix(.55, 1., seam);
    rough += .12 * (1. - fibre);
  } else if (kind == 2) {
    float vein = abs(sin((p.x + p.y * .6 + p.z * .8) * 2.4 + fbm(p * 2.6) * 7.5));
    float fine = abs(sin((p.x - p.z) * 5. + fbm(p * 6.) * 9.));
    color *= mix(vec3(.4, .41, .45), vec3(1), smoothstep(.0, .22, vein)) * mix(.86, 1., smoothstep(0., .1, fine));
  } else if (kind == 3) { float k = fbm(p * 2.2); color *= mix(.66, 1.2, k) * mix(.88, 1.08, noise(p * 46.)); rough -= .12 * k; }
  else if (kind == 4) { float fine = 1. / (1. + fwidth(q.y * 260.) * 2.); rough += (noise(vec3(q.x * 2., q.y * 260., 4.)) - .5) * .16 * fine; }
  else if (kind == 5) color *= mix(.8, 1.08, noise(p * 60.)) * (.9 + .1 * sin(q.x * 420.) * sin(q.y * 420.));
  else if (kind == 6) { float k = fbm(p * 1.3), f = noise(p * 48.); color *= mix(vec3(.62, .7, .5), vec3(1.3, 1.14, .92), k) * mix(.66, 1.24, f) * mix(.86, 1.12, fbm(p * .35)); }
  else if (kind == 8) { vec2 f = abs(fract(q * 2.) - .5); float gap = smoothstep(.488, .496, max(f.x, f.y)); color = mix(color * mix(.93, 1.04, hash(vec3(floor(q * 2.), 5.))), vec3(.32), gap); rough = mix(rough, .9, gap); }
  else if (kind == 9) { vec2 c = floor(q * 2.); color *= mod(c.x + c.y, 2.) < .5 ? 1. : .07; }
  else if (kind == 10) color *= mix(.7, 1.12, fbm(p * 5.));
  else if (kind == 11) { float b = brickAt(q, id); color = mix(vec3(.42, .4, .37), color * mix(.74, 1.16, hash(vec3(id, 2.))) * mix(.88, 1.06, noise(p * 40.)), b); }
  else if (kind == 12) { float s = hash(floor(p * 700.)); color *= .93 + .16 * s * s; }
  else if (kind == 13) color *= mix(.8, 1.1, fbm(p * 3.)) * mix(.84, 1.12, noise(p * 110.));
  else if (kind == 14) { vec2 g = abs(fract(q * 2. - .5) - .5) / fwidth(q * 2.); color += vec3(.1, .22, .42) * (1. - min(min(g.x, g.y), 1.)); }
  else if (kind == 15) color *= mix(.5, 1.25, fbm(vec3(p.x * 22., p.y * 3., p.z * 22.)));
}
`

export const BODY_PIXEL = `${TOP}${NOISE}${SKY}${PATTERN}
in vec3 vPos, vNormal, vColor, vLocal, vLocalNormal;
in vec2 vUv;
flat in vec4 vTone, vLook, vMore; flat in float vSeed; in float vLeft;
out vec4 outColor;
uniform vec3 uEye, uDomeDir, uDomeColor, uBounce, uFloorLit, uFogColor, uCenter;
uniform mat4 uKeyView, uDomeView, uLampView[4], uCam;
uniform sampler2DShadow uKeyMap, uDomeMap;
uniform sampler2DArrayShadow uLampMap;
uniform sampler2D uPicture, uCopy, uMirror;
uniform samplerCube uProbe;
uniform vec4 uLampAt[4], uLampAim[4], uLampColor[4];
uniform int uLamps;
uniform vec2 uScreen;
uniform float uPass, uHasPicture, uHasProbe, uHasFloor, uIsFloor, uIsMirror, uMirrorOn, uKeySoft, uFog, uSpan, uKeyTexel, uDomeTexel, uIsProbe, uAmbient;

float shadeOf(sampler2DShadow map, mat4 view, vec3 at, float texel, float wide) {
  vec3 p = (view * vec4(at, 1.)).xyz * .5 + .5;
  if (any(greaterThan(abs(p - .5), vec3(.499)))) return 1.;
  float turn = grainAt(gl_FragCoord.xy, uPass) * 6.2832, sum = 0.;
  for (int i = 0; i < 4; i++) { float a = turn + float(i) * 1.5708; sum += texture(map, vec3(p.xy + vec2(cos(a), sin(a)) * wide * texel, p.z)); }
  return sum * .25;
}
float ggx(float nh, float a) { float d = nh * nh * (a * a - 1.) + 1.; return a * a / (3.1416 * d * d); }
float smith(float nl, float nv, float a) { float k = a * .5; return .25 / ((nl * (1. - k) + k) * (nv * (1. - k) + k)); }
vec3 envShine(vec3 f0, float rough, float nv) {
  vec4 r = rough * vec4(-1., -.0275, -.572, .022) + vec4(1., .0425, 1.04, -.04);
  float a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a + r.zw;
  return f0 * ab.x + ab.y;
}
vec3 around(vec3 r, float rough) {
  vec3 sky = env(r, rough);
  if (uHasFloor > .5) sky = mix(sky, uFloorLit, smoothstep(.02 + rough * .5, -.06 - rough * .5, r.y) * .92);
  if (uHasProbe > .5 && rough < .6) { vec4 near = textureLod(uProbe, r, rough * 7.); sky = mix(sky, near.rgb / max(near.a, .001), clamp(near.a, 0., 1.)); }
  return sky;
}
vec3 lightFrom(vec3 l, vec3 shine, vec3 n, vec3 v, vec3 base, vec3 f0, float rough, float metal, float coat, float soft, float widen) {
  float nl = dot(n, l), wrap = soft * .45;
  float facing = max((nl + wrap) / (1. + wrap), 0.);
  vec3 h = normalize(l + v);
  float nh = max(dot(n, h), 0.), nv = max(dot(n, v), .02), vh = max(dot(v, h), 0.);
  float a = clamp(rough * rough + widen, .003, 1.);
  float side = max(nl, 0.);
  vec3 f = f0 + (1. - f0) * pow(1. - vh, 5.);
  vec3 result = base * (1. - metal) * facing * mix(vec3(1), vec3(1.15, .95, .88), soft * (1. - facing)) + f * ggx(nh, a) * smith(side, nv, a) * side * 1.6;
  if (coat > 0.) result += coat * (.04 + .96 * pow(1. - vh, 5.)) * min(ggx(nh, .006 + widen), 160.) * smith(side, nv, .006 + widen) * side * 1.6;
  return result * shine;
}
void main() {
  if (uIsMirror > .5 && vPos.y < .0005) discard;
  float grain = grainAt(gl_FragCoord.xy, uPass);
  if (vLeft < 0.) discard;
  vec3 v = normalize(uEye - vPos), n = normalize(vNormal);
  int kind = int(vLook.w + .5);
  float clear = vTone.a;
  if (vMore.w < -.5) clear *= pow(abs(dot(n, v)), 1.8);
  if (kind == 16) clear *= .16 + .6 * pow(1. - abs(dot(n, v)), 1.6) + .3 * step(.62, fract(vPos.y / uSpan * 34. - uTime * .5));
  if (clear < .999 && clear < fract(grain + vSeed) + .001) discard;
  if (dot(n, v) < 0. && uIsFloor < .5) n = -n;
  if (vMore.w < -.5) n = normalize(n * .5 + v * .4 + vec3(0, .5, 0));
  float rough = vLook.x, metal = vLook.y, coat = vMore.y, soft = vMore.z;
  vec3 base = vTone.rgb * vColor, glow = vec3(0);
  float away = length(uEye - vPos);
  if (uHasPicture > .5 && vUv.x >= 0.) { vec4 ink = texture(uPicture, vec2(vUv.x, 1. - vUv.y)); base = mix(base, pow(ink.rgb, vec3(2.2)) * vTone.rgb, ink.a); }
  if (kind > 0) {
    paint(kind, vLocal, vLocalNormal, base, rough, metal);
    if (vMore.x > 0.) {
      vec3 dx = dFdx(vPos), dy = dFdy(vPos);
      vec3 lx = dFdx(vLocal), ly = dFdy(vLocal);
      float h = heightAt(kind, vLocal, vLocalNormal);
      float unitSize = max(length(dx) / max(length(lx), 1e-6), 1e-6);
      float hx = (heightAt(kind, vLocal + lx, vLocalNormal) - h) * unitSize, hy = (heightAt(kind, vLocal + ly, vLocalNormal) - h) * unitSize;
      vec3 r1 = cross(dy, n), r2 = cross(n, dx);
      float det = dot(dx, r1);
      vec3 slope = sign(det) * (hx * r1 + hy * r2) / max(abs(det), 1e-12);
      float calm = 1. / (1. + dot(lx, lx) * 900.);
      slope *= vMore.x * .55 * calm;
      n = normalize(n - slope * min(1., 1.6 / max(length(slope), 1e-6)));
    }
  }
  rough = clamp(rough, .02, 1.);
  glow = base * vLook.z;
  vec3 f0 = mix(vec3(.04), base, metal);
  float nv = max(dot(n, v), .02);
  vec3 lift = normalize(vNormal) * (dot(normalize(vNormal), v) < 0. ? -1. : 1.);
  float key = max(dot(lift, uKeyDir), 0.) > 0. || soft > 0. ? shadeOf(uKeyMap, uKeyView, vPos + lift * uKeyTexel * 2.2 * uSpan, uKeyTexel, 1.2) : 0.;
  float dome = shadeOf(uDomeMap, uDomeView, vPos + lift * uDomeTexel * 3. * uSpan, uDomeTexel, 2.2);
  if (uIsProbe > .5) dome = .9;
  vec3 c = lightFrom(uKeyDir, uKeyColor * key, n, v, base, f0, rough, metal, coat, soft, uKeySoft * .22);
  float up = dot(n, uDomeDir);
  c += base * (1. - metal) * uDomeColor * max((up + soft * .3) / (1. + soft * .3), 0.) * 2. * dome;
  float low = uIsFloor > .5 ? 0. : .5 - .5 * n.y;
  c += base * (1. - metal) * (uBounce * low * (.55 + .45 * dome) + uAmbient * mix(uLow, uHigh, .5 + .5 * n.y));
  vec3 r = reflect(-v, n);
  float open = mix(1., .35 + .65 * dome, .35 + .5 * rough);
  vec3 seen = around(r, rough), shine = envShine(f0, rough, nv);
  if (uIsFloor > .5 && uMirrorOn > .5) {
    float spread = rough * rough * .35;
    vec4 near = vec4(0);
    for (int i = 0; i < 4; i++) {
      float turn = (grain + float(i) * .25) * 6.2832, reach = spread * sqrt((float(i) + hash(vec3(gl_FragCoord.xy, uPass))) * .25);
      vec4 tap = texture(uMirror, gl_FragCoord.xy / uScreen + vec2(cos(turn), sin(turn)) * reach + n.xz * .06);
      near += vec4(min(tap.rgb, vec3(6.)), tap.a) * .25;
    }
    seen = mix(env(r, rough), near.rgb, clamp(near.a, 0., 1.));
    open = 1.;
  }
  c += seen * shine * open;
  if (coat > 0.) {
    float edge = coat * (.04 + .96 * pow(1. - nv, 5.));
    vec3 gloss = uIsFloor > .5 && uMirrorOn > .5 ? seen : around(reflect(-v, normalize(mix(n, lift, .7))), .04);
    c = c * (1. - edge) + gloss * edge * mix(1., open, .5);
  }
  for (int i = 0; i < 4; i++) {
    if (i >= uLamps) break;
    vec3 to = uLampAt[i].xyz - vPos; float d2 = dot(to, to); vec3 l = to / sqrt(d2);
    float cone = smoothstep(uLampAim[i].w, mix(uLampAim[i].w, 1., .75), dot(-l, uLampAim[i].xyz));
    if (uIsFloor > .5) cone *= uLampColor[i].a;
    if (cone <= 0.) continue;
    vec4 p = uLampView[i] * vec4(vPos + lift * .004 * sqrt(d2), 1.); vec3 q = p.xyz / p.w * .5 + .5;
    float lit = 0.;
    for (int k = 0; k < 4; k++) { float a = grain * 6.2832 + float(k) * 1.5708; lit += texture(uLampMap, vec4(q.xy + vec2(cos(a), sin(a)) * .0014, float(i), q.z - .0004)); }
    c += lightFrom(l, uLampColor[i].rgb * cone * lit * .25 / (d2 + uLampAt[i].w * uLampAt[i].w + .001), n, v, base, f0, rough, metal, coat, soft, uLampAt[i].w * .05);
  }
  if (vMore.w > .5) {
    vec2 at = gl_FragCoord.xy / uScreen;
    vec2 bend = (mat3(uCam) * n).xy * -min(.12 * uSpan / away, .3);
    float blur = rough * rough * .5;
    vec2 off = vec2(cos(grain * 6.2832), sin(grain * 6.2832)) * blur * sqrt(fract(grain * 7.31));
    vec3 behind = vec3(texture(uCopy, at + bend * 1.04 + off).r, texture(uCopy, at + bend + off).g, texture(uCopy, at + bend * .96 + off).b);
    float edge = .04 + .96 * pow(1. - nv, 5.);
    vec3 tint = pow(base, vec3(.35 / max(nv, .25)));
    vec3 spark = lightFrom(uKeyDir, uKeyColor * key, n, v, vec3(0), vec3(.04), max(rough, .06), 0., 1., 0., uKeySoft * .1);
    c = behind * tint * (1. - edge) + around(r, rough) * edge + spark;
  }
  c += glow;
  if (vLeft < uSpan * .012) c += vec3(.25, .85, 1.) * 8. * pow(1. - vLeft / (uSpan * .012), 2.);
  vec3 ray = -v;
  float far = length(vPos.xz - uCenter.xz);
  if (uIsFloor > .5) c = mix(c, uHasBack > .5 ? backdrop(ray) : env(normalize(vec3(ray.x, max(ray.y, .012), ray.z)), .32), smoothstep(uHasBack > .5 ? 2.2 : 3., uHasBack > .5 ? 8. : 24., far / uSpan));
  if (uFog > 0.) c = mix(c, uFogColor, 1. - exp(-uFog * away / uSpan * exp(-max(vPos.y, 0.) / uSpan * .5)));
  outColor = vec4(min(c, vec3(60.)), 1.);
}`

export const BACK_PIXEL = `${TOP}${NOISE}${SKY}
in vec2 vUv; out vec4 outColor;
uniform mat4 uUnview;
uniform vec3 uEye, uFogColor;
uniform float uFog, uAlpha;
void main() {
  vec4 p = uUnview * vec4(vUv * 2. - 1., 1., 1.);
  vec3 d = normalize(p.xyz / p.w - uEye);
  vec3 c = backdrop(d);
  if (uFog > 0.) c = mix(c, uFogColor, clamp(uFog * 1.4, 0., 1.) * smoothstep(.5, -.05, d.y));
  outColor = vec4(min(c, vec3(60.)), 1.) * uAlpha;
}`

export const ADD_PIXEL = `${TOP}${NOISE}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uColor, uDepth;
uniform vec4 uLens;
uniform vec2 uTexel;
uniform float uPass;
float blurAt(vec2 at) {
  float z = texture(uDepth, at).r * 2. - 1., far = 2. * uLens.x * uLens.y / (uLens.y + uLens.x - z * (uLens.y - uLens.x));
  return min(abs(1. - uLens.z / far) * uLens.w, 40.);
}
void main() {
  float size = blurAt(vUv);
  vec4 sum = texture(uColor, vUv);
  if (size > .7) {
    float turn = grainAt(gl_FragCoord.xy, uPass) * 6.2832, all = 1.;
    for (int i = 0; i < 8; i++) {
      float a = turn + float(i) * 2.39996; vec2 at = vUv + vec2(cos(a), sin(a)) * sqrt((float(i) + .5) / 8.) * size * uTexel;
      float w = clamp(blurAt(at) / size, .0, 1.); sum += texture(uColor, at) * w; all += w;
    }
    sum /= all;
  }
  outColor = sum;
}`

export const DOWN_PIXEL = `${TOP}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uColor; uniform vec2 uTexel; uniform float uFirst;
vec3 take(vec2 off) { vec3 c = texture(uColor, vUv + off * uTexel).rgb; return uFirst > 0. ? c * uFirst : c; }
void main() {
  vec3 c = take(vec2(0)) * .25;
  c += (take(vec2(-1, -1)) + take(vec2(1, -1)) + take(vec2(-1, 1)) + take(vec2(1, 1))) * .125;
  c += (take(vec2(-2, 0)) + take(vec2(2, 0)) + take(vec2(0, 2)) + take(vec2(0, -2))) * .0625;
  if (uFirst > 0.) { float l = max(c.r, max(c.g, c.b)); c *= smoothstep(.85, 2.2, l); }
  outColor = vec4(c, 1.);
}`

export const UP_PIXEL = `${TOP}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uColor; uniform vec2 uTexel;
void main() {
  vec3 c = texture(uColor, vUv).rgb * .25;
  for (int i = 0; i < 4; i++) { vec2 d = vec2(i & 1, i >> 1) * 2. - 1.; c += texture(uColor, vUv + d * uTexel).rgb * .125; }
  c += (texture(uColor, vUv + vec2(uTexel.x, 0)).rgb + texture(uColor, vUv - vec2(uTexel.x, 0)).rgb + texture(uColor, vUv + vec2(0, uTexel.y)).rgb + texture(uColor, vUv - vec2(0, uTexel.y)).rgb) * .0625;
  outColor = vec4(c, 1.);
}`

export const LAST_PIXEL = `${TOP}${NOISE}
in vec2 vUv; out vec4 outColor;
uniform sampler2D uColor, uBloomMap;
uniform float uGain, uBloom, uCount, uVignette;
uniform vec3 uGrade;
vec3 film(vec3 x) { return clamp(x * (2.51 * x + .03) / (x * (2.43 * x + .59) + .14), 0., 1.); }
vec3 neutral(vec3 c) {
  float low = min(c.r, min(c.g, c.b)), off = low < .08 ? low - 6.25 * low * low : .04; c -= off;
  float peak = max(c.r, max(c.g, c.b)); if (peak < .76) return c;
  float d = .24, fresh = 1. - d * d / (peak + d - .76); c *= fresh / peak;
  float g = 1. - 1. / (.15 * (peak - fresh) + 1.); return mix(c, vec3(fresh), g);
}
void main() {
  vec3 c = texture(uColor, vUv).rgb / uCount;
  c = (c + texture(uBloomMap, vUv).rgb * uBloom) * uGain;
  vec2 q = (vUv - .5) * 1.2; c *= 1. - uVignette * dot(q, q);
  c *= 1. + vec3(.12, .02, -.14) * uGrade.z;
  c = mix(neutral(c), film(c * .72), .35);
  float l = dot(c, vec3(.2126, .7152, .0722));
  c = max(mix(vec3(l), c, uGrade.y), 0.);
  c = pow(c, vec3(1. / 2.2));
  c = clamp((c - .5) * uGrade.x + .5, 0., 1.);
  outColor = vec4(c + (hash(vec3(gl_FragCoord.xy, 1.)) - .5) / 160., 1.);
}`
