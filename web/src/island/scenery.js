// Everything on the island that is not a villager: green land and pale beaches in a lagoon, timber
// harbours, small houses, woods, in plain solid shapes under a mild sun. No two houses or trees are the
// same, so they are not instanced: all the houses are one mesh, raised as they are built (town.js), and
// all the trees but those being cut another. Shadows are drawn once and kept until something is built or moved.
import * as THREE from 'three';
import { SEA, SPAN, N, TABLE, WAYS, PIERS, QUAYS, inland } from './land.js';
import { rand } from './blob.js';
import { buildTown, raise } from './town.js';
import { buildStores } from './stores.js';
import { YARDS, COUNTERS, BENCHES, RACKS, FRAMES, BUILDINGS, BOATS, TREES, WORKED, SHRUBS, PLOTS, HOUSE, FLOOR, HIGHEST, groundAt, yardGap, put } from './layout.js';

/** What the things villagers handle are painted, so that what they carry matches what stands about. */
export const PAINT = { plank: 0xdcae6c, timber: 0xb9854c, log: 0x8a5a36, leaf: 0x4d9a45, net: 0xe6d3a1, fish: 0x9cc0d4, smoked: 0xb0672c, metal: 0xc3ced6 };
const TONE = { sand: 0xe6d7b1, wet: 0xbfa981, meadow: 0x98b161, grass: 0x729d4e, deep: 0x548749, floor: 0x4a703f, rock: 0x93826c, crag: 0x72614f,
  path: 0xdac69a, earth: 0xc9ae80, paving: 0xd2c8b0, joint: 0xb0a287,
  foam: 0xf4f6f2, shallow: 0x8acfc3, lagoon: 0x41abb0, reef: 0x2981a3, blue: 0x1c5a87, open: 0x163c64,
  wall: 0xe2d6bd, gable: 0xd6c8ab, door: 0x6b4630, pane: 0x465e6b, sill: 0xf0e8d6, roof: 0xa5664c, slab: 0xc8baa0, stone: 0xa99f8e, deck: 0xb58c5c, pile: 0x7c5b3c, cloth: 0xeae2d0, hull: 0xe6dccb, ember: 0xd97a48, ash: 0x574b41, bark: 0x71543f, soil: 0x6e5540, leaf: 0x6f9152 };
// what houses are made of: roofs of tile, plank, slate and thatch, walls of plaster, clay, board and stone
const ROOFS = [0xa5664c, 0xb0775a, 0x96584a, 0x8a6248, 0x745646, 0x6d757c, 0x7f8482, 0xb09a68], WALLS = [0xeee3cb, 0xe6dac2, 0xf0eadc, 0xeadfc6, 0xdfc6a4, 0xdcb898, 0xb3946f, 0xbfb6a6];
// How bright and how colourful the whole scene is, one dial each: every material and the sea end in this step.
const LIGHT = 0.5, COLOUR = 0.94;
THREE.ShaderChunk.colorspace_fragment = `gl_FragColor.rgb = mix(vec3(dot(gl_FragColor.rgb, vec3(.2126, .7152, .0722))), gl_FragColor.rgb, ${COLOUR.toFixed(2)}) * ${LIGHT.toFixed(2)};\n${THREE.ShaderChunk.colorspace_fragment}`;
const rgb = hex => { const c = new THREE.Color(hex); return `vec3(${c.r.toFixed(4)},${c.g.toFixed(4)},${c.b.toFixed(4)})`; };
const NOISE = `
  float hash(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
  float fbm2(vec2 p) { return vn(p) * 0.6 + vn(p * 2.1 + 17.0) * 0.28 + vn(p * 4.3 + 5.0) * 0.12; }`;

// ---- the land ---------------------------------------------------------------------------------
// What the ground is, for the shader: red is the distance to the nearest path's edge and green to the
// nearest yard's, FAR units either way, blue is 1 where that yard is paved, alpha how shaded by trees.
const MAP = 688, FAR = 4;
function groundMap() {
  const data = new Uint8Array(MAP * MAP * 4), path = new Float32Array(MAP * MAP).fill(FAR), yard = new Float32Array(MAP * MAP).fill(FAR), wood = new Float32Array(MAP * MAP), step = SPAN / MAP;
  const cell = v => Math.min(MAP - 1, Math.max(0, Math.floor((v + SPAN / 2) / step)));
  const patch = (x0, x1, z0, z1, f) => { for (let j = cell(z0); j <= cell(z1); j++) for (let i = cell(x0); i <= cell(x1); i++) f((i + 0.5) * step - SPAN / 2, (j + 0.5) * step - SPAN / 2, j * MAP + i); };
  for (const w of WAYS) if (!w.yard) for (let k = 1; k < w.pts.length; k++) {
    const [ax, az] = w.pts[k - 1], [bx, bz] = w.pts[k], dx = bx - ax, dz = bz - az, len = dx * dx + dz * dz || 1, reach = w.w + 2;
    patch(Math.min(ax, bx) - reach, Math.max(ax, bx) + reach, Math.min(az, bz) - reach, Math.max(az, bz) + reach, (x, z, at) => {
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / len)), d = Math.hypot(x - ax - dx * t, z - az - dz * t) - w.w;
      if (d < path[at]) path[at] = d;
    });
  }
  for (const y of YARDS) { const r = Math.hypot(y.len, y.dep) / 2 + FAR; patch(y.x - r, y.x + r, y.z - r, y.z + r, (x, z, at) => { const d = yardGap(y, x, z) - 0.6; if (d < yard[at]) { yard[at] = d; data[at * 4 + 2] = y.area === 'market' ? 255 : 0; } }); }
  for (const t of TREES) patch(t.x - 5, t.x + 5, t.z - 5, t.z + 5, (x, z, at) => { wood[at] += 0.6 * Math.exp(-((x - t.x) ** 2 + (z - t.z) ** 2) / 5); });
  const byte = d => Math.round((Math.min(FAR, Math.max(-FAR, d)) / FAR * 0.5 + 0.5) * 255);
  for (let at = 0; at < MAP * MAP; at++) { data[at * 4] = byte(path[at]); data[at * 4 + 1] = byte(yard[at]); data[at * 4 + 3] = Math.min(1, wood[at]) * 255; }
  const map = new THREE.DataTexture(data, MAP, MAP);
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter; map.generateMipmaps = true; map.anisotropy = 4;
  map.needsUpdate = true;
  return map;
}

