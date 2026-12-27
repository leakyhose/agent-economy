// What a villager's body and hands do while they stand at a job, and the few things they hold.
// The movement is all in the body: it leans, turns and reaches, and a thin tool follows. Every
// gesture is aimed at the station's own `at`, the point layout.js says there is work at.
// crowd.js says who is doing what; nothing in here decides anything.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PAINT } from './scenery.js';

export const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v;
export const span = (t, a, b) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };   // 0 before a, 1 after b
const mix = (a, b, k) => a + (b - a) * k;

// ---- the things: one instanced mesh each, sized for the village, in the colours they have -----------------
const TINT = { rod: 0xc79a55, line: 0xf4f8fa, handle: PAINT.timber, steel: PAINT.metal, float: 0xd8402f, board: PAINT.plank, log: PAINT.log,
               food: PAINT.fish, smoked: PAINT.smoked, nets: PAINT.net, smoke: 0xf2f0ea };
const rgb = Object.fromEntries(Object.entries(TINT).map(([k, v]) => { const c = new THREE.Color(v); return [k, [c.r, c.g, c.b]]; }));

function shapes() {
  const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const fish = mergeGeometries([
    new THREE.SphereGeometry(0.5, 10, 7).scale(0.34, 1, 0.5),
    new THREE.ConeGeometry(0.26, 0.4, 4).scale(0.3, 1, 1.25).translate(0, -0.6, 0)]);
  // a net, a yard square: a grid of cords that sags a little in the middle, corks along one edge
  const cords = [], sag = (x, z) => -0.16 * (1 - x * x * 4) * (1 - z * z * 4);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 5; j++) {
    const u = i / 5 - 0.5, a = j / 5 - 0.5, b = a + 0.2, y0 = sag(u, a), y1 = sag(u, b), len = Math.hypot(0.2, y1 - y0), tilt = Math.atan2(y1 - y0, 0.2);
    cords.push(box(0.022, 0.022, len).rotateX(-tilt).translate(u, (y0 + y1) / 2, (a + b) / 2));
    cords.push(box(len, 0.022, 0.022).rotateZ(tilt).translate((a + b) / 2, (y0 + y1) / 2, u));
  }
  for (let i = 0; i < 4; i++) cords.push(new THREE.SphereGeometry(0.05, 6, 4).toNonIndexed().translate(i / 3 - 0.5, 0, -0.5));
  // an axe head: a wedge, deep at the edge (+x) and narrow where the handle goes through
  const axe = box(1, 1, 1), v = axe.attributes.position;
  for (let i = 0; i < v.count; i++) { const edge = v.getX(i) > 0; v.setY(i, v.getY(i) * (edge ? 1.25 : 0.6)); v.setZ(i, v.getZ(i) * (edge ? 0.12 : 1)); }
  axe.computeVertexNormals();
  // a log is paler where it is cut, a fish darker along the back and at the tail
  const shaded = (geo, f) => { const p = geo.attributes.position, n = geo.attributes.normal, c = new Float32Array(p.count * 3); for (let i = 0; i < p.count; i++) c.fill(f(p, n, i), i * 3, i * 3 + 3); geo.setAttribute('color', new THREE.BufferAttribute(c, 3)); return geo; };
  shaded(fish, (p, n, i) => p.getY(i) < -0.45 ? 0.6 : 0.8 + 0.35 * Math.abs(n.getX(i)));
  const log = shaded(new THREE.CylinderGeometry(0.5, 0.5, 1, 9), (p, n, i) => Math.abs(n.getY(i)) > 0.5 ? 2.6 : 1);
  return {
    axe: { geo: axe, per: 1 },
    stick: { geo: new THREE.CylinderGeometry(0.55, 1, 1, 6).translate(0, 0.5, 0), per: 3 },     // from 0 to 1 up y, thinner at the far end
    box: { geo: box(1, 1, 1), per: 7 },
    log: { geo: log, per: 1 },
    fish: { geo: fish, per: 2 },
    net: { geo: mergeGeometries(cords.map(g => g.index ? g.toNonIndexed() : g)), per: 1 },
    hand: { geo: new THREE.SphereGeometry(1, 9, 7), per: 4 },
    smoke: { geo: new THREE.IcosahedronGeometry(1, 1), per: 7 },
    shade: { geo: new THREE.CircleGeometry(1, 20).rotateX(-Math.PI / 2), per: 1 },              // the dark patch under everyone's feet
  };
}

