// Where everything on the island is. What is drawn (scenery.js) and who stands where (crowd.js)
// are both read off this file, so a villager at work is always touching something that is there.
//
// Every built thing is { x, z, yaw, ... }: `yaw` is the way its front faces, Math.atan2(dx, dz), the
// same as three.js rotation.y. put(thing, across, forward) gives a point in the thing's own terms.
import { rand } from './blob.js';
import { put, from, sstep, fbm, inland, heightAt, deckAt, pathGap, pathBy, yardGap, PLACES, placeOf, PIERS, QUAYS, WAYS } from './land.js';
export { put, yardGap };

// Where each task happens. An agent that is deciding (no task yet this round) stays put. Every kind of
// work is done at several SITES; x, z here is the first of them.
const area = (id, name, color, tasks) => { const { x, z } = PLACES.find(p => p.area === id); return { id, name, color, x, z, tasks }; };
export const AREAS = [
  area("docks", "Fishing", "#1f9fb5", ["gather_food"]),
  area("forest", "Woodcutting", "#3f9450", ["gather_wood"]),
  area("workshop", "Workshop", "#d98c2b", ["craft_net", "smoke_fish"]),
  area("site", "Building", "#cf6046", ["build_house"]),
  area("market", "Market", "#8a8f98", ["idle"]),
];
// The names say what is done there, so a label also says what its colour means on a villager.
export const MARKET = AREAS.at(-1);
export const areaOf = task => AREAS.find(a => a.tasks.includes(task));

const sitesOf = area => PLACES.filter(p => p.area === area);

// ---- what stands on the island --------------------------------------------------------------
/** Levelled, trodden or paved ground: { id, area, x, z, yaw, len, dep }. */
export const YARDS = PLACES.filter(p => ['market', 'workshop', 'site'].includes(p.area));
const thing = (p, across, forward, more, turned) => { const [x, z] = put(p, across, forward); return { x, z, yaw: p.yaw + (turned ? Math.PI / 2 : 0), site: p.id, ...more }; };

/** Market counters: `len` long, `dep` deep, `h` high. Two people a side. */
const COUNTER = { len: 5.2, dep: 1.3, h: 1.2 };
export const COUNTERS = sitesOf('market').flatMap(p => p.id === 'market'
  ? [-4.4, 4.4].flatMap(f => [-7.6, 0, 7.6].map(a => thing(p, a, f, COUNTER, true)))
  : [-3.6, 3.6].map(a => thing(p, a, 0, COUNTER, true)));
/** Workbenches, where nets are made, every other one turned: one person a side, and one at either end. */
const small = p => p.id === 'workshop-front';
export const BENCHES = sitesOf('workshop').flatMap(p => (small(p) ? [[0.1, 0], [-4.7, 0]] : [[-8.2, -3.5], [-2.8, -3.5, 1], [-8.2, 3.5, 1], [-2.8, 3.5]]).map(([a, f, turned]) => thing(p, a, f, { len: 2.6, dep: 1.4, h: 1.1 }, turned)));
/** Racks where fish is smoked: a pole at height `h` over embers, two people a side. */
export const RACKS = sitesOf('workshop').flatMap(p => (small(p) ? [0] : [-3.6, 3.6]).map(f => thing(p, small(p) ? 5.2 : 4.6, f, { len: 4.2, dep: 1, h: 1.7 })));
/** What one home more adds to the height of a house, and how many there may be in one. */
export const FLOOR = 1.18, HIGHEST = 12;
/** Where houses are put up: `len` by `dep`, posts `h` high. */
export const HOUSE = { len: 3.4, dep: 2.8, h: 2, ridge: 3.2 };
export const FRAMES = [0, 1, 2, 3].flatMap(k => sitesOf('site').map(p => thing(p, k % 2 ? 4 : -4, k === 0 || k === 3 ? -5.2 : 5.2, { ...HOUSE }, false))).map((f, i) => {
  if (i % 12 >= 3 && i % 12 < 9) f.yaw += Math.PI;             // every house looks onto the street between the two rows
  return f;
});
/** The buildings nobody works in: { len, dep, h, ridge, kind }. */
export const BUILDINGS = [
  thing(placeOf('market'), 0, -12.4, { kind: 'hall', len: 10, dep: 5, h: 4, ridge: 6.2 }),
  ...sitesOf('workshop').filter(p => !small(p)).map(p => thing(p, 9.9, 0, { kind: 'smokehouse', len: 3.4, dep: 5.6, h: 2.6, ridge: 4.2 })),
  ...QUAYS.map(q => thing(q, -q.len / 2 + 1, -6.2, { kind: 'boathouse', len: 5.4, dep: 3.8, h: 2.5, ridge: 4 })),
];
/** Everything solid enough to be walked round, in the terms of BUILDINGS. */
export const SOLIDS = [...COUNTERS, ...BENCHES, ...RACKS, ...FRAMES, ...BUILDINGS];
/** Boats made fast between the piers. */
export const BOATS = QUAYS.flatMap((q, quay) => { const own = PIERS.filter(p => p.quay === quay); return own.slice(1).map((p, i) => thing(p, -6.25, -p.dep / 2 + 2.4 + i, { quay })); });