function land() {
  const step = SPAN / (N - 1), n = N * N, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), index = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, y = TABLE[k], i0 = Math.max(0, i - 1), i1 = Math.min(N - 1, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N - 1, j + 1);
    pos[k * 3] = i * step - SPAN / 2; pos[k * 3 + 1] = y; pos[k * 3 + 2] = j * step - SPAN / 2;
    const sx = (TABLE[j * N + i0] - TABLE[j * N + i1]) / ((i1 - i0) * step), sz = (TABLE[j0 * N + i] - TABLE[j1 * N + i]) / ((j1 - j0) * step), len = Math.hypot(sx, 1, sz);
    nor[k * 3] = sx / len; nor[k * 3 + 1] = 1 / len; nor[k * 3 + 2] = sz / len;
    if (i < N - 1 && j < N - 1 && Math.max(y, TABLE[k + 1], TABLE[k + N], TABLE[k + N + 1]) > -5) index.push(k, k + N, k + 1, k + 1, k + N, k + N + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(index);
  const mat = new THREE.MeshLambertMaterial();
  mat.onBeforeCompile = sh => {
    sh.uniforms.uMap = { value: groundMap() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt; varying float vUp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position; vUp = normal.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vAt; varying float vUp;
        uniform sampler2D uMap;
        ${NOISE}`)
      .replace('#include <color_fragment>', `
        vec4 what = texture2D(uMap, vAt.xz / ${SPAN.toFixed(1)} + 0.5);
        vec2 edge = (what.rg - 0.5) * ${(FAR * 2).toFixed(1)};
        float n = fbm2(vAt.xz * 0.09), fine = vn(vAt.xz * 1.7), h = vAt.y + (n - 0.5) * 0.9;
        // grass, paler on the meadows and deeper toward the woods; bare rock where it is steep or high
        vec3 col = mix(${rgb(TONE.deep)}, ${rgb(TONE.grass)}, smoothstep(0.25, 0.5, n));
        col = mix(col, ${rgb(TONE.meadow)}, smoothstep(0.48, 0.75, n) * 0.85);
        col *= 0.96 + 0.08 * fine;
        col = mix(col, ${rgb(TONE.floor)}, what.a * 0.6);
        float bare = smoothstep(0.80, 0.68, vUp + (n - 0.5) * 0.12) * smoothstep(5.0, 9.0, vAt.y);
        bare = max(bare, smoothstep(14.0, 19.0, vAt.y + (n - 0.5) * 8.0));
        vec3 stone = mix(${rgb(TONE.crag)}, ${rgb(TONE.rock)}, smoothstep(0.35, 0.65, vn(vec2(vAt.y * 0.75 + n * 5.0, n * 3.0)) * 0.6 + n * 0.4));
        col = mix(col, stone, bare);
        float beach = smoothstep(2.15, 1.55, h);
        col = mix(col, ${rgb(TONE.sand)} * (0.97 + 0.05 * fine), beach);
        col = mix(col, ${rgb(TONE.wet)}, smoothstep(0.5, 0.1, vAt.y));
        // trodden and paved ground, with an edge just soft enough to look worn
        vec2 soft = max(fwidth(edge), vec2(0.16)); edge += (fine - 0.5) * 0.35 * vec2(1.0, 1.0 - what.b);
        vec2 inside = 1.0 - smoothstep(-soft, soft, edge);
        vec3 yard = mix(${rgb(TONE.earth)} * (0.95 + 0.1 * fine), ${rgb(TONE.paving)}, step(0.5, what.b));
        vec2 slab = abs(fract(vAt.xz / 1.6) - 0.5) * 1.6, w = max(fwidth(vAt.xz), vec2(1e-4));
        float joint = max(1.0 - smoothstep(0.03, 0.03 + w.x, 0.8 - slab.x), 1.0 - smoothstep(0.03, 0.03 + w.y, 0.8 - slab.y)) * (1.0 - smoothstep(0.12, 0.4, max(w.x, w.y)));
        yard = mix(yard, ${rgb(TONE.joint)}, joint * step(0.5, what.b) * 0.7);
        col = mix(col, ${rgb(TONE.path)} * (0.95 + 0.09 * fine), inside.x);
        col = mix(col, yard, inside.y);
        diffuseColor.rgb = col;`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

// ---- the sea ----------------------------------------------------------------------------------
// Clear over the sand, turquoise in the lagoon and then blue, darker toward the page's own navy at the
// far edge. The mesh is rings round the island, so every tone and every line of foam follows the coast.
function sea(time) {
  const TURNS = 240, OUT = [-3, -1, 0, 1, 2, 3, 4, 5, 6, 7.5, 9, 11, 13, 15, 18, 21, 25, 30, 36, 43, 52, 65, 80, 110, 150, 220, 400, 900];
  const pos = [], off = [], nor = [], index = [];
  for (let t = 0; t <= TURNS; t++) {
    const a = t / TURNS * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    let lo = 20, hi = 110;
    for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if (inland(c * m, s * m) > 0) lo = m; else hi = m; }
    OUT.forEach((o, k) => {
      const d = lo + o;
      pos.push(c * d, SEA, s * d); nor.push(0, 1, 0); off.push(-inland(c * d, s * d));
      if (t && k) { const q = t * OUT.length + k, p = q - OUT.length; index.push(p - 1, q - 1, p, q - 1, q, p); }
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 1));
  geo.setIndex(index);
  const mat = new THREE.MeshLambertMaterial({ transparent: true });
  mat.onBeforeCompile = sh => {
    sh.uniforms.uTime = time;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aOff; varying float vOff; varying vec2 vXZ;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOff = aOff; vXZ = position.xz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vOff; varying vec2 vXZ;
        uniform float uTime;
        ${NOISE}`)
      .replace('#include <color_fragment>', `
        float off = max(vOff, 0.0), n = fbm2(vXZ * 0.06), d = off * (0.75 + 0.5 * n);
        vec3 col = mix(${rgb(TONE.shallow)}, ${rgb(TONE.lagoon)}, smoothstep(0.5, 8.0, d));
        col = mix(col, ${rgb(TONE.reef)}, smoothstep(6.0, 18.0, d));
        col = mix(col, ${rgb(TONE.blue)}, smoothstep(14.0, 38.0, d));
        col = mix(col, ${rgb(TONE.open)}, smoothstep(34.0, 105.0, off));
        // ripples: long low bands of light that drift, fading before they are too fine to draw
        vec2 q = vXZ * vec2(0.42, 0.2) + vec2(uTime * 0.12, uTime * 0.05);
        float rip = vn(q + vn(q * 0.7 + 9.0) * 1.6), near = 1.0 - smoothstep(0.12, 0.5, fwidth(q.x));
        col *= 1.0 + (smoothstep(0.55, 0.8, rip) * 0.13 - smoothstep(0.4, 0.15, rip) * 0.06) * near;
        // foam: a line at the water's edge, and one swell after another running in to it
        float wob = (vn(vXZ * 0.35 + uTime * 0.1) - 0.5) * 1.5, foam = 1.0 - smoothstep(0.25, 0.8, off + wob * 0.35);
        float run = fract(uTime * 0.07 + n * 1.5), line = 1.0 - smoothstep(0.12, 0.42, abs(off + wob * 0.6 - 0.6 - 4.6 * (1.0 - run)));
        foam = max(foam * 0.9, line * smoothstep(0.0, 0.3, run) * smoothstep(1.0, 0.8, run) * 0.6 * smoothstep(0.3, 0.55, vn(vXZ * 0.5 + 40.0)));
        diffuseColor = vec4(mix(col, ${rgb(TONE.foam)}, foam), max(foam, mix(0.5, 1.0, smoothstep(0.0, 6.0, off))));`);
  };
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// ---- the model ----------------------------------------------------------------------------------
// Solids with flat faces: everything built goes into one mesh. What is made while `own` is 1 takes the
// colour of its instance as well (a roof's or a tree's own shade); the rest is the same on all of them.
class Model {
  pos = []; nor = []; col = []; tint = []; own = 0;
  home = null; plot = 0; eaves = Infinity; floor = 0;          // for a house on a plot (town.js): what is as high as the eaves goes up with the roof, and what belongs to an upper floor
  face(tone, ...p) {                                           // a flat convex polygon, anticlockwise from outside
    const c = new THREE.Color(tone), [a, b, d] = p, u = b.map((v, i) => v - a[i]), v = d.map((w, i) => w - a[i]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], len = Math.hypot(...n) || 1;
    for (let i = 1; i < p.length - 1; i++) for (const q of [p[0], p[i], p[i + 1]]) { this.pos.push(...q); this.nor.push(n[0] / len, n[1] / len, n[2] / len); this.col.push(c.r, c.g, c.b); this.tint.push(this.own); this.home?.push(this.plot, q[1] >= this.eaves - 1e-4 ? 1 : 0, this.floor); }
  }
  /** A box `len` across, from `y0` to `y1`, `dep` forward, about a point of `t` ({ x, z, yaw }). */
  box(t, across, forward, len, dep, y0, y1, tone) {
    const c = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, f]) => put(t, across + a * len / 2, forward + f * dep / 2));
    const lo = c.map(([x, z]) => [x, y0, z]), hi = c.map(([x, z]) => [x, y1, z]);
    this.face(tone, ...hi);
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.face(tone, lo[i], lo[j], hi[j], hi[i]); }
  }
  /** Four walls and a pitched roof with an overhang, its ridge running across; a door in front, windows beside it and in the gables. */
  house(t, { len, dep, h, ridge }, y, { foot = 2.5, wall = TONE.wall, doors = [0], big = 1 } = {}) {
    const L = len / 2, D = dep / 2, o = 0.3, drop = o * (ridge - h) / D, thick = 0.2, P = (a, f, u) => { const [x, z] = put(t, a, f); return [x, y + u, z]; };
    this.box(t, 0, 0, len + 0.16, dep + 0.16, y - foot, y + 0.16, TONE.stone);
    this.face(wall, P(-L, D, 0), P(L, D, 0), P(L, D, h), P(-L, D, h));
    this.face(wall, P(L, -D, 0), P(-L, -D, 0), P(-L, -D, h), P(L, -D, h));
    this.face(wall, P(L, D, 0), P(L, -D, 0), P(L, -D, h), P(L, 0, ridge), P(L, D, h));
    this.face(wall, P(-L, -D, 0), P(-L, D, 0), P(-L, D, h), P(-L, 0, ridge), P(-L, -D, h));
    const pane = (tone, a, w, u0, u1, f = D + 0.03) => this.face(tone, P(a - w / 2, f, u0), P(a + w / 2, f, u0), P(a + w / 2, f, u1), P(a - w / 2, f, u1));
    for (const a of doors) pane(TONE.door, a, 0.8 * big, 0.16, Math.min(h - 0.25, 1.5 * big));
    for (const a of [-1, 1]) { const x = a * L * 0.5, w = 0.25 * big; this.face(TONE.pane, P(x + w, -D - 0.03, h * 0.45), P(x - w, -D - 0.03, h * 0.45), P(x - w, -D - 0.03, h * 0.45 + 0.6 * big), P(x + w, -D - 0.03, h * 0.45 + 0.6 * big)); }
    for (const a of [-1, 1]) if (L * 0.62 - 0.3 > 0.4 * big) pane(TONE.pane, a * L * 0.66, 0.5 * big, h * 0.45, h * 0.45 + 0.6 * big);
    for (const s of [-1, 1]) { const X = s * (L + 0.03), q = [P(X, s * 0.3 * big, h * 0.5), P(X, -s * 0.3 * big, h * 0.5), P(X, -s * 0.3 * big, h * 0.5 + 0.6 * big), P(X, s * 0.3 * big, h * 0.5 + 0.6 * big)]; this.face(TONE.pane, ...q); }
    this.own = 1;
    const eave = s => [P(-L - o, s * (D + o), h - drop), P(L + o, s * (D + o), h - drop)], top = [P(L + o, 0, ridge), P(-L - o, 0, ridge)], up = p => [p[0], p[1] + thick, p[2]];
    for (const s of [1, -1]) {
      const [a, b] = eave(s), q = [a, b, ...top], turn = l => s > 0 ? l : [...l].reverse();
      this.face(TONE.roof, ...turn(q.map(up))); this.face(TONE.roof, ...turn(q).reverse());
      this.face(TONE.roof, ...turn([a, b, up(b), up(a)]));
      this.face(TONE.roof, ...turn([b, top[0], up(top[0]), up(b)])); this.face(TONE.roof, ...turn([top[1], a, up(a), up(top[1])]));
    }
    this.own = 0;
  }
  /** One part of a house: four walls and a pitched roof, `len` along its ridge and `dep` across it, about a point of `t`. `lower` drops one eave, for a lean-to. */
  wing(t, a, f, { len, dep, h, rise, turn = 0, wall, roof, over = 0.22, hip = 0, y = 0, foot = 2.5, up = 0, tops = true }) {
    const [x, z] = put(t, a, f), at = { x, z, yaw: t.yaw + turn }, L = len / 2, D = dep / 2, top = up + h + rise, E = L - hip * L * 0.75, P = (u, v, w) => { const [px, pz] = put(at, u, v); return [px, y + w, pz]; };
    if (!up) this.box(at, 0, 0, len + 0.12, dep + 0.12, y - foot, y + 0.14, TONE.stone);
    if (tops) this.eaves = y + up + h - over * rise / D;         // homes may be put in under this roof
    const c = [[-L, D], [L, D], [L, -D], [-L, -D]];
    c.forEach(([u, v], i) => { const [p, q] = c[(i + 1) % 4]; this.face(wall, P(u, v, up), P(p, q, up), P(p, q, up + h), P(u, v, up + h)); });
    if (!hip) for (const s of [1, -1]) this.face(wall, P(s * L, s * D, up + h), P(s * L, -s * D, up + h), P(s * L, 0, top));
    const drop = over * rise / D, lo = up + h - drop, thick = 0.16, R = hip ? E : L + over, lift = p => [p[0], p[1] + thick, p[2]];
    for (const s of [1, -1]) {
      const e = [P(-s * (L + over), s * (D + over), lo), P(s * (L + over), s * (D + over), lo)], r = [P(s * R, 0, top), P(-s * R, 0, top)], q = [...e, ...r];
      this.face(roof, ...q.map(lift)); this.face(roof, ...[...q].reverse()); this.face(roof, e[0], e[1], lift(e[1]), lift(e[0]));
      const end = [P(s * (L + over), s * (D + over), lo), P(s * (L + over), -s * (D + over), lo)], tip = P(s * R, 0, top);
      if (hip) { this.face(roof, lift(end[0]), lift(end[1]), lift(tip)); this.face(roof, end[0], end[1], lift(end[1]), lift(end[0])); }
      else { this.face(roof, end[0], tip, lift(tip), lift(end[0])); this.face(roof, tip, end[1], lift(end[1]), lift(tip)); }
    }
    const eaves = this.eaves; this.eaves = Infinity;
    return { at, L, D, y, up, tops, eaves };
  }
  /** A door or a window in a wing: on its long side (`side` 1 the front, -1 the back) or its end ('r', 'l'), `u` along that wall. */
  hole({ at, L, D, y, up, tops }, side, u, w, u0, u1, tone) {
    const long = side === 1 || side === -1, s = side === 1 || side === 'r' ? 1 : -1, P = (v, h, out) => { const [x, z] = long ? put(at, v, s * (D + out)) : put(at, s * (L + out), v); return [x, y + up + h, z]; };
    const quad = (m, out, c) => { const a = (long ? s : -s) * (w / 2 + m), q = [P(u - a, u0 - m, out), P(u + a, u0 - m, out), P(u + a, u1 + m, out), P(u - a, u1 + m, out)]; this.face(c, ...q); };
    if (tone === TONE.pane) quad(0.07, 0.02, TONE.sill);
    quad(0, 0.035, tone);
    if (!this.home || !tops) return;
    if (tone !== TONE.pane) { w = 0.46; u0 = 0.75; u1 = 1.28; }   // over a door, a window
    for (this.floor = 1; this.floor < HIGHEST; this.floor++) { u0 += FLOOR; u1 += FLOOR; quad(0.07, 0.02, TONE.sill); quad(0, 0.035, TONE.pane); }
    this.floor = 0;
  }
  solid() {
    const g = new THREE.BufferGeometry();
    for (const [k, v, n] of [['position', this.pos, 3], ['normal', this.nor, 3], ['color', this.col, 3], ['aOwn', this.tint, 1]]) g.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
    if (this.home) g.setAttribute('aHome', new THREE.Float32BufferAttribute(this.home, 3));
    return g;
  }
}
const HOME = { x: 0, z: 0, yaw: 0 };