export class Things {
  rgb = rgb;
  constructor(scene, n) {
    this.scene = scene; this.at = {}; this.all = [];
    for (const [name, { geo, per }] of Object.entries(shapes())) {
      const mat = name === 'shade' ? new THREE.MeshBasicMaterial({ color: 0x14210f, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
        : name === 'smoke' ? new THREE.MeshStandardMaterial({ flatShading: true, transparent: true, opacity: 0.7, roughness: 1, emissive: 0x6a6862 })
        : new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: !!geo.attributes.color, roughness: name === 'hand' ? 0.5 : 0.8, metalness: 0 });
      const m = new THREE.InstancedMesh(geo, mat, n * per);
      if (name !== 'shade') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * per * 3), 3);
      m.frustumCulled = false; m.count = 0; m.max = n * per;
      scene.add(m); this.all.push(m); this.at[name] = m;
    }
  }
  begin() { for (const m of this.all) m.count = 0; }
  end() { for (const m of this.all) { m.visible = m.count > 0; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; } }
  dispose() { for (const m of this.all) { this.scene.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose(); } }

  // One more of `name` at (px,py,pz): its y axis along Y, its x axis as near X as that allows, scaled sx, sy, sz.
  put(name, col, px, py, pz, Yx, Yy, Yz, Xx, Xy, Xz, sx, sy, sz) {
    const m = this.at[name], i = m.count;
    if (i >= m.max) return;
    let l = Math.hypot(Yx, Yy, Yz) || 1; Yx /= l; Yy /= l; Yz /= l;
    let d = Xx * Yx + Xy * Yy + Xz * Yz; Xx -= d * Yx; Xy -= d * Yy; Xz -= d * Yz;
    l = Math.hypot(Xx, Xy, Xz);
    if (l < 1e-4) { Xx = Yy; Xy = -Yx; Xz = 0; l = Math.hypot(Xx, Xy); if (l < 1e-4) { Xx = 1; Xy = 0; l = 1; } }
    Xx /= l; Xy /= l; Xz /= l;
    const e = m.instanceMatrix.array, o = i * 16;
    e[o] = Xx * sx; e[o + 1] = Xy * sx; e[o + 2] = Xz * sx; e[o + 3] = 0;
    e[o + 4] = Yx * sy; e[o + 5] = Yy * sy; e[o + 6] = Yz * sy; e[o + 7] = 0;
    e[o + 8] = (Xy * Yz - Xz * Yy) * sz; e[o + 9] = (Xz * Yx - Xx * Yz) * sz; e[o + 10] = (Xx * Yy - Xy * Yx) * sz; e[o + 11] = 0;
    e[o + 12] = px; e[o + 13] = py; e[o + 14] = pz; e[o + 15] = 1;
    if (col) { const c = m.instanceColor.array; c[i * 3] = col[0]; c[i * 3 + 1] = col[1]; c[i * 3 + 2] = col[2]; }
    m.count++;
  }
  // a thin round stick from a to b
  stick(col, ax, ay, az, bx, by, bz, thick) {
    this.put('stick', col, ax, ay, az, bx - ax, by - ay, bz - az, 1, 0, 0, thick, Math.hypot(bx - ax, by - ay, bz - az), thick);
  }
}

// ---- the gestures --------------------------------------------------------------------------------------
// Each is a cycle over b.clock, the seconds spent at it, and has a point where it can stop and stay
// still: that is where a villager waits while they make up their mind. `lean` is written for the body:
// pitch (forward), roll, and twist (about the feet).
export const lean = { pitch: 0, roll: 0, twist: 0 };
const REST = 0.05;                                                 // a standing body is never quite plumb

const castWait = b => 4 + b.own * 3.5;
const chopTime = b => 2.5 + b.own * 0.8;
const benchTime = b => 2.6 + b.own;
export const SWAP = 2;                                             // seconds to hand something over a counter

/** The moment in the cycle to begin at on arrival, and to run on to when there is nothing to do. */
export function startClock(b, tool) { b.clock = tool === 'cast' ? castWait(b) + 1.5 : 0; b.hit = -1; }

/** Move the clock on. Working, it runs; not working, it runs only to the next place it can rest. */
export function tick(b, tool, dt, busy) {
  if (tool === 'cast') {
    const w = castWait(b), all = w + 3;
    if (busy || b.landing || b.clock > w) b.clock += dt;
    if (b.landing && b.clock < w) b.clock = w;                     // the round's catch comes in now
    if (b.landing && b.clock > w + 1.5) { b.landing = false; b.caught = true; }
    if (b.clock >= all) b.clock -= all;
  } else {
    const T = tool === 'chop' ? chopTime(b) : benchTime(b), was = b.clock % T;
    if (busy) b.clock += dt;
    else if (was > 0) b.clock = was + dt >= T ? b.clock - was + T : b.clock + dt;
  }
}

