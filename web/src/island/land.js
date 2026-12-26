// The ground: how high it is anywhere, where the paths run, and how to walk between two places.
// Pure geometry with no three.js in it, so both what is drawn and who walks on it agree.
//
// The camera looks from +x, so on screen +x is down and -z is right. A mountain stands a little behind
// the middle; the market is before it and everything else is set out round it, joined by a ring road.
export const SEA = 0;
/** A point in the terms of a thing that stands at (x, z) facing `yaw` = Math.atan2(dx, dz). */
export const put = (p, across, forward) => { const c = Math.cos(p.yaw), s = Math.sin(p.yaw); return [p.x + across * c + forward * s, p.z - across * s + forward * c]; };
/** The other way about: how far across and forward of the thing a point is. */
export const from = (p, x, z) => { const c = Math.cos(p.yaw), s = Math.sin(p.yaw), dx = x - p.x, dz = z - p.z; return [dx * c - dz * s, dx * s + dz * c]; };
const outward = a => Math.PI / 2 - a;                          // the yaw of something that looks out to sea, `a` radians round

const hash2 = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return s - Math.floor(s); };
function vnoise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
  const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10), v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);   // no kinks: they show in contours
  const a = hash2(xi, yi), b = hash2(xi + 1, yi), c = hash2(xi, yi + 1), d = hash2(xi + 1, yi + 1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}
export function fbm(x, y, oct) {
  let amp = 0.5, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) { sum += amp * vnoise(x * freq, y * freq); norm += amp; amp *= 0.5; freq *= 2.03; }
  return sum / norm;
}
export function sstep(a, b, x) { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }

// The harbours, by the way they look out, and the headlands: [x, z, how far across, how far out].
const HARBOURS = [['docks-front', 0.13, 3], ['docks-left', 2.08, 2], ['docks-right', -1.76, 2]];
const COAST = [...HARBOURS.map(([, a, n]) => [Math.cos(a) * 61, Math.sin(a) * 66, 10 + n * 2.2, -13]), [-60, 12, 20, 7], [46, 50, 17, 7], [50, -42, 16, 5], [-44, -46, 15, 5]];
/** How far inland a point is, about; negative out at sea. */
export function inland(x, z) {
  const zz = z * 0.9, d = Math.hypot(x, zz), c = x / (d || 1), s = zz / (d || 1);   // a little wider than it is deep
  let R = 65.5 + (fbm(c * 1.6 + 5, s * 1.6 + 9, 3) - 0.5) * 18;
  for (const [px, pz, wide, out] of COAST) { const q = ((x - px) ** 2 + (z - pz) ** 2) / (wide * wide); if (q < 9) R += out * Math.exp(-q); }
  return R - d;
}

// ---- the places ------------------------------------------------------------------------------
// Every place people work at: { id, area, x, z, yaw, len, dep }. `yaw` is the way its front looks, and
// `len` across by `dep` forward is the level ground it stands on. Three parts of the island each have
// a harbour, a wood, a building ground and somewhere to trade; two workshops stand between them and
// a small one by the front harbour.
const APART = 12.5;                                            // from the middle of one pier to the next: two people abreast can fish from each, with somebody walking between them
const place = (id, area, x, z, yaw, len, dep) => ({ id, area, x, z, yaw, len, dep });
const harbour = ([id, a, n]) => {                               // the quay stands on the waterline
  let r = 80; while (inland(Math.cos(a) * r, Math.sin(a) * r) < 1) r -= 0.25;
  return { ...place(id, 'docks', Math.cos(a) * r, Math.sin(a) * r, outward(a), n * APART - 4.5, 6.2), piers: n };
};
export const PLACES = [
  ...HARBOURS.map(harbour),
  place('forest-front', 'forest', 35, 37, outward(0.8), 20, 7), place('forest-right', 'forest', 23, -46, outward(-1.12), 20, 7), place('forest-back', 'forest', -43, 13, outward(2.85) + Math.PI, 20, 7),
  place('workshop-left', 'workshop', 11, 31, Math.PI / 2 - 0.2, 23, 15), place('workshop-right', 'workshop', 0, -31, Math.PI / 2 + 0.2, 23, 15),
  place('workshop-front', 'workshop', 36.5, -6, outward(-0.08), 15.5, 8),
  place('site-front', 'site', 40, -27, outward(-0.6), 17, 19), place('site-left', 'site', -1, 51, outward(1.6), 17, 19), place('site-back', 'site', -41, -29, outward(-2.52), 17, 19),
  place('market', 'market', 19, 0, Math.PI / 2, 25, 18), place('market-left', 'market', -22, 38, outward(2.05), 15, 9), place('market-right', 'market', -20, -44, outward(-1.95), 15, 9),
];
export const placeOf = id => PLACES.find(p => p.id === id);
/** How far outside a place's level ground a point is, negative inside. */
export const yardGap = (p, x, z) => { const [a, f] = from(p, x, z), u = Math.abs(a) - p.len / 2, v = Math.abs(f) - p.dep / 2; return u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v); };
/** Decks over the water's edge, in the terms of BUILDINGS with the planks at `y`: each harbour's quay, and its piers. */
export const QUAYS = PLACES.filter(p => p.piers).map(p => ({ ...p, y: 2.3 }));
export const PIERS = QUAYS.flatMap((q, quay) => Array.from({ length: q.piers }, (_, i) => {
  const long = 18 - Math.abs(i - (q.piers - 1) / 2) * 3 - (q.piers === 2 ? i * 2 : 0), [x, z] = put(q, (i - (q.piers - 1) / 2) * APART, q.dep / 2 + long / 2);
  return { x, z, yaw: q.yaw, len: 7.6, dep: long, y: 2.3, quay };
}));
const DECKS = [...QUAYS, ...PIERS].map(d => ({ ...d, c: Math.cos(d.yaw), s: Math.sin(d.yaw), far: Math.hypot(d.len, d.dep) / 2 }));
/** The planks over a point, their height, or -Infinity. */
export function deckAt(x, z) {
  for (const d of DECKS) {
    const dx = x - d.x, dz = z - d.z;
    if (dx < d.far && dx > -d.far && dz < d.far && dz > -d.far && Math.abs(dx * d.c - dz * d.s) < d.len / 2 && Math.abs(dx * d.s + dz * d.c) < d.dep / 2) return d.y;
  }
  return -Infinity;
}