// The market's goods: which two lie on a counter, by its cloth, and how many of them a counter holds at most.
const CLOTH = [0xb06a5e, 0x86a3b3], LAID = [['food', 'nets'], ['wood', 'smoked fish']], FULL = 9;
const AWNED = [0, 2, 4, 7, 8], AWNING = [0x6b8ea6, 0xb3594c, 0x7f9b74];
/** Striped cloth over half a counter, on four posts that rise from the counter itself, clear of everyone's way. */
function awning(m, c, y, tone) {
  const a0 = 0.2, a1 = 2.75, n = 7, P = (a, f, u) => { const [x, z] = put(c, a, f); return [x, y + u, z]; };
  for (const a of [a0 + 0.15, a1 - 0.3]) for (const f of [-0.5, 0.5]) m.box(c, a, f, 0.13, 0.13, y - 0.3, y + 3.3, PAINT.timber);
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const a = a0 + (a1 - a0) * i / n, b = a0 + (a1 - a0) * (i + 1) / n, hue = i % 2 ? TONE.cloth : tone, turn = l => s > 0 ? l : [...l].reverse();
    const top = turn([P(a, s, 3.15), P(b, s, 3.15), P(b, 0, 3.6), P(a, 0, 3.6)]), hem = turn([P(a, s, 2.92), P(b, s, 2.92), P(b, s, 3.15), P(a, s, 3.15)]);
    for (const q of [top, hem]) { m.face(hue, ...q); m.face(hue, ...[...q].reverse()); }
  }
}
// A fish, a log and a folded net as they lie on a counter, along its depth.
const WARES = {
  fish: m => {
    m.own = 1;
    const ring = (r, z) => Array.from({ length: 6 }, (_, i) => [Math.cos(i / 6 * 6.283) * r, 0.11 + Math.sin(i / 6 * 6.283) * r * 0.62, z]), a = ring(0.17, 0.14), b = ring(0.1, -0.2), nose = [0, 0.1, 0.46], tail = [0, 0.11, -0.34];
    a.forEach((p, i) => { const j = (i + 1) % 6; m.face(0xffffff, p, a[j], nose); m.face(0xeeeeee, b[i], b[j], a[j], p); m.face(0xdddddd, b[j], b[i], tail); });
    const fin = [[0, 0.12, -0.26], [0.17, 0.12, -0.5], [-0.17, 0.12, -0.5]]; m.face(0xa8a8a8, ...fin); m.face(0xa8a8a8, ...[...fin].reverse());
  },
  log: m => {
    const ring = z => Array.from({ length: 8 }, (_, i) => [Math.cos(i / 8 * 6.283) * 0.17, 0.17 + Math.sin(i / 8 * 6.283) * 0.17, z]), a = ring(0.55), b = ring(-0.55);
    a.forEach((p, i) => { const j = (i + 1) % 8; m.face(PAINT.log, b[i], b[j], a[j], p); }); m.face(PAINT.plank, ...a); m.face(PAINT.plank, ...[...b].reverse());
  },
  net: m => {
    m.box(HOME, 0, 0, 0.78, 0.72, 0, 0.07, 0xb99f6c);
    for (let i = 0; i < 5; i++) { m.box(HOME, -0.36 + i * 0.18, 0, 0.05, 0.8, 0.05, 0.12, PAINT.net); m.box(HOME, 0, -0.34 + i * 0.17, 0.86, 0.05, 0.05, 0.12, PAINT.net); }
  },
};
// The same goods as they are stored: a longer log, an open tray of smoked fish, a net folded small.
const STORED = {
  wood: m => {
    const R = 0.34, L = 1.45, ring = x => Array.from({ length: 8 }, (_, i) => [x, R + Math.cos(i / 8 * 6.283) * R, Math.sin(i / 8 * 6.283) * R]), a = ring(L), b = ring(-L);
    m.own = 1; a.forEach((p, i) => { const j = (i + 1) % 8; m.face(PAINT.log, b[i], b[j], a[j], p); }); m.face(PAINT.plank, ...a); m.face(PAINT.plank, ...[...b].reverse());
  },
  'smoked fish': m => {
    m.own = 1; m.box(HOME, 0, 0, 1.7, 1.3, 0, 0.12, PAINT.timber);
    for (const s of [-1, 1]) { m.box(HOME, 0, s * 0.62, 1.7, 0.08, 0.12, 0.33, PAINT.plank); m.box(HOME, s * 0.82, 0, 0.08, 1.16, 0.12, 0.33, PAINT.plank); }
    for (let i = 0; i < 5; i++) { const x = -0.6 + i * 0.3, z = i % 2 ? 0.05 : -0.05, q = [[x - 0.12, 0.27, z], [x, 0.27, z + 0.5], [x + 0.12, 0.27, z], [x + 0.03, 0.27, z - 0.36], [x + 0.13, 0.27, z - 0.52], [x - 0.13, 0.27, z - 0.52], [x - 0.03, 0.27, z - 0.36]]; m.face(PAINT.smoked, q[0], q[1], [x, 0.36, z]); m.face(PAINT.smoked, q[1], q[2], [x, 0.36, z]); m.face(0x96592a, q[2], q[3], q[6], q[0]); m.face(PAINT.smoked, q[3], q[4], q[5], q[6]); }
  },
  nets: m => {
    m.own = 1; m.box(HOME, 0, 0, 1.3, 1.24, 0, 0.17, 0xb99f6c);
    for (let i = 0; i < 5; i++) { m.box(HOME, -0.52 + i * 0.26, 0, 0.07, 1.28, 0.02, 0.2, PAINT.net); m.box(HOME, 0, -0.5 + i * 0.25, 1.34, 0.07, 0.02, 0.2, PAINT.net); }
  },
};
// Where the k-th thing of a pile lies: [along the counter, up, turned].
const PILE = {
  fish: k => k < 5 ? [-0.8 + k * 0.4, 0, (k % 3 - 1) * 0.12] : [-0.6 + (k - 5) * 0.4, 0.2, (k % 3 - 1) * 0.15],
  log: k => k < 4 ? [-0.55 + k * 0.36, 0, 0] : k < 7 ? [-0.37 + (k - 4) * 0.36, 0.3, 0] : [-0.19 + (k - 7) * 0.36, 0.6, 0],
  net: k => [k % 2 ? 0.5 : -0.48, Math.floor(k / 2) * 0.12, (k % 3 - 1) * 0.1],
};

