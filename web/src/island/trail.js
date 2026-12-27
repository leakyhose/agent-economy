// The line one villager walks: layout's route() from where they are to where they are going, taken
// round whatever is built in the way and rounded off. Worked out once a trip, then only read.
import { route, heightAt } from './land.js';
import { groundAt, SOLIDS, BUILDINGS, PLOTS, HOUSE, FLOOR, TREES, STACKS } from './layout.js';

// Everything solid, by the square it stands in, so that only what is near is ever asked about. A plot
// counts once there is a house on it.
const CELL = 8, GRID = new Map();
let homes = 0, high = null;
const cell = (x, z) => Math.round(x / CELL) * 1000 + Math.round(z / CELL);
const solid = (p, len = p.len, dep = p.dep, plot = -1) => {
  const o = { p, c: Math.cos(p.yaw), s: Math.sin(p.yaw), w: len / 2, d: dep / 2, plot }, r = Math.hypot(o.w, o.d) + 2;
  for (let i = Math.round((p.x - r) / CELL); i <= Math.round((p.x + r) / CELL); i++) for (let j = Math.round((p.z - r) / CELL); j <= Math.round((p.z + r) / CELL); j++) {
    const k = i * 1000 + j; if (!GRID.has(k)) GRID.set(k, []); GRID.get(k).push(o);
  }
};
for (const p of SOLIDS) solid(p);
for (const l of Object.values(STACKS)) for (const p of l) solid(p);
for (const t of TREES) solid({ x: t.x, z: t.z, yaw: 0 }, 0.3, 0.3);
PLOTS.forEach((p, i) => solid(p, HOUSE.len * p.size, HOUSE.dep * p.size, i));
/** How many of the plots have a house on them, and how many homes high each is. */
export const setHomes = (n, up = null) => { high = up; if (n !== homes) { homes = n; OPEN.fill(0); } };
const NEAR = 0.8;                                               // a body's room
export const dry = (x, z) => groundAt(x, z) > 0.55;
/** Is (x, z) clear of everything built? */
export const free = (x, z, room = NEAR) => (GRID.get(cell(x, z)) ?? []).every(o => { if (o.plot >= homes) return true; const dx = x - o.p.x, dz = z - o.p.z; return Math.abs(dx * o.c - dz * o.s) > o.w + room || Math.abs(dx * o.s + dz * o.c) > o.d + room; });

/** Moves somebody, { x, z }, out of whatever solid they have been pushed into: the shortest way, to `room` from it. */
export function keepOut(b, room) {
  const near = GRID.get(cell(b.x, b.z));
  if (near) for (let i = 0; i < near.length; i++) {
    const o = near[i]; if (o.plot >= homes) continue;
    const dx = b.x - o.p.x, dz = b.z - o.p.z, u = dx * o.c - dz * o.s, v = dx * o.s + dz * o.c, a = o.w + room - Math.abs(u), f = o.d + room - Math.abs(v);
    if (a <= 0 || f <= 0) continue;
    if (a < f) { const k = u < 0 ? -a : a; b.x += k * o.c; b.z -= k * o.s; } else { const k = v < 0 ? -f : f; b.x += k * o.s; b.z += k * o.c; }
  }
}