// One hill: a blunt top, steep below it, easing out to nothing at its foot, with spurs running down it.
function hill(x, z, cx, cz, reach, top, spurs, turn) {
  const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz), a = Math.atan2(dz, dx);
  const R = reach * (1 + 0.1 * Math.sin(spurs * a + turn) + 0.05 * Math.sin((spurs * 2 + 1) * a + turn * 2.3));
  const t = 1 - (Math.sqrt(d * d + 20) - 4.4) / R;
  return t > 0 ? top * Math.pow(t, 1.5) : 0;
}

/** The height of the ground. Everything is smooth at the scale of a contour, so contours run clean. */
export function height(x, z) {
  if (x * x + z * z > 9400) return -14;
  const e = inland(x, z);
  if (e < 0) return Math.max(-14, e * 0.45);
  const plain = 2.1 * (1 - Math.exp(-e / 2.4)) + e * 0.02;
  let open = 1;                                                 // level where there is a place, rolling a little everywhere else
  for (const p of PLACES) if (Math.abs(x - p.x) + Math.abs(z - p.z) < 34) { const g = yardGap(p, x, z); if (g < 9) open = Math.min(open, sstep(1, 9, g)); }
  // the hills are asked for at a slightly bent place, so that no spur runs straight
  const u = x + (fbm(x * 0.05 + 3, z * 0.05 + 8, 2) - 0.5) * 16, v = z + (fbm(x * 0.05 + 31, z * 0.05 + 17, 2) - 0.5) * 16;
  const a = hill(u, v, -18, -5, 25, 30, 5, 0.6), b = hill(u, v, -23, 11, 18, 18, 4, 1.2), c = hill(u, v, -9, -16, 14, 10, 3, 2.1);
  const roll = Math.max(0, fbm(x * 0.045 + 11, z * 0.045 + 4, 2) - 0.42) * 9;
  return plain + (Math.cbrt(a * a * a + b * b * b + c * c * c) + roll * sstep(4, 16, e)) * open;  // a union without a crease
}

// height() is dozens of sines a call and is asked for by every villager every frame. The ground
// never changes, so it is worked out once here and read back between the points of a grid.
// The land is drawn from the same grid, so what is walked on is what is seen.
export const SPAN = 172, N = 345, TABLE = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) TABLE[j * N + i] = height((i / (N - 1) - 0.5) * SPAN, (j / (N - 1) - 0.5) * SPAN);
export function heightAt(x, z) {
  const fx = (x / SPAN + 0.5) * (N - 1), fz = (z / SPAN + 0.5) * (N - 1);
  if (!(fx >= 0 && fx < N - 1 && fz >= 0 && fz < N - 1)) return height(x, z);
  const i = fx | 0, j = fz | 0, k = j * N + i, tx = fx - i, tz = fz - j;
  return (TABLE[k] * (1 - tx) + TABLE[k + 1] * tx) * (1 - tz) + (TABLE[k + N] * (1 - tx) + TABLE[k + N + 1] * tx) * tz;
}