function village() {
  const m = new Model();
  for (const b of BUILDINGS) m.house(b, b, groundAt(b.x, b.z), b.kind === 'hall' ? { doors: [0], big: 1.5 } : b.kind === 'boathouse' ? { wall: PAINT.timber, big: 1.2 } : { wall: TONE.gable });
  for (const s of BUILDINGS) if (s.kind === 'smokehouse') { const y = groundAt(s.x, s.z); m.box(s, 0, -s.dep / 2 + 1.3, 0.95, 0.95, y, y + 5.3, TONE.stone); m.box(s, 0, -s.dep / 2 + 1.3, 1.15, 1.15, y + 5.3, y + 5.55, TONE.pile); }
  COUNTERS.forEach((c, i) => {                                 // a trestle with a cloth on it, some under an awning at the end away from the viewer
    const y = groundAt(c.x, c.z);
    m.box(c, 0, 0, c.len, c.dep, y + c.h - 0.18, y + c.h - 0.02, PAINT.plank);
    m.box(c, 0, 0, c.len - 0.9, c.dep + 0.08, y + c.h - 0.42, y + c.h, CLOTH[i % 2]);
    for (const s of [-1, 1]) m.box(c, s * (c.len / 2 - 0.5), 0, 0.22, c.dep - 0.3, y - 0.5, y + c.h - 0.18, TONE.pile);
    if (AWNED.includes(i)) awning(m, c, y, AWNING[AWNED.indexOf(i) % AWNING.length]);
  });
  for (const b of BENCHES) {
    const y = groundAt(b.x, b.z);
    m.box(b, 0, 0, b.len, b.dep, y + b.h - 0.22, y + b.h, PAINT.plank);
    for (const s of [-1, 1]) for (const f of [-1, 1]) m.box(b, s * (b.len / 2 - 0.25), f * (b.dep / 2 - 0.25), 0.22, 0.22, y - 0.5, y + b.h - 0.22, TONE.pile);
  }
  for (const r of RACKS) {                                      // two trestles, a pole across them and a bed of embers below
    const y = groundAt(r.x, r.z);
    m.box(r, 0, 0, r.len, 0.16, y + r.h - 0.08, y + r.h + 0.08, PAINT.timber);
    for (const s of [-1, 1]) for (const f of [-1, 1]) m.box(r, s * r.len / 2, f * 0.22, 0.18, 0.18, y - 0.5, y + r.h + 0.2, TONE.pile);
    m.box(r, 0, 0, r.len - 0.7, 0.8, y - 0.3, y + 0.16, TONE.ash);
    m.box(r, 0, 0, r.len - 1.2, 0.4, y, y + 0.24, TONE.ember);
  }
  for (const f of FRAMES) { const y = groundAt(f.x, f.z); m.box(f, 0, 0, f.len + 0.6, f.dep + 0.6, y - 1, y + 0.14, TONE.slab); }
  for (const q of QUAYS) m.box(q, 0, 0, q.len, q.dep, -4, q.y, TONE.stone);
  for (const p of PIERS) {                                      // planks laid across, with the light between them, on piles
    const n = Math.round(p.dep / 1.2), w = p.dep / n;
    m.box(p, 0, 0, p.len - 0.8, p.dep, p.y - 0.34, p.y - 0.12, TONE.pile);
    for (let i = 0; i < n; i++) m.box(p, 0, -p.dep / 2 + (i + 0.5) * w, p.len, w - 0.12, p.y - 0.14, p.y, i % 3 === 1 ? 0xbf9058 : TONE.deck);
    for (let f = p.dep / 2 - 0.5; f > -p.dep / 2; f -= 4.5) for (const s of [-1, 1]) m.box(p, s * (p.len / 2 - 0.05), f, 0.42, 0.42, -4, p.y + 0.5, TONE.pile);
  }
  for (const b of BOATS) {                                      // an open hull with a painted rim, a floor and two thwarts
    const rim = [[-0.6, -1.9], [0.6, -1.9], [0.85, -0.4], [0.62, 1.2], [0, 2.3], [-0.62, 1.2], [-0.85, -0.4]], P = (a, f, u) => { const [x, z] = put(b, a, f); return [x, u, z]; };
    const ring = (k, u) => rim.map(([a, f]) => P(a * k, f * (0.5 + k / 2), u)), top = ring(1, 0.72), band = ring(0.97, 0.5), keel = ring(0.7, -0.1), well = ring(0.86, 0.72), floor = ring(0.7, 0.14);
    rim.forEach((_, i) => { const j = (i + 1) % rim.length, side = (tone, lo, hi) => m.face(tone, lo[i], lo[j], hi[j], hi[i]); side(TONE.hull, keel, band); side(TONE.door, band, top); side(PAINT.plank, top, well); side(PAINT.timber, well, floor); });
    m.face(TONE.pile, ...floor);
    for (const f of [-0.7, 0.7]) m.box(b, 0, f, 1.4, 0.35, 0.42, 0.52, PAINT.plank);
  }
  return m;
}