// does the straight line from a to b pass through this thing?
function crosses(o, ax, az, bx, bz) {
  const mx = (ax + bx) / 2 - o.p.x, mz = (az + bz) / 2 - o.p.z, reach = Math.hypot(bx - ax, bz - az) / 2 + o.w + o.d + 2 * NEAR;
  if (mx * mx + mz * mz > reach * reach) return false;
  const loc = (x, z) => [(x - o.p.x) * o.c - (z - o.p.z) * o.s, (x - o.p.x) * o.s + (z - o.p.z) * o.c];
  const [x0, y0] = loc(ax, az), [x1, y1] = loc(bx, bz);
  let t0 = 0, t1 = 1;
  for (const [p, d, h] of [[x0, x1 - x0, o.w + NEAR], [y0, y1 - y0, o.d + NEAR]]) {
    if (Math.abs(d) < 1e-6) { if (Math.abs(p) >= h) return false; continue; }
    const u = (-h - p) / d, v = (h - p) / d;
    t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
  }
  return t1 - t0 > 1e-3;
}
// the first thing in the way from a to b
function between(a, b) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (CELL / 2)) || 1;
  for (let i = 0; i <= n; i++) for (const o of GRID.get(cell(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)) ?? []) if (o.plot < homes && crosses(o, ...a, ...b)) return o;
  return null;
}
/** Can they walk straight from a to b? */
function clear(a, b) {
  if (between(a, b)) return false;
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 1; i < n; i++) if (!dry(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)) return false;
  return true;
}

// A finer net for finding the way round things: which of its knots somebody could stand on, each
// asked the first time anybody comes near it.
const STEP = 0.75, WIDTH = 240, OPEN = new Int8Array(WIDTH * WIDTH);
const knot = v => Math.round(v / STEP) + WIDTH / 2, spot = i => (i - WIDTH / 2) * STEP;
const standable = k => OPEN[k] || (OPEN[k] = dry(spot(k % WIDTH), spot(k / WIDTH | 0)) && free(spot(k % WIDTH), spot(k / WIDTH | 0), NEAR + 0.2) ? 1 : -1);
const cost = new Float32Array(WIDTH * WIDTH), back = new Int32Array(WIDTH * WIDTH);
/** From a to b the shortest way round whatever stands between them, corner by corner, added to `out`. */
function round(a, b, out, reach = 12) {
  if (clear(a, b)) { out.push(b); return; }
  const lo = v => Math.max(0, knot(v - reach)), hi = v => Math.min(WIDTH - 1, knot(v + reach)), x0 = lo(Math.min(a[0], b[0])), x1 = hi(Math.max(a[0], b[0])), z0 = lo(Math.min(a[1], b[1])), z1 = hi(Math.max(a[1], b[1]));
  for (let j = z0; j <= z1; j++) cost.fill(Infinity, j * WIDTH + x0, j * WIDTH + x1 + 1);
  const at = k => [spot(k % WIDTH), spot(k / WIDTH | 0)], gap = (k, p) => Math.hypot(spot(k % WIDTH) - p[0], spot(k / WIDTH | 0) - p[1]);
  // the knots still to look at, the likeliest at the front: a heap of [how far it would be, knot]
  const open = [];
  const add = (d, k) => { let i = open.length; open.push([d, k]); while (i) { const u = (i - 1) >> 1; if (open[u][0] <= open[i][0]) break; [open[u], open[i]] = [open[i], open[u]]; i = u; } };
  const next = () => {
    const top = open[0], last = open.pop();
    if (open.length) { open[0] = last; for (let i = 0; ;) { let c = 2 * i + 1; if (c >= open.length) break; if (c + 1 < open.length && open[c + 1][0] < open[c][0]) c++; if (open[i][0] <= open[c][0]) break; [open[c], open[i]] = [open[i], open[c]]; i = c; } }
    return top;
  };
  for (let i = knot(a[0]) - 2; i <= knot(a[0]) + 2; i++) for (let j = knot(a[1]) - 2; j <= knot(a[1]) + 2; j++) { const k = j * WIDTH + i; if (standable(k) > 0 && clear(a, at(k))) { cost[k] = gap(k, a); back[k] = -1; add(cost[k] + gap(k, b), k); } }
  let end = -1;
  while (open.length) {
    const [d0, k] = next();
    if (d0 > cost[k] + gap(k, b) + 1e-3) continue;               // a shorter way there has been found since
    if (gap(k, b) < 1.7 && clear(at(k), b)) { end = k; break; }
    const i = k % WIDTH, j = k / WIDTH | 0;
    for (let u = -1; u < 2; u++) for (let v = -1; v < 2; v++) {
      if (!u && !v || i + u < x0 || i + u > x1 || j + v < z0 || j + v > z1) continue;
      const n = k + v * WIDTH + u, d = cost[k] + (u && v ? STEP * 1.4142 : STEP);
      if (d >= cost[n] - 1e-4 || standable(n) < 0) continue;
      cost[n] = d; back[n] = k; add(d + gap(n, b), n);
    }
  }
  if (end < 0) { if (reach < 40) round(a, b, out, reach * 2); else out.push(b); return; }
  const way = [b]; for (let k = end; k >= 0; k = back[k]) way.push(at(k));
  way.push(a); way.reverse();
  for (let i = 0; i < way.length - 1;) { let j = way.length - 1; while (j > i + 1 && !clear(way[i], way[j])) j--; out.push(way[j]); i = j; }     // straight where it can be
}

