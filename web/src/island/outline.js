// A thin line round the ground of every place of one kind, laid on the land. It says where a name
// belongs without anything being written on the scene. Also: which place a point of the ground is in.
import * as THREE from 'three';
import { PLACES, PIERS, from, put, heightAt } from './land.js';
import { TREES, WORKED } from './layout.js';

const M = 0.9, HALF = 0.17, DECK = 2.3;                          // room round the place, half the width of the line, a harbour's planks
// round the trees that are cut at a wood, keeping this far off their trunks: the hull of a ring about each
function wood(p, off = 2.6) {
  const pts = TREES.slice(0, WORKED).filter(t => t.site === p.id).flatMap(t => { const [a, f] = from(p, t.x, t.z); return Array.from({ length: 16 }, (_, i) => [a + Math.cos(i * Math.PI / 8) * off, f + Math.sin(i * Math.PI / 8) * off]); }).sort((u, v) => u[0] - v[0] || u[1] - v[1]);
  const half = list => { const h = []; for (const c of list) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (c[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (c[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(c); } return h.slice(0, -1); };
  return [...half(pts), ...half(pts.reverse())];
}
/** The corners of a place, [across, forward] in its own terms: its yard, its trees, or its quay with the piers. */
function corners(p) {
  const L = p.len / 2;
  if (p.area === 'forest') return wood(p);
  const F = p.dep / 2, m = p.area === 'docks' ? 0.35 : M, shape = [[-L - m, -F - m], [L + m, -F - m], [L + m, F + m]];
  if (p.area === 'docks') for (const q of PIERS.filter(q => Math.abs(q.yaw - p.yaw) < 1e-6).map(q => [from(p, q.x, q.z)[0], q]).sort((a, b) => b[0] - a[0]))
    shape.push([q[0] + q[1].len / 2 + m, F + m], [q[0] + q[1].len / 2 + m, F + q[1].dep + m], [q[0] - q[1].len / 2 - m, F + q[1].dep + m], [q[0] - q[1].len / 2 - m, F + m]);
  return [...shape, [-L - m, F + m]];
}
const SHAPES = PLACES.map(p => ({ p, shape: corners(p) }));
/** The kind of place there is at (x, z), or null. */
export function areaAt(x, z) {
  for (const { p, shape } of SHAPES) {
    const [a, f] = from(p, x, z); let inside = false;
    for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) { const [xi, yi] = shape[i], [xj, yj] = shape[j]; if (yi > f !== yj > f && a < (xj - xi) * (f - yi) / (yj - yi) + xi) inside = !inside; }
    if (inside) return p.area;
  }
  return null;
}

export function buildOutlines(scene) {
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }), lines = {};
  for (const area of new Set(PLACES.map(p => p.area))) {
    const pos = [], index = [];
    for (const { p, shape } of SHAPES) if (p.area === area) shape.forEach(([a0, f0], i) => {
      const [a1, f1] = shape[(i + 1) % shape.length], far = Math.hypot(a1 - a0, f1 - f0), ua = (a1 - a0) / far, uf = (f1 - f0) / far, n = Math.max(1, Math.ceil(far));
      for (let k = 0; k <= n; k++) {                              // a strip a unit at a time, so that it follows the land; a little long, to close the corners
        const t = -HALF + (far + 2 * HALF) * k / n;
        for (const s of [-HALF, HALF]) { const [x, z] = put(p, a0 + ua * t - uf * s, f0 + uf * t + ua * s); pos.push(x, area === 'docks' ? DECK + 0.12 : heightAt(x, z) + 0.2, z); }
        if (k) { const v = pos.length / 3 - 4; index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2); }
      }
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(index);
    lines[area] = new THREE.Mesh(g, material); lines[area].visible = false; scene.add(lines[area]);
  }
  /** Show the places of this kind, or none (null). */
  return area => { for (const [k, line] of Object.entries(lines)) line.visible = k === area; };
}