// A house going up, in the three steps its own shifts take it through.
const STEPS = [
  m => { for (const a of [-1, 1]) for (const f of [-1, 1]) m.box(HOME, a * HOUSE.len / 2, f * HOUSE.dep / 2, 0.24, 0.24, 0, HOUSE.h, PAINT.plank); },
  m => { for (const f of [-1, 1]) m.box(HOME, 0, f * HOUSE.dep / 2, HOUSE.len + 0.24, 0.24, HOUSE.h, HOUSE.h + 0.24, PAINT.plank); for (const a of [-1, 1]) m.box(HOME, a * HOUSE.len / 2, 0, 0.24, HOUSE.dep, HOUSE.h, HOUSE.h + 0.24, PAINT.plank); },
  m => {
    const { len, dep, h, ridge } = HOUSE, D = dep / 2, W = PAINT.plank;
    m.box(HOME, 0, 0, len + 0.24, 0.2, ridge - 0.2, ridge, W);
    for (let k = 0; k < 4; k++) for (const s of [-1, 1]) {
      const a = -len / 2 + k * len / 3, q = 0.09, P = (da, f, u) => [a + da, u, s * f];
      const A = P(-q, D, h + 0.24), B = P(q, D, h + 0.24), C = P(q, 0, ridge), E = P(-q, 0, ridge), dn = p => [p[0], p[1] - 0.2, p[2]];
      m.face(W, ...(s > 0 ? [A, B, C, E] : [E, C, B, A])); m.face(W, ...(s > 0 ? [dn(B), dn(C), C, B] : [B, C, dn(C), dn(B)])); m.face(W, ...(s > 0 ? [dn(E), dn(A), A, E] : [E, A, dn(A), dn(E)]));
    }
  },
];