// ---- the paths -------------------------------------------------------------------
// Each is a line with half a width. `ways` that touch or cross are joined, so a new street only
// has to be drawn to be walkable.
const line = (...p) => {                                       // through every point given, bending gently
  const out = [], g = i => p[Math.max(0, Math.min(p.length - 1, i))];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, d] = [g(i - 1), g(i), g(i + 1), g(i + 2)], n = Math.max(1, Math.ceil(Math.hypot(c[0] - b[0], c[1] - b[1]) / 1.5));
    for (let k = i ? 1 : 0; k <= n; k++) {
      const t = k / n, q = j => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t);
      out.push([q(0), q(1)]);
    }
  }
  return out;
};

const P = Object.fromEntries(PLACES.map(p => [p.id, p])), on = (id, across, forward) => put(P[id], across, forward);
// `yard`: a way across level ground, where there is no path to draw
const aisle = (id, ...p) => ({ w: 1, yard: true, pts: line(...p.map(([a, f]) => on(id, a, f))) });
const loop = (id, a, f) => [aisle(id, [-a, -f], [a, -f]), aisle(id, [-a, f], [a, f]), aisle(id, [-a, -f], [-a, f]), aisle(id, [a, -f], [a, f])];
const RIDE = -11;                                              // the second ride of a wood, behind the first
export const WAYS = [
  // the ring road, through the building grounds and the woods and behind the harbours
  { w: 1.7, pts: line(on('docks-front', 0, -7), on('site-front', -9, 0), on('site-front', 9, 0), on('forest-right', -9, 0), on('forest-right', 9, 0), on('docks-right', 0, -7), on('site-back', -9, 0), on('site-back', 9, 0),
    on('forest-back', 9, 0), on('forest-back', -9, 0), on('docks-left', 0, -7), on('site-left', -9, 0), on('site-left', 9, 0), on('forest-front', -9, 0), on('forest-front', 9, 0), on('docks-front', 0, -7)) },
  // the roads across
  { w: 1.7, pts: line(on('market', 0, 9), on('docks-front', 0, -7)) },
  { w: 1.4, pts: line(on('market', -12.5, 0), [17, 18], on('workshop-left', 6, 7.5)) }, { w: 1.4, pts: line(on('market', 12.5, 0), [14, -18], on('workshop-right', -6, 7.5)) },
  { w: 1.4, pts: line(on('market', 12.5, 0), [29, -18], on('site-front', 0, 0)) }, { w: 1.4, pts: line(on('workshop-right', -6, 7.5), [22, -27], on('site-front', 0, 0)) },
  { w: 1.4, pts: line(on('docks-front', 0, -7), [34, 18], on('workshop-left', 0, 7.5)) },
  { w: 1.4, pts: line(on('workshop-left', -11.5, 0), on('site-left', 0, 0)) }, { w: 1.4, pts: line(on('workshop-left', 0, 7.5), on('forest-front', -12, -4)) },
  { w: 1.4, pts: line(on('workshop-left', -3, -7), [-8, 36], on('market-left', 7.5, 0)) }, { w: 1.4, pts: line(on('market-left', 0, 4.5), on('docks-left', 0, -7)) },
  { w: 1.4, pts: line(on('workshop-right', 0, 7.5), on('forest-right', 12, -4)) }, { w: 1.4, pts: line(on('workshop-right', 11.5, 0), on('docks-right', 0, -7)) },
  { w: 1.4, pts: line(on('workshop-right', 11.5, 0), on('market-right', -7.5, 0)) }, { w: 1.4, pts: line(on('market-right', 7.5, 0), on('site-back', 0, 0)) }, { w: 1.4, pts: line(on('workshop-right', 3, -7), [-19, -33], on('site-back', 0, 0)) },
  { w: 1.4, pts: line(on('market-right', 0, 4.5), on('docks-right', 0, -7)) },
  // round the yards
  ...loop('market', 11.6, 8.2), aisle('market', [-12.5, 0], [12.5, 0]), aisle('market', [-3.8, -8.2], [-3.8, 8.2]), aisle('market', [3.8, -8.2], [3.8, 8.2]), aisle('market', [0, 0], [0, 9]),
  ...['workshop-left', 'workshop-right'].flatMap(id => [...loop(id, 11, 7), aisle(id, [-11.5, 0], [11.5, 0]), aisle(id, [0.8, -7], [0.8, 7])]),
  ...loop('workshop-front', 6.9, 3.3), { w: 1.2, pts: line(on('workshop-front', 0, 3.3), on('workshop-front', 0.5, 9)) }, { w: 1.2, pts: line(on('workshop-front', -6.9, 0), on('workshop-front', -9.6, 0)) },
  ...['market-left', 'market-right'].flatMap(id => [...loop(id, 7, 4.3), aisle(id, [0, -4.3], [0, 4.3]), aisle(id, [-7.5, 0], [-7, 0])]),
  ...['site-front', 'site-left', 'site-back'].flatMap(id => [aisle(id, [0, -9.5], [0, 9.5]), aisle(id, [-8.6, -9.5], [-8.6, 9.5]), aisle(id, [8.6, -9.5], [8.6, 9.5]), aisle(id, [-8.6, -9.5], [8.6, -9.5]), aisle(id, [-8.6, 9.5], [8.6, 9.5])]),
  ...['forest-front', 'forest-right', 'forest-back'].flatMap(id => [{ w: 1, pts: line(on(id, -9, 0), on(id, -12, -4), on(id, -12, -8.5), on(id, -9, RIDE), on(id, 9, RIDE), on(id, 12, -8.5), on(id, 12, -4), on(id, 9, 0)) }]),
  ...QUAYS.flatMap(q => [{ w: 1.6, pts: line(put(q, 0, -7), put(q, 0, -2)) }, aisle(q.id, [-q.len / 2 + 1.2, -0.9], [q.len / 2 - 1.2, -0.9]), aisle(q.id, [0, -2.4], [0, -0.9])]),
  // along the beaches either side of the harbours, where people fish from the sand: a body's width behind them
  ...QUAYS.flatMap(q => [-1, 1].map(dir => {
    const r0 = Math.hypot(q.x, q.z), pts = [put(q, -dir * (q.len / 2 - 1.2), -0.9)];
    for (let d = q.len / 2 + 3; d < q.len / 2 + 32; d += 3) { const a = Math.atan2(q.z, q.x) + dir * d / r0; let r = 40; while (inland(Math.cos(a) * r, Math.sin(a) * r) > 4) r += 0.25; pts.push([Math.cos(a) * r, Math.sin(a) * r]); }
    return { w: 0.8, yard: true, pts: line(...pts) };
  })),
  ...PIERS.map(p => ({ w: 1.2, yard: true, pts: line(put(p, 0, -p.dep / 2 - 4), put(p, 0, p.dep / 2 - 2)) })),
];

