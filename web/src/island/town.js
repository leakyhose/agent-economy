// The houses, as they stand at any moment: which plots are built on, how many homes high, and which homes
// nobody lives in. One home drawn for every house there is, whatever the number: while there is open ground
// each has a plot to itself, and after that they go up on top of one another, the middle of the village first.
// A home the bank has taken and not sold on is still there, dark and grey.
//
// All of them are one mesh (scenery.js) and this only keeps a few numbers for each plot, in a texture the
// shader reads: how much of the ground floor is up, how many homes are over it, and how many are empty. They go up a
// course at a time and come down the same way, so nothing appears or is gone between two pictures.
import * as THREE from 'three';
import { rand } from './blob.js';
import { placeOf } from './land.js';
import { PLOTS, FLOOR, HIGHEST, MARKET } from './layout.js';

const N = PLOTS.length;
const middle = placeOf(MARKET.id);
// every home there is room for, [plot, floor], in the order they are built
const HOMES = PLOTS.map((_, p) => [p, 0]);
{
  const key = (p, f) => f * 20 + Math.hypot(PLOTS[p].x - middle.x, PLOTS[p].z - middle.z) + rand(p, 121) * 46, up = [];
  for (let p = 0; p < N; p++) for (let f = 1; f < HIGHEST; f++) up.push([p, f, key(p, f)]);
  HOMES.push(...up.sort((a, b) => a[2] - b[2]).map(([p, f]) => [p, f]));
}
/** How many homes can be shown. */
export const ROOM_FOR = HOMES.length;
// the order in which plots fall empty: here and there, a whole building before the next
const TURN = PLOTS.map((_, p) => p).sort((a, b) => rand(a, 122) - rand(b, 122));

/** The houses there are, from /state: those with an owner, and those the bank has. */
export const standing = s => ({ lived: s.agents.reduce((n, a) => n + (a.houses || 0), 0), bank: s.bank?.goods?.[4] ?? 0 });

/** The shader's part: put into a material that already has `aOwn`. `depth`: for the shadows, which have no colours. */
export function raise(sh, map, depth) {
  sh.uniforms.uTown = { value: map };
  sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aHome;                                        // plot; how much it moves with the roof; the floor it is a window of
      uniform highp sampler2D uTown;${depth ? '' : '\nvarying vec2 vEmpty;'}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>
      vec4 now = texelFetch(uTown, ivec2(int(aHome.x), 0), 0), plot = texelFetch(uTown, ivec2(int(aHome.x), 1), 0);      // up, over, empty; ground, height, eaves
      transformed.y += aHome.y * now.y * ${FLOOR.toFixed(2)};
      transformed.y = min(transformed.y, plot.x + now.x * plot.y + now.y * ${FLOOR.toFixed(2)});
      if (now.x <= 0.0 || aHome.z > now.y + 0.12) transformed = vec3(position.x, -60.0, position.z);
      ${depth ? '' : `vEmpty = vec2(transformed.y - (plot.x + plot.z + (now.y - now.z) * ${FLOOR.toFixed(2)}), now.z);`}`);
  if (!depth) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vEmpty;')
    .replace('#include <color_fragment>', `#include <color_fragment>
      float shut = min(1.0, vEmpty.y) * step(0.0, vEmpty.x);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))) * vec3(0.30, 0.33, 0.37), shut * 0.9);`);
}

/** `tall`: [ground, height, eaves] of the house on each plot. */
export function buildTown(tall) {
  const data = new Float32Array(N * 2 * 4), map = new THREE.DataTexture(data, N, 2, THREE.RGBAFormat, THREE.FloatType);
  tall.forEach(([ground, height, eaves], p) => data.set([ground, height, eaves, 0], (N + p) * 4));
  // wanted, on each plot: homes and how many of them are empty. `begin` is when a change there starts, in seconds
  const homes = new Uint8Array(N), empty = new Uint8Array(N), begin = new Float32Array(N), moving = new Set();
  let total = 0, shut = 0, clock = 0;
  const put = p => { data[p * 4] = homes[p] ? 1 : 0; data[p * 4 + 1] = Math.max(0, homes[p] - 1); data[p * 4 + 2] = empty[p]; };
  const start = (p, wait) => { if (!moving.has(p)) { moving.add(p); begin[p] = clock + wait; } };
  return {
    map, homes,
    /** How many plots, from the first, have a house on them: what villagers walk round. */
    get plots() { return Math.min(N, total); },
    /** What is on the screen now, for the check: homes lived in and empty, counted off what the shader is given. */
    drawn() { let all = 0, off = 0; for (let p = 0; p < N; p++) { all += Math.round(data[p * 4]) + (data[p * 4] > 0.5 ? Math.round(data[p * 4 + 1]) : 0); off += Math.round(data[p * 4 + 2]); } return { lived: all - off, empty: off, moving: moving.size }; },
    /**
     * `lived` homes with an owner and `bank` homes without. `over`: the seconds the change may be spread
     * out over, or 0 for a picture that is simply so (the first, or another village's).
     */
    set(lived, bank, over) {
      const all = Math.min(ROOM_FOR, lived + bank), off = Math.min(bank, all);
      if (all === total && off === shut) return false;
      const touched = new Set();
      while (total < all) { const [p] = HOMES[total++]; homes[p]++; touched.add(p); }
      while (total > all) { const [p] = HOMES[--total]; homes[p]--; if (empty[p] > homes[p]) { empty[p]--; shut--; } touched.add(p); }
      for (let i = 0; shut < off && i < N; i++) { const p = TURN[i]; while (shut < off && empty[p] < homes[p]) { empty[p]++; shut++; touched.add(p); } }
      for (let i = N - 1; shut > off && i >= 0; i--) { const p = TURN[i]; while (shut > off && empty[p] > 0) { empty[p]--; shut--; touched.add(p); } }
      let k = 0; for (const p of touched) if (over > 0) start(p, over * k++ / touched.size); else { moving.delete(p); put(p); }
      map.needsUpdate = true;
      return true;
    },
    /** Move on by `dt` seconds, a home taking `takes` of them to go up. True if anything has changed. */
    tick(dt, takes) {
      clock += dt;
      if (!moving.size) return false;
      const step = dt / takes, to = (i, want, k = 1) => { const d = want - data[i], s = step * k; data[i] = Math.abs(d) <= s ? want : data[i] + Math.sign(d) * s; return data[i] === want; };
      let any = false;
      for (const p of moving) {
        if (clock < begin[p]) continue;
        any = true;
        const i = p * 4, up = homes[p] > 0, over = Math.max(0, homes[p] - 1);
        // upper floors only on a finished ground floor, and gone before it goes
        const a = data[i + 1] > 0 && !up ? false : to(i, up ? 1 : 0), b = data[i] < 1 && up ? false : to(i + 1, over, Math.max(1, Math.abs(over - data[i + 1]))), c = to(i + 2, empty[p], Math.max(1, Math.abs(empty[p] - data[i + 2])));
        if (a && b && c) moving.delete(p);
      }
      if (any) map.needsUpdate = true;
      return any;
    },
  };
}