/**
 * Trees. The first WORKED of them are the ones being cut, along the two rides of each wood, and their
 * index is what a station's `tree` means and what scenery.shakeTree(index, amount) moves. The rest are
 * the woods round them, thinning out at their edges. { x, z, s, kind, site }: `s` is the size, `kind` one
 * of round, broad, narrow, fir and palm.
 */
export const TREES = [];
/** Undergrowth: low enough to be walked past, and never on a path. { x, z, s } */
export const SHRUBS = [];
// what grows where: patches of one kind and another running into each other, never a mixture by the tree
const kindAt = (x, z, k) => { const n = fbm(x * 0.07 + 40, z * 0.07 + 9, 2) + (rand(k, 61) - 0.5) * 0.3; return n < 0.37 ? 'fir' : n < 0.5 ? 'round' : n < 0.6 ? 'broad' : 'narrow'; };
const RIDES = [[-4, 0], [-7.3, -11], [-15, -11]];                // the ground beside each ride: how far forward its trees stand, and the ride
for (const [row, ride] of RIDES) for (let i = 0; i < 6; i++) for (const p of sitesOf('forest')) {
  const side = Math.sign(row - ride);
  for (let t = 0; t < 8; t++) {                                // a little out of line, and nearer to its place each time there is no room for it
    const k = TREES.length + t * 97, q = 1 - t / 8, across = (i % 2 ? 1 : -1) * (Math.floor(i / 2) + 0.5) * 3 + (row === -7.3 ? 1.4 : 0) + (rand(k, 1) - 0.5) * 1.3 * q, [x, z] = put(p, across, row + side * rand(k, 3) * 1.5 * q);
    if (pathGap(x, z) > 0.8 && inland(x, z) > 4 && TREES.every(t => Math.hypot(t.x - x, t.z - z) > 2)) { TREES.push({ x, z, s: 0.82 + rand(k, 41) * 0.4, kind: kindAt(x, z, k), site: p.id, side }); break; }
  }
}
export const WORKED = TREES.length;
const stands = (x, z, room) => pathGap(x, z) > room && !PLACES.some(p => yardGap(p, x, z) < 1.5) && !SOLIDS.some(b => { const [a, f] = from(b, x, z); return Math.abs(a) < b.len / 2 + 2 && Math.abs(f) < b.dep / 2 + 2; });
const plant = (x, z, s, room, more) => { if (stands(x, z, 1) && !TREES.some(t => Math.hypot(t.x - x, t.z - z) < room)) TREES.push({ x, z, s, ...more }); };
for (const p of sitesOf('forest')) for (let i = 0; i < 420; i++) {
  const q = p.x * 9 + i, a = (rand(q, 21) - 0.5) * 42, f = -25 + rand(q, 22) * 34, [x, z] = put(p, a, f), edge = Math.hypot(a / 19, (f + 9) / 14);
  if (Math.abs(a) < 12.5 && f > -17.5 && f < 4.5 || edge > 1 || rand(q, 23) < sstep(0.75, 1, edge) * 0.7 || inland(x, z) < 5 || heightAt(x, z) > 15) continue;      // not on the cutters' own ground
  plant(x, z, 1.15 - edge * 0.35 + rand(q, 24) * 0.35, 1.7 + rand(q, 25) * 1.1, { kind: kindAt(x, z, q), site: p.id });
}
// the slopes at the foot of the mountain: wooded in some places and bare in others
for (let i = 0; i < 2600; i++) {
  const x = -52 + rand(i, 31) * 70, z = -38 + rand(i, 32) * 74, y = heightAt(x, z), thick = fbm(x * 0.09 + 3, z * 0.09 + 60, 2);
  if (y < 5 || y > 17 || thick < 0.44 + sstep(9, 17, y) * 0.2) continue;
  plant(x, z, 1.05 - y * 0.018 + rand(i, 33) * 0.35, 1.7 + rand(i, 34) * 1.2, { kind: kindAt(x, z, i) });
}
// a stand of palms on the cape in front, at the back of the beach
for (let i = 0; i < 26; i++) {
  const a = -0.92 + (rand(i, 81) - 0.5) * 0.3, deep = 3 + rand(i, 82) * 4;
  let r = 80; while (inland(Math.cos(a) * r, Math.sin(a) * r) < deep) r -= 0.5;
  const x = Math.cos(a) * r, z = Math.sin(a) * r;
  if (pathGap(x, z) > 1.2) plant(x, z, 0.85 + rand(i, 35) * 0.35, 2.4, { kind: 'palm' });
}
for (let i = TREES.length - 1; i >= WORKED; i--) if (TREES.filter(t => Math.hypot(t.x - TREES[i].x, t.z - TREES[i].z) < 5.5).length < 4) TREES.splice(i, 1);   // none by itself
TREES.forEach((t, i) => { for (let j = 0; j < 3; j++) {
  const k = i * 3 + j, a = rand(k, 51) * 6.283, d = 0.9 + rand(k, 52) * 1.5, x = t.x + Math.cos(a) * d, z = t.z + Math.sin(a) * d;
  if (t.kind !== 'palm' && rand(k, 53) < 0.55 && pathGap(x, z) > 0.6 && !(i < WORKED && from(PLACES.find(p => p.id === t.site), x, z)[1] * t.side < from(PLACES.find(p => p.id === t.site), t.x, t.z)[1] * t.side + 0.4)) SHRUBS.push({ x, z, s: 0.5 + rand(k, 54) * 0.6 });
} });