// Every point of every path is a node, linked to its neighbours and to any other path it touches.
const NODES = [];
for (const [k, way] of WAYS.entries()) way.pts.forEach(([x, z], i) => {
  const n = { x, z, w: way.w, way: k, to: [] };
  if (i) { const p = NODES[NODES.length - 1]; p.to.push(NODES.length); n.to.push(NODES.length - 1); }
  NODES.push(n);
});
// The nodes by the square of ground they are on, so that the nearest is found without asking them all.
const CELL = 6, SIDE = 32, cells = Array.from({ length: SIDE * SIDE }, () => []), cellOf = v => Math.max(0, Math.min(SIDE - 1, Math.floor(v / CELL) + SIDE / 2));
NODES.forEach((n, i) => cells[cellOf(n.z) * SIDE + cellOf(n.x)].push(i));
const gap = (n, x, z) => { const dx = n.x - x, dz = n.z - z; return Math.sqrt(dx * dx + dz * dz); };
function around(x, z, rings, f) {
  const cx = cellOf(x), cz = cellOf(z);
  for (let j = Math.max(0, cz - rings); j <= Math.min(SIDE - 1, cz + rings); j++) for (let i = Math.max(0, cx - rings); i <= Math.min(SIDE - 1, cx + rings); i++) for (const k of cells[j * SIDE + i]) f(k);
}
NODES.forEach((n, i) => around(n.x, n.z, 1, j => { if (j > i && NODES[j].way !== n.way && gap(NODES[j], n.x, n.z) < 1.25) { n.to.push(j); NODES[j].to.push(i); } }));
function nearest(x, z) {
  let b = 0, bd = Infinity;
  for (let rings = 1; ; rings *= 3) {
    around(x, z, rings, i => { const d = gap(NODES[i], x, z); if (d < bd) { bd = d; b = i; } });
    if (bd < rings * CELL || rings > SIDE) return b;
  }
}