/** How the body stands at this point of the gesture. */
export function posture(b, tool) {
  lean.pitch = REST; lean.roll = 0; lean.twist = 0;
  if (tool === 'cast') {
    const u = b.clock - castWait(b);
    lean.pitch = 0.07 - 0.2 * span(u, 0, 0.8) - 0.06 * span(u, 1.5, 2) + 0.36 * span(u, 2.05, 2.35) - 0.1 * span(u, 2.4, 3);
    lean.twist = -0.12 * span(u, 1.4, 2) + 0.12 * span(u, 2.05, 2.35);
  } else if (tool === 'chop') {
    const k = swing(b);
    lean.pitch = 0.17 - 0.23 * k; lean.twist = 0.12 - 0.62 * k; lean.roll = 0.07 * k;
  } else {                                                       // at a bench, or fitting something to a frame
    const t = b.clock % benchTime(b) / benchTime(b), pull = Math.sin(t * Math.PI * 4) * Math.sin(t * Math.PI);
    lean.pitch = 0.24 + 0.035 * pull; lean.twist = 0.09 * Math.sin(t * Math.PI * 2); lean.roll = 0.03 * pull;
  }
}
// 0 with the axe in the tree, 1 with it right back over the shoulder
function swing(b) {
  const T = chopTime(b), t = b.clock % T;
  if (Math.floor(b.clock / T) % 6 === 5) return 0;                 // a breather every few strokes
  const s = clamp((t - T + 0.62) / 0.2);
  return span(t, 0.35, T - 0.85) * (1 - s * s);
}
/** True once a stroke, on the frame the axe meets the tree. */
export function struck(b) {
  const T = chopTime(b), n = Math.floor((b.clock + 0.42) / T);
  if (n === b.hit) return false;
  const first = b.hit < 0; b.hit = n;
  return !first && n % 6 !== 0 && n > 0;
}

// a point of the body, given in the body's own units, out in the world
let E = null;
const px = (x, y, z) => E[0] * x + E[4] * y + E[8] * z + E[12];
const py = (x, y, z) => E[1] * x + E[5] * y + E[9] * z + E[13];
const pz = (x, y, z) => E[2] * x + E[6] * y + E[10] * z + E[14];

/**
 * Draw what villager b has in their hands. `m` is the body's finished matrix, `k` its size on screen
 * against life size, `col` the body's colour. `use` is the tool of the job they are at, or null.
 */