// ---- where people stand -----------------------------------------------------------------------
/** The level a villager stands on: the ground, or whatever is built over it (a pier's deck). */
export const groundAt = (x, z) => Math.max(0.5, heightAt(x, z), deckAt(x, z));

const LIFT = 1.2;                                              // from the feet to the hands
const facing = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
const stand = (x, z, tx, tz, ty, tool, more) => ({ x, z, yaw: facing(x, z, tx, tz), tool, at: [tx, ty, tz], ...more });
// beside something: from (across, forward) in its own terms, working on (tAcross, tForward) at height h
const beside = (p, across, forward, tAcross, tForward, h, tool, more) => {
  const [x, z] = put(p, across, forward), [tx, tz] = put(p, tAcross, tForward);
  return stand(x, z, tx, tz, groundAt(p.x, p.z) + h, tool, { site: p.site, ...more });
};
const cast = (site, x, z, dx, dz, out = 5) => stand(x, z, x + dx * out, z + dz * out, 0.05, 'cast', { site });
// one from each site in turn, so that however many come they are spread over all of them
const dealt = lists => Array.from({ length: Math.max(...lists.map(l => l.length)) }, (_, i) => lists.map(l => l[i]).filter(Boolean)).flat();
const each = (area, f) => dealt(sitesOf(area).map(f));