// ---- the houses ---------------------------------------------------------------------------------
// Each is made for its own plot, out of one or two wings, in the shape its `kind` says, and stays within
// HOUSE.len by HOUSE.dep times its size, because that is what villagers walk round.
function dwelling(m, p, k) {
  const r = i => rand(k, 100 + i), W = HOUSE.len * p.size, D = HOUSE.dep * p.size, y = groundAt(p.x, p.z), s = r(0) < 0.5 ? 1 : -1, one = (l, i) => l[Math.floor(r(i) * l.length)];
  const wall = one(WALLS, 1), roof = p.kind === 'hut' ? 0xb09a68 : one(ROOFS, 2), H = 1.6 + r(3) * 0.45, of = { wall, roof, y };
  const door = (w, side, u, h = 1.35) => m.hole(w, side, u, 0.68, 0.1, h, r(4) < 0.6 ? TONE.door : 0x55665f), glass = (w, side, u, up = 0.75, size = 0.46) => m.hole(w, side, u, size, up, up + size * 1.15, TONE.pane);
  const chimney = (a, f, top) => { m.eaves = y + 1.5; m.box(p, a, f, 0.46, 0.46, y + 1, y + top, TONE.stone); m.box(p, a, f, 0.56, 0.56, y + top, y + top + 0.12, TONE.crag); m.eaves = Infinity; };
  const step = (a, f) => { for (let i = 0; i < 3; i++) { const u = a + (r(10 + i) - 0.5) * 0.3, v = f + 0.35 + i * 0.5, g = groundAt(...put(p, u, v)); m.box(p, u, v, 0.5, 0.32, g - 0.4, g + 0.05, TONE.slab); } };
  // things about the yard, each within the plot
  const logs = (a, f, n = 4) => { for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) m.box(p, a + (i - (n - 1) / 2) * 0.24, f, 0.2, 0.7, y + j * 0.2 - (j ? 0 : 0.3), y + 0.18 + j * 0.2, (i + j) % 2 ? PAINT.log : PAINT.timber); };
  const garden = (a, f, w, d) => { m.box(p, a, f, w, d, y - 1.4, y + 0.07, TONE.soil); for (let i = 0; i < Math.floor(w / 0.34); i++) for (let j = 0; j < 2; j++) m.box(p, a - w / 2 + 0.2 + i * 0.34, f + (j - 0.5) * d * 0.45, 0.17, 0.17, y, y + 0.2 + ((i + j) % 3) * 0.05, (i * 2 + j) % 3 ? TONE.leaf : 0x8ea560); };
  const fence = (a0, a1, f) => { const n = Math.max(1, Math.round(Math.abs(a1 - a0) / 0.6)); for (let i = 0; i <= n; i++) m.box(p, a0 + (a1 - a0) * i / n, f, 0.09, 0.09, y - 1.2, y + 0.55, TONE.pile); m.box(p, (a0 + a1) / 2, f, Math.abs(a1 - a0), 0.06, y + 0.32, y + 0.42, PAINT.timber); };
  if (p.kind === 'cottage' || p.kind === 'hut') {
    const hut = p.kind === 'hut', len = W * (0.84 + r(5) * 0.16), dep = D * (0.8 + r(6) * 0.2), f = (dep - D) / 2, w = m.wing(p, 0, f, { ...of, len, dep, h: hut ? 1.35 : H, rise: hut ? 1.5 : 0.95 + r(7) * 0.5, hip: hut || r(8) < 0.16 ? 1 : 0, over: hut ? 0.32 : 0.2 }), a = hut ? 0 : (r(9) - 0.5) * len * 0.5;
    door(w, 1, a, 1.25); step(a, D / 2 + f / 2);
    for (const u of [-1, 1]) if (Math.abs(u * len * 0.32 - a) > 0.62) glass(w, 1, u * len * 0.32);
    glass(w, -1, (r(13) - 0.5) * len * 0.4); if (r(14) < 0.7) glass(w, 'r', 0); if (r(15) < 0.6) glass(w, 'l', 0);
    if (!hut && r(16) < 0.5) chimney(s * (len / 2 - 0.4), f - dep * 0.16, H + 1.9);
  } else if (p.kind === 'long') {
    const dep = D * 0.68, f = (dep - D) / 2, w = m.wing(p, 0, f, { ...of, len: W, dep, h: H, rise: 0.9 + r(7) * 0.3 }), a = s * W * 0.14, edge = D / 2 - 0.1;
    door(w, 1, a); step(a, dep / 2 + f); glass(w, 1, a - s * 1.02); glass(w, 1, -s * W * 0.36); glass(w, 1, s * W * 0.38); glass(w, -1, W * 0.25); glass(w, -1, -W * 0.2); glass(w, 'r', 0);
    chimney(-s * W * 0.2, f, H + 1.55);
    garden(-s * W * 0.27, D / 2 - 0.47, W * 0.36, 0.62); if (r(17) < 0.7) fence(-s * W * 0.48, -s * W * 0.06, edge);
  } else if (p.kind === 'leanto') {
    const main = W * 0.68, a = -s * (W - main) / 2, dep = D * (0.8 + r(6) * 0.2), f = (dep - D) / 2, w = m.wing(p, a, f, { ...of, len: main, dep, h: H + 0.15, rise: 1.05 + r(7) * 0.35 }), side = W - main, b = s * (W / 2 - side / 2), v = m.wing(p, b - s * 0.1, f - dep * 0.08, { ...of, wall: r(18) < 0.5 ? 0x94785a : wall, len: side + 0.2, dep: dep * 0.74, h: H * 0.62, rise: 0.5, over: 0.14, tops: false });
    door(w, 1, s * main * 0.1, 1.35); step(a + s * main * 0.1, dep / 2 + f); glass(w, 1, -s * main * 0.32); glass(w, -1, 0); glass(w, s > 0 ? 'l' : 'r', 0); m.hole(v, 1, 0, 0.6, 0.1, 0.92, TONE.pile);
    if (r(16) < 0.5) chimney(a - s * main * 0.2, f - dep * 0.2, H + 1.75);
    if (r(19) < 0.7) logs(b, D / 2 - 0.42, 3);
  } else if (p.kind === 'ell') {
    const dep = D * 0.6, f = (dep - D) / 2, arm = W * 0.42, a = s * (W - arm) / 2, rise = 0.95 + r(7) * 0.25, w = m.wing(p, 0, f, { ...of, len: W, dep, h: H, rise }), v = m.wing(p, a, (D / 2 + f) / 2, { ...of, len: D / 2 - f, dep: arm, turn: Math.PI / 2, h: H, rise: rise * 0.92 }), b = -s * W * 0.12;
    door(w, 1, b); step(b, dep / 2 + f); glass(w, 1, -s * W * 0.36); glass(w, -1, -s * W * 0.25); glass(w, -1, 0.1); glass(w, s > 0 ? 'l' : 'r', 0); glass(v, 'l', 0); 
    chimney(-s * W * 0.3, f, H + 1.6);
    if (r(17) < 0.5) garden(-s * W * 0.33, D / 2 - 0.42, W * 0.26, 0.6); else fence(-s * W * 0.48, -s * W * 0.24, D / 2 - 0.12);
  } else {                                                      // an upper floor, boarded, a hand wider than the one below it; its gable to the road or not
    const len = D * 0.94, dep = W * 0.74, a = -s * (W - dep) / 2 + s * 0.12, low = m.wing(p, a, -0.08, { ...of, len: len - 0.24, dep: dep - 0.24, turn: Math.PI / 2, h: 1.5, rise: 0.2, over: 0, tops: false, wall: r(20) < 0.6 ? 0xb3aa9b : wall }), w = m.wing(p, a, -0.08, { ...of, len, dep, turn: Math.PI / 2, up: 1.5, h: 1.25, rise: 1.15 + r(7) * 0.35, wall: r(20) < 0.6 ? wall : 0x94785a });
    door(low, 'l', 0.3 * s, 1.3); step(a + 0.3 * s, D / 2 - 0.12); glass(low, 'l', -0.6 * s, 0.7, 0.4); glass(w, 'l', 0.45, 0.4); glass(w, 'l', -0.45, 0.4); glass(w, 'r', 0, 0.4); glass(w, 1, 0, 0.4); glass(w, -1, 0, 0.4); glass(low, s, 0.1);
    m.box(p, a, len / 2 - 0.05, dep + 0.04, 0.1, y + 1.44, y + 1.56, TONE.pile);
    if (r(16) < 0.6) chimney(a - s * dep * 0.18, -len * 0.2, 4.15);
    if (r(19) < 0.6) logs(s * (W / 2 - 0.42), -D * 0.1, 3); else garden(s * (W / 2 - 0.42), D * 0.08, 0.7, D * 0.6);
  }
}