export function hands(T, b, m, k, col, use, at, now, still) {
  E = m;
  const fx = Math.sin(b.yaw + lean.twist), fz = Math.cos(b.yaw + lean.twist), g = b.grip;       // g: 0 to 1 as they take the tool up
  const hand = (x, y, z) => T.put('hand', col, x, y, z, 0, 1, 0, 1, 0, 0, 0.17 * k, 0.17 * k, 0.17 * k);
  if (use === 'cast') {
    const u = b.clock - castWait(b), t = still ? -1 : u;
    // where the water is narrow the rod is shorter and held higher, so that rod and line stay on their own side
    const far = Math.hypot(at[0] - b.x, at[2] - b.z), rest = 0.5 + 0.35 * clamp((4.6 - far) / 2);
    const up = rest + (1.3 - rest) * span(t, 0, 0.8) + 0.95 * span(t, 1.5, 2) - (2.4 - rest) * span(t, 2.05, 2.35) + 0.15 * span(t, 2.4, 3);
    const hx = px(-0.16, 0.56, 0.5), hy = py(-0.16, 0.56, 0.5), hz = pz(-0.16, 0.56, 0.5), cu = Math.cos(up), su = Math.sin(up), L = Math.min(3.9 * k, Math.max(1.7 * k, (far - k) / Math.cos(rest))) * g;
    const bx = hx - fx * cu * 0.5 * k, by = hy - su * 0.5 * k, bz = hz - fz * cu * 0.5 * k;
    const tx = hx + fx * cu * L, ty = hy + su * L, tz = hz + fz * cu * L;
    T.stick(rgb.rod, bx, by, bz, tx, ty, tz, 0.055 * k);
    hand(hx, hy, hz); hand(mix(hx, bx, 0.8), mix(hy, by, 0.8), mix(hz, bz, 0.8));
    // the float: on the water, up under the rod's tip, back past it, and out again
    const bob = still ? 0 : Math.sin(now * 0.0021 + b.phase) * 0.04, out = span(t, 0.05, 0.85) * (1 - span(t, 2.15, 2.75));
    const back = span(t, 1.5, 2) * (1 - span(t, 2.05, 2.3)), arc = Math.sin(Math.PI * span(t, 2.15, 2.75)) * 1.6;
    const ex = mix(at[0], tx - fx * back * 1.3, out), ey = mix(at[1] + bob, ty - (1.7 - back) * k, out) + arc, ez = mix(at[2], tz - fz * back * 1.3, out);
    if (g > 0.95) {
      T.stick(rgb.line, tx, ty, tz, ex, ey, ez, 0.02 * k);
      T.put('hand', rgb.float, ex, ey, ez, 0, 1, 0, 1, 0, 0, 0.09 * k, 0.13 * k, 0.09 * k);
      // what is on it is swung in and laid down beside them
      if (b.landing && t > 0) {
        const d = span(t, 0.95, 1.5), X = b.x - fz * 1.25 + fx * 0.5, Z = b.z + fx * 1.25 + fz * 0.5;
        T.put('fish', rgb.food, mix(ex, X, d), mix(ey - 0.45 * k, b.y + 0.14, d) + Math.sin(Math.PI * d) * 0.5, mix(ez, Z, d), fx * d, 1 - d, fz * d, fz, 0, -fx, 0.95 * k, 0.95 * k, 0.95 * k);
      }
    }
  } else if (use === 'chop') {
    const s = still ? 0 : swing(b), hx = px(-0.12, 0.6, 0.52), hy = py(-0.12, 0.6, 0.52), hz = pz(-0.12, 0.6, 0.52), L = 1.75 * k * g;
    // in the tree, low on the trunk under the branches, the handle lies past the trunk's right side with the blade turned in to it
    const rx = -fz, rz = fx;
    let ax = at[0] + rx * 0.34 - hx, ay = at[1] - 0.45 - hy, az = at[2] + rz * 0.34 - hz, l = Math.hypot(ax, ay, az) || 1; ax /= l; ay /= l; az /= l;
    const wx = rx * 0.75 - fx * 0.35, wy = 0.85, wz = rz * 0.75 - fz * 0.35;
    let dx = mix(ax, wx, s), dy = mix(ay, wy, s) + 0.35 * s * (1 - s), dz = mix(az, wz, s); l = Math.hypot(dx, dy, dz) || 1; dx /= l; dy /= l; dz /= l;
    const Bx = ax - wx, By = ay - wy, Bz = az - wz;                 // the blade looks the way it is going to travel
    T.stick(rgb.handle, hx - dx * 0.35 * k, hy - dy * 0.35 * k, hz - dz * 0.35 * k, hx + dx * L, hy + dy * L, hz + dz * L, 0.06 * k);
    const d = Bx * dx + By * dy + Bz * dz; let ex = Bx - d * dx, ey = By - d * dy, ez = Bz - d * dz; l = Math.hypot(ex, ey, ez) || 1; ex /= l; ey /= l; ez /= l;
    T.put('axe', rgb.steel, hx + dx * L * 0.94 + ex * 0.13 * k, hy + dy * L * 0.94 + ey * 0.13 * k, hz + dz * L * 0.94 + ez * 0.13 * k, dx, dy, dz, ex, ey, ez, 0.46 * k * g, 0.32 * k * g, 0.13 * k * g);
    hand(hx, hy, hz); hand(hx + dx * 0.42 * k, hy + dy * 0.42 * k, hz + dz * 0.42 * k);
  } else {
    const net = use === 'bench' && b.task === 'craft_net', t = still ? 0 : b.clock % benchTime(b) / benchTime(b), a = t * Math.PI * 4, w = Math.sin(t * Math.PI);
    if (net) T.put('net', rgb.nets, at[0], at[1] + 0.14, at[2], 0, 1, 0, fz, 0, -fx, 1.5, 0.7, 1.1);
    else if (use === 'bench') T.put('fish', rgb.smoked, at[0], at[1] + 0.16, at[2], -fz, 0, fx, 0, 1, 0, 1, 1, 1);
    else if (use === 'smoke') for (let i = -1; i < 2; i++) T.put('fish', i ? rgb.smoked : rgb.food, at[0] - fz * i * 0.5, at[1] - 0.6, at[2] + fx * i * 0.5, 0, -1, 0, fx, 0, fz, 0.9, 0.9, 0.9);   // by the tail, from the pole
    // one hand holds the work down, the other goes out and back over it
    const rx = -fz, rz = fx, out = 0.3 + 0.2 * Math.sin(a) * w, lift = net ? 0.42 * Math.max(0, Math.sin(a)) * w : 0.05;
    const x1 = at[0] + rx * out - fx * 0.12, y1 = at[1] + 0.24 + lift, z1 = at[2] + rz * out - fz * 0.12;
    hand(x1, y1, z1); hand(at[0] - rx * 0.36 - fx * 0.3, at[1] + 0.22, at[2] - rz * 0.36 - fz * 0.3);
    if (net) T.stick(rgb.line, x1, y1, z1, at[0], at[1] + 0.12, at[2], 0.022);
  }
}

