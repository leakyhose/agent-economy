// Where villagers stand about before anybody has decided anything: singly and in twos, threes and
// fours all over the island, off the roads, clear of the places where others will come to work.
import { rand } from './blob.js';
import { inland, heightAt, pathBy, pathGap } from './land.js';
import { SHRUBS, ROOM, groundAt } from './layout.js';
import { dry, free } from './trail.js';

const SIZES = [2, 1, 3, 1, 2, 4, 1, 2, 3, 1];
const level = (x, z) => Math.hypot(heightAt(x + 1, z) - heightAt(x - 1, z), heightAt(x, z + 1) - heightAt(x, z - 1)) < 0.9 && heightAt(x, z) < 9;
/** `n` places, [{ x, z, yaw }], none of them within reach of a place in `posts`. */
export function startingPlaces(n, posts) {
  const out = [], groups = [], stand = (x, z) => dry(x, z) && level(x, z) && free(x, z, 1.1) && SHRUBS.every(s => Math.hypot(s.x - x, s.z - z) > 1.2)
    && posts.every(p => Math.hypot(p.x - x, p.z - z) > ROOM) && out.every(p => Math.hypot(p.x - x, p.z - z) > ROOM);
  // a handful round (x, z), looking at one another; somebody alone looks out to sea, or to the road
  const party = (x, z, k, i) => {
    if (k === 1) {
      const by = pathBy(x, z), sea = inland(x, z) < 11, gx = inland(x + 1, z) - inland(x - 1, z), gz = inland(x, z + 1) - inland(x, z - 1);
      return [{ x, z, yaw: (sea ? Math.atan2(-gx, -gz) : Math.atan2(by.x - x, by.z - z)) + (rand(i, 63) - 0.5) * 0.9 }];
    }
    const r = (ROOM + 0.15) / 2 / Math.sin(Math.PI / k), turn = rand(i, 64) * 6.283;
    return Array.from({ length: k }, (_, j) => { const a = turn + j / k * 6.283 + (rand(i * 5 + j, 65) - 0.5) * 0.12, far = r * (1.02 + rand(i * 5 + j, 66) * 0.14); return { x: x + Math.sin(a) * far, z: z + Math.cos(a) * far, yaw: a + Math.PI + (rand(i * 5 + j, 67) - 0.5) * 0.5 }; });
  };
  const spots = [];
  for (let i = 0; i < 2600; i++) {
    const x = -72 + rand(i, 68) * 144, z = -74 + rand(i, 69) * 148;
    if (inland(x, z) > 2.5 && groundAt(x, z) < 9 && pathGap(x, z) > 0.9 && pathGap(x, z) < 9) spots.push({ x, z, i, far: Infinity });
  }
  // each party as far as can be from all the others, so they are spread evenly however many there are
  while (out.length < n) {
    let best = null, size = Math.min(n - out.length, SIZES[groups.length % SIZES.length]), party1 = null;
    for (let tries = 0; tries < 60; tries++) {
      best = null; for (const s of spots) if (!s.out && s.far > 3.5 && (!best || s.far * (0.8 + 0.2 * rand(s.i, 70)) > best.far * (0.8 + 0.2 * rand(best.i, 70)))) best = s;
      if (!best) break;
      const p = party(best.x, best.z, size, best.i);
      if (p.every(q => stand(q.x, q.z) && (size === 1 || pathGap(q.x, q.z) > 0.6))) { party1 = p; break; }
      if (size > 1 && tries % 6 === 5) size--; else best.out = true;
    }
    if (!party1) break;
    groups.push(best); best.out = true; out.push(...party1);
    for (const s of spots) s.far = Math.min(s.far, Math.hypot(s.x - best.x, s.z - best.z));
  }
  return out;
}