// ---- the trees ----------------------------------------------------------------------------------
// The kinds, each about 4 high at size 1 with a bare trunk to chop at. `n` picks one of a few of a kind.
const LEAF = { round: 0x6ea04f, broad: 0x86ab57, narrow: 0x669853, fir: 0x4f8259, palm: 0x88ad58 };
const KIND = {
  round: (m, r) => { trunk(m, 0.27, 2.4); const w = 1.1 + r(1) * 0.3; clump(m, 0, 3.15, 0, w, w * 0.88, LEAF.round); clump(m, 0.7 - r(2) * 0.3, 2.65, 0.4, 0.78, 0.62, 0x65964a); clump(m, -0.65, 2.75 + r(3) * 0.3, -0.25, 0.8, 0.66, 0x7aab57); },
  broad: (m, r) => { trunk(m, 0.3, 2.2); clump(m, 0.1, 2.95, 0, 1.55 + r(1) * 0.2, 0.78, LEAF.broad); clump(m, -0.8, 2.6, 0.45, 0.85, 0.5, 0x769e4c); clump(m, 0.55, 3.35, -0.45, 0.85, 0.55, 0x93b660); },
  narrow: (m, r) => { trunk(m, 0.2, 1.8); clump(m, 0, 3.3, 0, 0.72 + r(1) * 0.12, 1.75, LEAF.narrow); clump(m, 0.16, 2.4, 0.1, 0.66, 0.9, 0x5b8a4b); },
  fir: (m, r) => { trunk(m, 0.22, 1.9); const w = 1.05 + r(1) * 0.25; for (const [k, y, h] of [[1, 1.35, 1.7], [0.78, 2.3, 1.55], [0.5, 3.2, 1.5]]) cone(m, w * k, y, h, k === 0.78 ? 0x588b60 : LEAF.fir); },
  palm: (m, r) => {
    const bend = 0.5 + r(1) * 0.5, p = t => [bend * t * t, 3.4 * t, 0];
    for (let i = 0; i < 4; i++) { const a = p(i / 4), b = p((i + 1) / 4), w = 0.2 - i * 0.025, q = (c, w) => Array.from({ length: 5 }, (_, j) => [c[0] + Math.cos(-j / 5 * 6.283) * w, c[1], Math.sin(-j / 5 * 6.283) * w]), u = q(a, w), v = q(b, w - 0.025); u.forEach((o, j) => { const n = (j + 1) % 5; m.face(0x8a705a, o, u[n], v[n], v[j]); }); }
    const [cx, cy] = p(1);
    for (let i = 0; i < 8; i++) {                               // a frond: out and down, folded along its middle
      const a = i / 8 * 6.283 + r(i + 2) * 0.4, c = Math.cos(a), s = Math.sin(a), at = (d, u, side) => [cx + c * d - s * side, cy + u, s * d + c * side], long = 1.5 + r(i + 12) * 0.35;
      const spine = [at(0, 0, 0), at(long * 0.55, 0.32, 0), at(long, -0.35, 0)], rim = [-1, 1].map(k => at(long * 0.55, 0.12, k * 0.34));
      rim.forEach((e, k) => { for (const q of [[spine[0], e, spine[1]], [spine[1], e, spine[2]]]) { m.face(k ? LEAF.palm : 0x6c8c4b, ...q); m.face(0x5f7d45, ...q.reverse()); } });
    }
  },
};
const hoop = (r, y, n) => Array.from({ length: n }, (_, i) => [Math.cos(-i / n * 6.283) * r, y, Math.sin(-i / n * 6.283) * r]);
function trunk(m, r, h) { m.own = 0; const a = hoop(r, -0.3, 5), b = hoop(r * 0.68, h, 5); a.forEach((p, i) => { const j = (i + 1) % 5; m.face(TONE.bark, p, a[j], b[j], b[i]); }); m.own = 1; }
function cone(m, r, y, h, tone) { const c = hoop(r, y, 7); c.forEach((p, i) => m.face(tone, p, c[(i + 1) % 7], [0, y + h, 0])); m.face(0x3b5a42, ...[...c].reverse()); }
let ball = null;                                                // twenty faces cut into eighty, their corners pushed in and out so that no crown is a ball
function clump(m, x, y, z, w, h, tone) {
  ball ??= new THREE.IcosahedronGeometry(1, 1).toNonIndexed().attributes.position.array;
  const at = i => { const [a, b, c] = [ball[i], ball[i + 1], ball[i + 2]], k = 0.92 + 0.2 * Math.sin(a * 5 + x * 9 + w * 7) * Math.sin(c * 4 + b * 3 + y * 5); return [x + a * w * k, y + b * h * k, z + c * w * k]; };
  for (let i = 0; i < ball.length; i += 9) m.face(tone, at(i), at(i + 3), at(i + 6));
}
// a few of every kind, copied out with a turn, a lean, a height and a shade of its own for each tree
function grove(trees, extra) {
  const made = {}, pos = [], nor = [], col = [], own = [], M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), V = new THREE.Vector3(), S = new THREE.Vector3(), tint = new THREE.Color();
  const add = (g, m, c) => {
    const { pos: P, nor: N, col: C, tint: T } = g, e = m.elements, k = 1 / S.y;
    for (let i = 0; i < P.length; i += 3) {
      const [x, y, z] = [P[i], P[i + 1], P[i + 2]], nx = N[i] / S.x / S.x, ny = N[i + 1] * k * k, nz = N[i + 2] / S.z / S.z, a = e[0] * nx + e[4] * ny + e[8] * nz, b = e[1] * nx + e[5] * ny + e[9] * nz, d = e[2] * nx + e[6] * ny + e[10] * nz, l = Math.hypot(a, b, d) || 1, t = T[i / 3];
      pos.push(e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]); nor.push(a / l, b / l, d / l);
      col.push(C[i] * (t ? c.r : 1), C[i + 1] * (t ? c.g : 1), C[i + 2] * (t ? c.b : 1)); own.push(0);
    }
  };
  trees.forEach((t, i) => { const v = Math.floor(rand(i, 91) * 3), g = made[t.kind + v] ??= (() => { const m = new Model(); KIND[t.kind](m, j => rand(v * 31 + j, 92)); return m; })(); pose(t, i, M, Q, E, V, S); add(g, M, shade(t, i, tint)); });
  const bush = new Model(); bush.own = 1; clump(bush, 0, 0.35, 0, 0.62, 0.5, 0x5f8249); clump(bush, 0.45, 0.25, 0.2, 0.42, 0.36, 0x6f9152);
  extra.forEach((b, i) => { S.set(b.s, b.s * (0.8 + rand(i, 93) * 0.5), b.s); M.compose(V.set(b.x, groundAt(b.x, b.z) - 0.05, b.z), Q.setFromEuler(E.set(0, i * 2.4, 0)), S); add(bush, M, shade(b, i + 500, tint)); });
  const m = new Model(); Object.assign(m, { pos, nor, col, tint: own });
  return m;
}
function pose(t, i, M, Q, E, V, S, lean = 0) {
  const a = t.kind === 'palm' ? 0.12 : 0.07;
  S.set(t.s * (0.88 + rand(i, 94) * 0.26), t.s * (0.84 + rand(i, 95) * 0.4), t.s * (0.88 + rand(i, 96) * 0.26));
  return M.compose(V.set(t.x, groundAt(t.x, t.z) - 0.1, t.z), Q.setFromEuler(E.set((rand(i, 97) - 0.5) * a * 2 + lean * 0.6, rand(i, 98) * 6.283, (rand(i, 99) - 0.5) * a * 2 + lean)), S);
}
const shade = (t, i, c) => { const k = rand(i, 89), l = 0.84 + rand(i, 90) * 0.3; return c.setRGB(l * (0.92 + k * 0.26), l, l * (1.04 - k * 0.2)); };