/** `dir`: the way they are already moving, or null: a trip begun in mid-stride bends away instead of snapping. */
export function trail(x, z, tx, tz, lane, dir, straight) {
  let p = [[x, z]];
  if (dir) { const a = [x + dir[0], z + dir[1]]; if (dry(...a) && free(...a)) p.push(a); }
  if (straight) p.push([tx, tz]);
  else {
    const way = route(p.at(-1)[0], p.at(-1)[1], tx, tz, lane);
    way.forEach((q, i) => { if (i === way.length - 1 || free(...q) && dry(...q)) round(p.at(-1), q, p); });
    // going round one thing and then another can double back: cut out any loop
    for (let i = 0; i < p.length - 2; i++) for (let j = Math.min(p.length - 1, i + 12); j > i + 1; j--)
      if (Math.hypot(p[j][0] - p[i][0], p[j][1] - p[i][1]) < 1 && j < p.length - 1 && clear(p[i], p[j + 1])) { p.splice(i + 1, j - i); break; }
  }
  p = p.filter((q, i) => !i || i === p.length - 1 || Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) > 0.25);
  for (let i = 1; i < p.length - 1;) {                           // a step or two forth and back again is not worth making
    const [a, b, c] = [p[i - 1], p[i], p[i + 1]], u = Math.hypot(b[0] - a[0], b[1] - a[1]), v = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (Math.min(u, v) < 3 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < -0.2 * u * v
      && clear(a, c)) { p.splice(i, 1); i = Math.max(1, i - 1); } else i++;
  }
  p = p.flatMap((q, i) => {                                      // long steps in short ones, so that rounding a corner does not cut across it
    const a = p[i - 1] ?? q, m = Math.max(1, Math.ceil(Math.hypot(q[0] - a[0], q[1] - a[1]) / 1.6));
    return Array.from({ length: m }, (_, j) => [a[0] + (q[0] - a[0]) * (j + 1) / m, a[1] + (q[1] - a[1]) * (j + 1) / m]);
  });
  for (let k = 0; k < 2; k++) {                                  // corners rounded off, the ends kept
    const q = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1];
      if (i) q.push([ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25]);
      if (i < p.length - 2) q.push([ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75]);
    }
    q.push(p.at(-1)); p = q;
  }
  const n = p.length, t = { n, i: 0, len: 0, x: new Float32Array(n), z: new Float32Array(n), at: new Float32Array(n), rx: new Float32Array(n), rz: new Float32Array(n), left: new Float32Array(n), right: new Float32Array(n) };
  for (let i = 0; i < n; i++) {
    t.x[i] = p[i][0]; t.z[i] = p[i][1];
    t.at[i] = i ? t.at[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) : 0;
    const a = p[Math.max(0, i - 1)], b = p[Math.min(n - 1, i + 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    t.rx[i] = -dz / l; t.rz[i] = dx / l;                         // to the walker's right
  }
  t.len = t.at[n - 1];
  // how far there is to step aside on either hand, before the water or a wall; nothing at the two ends
  for (let i = 0; i < n; i++) for (const [side, s] of [[t.right, 1], [t.left, -1]]) {
    const j = Math.min(n - 1, i + 1), h = Math.max(0, i - 1), bend = Math.hypot(t.rx[j] - t.rx[h], t.rz[j] - t.rz[h]) / (t.at[j] - t.at[h] || 1);
    let r = 0;
    for (let d = 0.7; d < 3; d += 0.7) { const qx = t.x[i] + t.rx[i] * d * s, qz = t.z[i] + t.rz[i] * d * s; if (!dry(qx, qz) || !free(qx, qz, 0.5)) break; r = d; }
    side[i] = Math.min(r, 0.4 / (bend + 0.01), t.at[i] * 0.7, (t.len - t.at[i]) * 0.7);
  }
  for (const side of [t.left, t.right]) {                        // and it narrows gently, so nobody is thrown back in line
    for (let i = 1; i < n; i++) side[i] = Math.min(side[i], side[i - 1] + (t.at[i] - t.at[i - 1]) * 0.7);
    for (let i = n - 2; i >= 0; i--) side[i] = Math.min(side[i], side[i + 1] + (t.at[i + 1] - t.at[i]) * 0.7);
  }
  return t;
}
/**
 * Does anything stand between somebody at (x, y, z) and a camera `phi` down from overhead, off in the
 * direction `theta`? A hill can from afar, a house or a tree only from close by.
 */
export function hiddenFrom(x, y, z, theta, phi) {
  const cx = Math.cos(theta), cz = Math.sin(theta), rise = 1 / Math.tan(phi);
  for (let t = 2; t < 90; t += 2) if (heightAt(x + cx * t, z + cz * t) > y + 1 + rise * t) return true;
  const near = (p, r) => { const dx = p.x - x, dz = p.z - z, along = dx * cx + dz * cz; return along > -r && along < 8 + r && Math.abs(dz * cx - dx * cz) < r; };
  const box = (p, w, d, top) => {
    if (!near(p, w + d)) return false;
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw), floor = groundAt(p.x, p.z);
    for (let t = 0.6; t < 9; t += 0.4) {
      const dx = x + cx * t - p.x, dz = z + cz * t - p.z;
      if (Math.abs(dx * c - dz * s) < w && Math.abs(dx * s + dz * c) < d && y + 0.6 + rise * t < floor + top) return true;
    }
    return false;
  };
  for (const b of BUILDINGS) if (box(b, b.len / 2 + 0.6, b.dep / 2 + 0.6, (b.h + b.ridge) / 2)) return true;
  for (let i = Math.min(homes, PLOTS.length) - 1; i >= 0; i--) if (box(PLOTS[i], HOUSE.len / 2 + 0.6, HOUSE.dep / 2 + 0.6, (HOUSE.h + HOUSE.ridge) / 2 + FLOOR * Math.max(0, (high?.[i] ?? 1) - 1))) return true;
  // a tree is a bare trunk, which hides nobody, and a round crown over it
  const out = Math.sin(phi), up = Math.cos(phi);
  for (const t of TREES) {
    const dx = t.x - x, dz = t.z - z;
    if (dx * dx + dz * dz > 400) continue;
    const dy = groundAt(t.x, t.z) + 3 * t.s - y - 1.2, along = (dx * cx + dz * cz) * out + dy * up;
    if (along > 0 && dx * dx + dy * dy + dz * dz - along * along < (1.45 * t.s + 0.3) ** 2) return true;
  }
  return false;
}
/** How long that walk is, without working out the whole of it. */
export function distance(x, z, tx, tz) {
  let d = 0;
  for (const [a, b] of route(x, z, tx, tz, 0)) { d += Math.hypot(a - x, b - z); x = a; z = b; }
  return d;
}
