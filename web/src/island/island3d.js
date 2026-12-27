// <island-3d>: the island, as a scene that can be turned, one blob per agent.
//   * every villager moves on their OWN decision (src/island/pulse.js), never on the poll or
//     on a single "the round settled" flag. /state is still the truth, but only for villagers
//     who have not already moved on an event of their own.
//   * `follow(id)` puts the camera on one villager and keeps it there; `follow(null)` lets go.
//   * `inset`: the scene is a small picture beside the charts: the whole island or whoever is
//     followed, without labels, at a third of the frames. It takes no input and may be set at any time.
//   * `calm`: the title screen. The camera drifts, and with no village running a few
//     villagers stroll about for company.
//   * `hot`: the kind of place to draw a line round, while its name is pointed at outside the scene.
//   * `pad`: how much of the stage a panel covers, in pixels: [from the right, from the
//     bottom], negative for the left and the top. What is being looked at then stands in the
//     middle of what is left.
// It says what was clicked: "village:agent" and "village:place", each with an id as detail.
import * as THREE from 'three';
import { subscribe } from '../store.js';
import { subscribeActs, subscribeUpdates, subscribeRound } from './pulse.js';
import { BLOB } from './blob.js';
import { heightAt, inland, put, PIERS } from './land.js';
import { AREAS, groundAt } from './layout.js';
import { buildScenery } from './scenery.js';
import { crowd } from './crowd.js';
import { areaAt, buildOutlines } from './outline.js';
import { standing } from './town.js';
import { holdings } from './stores.js';

const FOV = 17;                                                  // a long lens: the back of the island is hardly smaller than the front
const HOME = { theta: -0.2, phi: 0.76, tall: 0.58, wide: 0.92 };   // where the island is seen from until somebody turns it: from higher up on a tall stage, lower on a wide one
const STILL = matchMedia('(prefers-reduced-motion: reduce)');
const VILLAGE = [12, 3, 0], CLOSE = 0.24, WIDE = 1.35, FOLLOW = 105;   // what a zoom closes in on; how far, as a share of the whole-island view; a villager's distance

const TEMPLATE_CSS = `
  :host, island-3d { display:block; position:absolute; inset:0; }
  .i3d-canvas { position:absolute; inset:0; cursor:grab; }
  .i3d-canvas:active { cursor:grabbing; }
  .i3d-none { position:absolute; inset:0; display:grid; place-items:center; padding:20px; color:var(--ink-2); }
  island-3d[hide-labels] .i3d-none { justify-items:end; }                       /* clear of the title screen's panel */
  .i3d-overlay { position:absolute; inset:0; pointer-events:none; overflow:hidden; transition:opacity .35s ease; }
  /* the title screen and the inset are pictures: no labels on them, and the inset is not to be turned */
  island-3d[hide-labels] .i3d-overlay, island-3d[inset] .i3d-overlay { opacity:0; visibility:hidden; }
  island-3d[inset] .i3d-canvas { pointer-events:none; }
  /* The name of whoever or whatever is pointed at or followed, set as the read-outs of the charts are.
     Nothing else is written over the scene: the names of the places are in the bar below it. */
  .i3d-tagline { position:absolute; left:0; top:0; z-index:2; opacity:0; padding:3px 9px; border:1px solid var(--line-strong); border-radius:var(--r); background:var(--deep); color:var(--ink); font-size:14px; line-height:20px; white-space:nowrap; will-change:transform; transition:opacity .12s; }
  .i3d-tagline.on { opacity:1; }
`;