/** Called once by the scene, with itself as `this`. Sets this.sun, this.hemi and this.scenery (below). */
export function buildScenery() {
  const scene = this.scene, time = { value: 0 }, still = matchMedia('(prefers-reduced-motion: reduce)');
  this.renderer.setClearColor(new THREE.Color(TONE.open).multiplyScalar(LIGHT), 1);
  // A mild sun over the viewer's left shoulder, so that what faces the camera is lit.
  this.hemi = new THREE.HemisphereLight(0xe6eef6, 0xc0b390, 1.5);
  this.sun = new THREE.DirectionalLight(0xfff0d8, 2.15);
  this.sun.position.set(82, 122, 70);
  this.sun.castShadow = true;
  this.sun.shadow.mapSize.set(2048, 2048);
  Object.assign(this.sun.shadow.camera, { left: -92, right: 92, top: 84, bottom: -84, near: 20, far: 330 });
  this.sun.shadow.bias = -0.0008; this.sun.shadow.normalBias = 0.25;
  scene.add(this.hemi, this.sun, land(), sea(time));

  const built = new THREE.MeshLambertMaterial({ vertexColors: true });
  built.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aOwn;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n#ifdef USE_INSTANCING_COLOR\nvColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, aOwn);\n#endif');
  };
  const solid = (mesh) => { mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh); return mesh; };
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S = new THREE.Vector3(), E = new THREE.Euler(), tint = new THREE.Color();
  solid(new THREE.Mesh(village().solid(), built));

  // The same model many times over, as an instanced mesh.
  const many = (m, places) => {
    const mesh = solid(new THREE.InstancedMesh(m.solid(), built, places.length));
    mesh.frustumCulled = false;
    const lay = which => {                                     // the places, by index, where it stands now
      which.forEach((p, k) => { const { x, z, yaw, size = 1 } = places[p]; mesh.setMatrixAt(k, M.compose(V.set(x, groundAt(x, z), z), Q.setFromEuler(E.set(0, yaw, 0)), S.setScalar(size))); });
      mesh.count = which.length; lay.which = which;
      mesh.visible = which.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
    };
    lay.which = [];
    return lay;
  };
  // every house there will ever be, all in one; town.js says how much of each is to be seen
  const street = new Model(), tall = []; street.home = [];
  PLOTS.forEach((p, k) => {
    const from = street.pos.length, ground = groundAt(p.x, p.z); street.plot = k; dwelling(street, p, k);
    let top = 0, eaves = 9; for (let i = from; i < street.pos.length; i += 3) { top = Math.max(top, street.pos[i + 1] - ground); if (street.home[i + 1]) eaves = Math.min(eaves, street.pos[i + 1] - ground); }
    tall.push([ground, top + 0.05, eaves]);
  });
  const town = buildTown(tall), walls = built.clone(), dark = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  walls.onBeforeCompile = sh => { built.onBeforeCompile(sh); raise(sh, town.map); }; walls.customProgramCacheKey = () => 'town';
  dark.onBeforeCompile = sh => raise(sh, town.map, true);
  const homes = solid(new THREE.Mesh(street.solid(), walls)), steps = STEPS.map(f => { const m = new Model(); f(m); return many(m, FRAMES); });

  // ---- what is for sale, laid out on the counters ----
  const wares = Object.fromEntries(Object.entries(WARES).map(([kind, f]) => {
    const m = new Model(); f(m);
    const mesh = solid(new THREE.InstancedMesh(m.solid(), built, COUNTERS.length * FULL)); mesh.setColorAt(0, tint.setHex(0xffffff)); mesh.instanceColor.array.fill(1);
    mesh.frustumCulled = false; mesh.visible = false; mesh.count = 0;
    return [kind, mesh];
  }));
  const SHOWN = { food: ['fish', PAINT.fish], 'smoked fish': ['fish', PAINT.smoked], wood: ['log', 0xffffff], nets: ['net', 0xffffff] };

  // ---- what the village has in store, along the shore ----
  const stores = buildStores((good, n) => {
    const m = new Model(); STORED[good](m);
    const mesh = solid(new THREE.InstancedMesh(m.solid(), built, n)); mesh.frustumCulled = false;
    return mesh;
  });

  // ---- the woods ----
  solid(new THREE.Mesh(grove(TREES.slice(WORKED), SHRUBS).solid(), built));
  // those being cut have to shiver, so they are instanced, by kind: `slot` is where each is drawn
  const woods = {}, slot = [];
  TREES.slice(0, WORKED).forEach((t, i) => { (woods[t.kind] ??= { own: [] }).own.push(i); });
  for (const [kind, w] of Object.entries(woods)) { const m = new Model(); KIND[kind](m, j => rand(j, 92)); w.mesh = solid(new THREE.InstancedMesh(m.solid(), built, w.own.length)); w.mesh.frustumCulled = false; w.own.forEach((i, k) => { slot[i] = [w.mesh, k]; }); }
  const plant = (i, lean = 0) => slot[i][0].setMatrixAt(slot[i][1], pose(TREES[i], i, M, Q, E, V, S, lean));
  slot.forEach(([mesh, k], i) => { plant(i); mesh.setColorAt(k, shade(TREES[i], i, tint)); });

  // ---- what the rest of the scene may ask of it ----
  const swaying = new Map(), slots = new Map();
  homes.customDepthMaterial = dark; homes.frustumCulled = false;
  let was = '', laid = '', due = false, baked = -1, clock = 0;
  this.scenery = {
    /** One blow to a worked tree (index into TREES): it shivers and settles. `amount` 1 is an axe. */
    shakeTree: (index, amount = 1) => { if (slot[index]) swaying.set(index, { t: 0, amount }); },
    /** The frame a villager's own unfinished house is, an index into FRAMES, or undefined. */
    frameOf: id => slots.get(id),
    /** The finished houses: how many have an owner and how many are the bank's, `over` how many seconds the change may be spread. */
    setTown: (lived, bank = 0, over = 0) => { if (town.set(lived, bank, over) && !over) due = true; },
    /** What is in store, by good, among `n` villagers. */
    setStores: (have, n = 0, over = 0) => { if (stores.set(have, n, over)) due = true; },
    /** What is drawn just now. */
    drawn: () => ({ ...town.drawn(), stores: stores.drawn(), going: [...steps[0].which] }),
    town, stores,
    /** The houses going up: [{ id, done, frame }], `done` from 0 to 1, `frame` where its builder stands,
     *  if anywhere: it is put up there unless that frame is taken. `brief`: they are done too soon for
     *  anybody to see whose is whose, so they are shown in order, the furthest on first. */
    setHouses: (going = [], brief = false) => {
      if (brief) {
        slots.clear();
        const key = going.map(g => Math.floor(Math.min(0.99, g.done) * 3)).sort((a, b) => b - a).slice(0, FRAMES.length).join('');
        if (key === was) return;
        was = key;
        steps.forEach((step, k) => step([...key].flatMap((c, i) => +c >= k ? [i] : [])));
        due = true;
        return;
      }
      for (const id of [...slots.keys()]) if (!going.some(g => g.id === id)) slots.delete(id);
      for (const { id, frame } of going) if (!slots.has(id)) { const had = [...slots.values()], free = frame != null && !had.includes(frame) ? frame : FRAMES.findIndex((_, k) => !had.includes(k)); if (free >= 0) slots.set(id, free); }
      const up = going.filter(g => slots.has(g.id)), key = `|${up.map(g => `${slots.get(g.id)}:${g.done.toFixed(2)}`)}`;
      if (key === was) return;
      was = key;
      steps.forEach((step, k) => step(up.filter(g => g.done >= k / 3).map(g => slots.get(g.id))));
      due = true;
    },
    /**
     * What is for sale now, from the market's ladder: [{ good, offered }]. The more of a thing there is the
     * more of it is laid out, in five steps, dealt over the counters in turn, and never more than there is.
     */
    setWares: ladder => {
      const show = Object.keys(SHOWN).map(good => { const q = Math.floor(ladder?.find(l => l.good === good)?.offered ?? 0); return [good, q > 0 ? Math.min(q, [5, 12, 20, 32, 45][Math.min(4, Math.floor(Math.log(q) / 1.2))]) : 0]; }), key = show.join();
      if (key === laid) return;
      laid = key;
      for (const m of Object.values(wares)) m.count = 0;
      for (const [good, n] of show) {
        const [kind, tone] = SHOWN[good], mesh = wares[kind], places = COUNTERS.flatMap((c, i) => { const side = LAID[i % 2].indexOf(good); return side < 0 ? [] : [{ c, across: side ? 1.12 : -1.12 }]; });
        for (let i = 0; i < n; i++) {
          const { c, across } = places[i % places.length], [along, up, turn] = PILE[kind](Math.floor(i / places.length)), [x, z] = put(c, across + along, 0), k = mesh.count++;
          mesh.setMatrixAt(k, M.compose(V.set(x, groundAt(c.x, c.z) + c.h + up, z), Q.setFromEuler(E.set(0, c.yaw + turn, 0)), S.setScalar(1)));
          mesh.setColorAt(k, tint.setHex(tone));
        }
      }
      for (const m of Object.values(wares)) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true; }
      due = true;
    },
    // `pace`: how many times faster than life the village goes by. The water only quickens a little with it.
    tick: (dt, pace = 1) => {
      if (!still.matches) time.value += dt * (1 + Math.min(1, (pace - 1) / 5));
      clock += dt;
      // a house takes a second or so to go up, and less when the village is in a hurry
      if (town.tick(dt, 1.4 / Math.min(4, pace))) due = true;
      if (stores.tick(dt, 0.8)) due = true;
      if (due && clock - baked > 0.18) { due = false; baked = clock; this.bakeShadows(); }
      if (!swaying.size) return;
      for (const [i, s] of swaying) {
        s.t += dt * Math.min(3, pace);
        const over = s.t > 0.9;
        plant(i, over ? 0 : Math.sin(s.t * 26) * Math.exp(-s.t * 5) * 0.09 * s.amount);
        if (over) swaying.delete(i);
        slot[i][0].instanceMatrix.needsUpdate = true;
      }
    },
  };
  this.scenery.setHouses();
}