const STATIONS = {
  // along both sides of every pier, one at its end and one on the quay between two piers, taken in an
  // order that keeps few fishers as spread out as many; then along the beach either side. Lines are
  // cast short of the middle of the water between two piers.
  docks: () => each('docks', q => {
    const quay = QUAYS.findIndex(o => o.id === q.id), seats = PIERS.filter(p => p.quay === quay).flatMap((p, k, all) => {
      const out = [], end = p.dep / 2, dir = (a, f) => put({ x: 0, z: 0, yaw: p.yaw }, a, f);
      for (const s of [-1, 1]) for (let f = end - (s < 0 ? 2.6 : 4.6); f > -end + 1.5; f -= 4) out.push(cast(q.id, ...put(p, s * 3, f), ...dir(s, 0), 2.7));
      out.push(cast(q.id, ...put(p, 0.9, end - 0.9), ...dir(0, 1), 3.4));
      if (all[k + 1]) out.push(cast(q.id, ...put(p, 6.25 + (k % 2 ? 1 : -1) * 1.4, -end - 0.8), ...dir(0, 1), 3.4));
      return out;
    });
    const beach = [];
    for (const dir of [-1, 1]) for (let i = 0; i < 9; i++) {
      const a = Math.atan2(q.z, q.x) + dir * ((q.len / 2 + 5 + i * 3.1) / Math.hypot(q.x, q.z)), c = Math.cos(a), s = Math.sin(a);
      let r = 30; while (heightAt(c * r, s * r) > 1 && r < 79) r += 0.25;
      const x = c * r, z = s * r, gx = inland(x + 1, z) - inland(x - 1, z), gz = inland(x, z + 1) - inland(x, z - 1), g = Math.hypot(gx, gz) || 1;
      if (deckAt(x, z) < 0 && pathGap(x, z) > 1.7) beach.push({ ...cast(q.id, x, z, -gx / g, -gz / g), shore: true, i });
    }
    return [...seats.map((s, i) => [i * 0.61803 % 1, s]).sort((a, b) => a[0] - b[0]).map(p => p[1]), ...beach.sort((a, b) => a.i - b.i).map(({ i, ...s }) => s)];
  }),
  // one to a tree, on its ride's side of it
  forest: () => each('forest', p => TREES.slice(0, WORKED).map((t, tree) => {
    if (t.site !== p.id) return null;
    const [a, f] = from(p, t.x, t.z), [x, z] = put(p, a, f - t.side * 2.15), k = 0.3 / 2.15;
    return stand(x, z, t.x + (x - t.x) * k, t.z + (z - t.z) * k, groundAt(t.x, t.z) + LIFT, 'chop', { tree, site: p.id });
  }).filter(Boolean)),
  // nets at the benches, either side before the ends of any, and fish at the racks
  workshop: () => each('workshop', p => {
    const own = l => l.map((b, i) => [b, i]).filter(([b]) => b.site === p.id), net = { task: 'craft_net' }, fish = { task: 'smoke_fish' };
    const side = s => own(BENCHES).map(([b, bench]) => beside(b, 0, s * (b.dep / 2 + 1.05), 0, s * 0.3, b.h, 'bench', { bench, ...net }));
    const end = s => own(BENCHES).map(([b, bench]) => beside(b, s * (b.len / 2 + 1.3), 0, s * 1, 0, b.h, 'bench', { bench, ...net })).filter((_, i) => i % 2 === (s > 0 ? 0 : 1));
    const rack = (a, s) => own(RACKS).map(([r, k]) => beside(r, a, s * (r.dep / 2 + 1.05), a, s * 0.1, r.h, 'smoke', { rack: k, ...fish }));
    return dealt([[...side(-1), ...side(1), ...end(1), ...end(-1)], [...rack(-1.55, -1), ...rack(1.55, 1), ...rack(1.55, -1), ...rack(-1.55, 1)]]);
  }),
  // one at each house first, from behind, looking out through the frame
  site: () => {
    const D = HOUSE.dep / 2, L = HOUSE.len / 2;
    const at = (across, s) => FRAMES.map((f, frame) => beside(f, across, s * (D + 1.5), across, s * D, 1.5, 'build', { frame }));
    return [...at(-L, -1), ...at(L, 1), ...at(L, -1), ...at(-L, 1)];
  },
  // in pairs, across a counter from one another
  market: () => each('market', p => {
    const own = COUNTERS.filter(c => c.site === p.id);
    const pairs = across => own.flatMap(c => [-1, 1].map(s => beside(c, across, s * (c.dep / 2 + 1.05), across, s * 0.25, c.h, 'trade')));
    const ends = own.flatMap(c => [-1, 1].map(s => beside(c, s * (c.len / 2 + 1), 0, s * (c.len / 2 - 0.3), 0, c.h, 'trade')));
    return [...pairs(-1.6), ...pairs(1.6), ...ends];
  }),
};