class Island3D extends HTMLElement {
  connectedCallback() {
    if (this._booted) return;
    this._booted = true;
    const style = document.createElement("style");
    style.textContent = TEMPLATE_CSS;
    this.appendChild(style);
    this.canvasHost = document.createElement("div");
    this.canvasHost.className = "i3d-canvas";
    this.overlay = document.createElement("div");
    this.overlay.className = "i3d-overlay";
    this.appendChild(this.canvasHost);
    this.appendChild(this.overlay);
    this.areas = AREAS.map(a => ({ ...a, count: 0, shown: -1, countEl: {} }));
    this.areaById = new Map(this.areas.map(a => [a.id, a]));
    // agent id -> { id, x, z, job, dest, path, marketAt, marketUntil, mood, ...bodyOf(id) }
    // marketAt / marketUntil are that ONE villager's day at the market: they set off in
    // their own moment after the round settles and leave the moment their own next
    // decision lands. There is deliberately no global "everyone is at the market" flag
    // any more — that flag was what made the whole village turn in one lump.
    this.blobs = new Map();
    if (Object.hasOwn(this, 'inset')) { const on = this.inset; delete this.inset; this.inset = on; }   // set before this file had loaded
    this.round = null;
    this.speed = 30;                  // walking speed, world units a second
    // two name tags: whoever the pointer is on, and whoever is being followed
    const tagline = () => { const el = document.createElement("div"); el.className = "i3d-tagline"; this.overlay.appendChild(el); return el; };
    this.hoverTag = tagline(); this.followTag = tagline();
    this.names = new Map();
    this.pad ??= [0, 0]; this._pad = [0, 0];          // wanted, and eased toward
    this.look = { mix: 0, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0 };         // the followed villager, as the camera has them
    // Building the island holds the page up for a moment, so whatever is written over it is
    // let onto the screen first: once the village's state is in, and has been painted.
    const wait = subscribe(() => {
      if (this._waited) return;
      this._waited = true;
      requestAnimationFrame(() => setTimeout(() => { wait(); this.boot(); }));
    });
  }
  disconnectedCallback() {
    this._unsub?.();
    this._unsubActs?.();
    this._unsubUpdates?.();
    this._unsubRound?.();
    this._unsubNews?.();
    cancelAnimationFrame(this._raf);
    if (this.renderer) this.renderer.dispose();
  }

  get inset() { return !!this._inset; }
  /** A small picture, or the whole stage again: seen from the front, and then as the viewer had left it. */
  set inset(on) {
    if (!!on === this.inset) return;
    this._inset = !!on;
    this.toggleAttribute("inset", this.inset);
    this._lpAt = 0;
    const o = this.orbit;
    if (!o) return;
    if (on) { this._left = { theta: o.ttheta, phi: o.tphi === o.home ? null : o.tphi }; o.ttheta = HOME.theta; if (this.followed == null) o.tphi = o.home; }
    else if (this._left) { o.ttheta = this._left.theta; if (this._left.phi != null) o.tphi = this._left.phi; }
    this.resize();
    o.theta = o.ttheta; o.phi = o.tphi; o.r = this.reach(); this._pad = [...this.margin()];
  }
  margin() { return this.inset ? [0, 0] : this.pad; }
  // 0 while the village lives at its own pace, 1 when the island goes by as fast as it can: a villager is then
  // followed from further off and with a slower eye, and nobody is swung round them.
  rush() { return Math.min(1, Math.log(this.pace || 1) / 1.8); }
  // how far off the camera means to be
  reach() { const o = this.orbit; return this.followed != null ? (this.inset ? 74 : o.near) * (1 + 1.5 * this.rush()) : o.whole * (this.calm ? 1.12 : this.inset ? 1 : o.zoom); }

  /** Put the camera on one villager, or let go (null). */
  follow(id) {
    if (id === this.followed) return;
    const was = this.followed, o = this.orbit;
    this.followed = id;
    this._handled = 0;
    if (!o) return;                                    // still booting: boot() leaves it to loop()
    if (id != null && was == null) { this._before = { phi: o.tphi, theta: o.ttheta }; o.tphi = 0.98; o.near = FOLLOW; }
    if (id == null && this._before) { o.tphi = this._before.phi; o.ttheta = this._before.theta; this._before = null; }
  }

  // A budget as well as a cap: at 1.8 on a large display the island was shading sixteen
  // million pixels a frame. Small windows are untouched; only very big ones come down.
  pixelRatio() {
    const dpr = window.devicePixelRatio || 1;
    const px = Math.max(1, (this.clientWidth || 1) * (this.clientHeight || 1));
    return Math.min(1.8, dpr, Math.sqrt(4.2e6 / px));
  }

