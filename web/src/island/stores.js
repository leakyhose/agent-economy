// What the village has in store, stacked along the shore: timber, trays of smoked fish and folded nets, a
// thing drawn for so many there are, always the same number of them. Food is not here: it does not keep.
// The rows grow and shrink a thing at a time, from the same end.
import * as THREE from 'three';
import { rand } from './blob.js';
import { heightAt } from './land.js';
import { STACKS } from './layout.js';

// where the k-th thing of a pile lies: [across, forward, up], and whether it is one of those
const LOG = 0.34, LAYERS = [6, 5, 4, 3, 2];
const HOLD = {
  wood: { most: LAYERS.reduce((a, b) => a + b), at: k => { let row = 0; while (k >= LAYERS[row]) k -= LAYERS[row++]; return [0, (k - (LAYERS[row] - 1) / 2) * LOG * 2, row * LOG * 1.74]; } },
  'smoked fish': { most: 8, at: k => [0, 0, k * 0.34] },
  nets: { most: 10, at: k => [0, 0, k * 0.2] },
};
/** How many there are to a thing drawn, with `n` villagers. */
export const each = (good, n) => ({ wood: 14, 'smoked fish': 8, nets: 2 })[good] * Math.max(1, n / 30);
/** Everything of a kind there is: what the villagers have, what they have pledged, and what the bank holds. */
export function holdings(s) {
  const all = (key, i) => s.agents.reduce((n, a) => n + (a[key] || 0) + (a.locked?.[i] || 0), 0) + (s.bank?.goods?.[i] || 0);
  return { wood: all('wood', 1), nets: all('nets', 2), 'smoked fish': all('smoked', 3) };
}

/** `mesh(good, n)` makes an instanced mesh of so many of that thing. */
export function buildStores(mesh) {
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(0, 0, 0, 'YXZ'), V = new THREE.Vector3(), S = new THREE.Vector3(), tint = new THREE.Color();
  const rows = Object.entries(STACKS).map(([good, piles]) => {
    const { most, at } = HOLD[good], m = mesh(good, piles.length * most);
    piles.forEach((p, i) => {
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw), ground = Math.max(0.6, Math.min(heightAt(p.x, p.z), heightAt(p.x + s * p.dep * 0.35, p.z + c * p.dep * 0.35))) - 0.05;
      for (let k = 0; k < most; k++) {
        const [a, f, u] = at(k), j = i * most + k, r = q => rand(j, 140 + q) - 0.5, across = a + r(1) * (good === 'wood' ? 0.4 : 0.12), shade = 1 + r(2) * 0.26;
        M.compose(V.set(p.x + across * c + f * s, ground + u, p.z - across * s + f * c), Q.setFromEuler(E.set(0, p.yaw + r(3) * (good === 'wood' ? 0.05 : 0.16), 0)), S.setScalar(1));
        m.setMatrixAt(j, M); m.setColorAt(j, tint.setRGB(shade, shade, shade));
      }
    });
    m.count = 0; m.visible = false;
    return { good, m, room: piles.length * most, want: 0, shown: 0 };
  });
  const lay = r => { const n = Math.round(r.shown); if (n === r.m.count) return false; r.m.count = n; r.m.visible = n > 0; return true; };
  return {
    /** How many of each thing are on the screen, for the check. */
    drawn: () => Object.fromEntries(rows.map(r => [r.good, r.m.count])),
    room: Object.fromEntries(rows.map(r => [r.good, r.room])),
    /** `have`: how many there are of each good, among `n` villagers; null for none. `over`: seconds to get there in, or 0. */
    set(have, n, over) {
      let any = false;
      for (const r of rows) { r.want = Math.min(r.room, Math.floor((have?.[r.good] ?? 0) / each(r.good, n))); if (!(over > 0)) { r.shown = r.want; any = lay(r) || any; } }
      return any;
    },
    tick(dt, over) {
      let any = false;
      for (const r of rows) if (r.shown !== r.want) { const d = r.want - r.shown, step = Math.max(6, Math.abs(d) * 3) * dt / over; r.shown = Math.abs(d) <= step ? r.want : r.shown + Math.sign(d) * step; any = lay(r) || any; }
      return any;
    },
  };
}