/**
 * Where villagers stand to do a job: [{ x, z, yaw, tool, at, site }], dealt out from the area's sites in turn.
 * `yaw` is the way they face (Math.atan2(dx, dz) toward what they are working on), `at` is the point
 * [x, y, z] their hands or their tool reach, `site` the id in SITES, `tool` says what they do there:
 * 'cast' over the water's edge (`at` is where the line meets the sea), 'chop' at a tree (`tree` is its
 * index in TREES, for scenery.shakeTree), 'bench' at a table, 'smoke' at a rack, 'build' on a frame (`frame`
 * is its index in FRAMES), 'trade' across a counter. `task`, where there is one, is the only task the place
 * is for. Always returns at least `n`: past the real places, people stand behind the ones already there,
 * `tool` null, watching.
 */
const made = {};
/** The least there is between two people who stand still: nobody touches a neighbour, even drawn large from afar. */
export const ROOM = 2.9;
const clear = (x, z) => inland(x, z) > 2 && !SOLIDS.some(b => { const [a, f] = from(b, x, z); return Math.abs(a) < b.len / 2 + 0.8 && Math.abs(f) < b.dep / 2 + 0.8; }) && !Object.values(STACKS).some(l => l.some(b => Math.hypot(b.x - x, b.z - z) < 3)) && !TREES.some(t => Math.hypot(t.x - x, t.z - z) < 1.3) && !PLOTS.some(p => Math.hypot(p.x - x, p.z - z) < 3.4);
export function stations(areaId, n) {
  const all = made[areaId] ??= STATIONS[areaId]();
  for (let k = all.length, ring = 1, i = 0; k < n; i++) {
    if (i >= all.length) { ring++; i = 0; }
    const s = all[i % all.length], back = 3 * ring, x = s.x - Math.sin(s.yaw) * back, z = s.z - Math.cos(s.yaw) * back;
    if (all.every(o => Math.hypot(o.x - x, o.z - z) > ROOM) && clear(x, z)) { all.push({ ...s, x, z, tool: null }); k++; }
    else if (ring > 14) { all.push({ ...s, tool: null }); k++; }
  }
  return all;
}

// ---- what the village has in store ------------------------------------------------------------
/**
 * Room for goods stacked along the shore, on the empty stretches of beach: { good: [{ x, z, yaw, len, dep }] },
 * each a pile, in the order they are filled. `yaw` looks out to sea.
 */
export const STACKS = {};
{
  const shore = (a, deep) => { const c = Math.cos(a), s = Math.sin(a); let r = 90; while (inland(c * r, s * r) < deep) r -= 0.05; return [c * r, s * r]; };
  // piles `len` wide and `dep` deep, a step apart, in `rows` one behind the other from `from` round to `to`
  const line = (from, to, rows, len, dep, step) => {
    const out = [];
    for (let a = from, last = null; to > from ? a < to : a > to; a += Math.sign(to - from) * 0.002) {
      const p = shore(a, 1.5 + dep * rows / 2);
      if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < step) continue;
      last = p;
      const q = shore(a + 0.02, 1.5 + dep * rows / 2), yaw = Math.atan2(q[1] - p[1], -(q[0] - p[0])), k = out.length;
      for (let i = 0; i < rows; i++) { const [x, z] = put({ x: p[0], z: p[1], yaw }, (rand(k + i * 40, 131) - 0.5) * 0.2, (i - (rows - 1) / 2) * dep); out.push({ x, z, yaw: yaw + (rand(k + i * 40, 132) - 0.5) * 0.1, len, dep }); }
    }
    return out;
  };
  STACKS.wood = [...line(-0.76, -0.49, 1, 3, 4, 3.3), ...line(1.35, 1.0, 1, 3, 4, 3.3)];      // along the front first
  STACKS['smoked fish'] = line(-0.82, -1.07, 2, 1.8, 1.55, 2.05);
  STACKS.nets = line(0.76, 0.64, 2, 1.55, 1.5, 1.85);
}