  async boot() {
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false }); }
    catch {                                            // no WebGL, or switched off: say so, and leave the rest of the page be
      this.canvasHost.className = "i3d-none";
      this.canvasHost.textContent = "This browser cannot draw the map.";
      return;
    }
    const scene = new THREE.Scene();
    this.scene = scene;

    this.camera = new THREE.PerspectiveCamera(FOV, 1, 20, 3000);
    // `whole` is the distance the whole island just fits at, and `middle` what is then looked at (see frame());
    // `zoom` is what the viewer has made of it, `near` how close a followed villager is seen
    this.orbit = { r: 0, theta: HOME.theta, phi: HOME.phi, ttheta: HOME.theta, tphi: HOME.phi, home: HOME.phi, zoom: 1, near: FOLLOW, whole: 600, middle: [0, 0, 0] };

    this.renderer = renderer;
    renderer.setPixelRatio(this.pixelRatio());
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    this.canvasHost.appendChild(renderer.domElement);
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";

    this.prepareCrowd();
    this.buildScenery();
    this.outline = buildOutlines(scene);
    this._frame = 0;
    this.bindInput();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(this);
    this.resize();
    this.loop();
    // The shared store polls /state and holds the one EventSource; a settled round reaches
    // us the moment it lands, and the scene keeps its last picture if the server goes away.
    this._unsub = subscribe(s => { this.apply(s); this.raise(s); });
    // …and every villager's own answer reaches us the moment THAT villager answers.
    this._unsubActs = subscribeActs(act => this.onAct(act));
    // Later news about a villager who has already acted (their shift arriving after their
    // first order, say) still moves that one villager — and only that one.
    this._unsubUpdates = subscribeUpdates(act => this.onAct(act));
    this._unsubRound = subscribeRound(e => this.settle(e.round, e.roundMs ?? e.ms));
  }





  /** The houses there are, those going up, what is in store and what is for sale, from /state. */
  raise(s) {
    if (!s) return;
    const V = this.scenery, born = !!s.agents?.length, village = born ? s.chain?.ledger : null;
    if (born && village === this._village && s.round < this._raised) return;               // an older answer than the last
    this._raised = s.round;
    // seconds for what has changed since the last look to be shown in; none for another village, or with nobody looking
    const over = born && village === this._village && !document.hidden && !STILL.matches ? 0.35 - 0.2 * this.rush() : 0;
    this._village = village;
    V.setWares(born ? s.market?.ladder : null);
    V.setStores(born ? holdings(s) : null, s.agents?.length, over);
    if (!born) { V.setTown(36); return V.setHouses([0, 1, 2].map(id => ({ id, done: 1 - id * 0.3 }))); }   // the title screen's picture of a village
    const { lived, bank } = standing(s);
    V.setTown(lived, bank, over);
    V.setHouses(s.agents.filter(a => a.building != null).map(a => ({ id: a.id, done: a.buildShifts ? a.building / a.buildShifts : 0, frame: this.blobs.get(a.id)?.st?.frame })), this.brief);
  }

  // Nothing that throws a shadow on the ground moves, villagers apart, so shadows are drawn once
  // and again only when something is built or stacked, a few times a second at most (scenery.js).
  bakeShadows() { this._bake = 2; }

  // How far back the whole island fits in what the panel leaves of the stage, and the point to look
  // at for it to sit in the middle, worked out from its outline as the camera has it.
  frame() {
    const w = this.clientWidth || 1, h = this.clientHeight || 1, o = this.orbit;
    const across = Math.max(80, w - Math.abs(this.margin()[0])), down = Math.max(80, h - Math.abs(this.margin()[1]));
    const T = Math.tan(FOV * Math.PI / 360), edge = this.inset ? 0.06 : across < 700 ? 0.02 : 0.09, tx = T * across * (1 - edge) / h, ty = T * down * (1 - edge) / h;
    const shape = across / down, share = v => Math.min(1, Math.max(0, v));
    const phi = HOME.phi + (HOME.tall - HOME.phi) * share((1.1 - shape) / 0.4) + (HOME.wide - HOME.phi) * share((shape - 1.2) / 0.6);
    if (o.tphi === o.home) { o.tphi = phi; if (!o.r) o.phi = phi; }
    o.home = phi;
    const ct = Math.cos(HOME.theta), st = Math.sin(HOME.theta), cp = Math.cos(phi), sp = Math.sin(phi);
    this._outline ??= [...Array.from({ length: 48 }, (_, i) => {
      const a = i / 48 * Math.PI * 2; let d = 110; while (inland(Math.cos(a) * d, Math.sin(a) * d) < 0) d--;
      return [Math.cos(a) * d, 0, Math.sin(a) * d];
    }), [-20, 33, -6], [-55, 9, 12], ...PIERS.map(p => { const [x, z] = put(p, 0, p.dep / 2); return [x, p.y, z]; })];
    const seen = this._outline.map(([x, y, z]) => [x * st - z * ct, y * sp - (x * ct + z * st) * cp, (x * ct + z * st) * sp + y * cp]);   // right, up, toward the camera
    let mx = 0, my = 0, r = 600;
    for (let k = 0; k < 12; k++) {
      let l = 1e9, R = -1e9, b = 1e9, t = -1e9, need = 0;
      for (const [x, y, z] of seen) {
        l = Math.min(l, (x - mx) / (r - z)); R = Math.max(R, (x - mx) / (r - z)); b = Math.min(b, (y - my) / (r - z)); t = Math.max(t, (y - my) / (r - z));
        need = Math.max(need, Math.abs(x - mx) / tx + z, Math.abs(y - my) / ty + z);
      }
      mx += (l + R) / 2 * r; my += (b + t) / 2 * r; r = need;
    }
    o.whole = r;
    o.middle = [mx * st - my * cp * ct, my * sp, -mx * ct - my * cp * st];
    if (!o.r) o.r = r * 1.05;
  }

  bindInput() {
    const el = this.renderer.domElement;
    let down = null, px = 0, py = 0;
    const at = e => { const r = el.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * this.clientWidth, (e.clientY - r.top) / r.height * this.clientHeight]; };
    el.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY, moved: false }; px = e.clientX; py = e.clientY; el.setPointerCapture(e.pointerId); this.hovered = null; });
    el.addEventListener("pointermove", (e) => {
      if (!down) { if (e.pointerType === "mouse") this._pointer = at(e); return; }
      if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) return;   // a click with a shaky hand
      down.moved = true;
      const o = this.orbit;
      o.ttheta += (e.clientX - px) * 0.006;
      o.tphi = Math.min(1.3, Math.max(0.12, o.tphi + (e.clientY - py) * 0.005));
      px = e.clientX; py = e.clientY;
      this._handled = performance.now();
    });
    el.addEventListener("pointerup", (e) => {
      const click = down && !down.moved; down = null;
      if (!click || this.calm || this.strolling) return;
      const id = this.villagerAt(...at(e));
      if (id != null) return void window.dispatchEvent(new CustomEvent("village:agent", { detail: id }));
      const place = this.placeAt(...at(e));
      if (place) window.dispatchEvent(new CustomEvent("village:place", { detail: place }));
    });
    el.addEventListener("pointercancel", () => { down = null; });
    el.addEventListener("pointerleave", () => { this._pointer = null; });
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      const o = this.orbit, k = 1 + Math.sign(e.deltaY) * 0.09;
      if (this.followed != null) o.near = Math.min(260, Math.max(60, o.near * k));
      else o.zoom = Math.min(WIDE, Math.max(CLOSE, o.zoom * k));
    }, { passive: false });
  }

  // A villager's middle, on the stage in pixels, and how tall they stand there.
  onStage(b, up = 1.3) {
    const v = this._stageV || (this._stageV = new THREE.Vector3()), cam = this.camera;
    const size = this.blobSize() * b.tall, y = (b.y ?? groundAt(b.x, b.z)) + size * up * 0.5;
    const far = Math.hypot(cam.position.x - b.x, cam.position.y - y, cam.position.z - b.z);
    v.set(b.x, y, b.z).project(cam);
    return { x: (v.x * 0.5 + 0.5) * this.clientWidth, y: (-v.y * 0.5 + 0.5) * this.clientHeight, wy: y, far, behind: v.z > 1,
             tall: size * 1.2 / (2 * far * Math.tan(cam.fov * Math.PI / 360)) * this.clientHeight };
  }
  // Life size close to, a third as big again with the whole island in view, so that a villager can still be read,
  // and a little more than that on a phone.
  blobSize() { return BLOB * (1 + (this.clientWidth < 600 && !this.inset && this.blobs.size < 50 ? 0.45 : 0.3) * Math.min(1, Math.max(0, this.orbit.r / this.orbit.whole - 0.3) / 0.6)); }
  // Is the island itself in the way?
  hidden(x, y, z) {
    const cam = this.camera.position;
    for (let t = 0.12; t < 0.94; t += 0.06)
      if (heightAt(cam.x + (x - cam.x) * t, cam.z + (z - cam.z) * t) > cam.y + (y - cam.y) * t + 1.2) return true;
    return false;
  }
  // Who is under the pointer: the nearest villager to it, within reach of a finger.
  villagerAt(x, y) {
    let best = null, bestD = Infinity;
    for (const b of this.blobs.values()) {
      const p = this.onStage(b);
      if (p.behind) continue;
      const d = Math.hypot(x - p.x, (y - p.y) * 0.8);
      if (d < Math.max(16, p.tall * 0.62) && d < bestD && !this.hidden(b.x, p.wy, b.z)) { best = b.id; bestD = d; }
    }
    return best;
  }

  // Which kind of place is under the pointer: down the line of sight until it meets the ground.
  placeAt(px, py) {
    const o = this.camera.position, d = (this._sight ||= new THREE.Vector3()).set(px / this.clientWidth * 2 - 1, 1 - py / this.clientHeight * 2, 0.5).unproject(this.camera).sub(o).normalize();
    if (d.y > -0.05) return null;
    for (let s = Math.max(0, (o.y - 36) / -d.y); s < 3000; s += 0.7) {
      const x = o.x + d.x * s, y = o.y + d.y * s, z = o.z + d.z * s;
      if (y <= groundAt(x, z)) return areaAt(x, z);
      if (y < 0) return null;
    }
    return null;
  }

  resize() {
    if (!this.renderer || !this.camera) return;
    const w = this.clientWidth || 1, h = this.clientHeight || 1;
    const want = this.pixelRatio();
    if (Math.abs(this.renderer.getPixelRatio() - want) > 0.01) this.renderer.setPixelRatio(want);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frame();
  }



  loop() {
    this._raf = requestAnimationFrame(this._tick || (this._tick = () => this.loop()));
    // Nothing to draw into, or nobody looking: skip the whole frame. (Browsers already
    // throttle rAF on a hidden tab, but not every host does, and a zero-sized canvas
    // still costs a full render.)
    if (document.hidden || !this.clientWidth || !this.clientHeight) { this._last = 0; return; }
    // A small picture beside the charts does not need every frame.
    if (this.inset) {
      const t = performance.now();
      if (t - (this._lpAt || 0) < 48) return;
      this._lpAt = t;
    }
    this._frame = (this._frame || 0) + 1;
    if (this._bake && !--this._bake) this.renderer.shadowMap.needsUpdate = true;
    const o = this.orbit, dt = Math.min(0.1, (performance.now() - (this._last || performance.now())) / 1000);
    const F = this.look, who = this.followed != null ? this.blobs.get(this.followed) : null;
    if (this.calm) o.ttheta = HOME.theta + (STILL.matches ? 0 : Math.sin(performance.now() * 5e-5) * 0.5);   // swaying, so the mountain never comes round to the front
    else if (this._calm) o.ttheta = HOME.theta;
    this._calm = this.calm;
    if (who) {
      // From the front, where the mountain is behind everybody, or as near to it as has no house or
      // tree in the way, unless the viewer has just turned it.
      if (this.pace > 3) this.steep = null;
      else if (this._frame % 20 === 0 || this._turned !== who) { this._turned = who; this._aside = this.turnFor(who, HOME.theta, o.tphi); }
      if (performance.now() - (this._handled || -1e9) > 12000) o.ttheta += (HOME.theta + (this._aside || 0) - o.ttheta) * Math.min(1, dt * 1.6);
      const y = (who.y ?? groundAt(who.x, who.z)) + 1.6;
      if (F.mix < 0.02) { F.x = who.x; F.y = y; F.z = who.z; F.u = F.v = F.w = 0; }
      const w = 10 - 5.5 * this.rush(), k = 1 / (1 + 2 * w * dt + w * w * dt * dt);      // drawn after them as by a spring, so the picture gathers speed and loses it smoothly
      F.u = (F.u + w * w * dt * (who.x - F.x)) * k; F.v = (F.v + w * w * dt * (y - F.y)) * k; F.w = (F.w + w * w * dt * (who.z - F.z)) * k;
      F.x += F.u * dt; F.y += F.v * dt; F.z += F.w * dt;
    }
    F.mix += ((who ? 1 : 0) - F.mix) * (1 - Math.exp(-dt * 3.2));
    if (!who && F.mix < 0.001) F.mix = 0;
    o.r += (this.reach() - o.r) * (1 - Math.exp(-dt * 5));
    o.theta += (o.ttheta - o.theta) * 0.12;
    o.phi += ((who && this.steep ? Math.min(o.tphi, this.steep) : o.tphi) - o.phi) * 0.12;
    const w0 = this.clientWidth || 1, h0 = this.clientHeight || 1;
    if (w0 !== this._w || h0 !== this._h) { this._w = w0; this._h = h0; this.resize(); }
    const cy = Math.cos(o.phi) * o.r, cr = Math.sin(o.phi) * o.r;
    // What the camera looks at, and so what a zoom closes in on: the middle of the island from far
    // out, sliding to the middle of the village as it comes in.
    const zk = Math.min(1, Math.max(0, (1 - o.r / o.whole) / 0.6)), ze = zk * zk * (3 - 2 * zk), mix = (a, b, k) => a + (b - a) * k;
    const [fx, fy, fz] = o.middle.map((v, i) => mix(mix(v, VILLAGE[i], ze), [F.x, F.y, F.z][i], F.mix));
    const ex = fx + Math.cos(o.theta) * cr, ez = fz + Math.sin(o.theta) * cr;
    this.camera.position.set(ex, Math.max(fy + cy, heightAt(ex, ez) + 3), ez);
    const P = this._pad;
    for (const i of [0, 1]) {
      const want = this.margin()[i];
      P[i] += (want - P[i]) * (1 - Math.exp(-dt * 5));
      if (Math.abs(P[i] - want) < 0.5) P[i] = want;
    }
    if (this.pad !== this._framed) { this._framed = this.pad; this.frame(); }
    if (P[0] || P[1]) this.camera.setViewOffset(w0, h0, P[0] / 2, P[1] / 2, w0, h0);
    else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    this.camera.lookAt(fx, fy, fz);
    this.camera.updateMatrixWorld(true);

    const now = performance.now();
    this.walk(Math.min(0.1, (now - (this._last || now)) / 1000), now);
    this.scenery.tick(dt, this.pace);
    this._last = now;

    if (!this.inset && !this.calm) {
      if (this._pointer && this._frame % 3 === 0) {
        this.hovered = this.strolling ? null : this.villagerAt(...this._pointer);
        this.pointedAt = this.strolling || this.hovered != null ? null : this.placeAt(...this._pointer);
        this.renderer.domElement.style.cursor = this.hovered != null || this.pointedAt ? "pointer" : "";
      } else if (!this._pointer) this.hovered = this.pointedAt = null;
      this.outline(this.pointedAt ?? this.hot ?? null);
      const tag = (el, id) => {
        const b = id != null && this.blobs.get(id), p = b && this.onStage(b, 2.9), on = !!p && !p.behind;
        el.classList.toggle("on", on);
        if (!on) return;
        if (el._id !== id) { el._id = id; el.textContent = this.names.get(id) ?? ""; }
        el._at = [p.x, p.y - 8];
        el.style.transform = `translate3d(${Math.round(p.x)}px,${Math.round(p.y - 8)}px,0) translate(-50%,-100%)`;
      };
      tag(this.followTag, who ? who.id : null);
      tag(this.hoverTag, this.hovered !== this.followed ? this.hovered : null);
      if (this.pointedAt && this._pointer) {                    // a place has no head to stand its name over: it goes by the pointer
        const el = this.hoverTag, [x, y] = this._pointer;
        el.classList.add("on"); el._id = null; el.textContent = this.areaById.get(this.pointedAt).name;
        el.style.transform = `translate3d(${Math.round(x)}px,${Math.round(y - 14)}px,0) translate(-50%,-100%)`;
      }
    } else this.outline(null);

    if (this.ring) {
      this.ring.visible = !!who;
      if (who) {
        this.ring.position.set(who.x, groundAt(who.x, who.z) + 0.12, who.z);
        this.ring.scale.setScalar(this.blobSize() * who.girth);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

Object.assign(Island3D.prototype, crowd, { buildScenery });
if (!customElements.get("island-3d")) customElements.define("island-3d", Island3D);