// The way home to one node from every other, worked out the first time anybody goes there.
const trees = new Map();
function toward(goal) {
  if (trees.has(goal)) return trees.get(goal);
  const next = new Int32Array(NODES.length).fill(-1), far = new Float64Array(NODES.length).fill(Infinity), heap = [[0, goal]];      // the nearest at the front
  far[goal] = 0; next[goal] = goal;
  while (heap.length) {
    const [d0, i] = heap[0], last = heap.pop();
    for (let k = 0; heap.length;) { let c = 2 * k + 1; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (c >= heap.length || heap[c][0] >= last[0]) { heap[k] = last; break; } heap[k] = heap[c]; k = c; }
    if (d0 > far[i]) continue;                                   // a shorter way there has been found since
    for (const j of NODES[i].to) {
      const d = d0 + gap(NODES[i], NODES[j].x, NODES[j].z);
      if (d >= far[j] - 1e-9) continue;
      far[j] = d; next[j] = i;
      let k = heap.length; while (k) { const u = (k - 1) >> 1; if (heap[u][0] <= d) break; heap[k] = heap[u]; k = u; } heap[k] = [d, j];
    }
  }
  const tree = { next, far };
  trees.set(goal, tree);
  return tree;
}
/** Every stretch of path is joined to the rest (a check for tests: the nodes that are not). */
export const cutOff = () => toward(0).next.reduce((n, v) => n + (v < 0), 0);

const dry = (x, z) => heightAt(x, z) > 0.6 || deckAt(x, z) > 0;
export const LANE = 1;                                         // a lane runs from -LANE to LANE across a path

/**
 * The walk from (x0, z0) to (x1, z1) along the paths: [[x, z], ...], ending on the spot itself.
 * `lane`, from -LANE to LANE, is how far to the walker's right they keep, scaled to each path's
 * width: people who keep right pass each other. A short hop is walked straight.
 */
export function route(x0, z0, x1, z1, lane = 0) {
  if (Math.hypot(x1 - x0, z1 - z0) < 7 && [0.25, 0.5, 0.75].every(t => dry(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t))) return [[x1, z1]];
  const goal = nearest(x1, z1), { next, far } = toward(goal);
  let i = nearest(x0, z0), best = gap(NODES[i], x0, z0) * 4 + far[i];      // not the nearest path but the best way there, hardly ever off them
  for (let k = 0; k < NODES.length; k++) {
    const left = (best - far[k]) / 4, x = NODES[k].x - x0, z = NODES[k].z - z0;
    if (x < left && x > -left && z < left && z > -left && x * x + z * z < left * left) { best = far[k] + Math.hypot(x, z) * 4; i = k; }
  }
  const on = [i];
  while (i !== goal && next[i] >= 0) on.push(i = next[i]);
  // join and leave the path where it is handy instead of at the very nearest point
  const a = gap(NODES[on[0]], x0, z0) + 0.9, b = gap(NODES[goal], x1, z1) + 0.9;
  while (on.length > 1 && gap(NODES[on[1]], x0, z0) < a) on.shift();
  while (on.length > 1 && gap(NODES[on[on.length - 2]], x1, z1) < b) on.pop();
  let p = on.map(k => [NODES[k].x, NODES[k].z, NODES[k].w]);
  for (let pass = 0; pass < 2; pass++)                          // cut the corners a little, as feet do
    p = p.map((c, k) => k && k < p.length - 1 ? [0, 1, 2].map(j => (p[k - 1][j] + 2 * c[j] + p[k + 1][j]) / 4) : c);
  const out = p.map(([x, z, w], k) => {
    const a = p[Math.max(0, k - 1)], b = p[Math.min(p.length - 1, k + 1)], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    const off = Math.max(-LANE, Math.min(LANE, lane)) * Math.max(0.3, w - 0.7);
    return [x - dz / len * off, z + dx / len * off];
  });
  out.push([x1, z1]);
  return out;
}
/** About how long that walk is, a hundred times sooner than working it out. */
export function stretch(x0, z0, x1, z1) {
  const d = Math.hypot(x1 - x0, z1 - z0);
  if (d < 7) return d;
  const a = nearest(x0, z0), b = nearest(x1, z1);
  return Math.max(d, gap(NODES[a], x0, z0) + toward(b).far[a] + gap(NODES[b], x1, z1));
}
/** The nearest point of any path. */
export const pathBy = (x, z) => NODES[nearest(x, z)];
/** How far outside the nearest path a point is, negative on it. */
export const pathGap = (x, z) => { const n = NODES[nearest(x, z)]; return gap(n, x, z) - n.w; };