/** Smoke, going up from where fish hang over a fire for as long as somebody is at it. */
export function smoke(T, at, now, phase, still) {
  for (let i = 0; i < 7; i++) {
    const t = still ? (i + 0.5) / 7 : (now * 0.00022 + phase + i / 7) % 1, s = 0.44 * Math.sqrt(Math.sin(Math.PI * t)) * (0.4 + 0.7 * t), w = i * 2.4 + phase;
    T.put('smoke', rgb.smoke, at[0] + Math.sin(w) * (0.35 + 0.5 * t) + t * t * 1.5, at[1] - 0.9 + t * 4.4, at[2] + Math.cos(w) * (0.35 + 0.5 * t) - t * t * 0.8, Math.sin(w), 1, 0, 1, 0, Math.cos(w), s, s * 0.85, s);
  }
}

/** Something carried, or on its way across a counter: from the hands (over 0) to the point `at` (over 1). */
export function carry(T, b, m, k, col, good, over = 0, at = null) {
  E = m;
  const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw), rx = -fz, rz = fx;
  let x = px(0, 0.54, 0.7), y = py(0, 0.54, 0.7), z = pz(0, 0.54, 0.7);
  if (at) { x = mix(x, at[0], over); y = mix(y, at[1] + 0.25, over) + 0.3 * Math.sin(Math.PI * over); z = mix(z, at[2], over); }
  let half = 0.42 * k, low = 0;
  if (good === 'wood') { T.put('log', rgb.log, x, y, z, rx, 0, rz, 0, 1, 0, 0.42 * k, 1.7 * k, 0.42 * k); low = 0.14 * k; }
  else if (good === 'nets') { T.put('net', rgb.nets, x, y - 0.05, z, 0, 1, 0, rx, 0, rz, 1.15 * k, 1.1 * k, 0.75 * k); half = 0.5 * k; }
  else if (good === 'board') { T.put('box', rgb.board, x + fx * 0.1 * k, y, z + fz * 0.1 * k, 0, 1, 0, rx, 0, rz, 2.7 * k, 0.12 * k, 0.42 * k); half = 0.55 * k; }
  else { T.put('fish', good === 'smoked fish' ? rgb.smoked : rgb.food, x, y, z, rx, 0, rz, 0, 1, 0, 1.05 * k, 1.05 * k, 1.05 * k); half = 0.36 * k; }
  if (at && over > 0.97) return;                                    // let go of
  T.put('hand', col, x + rx * half - fx * 0.12 * k, y - low, z + rz * half - fz * 0.12 * k, 0, 1, 0, 1, 0, 0, 0.17 * k, 0.17 * k, 0.17 * k);
  T.put('hand', col, x - rx * half - fx * 0.12 * k, y - low, z - rz * half - fz * 0.12 * k, 0, 1, 0, 1, 0, 0, 0.17 * k, 0.17 * k, 0.17 * k);
}
/** The catch, on the boards or the sand by whoever caught it. */
export function layFish(T, b) {
  const fx = Math.sin(b.yaw), fz = Math.cos(b.yaw);
  T.put('fish', rgb.food, b.x - fz * 1.25 + fx * 0.5, b.y + 0.14, b.z + fx * 1.25 + fz * 0.5, fx, 0, fz, fz, 0, -fx, 0.95, 0.95, 0.95);
}
/** A board where a builder has just set it. */
export function setBoard(T, at, yaw) { T.put('box', rgb.board, at[0], at[1], at[2], 0, 1, 0, -Math.cos(yaw), 0, Math.sin(yaw), 2.7, 0.12, 0.42); }