// ---- houses -------------------------------------------------------------------------------------
/**
 * Plots for houses, in the order they fill up: [{ x, z, yaw, size, kind }]. A house and whatever belongs to
 * it keep within HOUSE.len by HOUSE.dep times `size`, and the ground before its door is kept clear; `kind`
 * is its shape (scenery.js). They stand in loose groups all round the island, each looking to the road or
 * the yard nearest to it, a little askew: first with room between them, later in the gaps, and one to each
 * hamlet in turn, so that every part of the island grows at once.
 */
export const PLOTS = [];
{
  const KINDS = [['cottage', 0.27, 0.84, 1], ['long', 0.2, 1.04, 1.16], ['leanto', 0.19, 0.96, 1.08], ['ell', 0.18, 1.08, 1.18], ['tall', 0.12, 0.88, 1], ['hut', 0.04, 0.76, 0.86]];
  const half = (p, m) => [HOUSE.len * p.size / 2 + m, HOUSE.dep * p.size / 2 + m];
  // would two houses touch, or one stand on another's doorstep? is there no line that parts the two oblongs?
  const parted = (p, q, room) => {                             // each with 1.2 of clear ground before the door
    const box = o => { const [L, D] = half(o, room / 2 + 0.2), [x, z] = put(o, 0, 0.6); return { x, z, yaw: o.yaw, L, D: D + 0.6 }; }, a = box(p), b = box(q), dx = b.x - a.x, dz = b.z - a.z;
    const c = Math.abs(Math.cos(a.yaw - b.yaw)), s = Math.abs(Math.sin(a.yaw - b.yaw));
    return [[a, b], [b, a]].some(([u, v]) => Math.abs(dx * Math.cos(u.yaw) - dz * Math.sin(u.yaw)) > u.L + v.L * c + v.D * s || Math.abs(dx * Math.sin(u.yaw) + dz * Math.cos(u.yaw)) > u.D + v.L * s + v.D * c);
  };
  const HAMLETS = [[45, -8], [-28, -38], [12, 47], [30, -33], [-46, 27], [47, 24], [-6, -45], [-12, 49], [-47, -14], [35, 14], [27, 21], [30, -13], [-34, 34], [8, -44], [2, 40], [8, -20], [6, 20]].map(([x, z]) => ({ x, z, own: [] }));
  const spots = [];
  for (let i = 0; i < 40000; i++) {
    const x = -66 + rand(i, 71) * 132, z = -70 + rand(i, 72) * 140, e = inland(x, z);
    if (e < 4.5) continue;
    const g = pathGap(x, z), y = heightAt(x, z);
    if (g < 1.6 || g > 14 || y > 11) continue;
    if (sitesOf('forest').some(w => { const [a, f] = from(w, x, z); return Math.abs(a) < 13 && f > -17.5 && f < 3; })) continue;
    let pick = rand(i, 73), kind = KINDS[0];
    for (const o of KINDS) { if (pick < o[1]) { kind = o; break; } pick -= o[1]; }
    const n = pathBy(x, z), p = { x, z, kind: kind[0], size: kind[2] + rand(i, 74) * (kind[3] - kind[2]), yaw: Math.atan2(n.x - x, n.z - z) + (rand(i, 75) - 0.5) * 0.7 }, [L, D] = half(p, 0);
    if (g < D + 0.3 || Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) > 1.1) continue;
    if (PLACES.some(o => yardGap(o, x, z) < D + 0.8) || SOLIDS.some(b => Math.hypot(b.x - x, b.z - z) < Math.max(b.len, b.dep) / 2 + L + 0.7)) continue;
    if ([-1, 0, 1].some(a => [-1, 1].some(f => { const [u, v] = put(p, a * L, f * D); return pathGap(u, v) < 0.55; }))) continue;
    if (TREES.some(t => { const [a, f] = from(p, t.x, t.z); return Math.abs(a) < L + 0.7 && Math.abs(f) < D + 0.7; })) continue;
    let bd = Infinity; for (const h of HAMLETS) { const d = Math.hypot(h.x - x, h.z - z); if (d < bd) { bd = d; p.of = h; } }
    spots.push(Object.assign(p, { far: bd }));
  }
  spots.sort((p, q) => p.far - q.far);
  // the groups: five or so close together, with open ground to the next
  const groups = [], taken = [], take = (p, room) => { if (p.in || !taken.every(q => Math.hypot(q.x - p.x, q.z - p.z) > 9 || parted(p, q, room))) return false; taken.push(p); return p.in = true; };
  for (const p of spots) if (groups.every(g => Math.hypot(g.x - p.x, g.z - p.z) > 13.5)) groups.push({ x: p.x, z: p.z, of: p.of, most: 3 + Math.floor(rand(groups.length, 77) * 4), own: [] });
  for (const g of groups) for (const p of spots.filter(p => Math.hypot(p.x - g.x, p.z - g.z) < 6.8).sort((p, q) => Math.hypot(p.x - g.x, p.z - g.z) - Math.hypot(q.x - g.x, q.z - g.z))) if (g.own.length < g.most && take(p, 0.35)) g.own.push(p);
  const rest = [...spots.filter(p => take(p, 0)), ...spots.filter(p => !p.in).map(p => ({ ...p, kind: 'cottage', size: 0.82 })).filter(p => take(p, 0))], deal = lists => { for (let i = 0; lists.some(l => l[i]); i++) for (const l of lists) if (l[i]) PLOTS.push(l[i]); };
  // whole groups at a time, a few round the island at once, and then what is left
  for (let i = 0; i < groups.length; i += 6) deal(Array.from({ length: 6 }, (_, k) => groups[(i + k) * 7 % groups.length]).filter(g => g && !g.done && (g.done = true)).map(g => g.own));
  deal(HAMLETS.map(h => [...groups.filter(g => !g.done && g.of === h).flatMap(g => g.own), ...rest.filter(p => p.of === h)]));
  // and for a big village, small houses in what gaps are left: up the lower slopes, closer to their neighbours, away
  // from anywhere people stand to work
  const posts = AREAS.flatMap(a => stations(a.id, 112)), doors = PLOTS.map(p => put(p, 0, HOUSE.dep * p.size / 2 + 1.5));
  for (let i = 0; i < 30000; i++) {
    const x = -66 + rand(i, 71) * 132, z = -70 + rand(i, 72) * 140, y = heightAt(x, z);
    if (y < 1.6 || y > 12.5 || taken.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < 6.2) || inland(x, z) < 4) continue;
    const g = pathGap(x, z), n = pathBy(x, z), p = { x, z, kind: rand(i, 73) < 0.8 ? 'cottage' : 'hut', size: 0.72 + rand(i, 74) * 0.12, yaw: Math.atan2(n.x - x, n.z - z) + (rand(i, 75) - 0.5) * 0.9 }, [L, D] = half(p, 0);
    if (g < D + 0.2 || g > 20 || Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) > 1.5) continue;
    if (PLACES.some(o => yardGap(o, x, z) < (o.area === 'site' ? 5 : D + 0.8)) || SOLIDS.some(b => Math.hypot(b.x - x, b.z - z) < Math.max(b.len, b.dep) / 2 + L + 0.5)) continue;
    if (sitesOf('forest').some(w => { const [a, f] = from(w, x, z); return Math.abs(a) < 13 && f > -17.5 && f < 3; }) || posts.some(o => Math.hypot(o.x - x, o.z - z) < 3.2) || doors.some(([u, v]) => Math.hypot(u - x, v - z) < 3.05)) continue;
    if (Object.values(STACKS).some(l => l.some(b => Math.hypot(b.x - x, b.z - z) < 4)) || TREES.some(t => { const [a, f] = from(p, t.x, t.z); return Math.abs(a) < L + 0.5 && Math.abs(f) < D + 0.5; })) continue;
    if (!take(p, -0.7)) continue;
    PLOTS.push(p); doors.push(put(p, 0, HOUSE.dep * p.size / 2 + 1.5));
  }
  PLOTS.forEach((p, i) => { PLOTS[i] = { x: p.x, z: p.z, yaw: p.yaw, size: p.size, kind: p.kind }; });
}
