// The villagers on the island: who is where, what they are walking to, and what they are doing there.
// Mixed into the scene element, so `this` is the element. work.js has the gestures, trail.js the walks.
//
// A village lives in rounds. A villager's own decision puts them to work at a place of their own; when
// the round settles they stop, and those whose trades went through, and who have the time, meet across a
// market counter. Everything shown comes from what the round reported: who traded what, who made what.
import * as THREE from 'three';
import { owns, setPopulation, subscribeRound } from './pulse.js';
import { rand, FACE_LOOKS, FACE_COLS, HAPPY, GRIN, SAD, moodOf, bodyOf, BLOB, blobParts } from './blob.js';
import { AREAS, MARKET, areaOf, stations, groundAt, put, PLOTS, HOUSE, ROOM } from './layout.js';
import { pathGap, stretch } from './land.js';
import { trail, distance, dry, free, keepOut, hiddenFrom, setHomes } from './trail.js';
import { startingPlaces } from './starts.js';
import { standing } from './town.js';
import { Things, lean, posture, tick, startClock, struck, hands, carry, layFish, setBoard, smoke, SWAP, clamp, span } from './work.js';

const STROLLERS = 26;                                            // the title screen's company
const GATHER = 14, SLOW = 14, FASTEST = 12;                      // getting up to speed and down from it, units a second squared; the quickest walk
const EDGE = 0.8;                                                // seconds in hand before the next round
const BRIEF = 4.2;                                              // a round shorter than this, in the crowd's seconds, is over before anybody has walked anywhere
// The island is a time-lapse of the village: a round takes about LIFE seconds to live through, and when the
// village gets through one sooner everybody walks and works that many times faster, up to MOST.
const LIFE = 6.6, MOST = 6, MOST_CALM = 2, HANDS = 6;           // HANDS: how much faster a gesture may go and still be seen
const STEP = 1 / 30, STEPS = 8, LONGEST = 0.055, DEAR = 5;                 // the crowd's time is taken in steps this long, this many a frame at most, each no longer than that; where a frame of it costs more than DEAR ms, in fewer
const LATELY = 1000;                                             // then: how long ago somebody can have done a job, in real ms, and still be shown at it
const STAY = 1800, ABROAD = 0.4;                                 // then: how long they stay at a place at least, in ms, and the share of them on the road at once
const REACH = 0.8, WALL = 0.75;                                  // how far somebody at a place can be nudged from it; how near a middle comes to a wall
const SQUEEZE = 0.82;                                            // how narrow a body goes to get by in a tight spot
// Before a first decision nobody has a job, so nobody is shown at one: they stand about the island, each
// in a paler shade of what they are best at.
const START = { id: 'start', name: '', tasks: [], x: 0, z: 0 };
const CELL = 4, SIDE = 48, HEAD = new Int16Array(SIDE * SIDE);    // who is near whom: the first in every square of ground, and the next after each
const cellAt = v => Math.max(0, Math.min(SIDE - 1, Math.floor(v / CELL) + SIDE / 2));
const STEEP = 0.6;                                               // the steeper look, from overhead
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const GOODS = { food: 'food', wood: 'wood', nets: 'nets', 'smoked fish': 'smoked fish' };   // what can be carried; a house cannot

export const crowd = {
  prepareCrowd() {
    // One pear of a body, instanced: every villager is the same lathe under its own matrix
    // (height, girth and lean from its id), so the whole village is one draw call. The face
    // is a patch of that same lathe, a hair proud of the skin, sharing the body's matrices
    // and picking its cell of a canvas-drawn atlas: mood across, the villager's own
    // features down. Hats and the like are modelled in the body's space too, so they take
    // the body's matrix as it is. The meshes themselves are built in syncBlobs().
    {
      // the body, the face patch, the face atlas and the hats are blob.js's (blobParts), so
      // the place card's lineup renders the very same model
      const parts = blobParts();
      this.blobGeo = parts.bodyGeo;
      this.blobMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0 });
      this.faceGeo = parts.faceGeo;

      const atlas = new THREE.CanvasTexture(parts.atlas);
      atlas.colorSpace = THREE.SRGBColorSpace;
      atlas.anisotropy = 4;
      this.faceMat = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.3, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
      this.faceMat.onBeforeCompile = (sh) => {
        sh.vertexShader = "attribute vec2 aFace;\n" + sh.vertexShader.replace("#include <uv_vertex>",
          `#include <uv_vertex>\n\tvMapUv = (vMapUv + aFace) * vec2(${(1 / FACE_COLS).toFixed(6)}, ${(1 / FACE_LOOKS).toFixed(6)});`);
      };

      const std = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0 });
      this.extras = parts.extras.map(e => ({ mat: std(e.color), geo: e.geo }));
    }
    // one linear colour per area, worked out once: `new Color().set("#1f9fb5")` per blob
    // per frame was a hundred string parses and sRGB conversions a frame for nothing
    this.areaRGB = new Map(AREAS.map(a => { const col = new THREE.Color(a.color); return [a.id, [col.r, col.g, col.b]]; }));
    this.pale = new Map([...this.areaRGB].map(([id, c]) => { const grey = (c[0] + c[1] + c[2]) / 3; return [id, c.map(v => v * 0.7 + (grey * 0.6 + 0.2) * 0.3)]; }));
    this.beat = 0;
    this.clock = 0; this.slow = 0;                               // the crowd's own time, in ms, and the same with no more haste than hands can make
    this.cost = 0; this.pace = this.haste = this.near = this.legs = 1;                                  // how many times faster than life it runs, and where that is heading
    this._unsubNews = subscribeRound(e => this.onRound(e));      // ahead of the scene's own, which only has the round's number
  },

  /** /state: the truth, for first load, reconnection and drift, never a starting gun. */
  apply(s) {
    if (!s) return;                                    // server down: keep the last picture
    if (!s.agents?.length) { this.stroll(); return; }
    // a village is known by its ledger; an answer that is a few rounds behind the news is only late
    const ledger = s.chain?.ledger, other = ledger !== this.ledger;
    this._late = !other && s.round < this.round;
    if (this.strolling || s.agents.length !== this.blobs.size || other) {
      this.strolling = false; this.ledger = ledger; this.round = null; this.next = 0; this._late = false; this.took = 0;
      this.blobs.clear(); this.names.clear();
      for (const a of s.agents) { const b = newcomer(a.id, areaOf(a.job) || START, a.job); b.born = areaOf(bestAt(a.skills)) ?? AREAS[a.id % 3]; this.blobs.set(a.id, b); }
      this.settled(s);
      this.syncBlobs();
      this.gather();
      for (const b of this.blobs.values()) this.seat(b);
    }
    // the rounds a scripted village is set to make a minute, or how long one has been taking; a guess before there has been any
    if (s.paused || s.running === false) this.haste = this.near = this.legs = 1;
    else if (s.speed?.perMinute > 0) this.hurry(this.took = 60000 / s.speed.perMinute);
    else if (s.round > 0) this.hurry(s.roundMs);
    this.settled(s);
    this.over = s.running === false;                   // the run has ended: nobody is at work any more
    setPopulation(s.agents.length);
    if (!this._late) this.settle(s.round);             // before anybody's work is read: that is the new round's
    for (const a of s.agents) {
      const b = this.blobs.get(a.id);
      if (!b) continue;
      b.mood = moodOf(a);
      b.weak = b.mood === SAD ? 1 : a.hunger > 0 ? 0.5 : 0;
      this.names.set(a.id, a.name);
      if (b.job.id === 'site' && b.st.frame !== (this.scenery?.frameOf?.(b.id) ?? b.st.frame) && this.free(b)) this.move(b);      // the house has only now been drawn
      // A villager whose own news we already hold, shown or still waiting for its slot, is
      // left alone. Without this the poll lands in the middle of a staggered burst and sets
      // the whole village at once: the very lump the stagger is breaking up.
      if (!owns(a.id) && !this._late) { if (areaOf(a.activity)) this.told(b, a.activity); else b.busy = false; }
    }
  },

  /** The plots with a house on them are walked round. */
  settled(s) { const { lived, bank } = standing(s); setHomes(this.homes = Math.min(PLOTS.length, lived + bank), this.scenery?.town.homes); },

  /** A round takes `ms` now: how fast the island has to go by for everybody to keep up with it, and whether they can. */
  hurry(ms) {
    if (!(ms > 0)) return;
    this.haste = clamp(LIFE * 1000 / ms, 1, calm.matches ? MOST_CALM : MOST);
    this.near = clamp(ms * this.haste / 1000 / LIFE * 2 - 1);      // 1 with time to walk anywhere, 0 when only the nearest place will do
    this.legs = calm.matches ? 1 : 1.5 - this.near / 2;                             // and everybody quicker on their feet for it
    this.brief = ms * this.haste < BRIEF * 1000;
    if (this.brief) this.next = 0;
  },

  /** No village: a few villagers about their business by themselves, for the title screen. */
  stroll() {
    if (this.strolling) return;
    this.strolling = true; this.over = false; this.haste = this.near = this.legs = 1; this.brief = false; setHomes(this.homes = 36);
    this.blobs.clear(); this.names.clear(); this.round = null; this.next = 0;
    for (let id = 0; id < STROLLERS; id++) {
      const b = newcomer(id, AREAS[id % AREAS.length]);
      b.mood = id % 4 ? HAPPY : GRIN; b.busy = true;
      b.restless = this.clock + 4000 + rand(id, 31) * 40000;
      this.blobs.set(id, b);
    }
    this.syncBlobs();
    for (const b of this.blobs.values()) this.seat(b);
  },

  // ---- places ----------------------------------------------------------------------------
  // Every job is done at several sites round the island. Everybody has one place at one of them for as
  // long as they keep the job, and nobody shares one.
  layPosts(n) {
    // Every place with work to do comes first, everywhere; those who can only look on get what ground is left.
    const laid = [];
    this.posts = new Map(AREAS.map(a => [a.id, []]));
    for (const works of [true, false]) for (const a of AREAS) for (const s of stations(a.id, n + 12))
      if (!!s.tool === works && free(s.x, s.z, works ? 0.75 : 1) && (works || pathGap(s.x, s.z) > 0.9) && laid.every(o => Math.hypot(o.x - s.x, o.z - s.z) > ROOM)) {
        laid.push(s); this.posts.get(a.id).push({ ...s, area: a, who: null, mate: null, far: 0, low: [s.at[0], groundAt(s.at[0], s.at[2]) + 0.3, s.at[2]] });
      }
    // and before every house there is room for somebody with nothing to do
    this.doors = PLOTS.map((p, home) => { const [x, z] = put(p, 0, HOUSE.dep * p.size / 2 + 1.5); return { x, z, yaw: p.yaw, tool: null, at: [x, 0, z], site: 'homes', home, area: MARKET, who: null, mate: null, far: 0 }; })
      .filter(d => dry(d.x, d.z) && free(d.x, d.z, 1) && laid.every(o => Math.hypot(o.x - d.x, o.z - d.z) > ROOM) && PLOTS.every((p, i) => i === d.home || Math.hypot(p.x - d.x, p.z - d.z) > 3));
    // market places that face one another across the same counter
    this.pairs = [];
    const m = this.posts.get(MARKET.id);
    for (const p of m) if (p.tool === 'trade' && !p.mate) {
      const q = m.find(o => o !== p && !o.mate && o.tool === 'trade' && Math.hypot(o.at[0] - p.at[0], o.at[2] - p.at[2]) < 2 && Math.cos(o.yaw - p.yaw) < -0.5);
      if (q) { p.mate = q; q.mate = p; this.pairs.push(p); }
    }
    // each builder's boards lie within a few steps, clear of the frames and everyone else; where there
    // is no room for a pile they work at the frame with their hands
    const site = this.posts.get('site') ?? [], taken = [];
    for (const p of site) if (p.tool === 'build') { p.tool = 'fit'; for (let k = 0; k < 40; k++) {
      const r = 3.4 + Math.floor(k / 10) * 0.8, a = p.yaw + Math.PI + (k % 2 ? 1 : -1) * Math.ceil((k % 10) / 2) * 0.45, x = p.x + Math.sin(a) * r, z = p.z + Math.cos(a) * r;
      if (!(dry(x, z) && free(x, z, 1.5) && PLOTS.every(o => Math.hypot(o.x - x, o.z - z) > 3.2) && [0.3, 0.6].every(t => free(p.x + (x - p.x) * t, p.z + (z - p.z) * t)) && site.every(o => o === p || Math.hypot(o.x - x, o.z - z) > 2.4) && taken.every(o => Math.hypot(o.x - x, o.z - z) > 2.6))) continue;
      p.tool = 'build'; p.pile = { x: x + Math.sin(a) * 0.5, z: z + Math.cos(a) * 0.5, yaw: a };
      p.fetch = { x: x - Math.sin(a) * 1.1, z: z - Math.cos(a) * 1.1, yaw: a };
      taken.push({ x, z });
      break;
    } }
  },
  /**
   * A place at their job, at the site that is the shortest walk away. One where nobody is working yet
   * goes first, if they can be there before the round is out, and a full one last.
   */
  take(b, area) {
    const own = area.id === 'site' ? this.scenery?.frameOf?.(b.id) : undefined, come = b.x !== undefined;     // a builder's own house
    const left = this.next ? (this.next - this.clock) / 1000 - EDGE - 1 : 5, reach = left * (quickest(b) - 1.5), sites = new Map();
    const look = (p, k) => {
      let s = sites.get(p.site); if (!s) sites.set(p.site, s = { held: 0, room: 0, best: null, d: Infinity });
      if (p.tool) { s.room++; if (p.who !== null) s.held++; }
      if (p.who !== null) return;
      // someone passing the time keeps off the counters where others trade
      const d = (come ? Math.hypot(p.x - b.x, p.z - b.z) : k * 0.01) + (area !== MARKET ? p.tool ? 0 : 500 : p.mate ? 200 : 0) + (own !== undefined && p.frame !== own ? 1000 : 0) + (p.task && p.task !== b.task ? 2000 : 0) + (p.shore ? 26 : 0);     // the piers before the beach
      if (d < s.d) { s.d = d; s.best = p; }
    };
    this.posts.get(area.id).forEach(look);
    if (area === MARKET) for (const d of this.doors) if (d.home < this.homes) look(d, 100);
    let best = null, bd = Infinity;
    for (const s of sites.values()) if (s.best) {
      const p = s.best, full = s.room ? s.held / s.room : 0.3, walk = come ? stretch(b.x, b.z, p.x, p.z) : 0;
      const d = walk + (full * 25 - (s.room && !s.held && walk < reach ? 60 : 0)) * this.near + s.d - (come ? Math.hypot(p.x - b.x, p.z - b.z) : 0);
      if (d < bd) { bd = d; best = p; }
    }
    if (!best) for (const l of this.posts.values()) for (const p of l) if (p.who === null && !p.tool) best ??= p;    // no room left there: they look on from wherever there is some
    if (best) best.who = b.id;
    return best ?? this.posts.get(area.id)[0];
  },
  /** Places all over the island for whoever has no job yet. */
  gather() {
    const idle = [...this.blobs.values()].filter(b => b.job === START);
    if (!idle.length) return;
    const work = []; for (const l of this.posts.values()) for (const p of l) if (p.tool) work.push(p);
    this.starts = startingPlaces(idle.length, work).map(p => ({ ...p, tool: null, at: [p.x, 0, p.z], site: 'start', area: START, who: null, mate: null, far: 0 }));
    idle.forEach((b, i) => { if (this.starts[i]) (b.st = this.starts[i]).who = b.id; });
  },
  seat(b) {
    const p = b.st = b.goal = b.here = b.st ?? this.take(b, b.job);
    b.x = b.nx = b.wx = p.x; b.z = b.nz = b.wz = p.z; b.yaw = p.yaw; b.y = groundAt(p.x, p.z); b.grip = p.tool && p.tool !== 'trade' ? 1 : 0;
    startClock(b, p.tool); b.clock = b.own * 6;
  },
  /** They have taken this job on. In a hurry it is one of several in a second, and they are shown at what they mostly do. */
  told(b, task) {
    const now = performance.now(), d = b.did[task] ??= { at: -1e9, much: 0 };
    d.much = d.much * Math.exp((d.at - now) / LATELY) + 1; d.at = now;
    this.assign(b, this.brief ? this.mostly(b, now) : task);
  },
  /** While they still do the job they are at, that one; when it is a second since they last did, the one they have done most of since. */
  mostly(b, now) {
    if (b.job !== START && now - (b.did[b.task]?.at ?? -1e9) < LATELY) return b.task;
    let best = b.task, most = 0;
    for (const task in b.did) { const d = b.did[task], much = d.much * Math.exp((d.at - now) / LATELY); if (now - d.at < LATELY && much > most) { most = much; best = task; } }
    return best;
  },
  /** This is their work now. */
  assign(b, task) {
    const area = areaOf(task);
    if (!area) return;
    b.busy = true; b.then = null;
    if (area === b.job && (!b.st.task || b.st.task === task)) { b.task = task; return; }
    if (!this.free(b)) { b.then = task; return; }
    b.task = task; b.job = area;
    this.move(b);
  },
  // When rounds go by faster than anybody can walk, a villager finishes the walk they are on and stays at a
  // place a moment before the next: what they mostly do by then is where they go. No more than so many of
  // the village are on the road at once, or the piers would choke, and whoever has waited longest goes next.
  free(b) { return !this.brief || b.job === START || this.turn === b; },
  whoseTurn(now) {
    this.turn = null;
    if (!this.brief) return;
    let afoot = 0;
    for (const b of this.blobs.values()) if (b.path && !b.leg) afoot++; else if (b.then && b.here && !b.deal && now > b.stay && !(this.turn?.stay <= b.stay)) this.turn = b;
    if (afoot > Math.max(2, this.blobs.size * ABROAD)) this.turn = null;
  },
  move(b) {
    if (b.st.who === b.id) b.st.who = null;
    b.st = this.take(b, b.job);
    b.leave = Math.max(b.leave, this.clock + rand(b.id + this.beat, 9) * (b.here?.area === START ? 700 : 120));
  },

  // ---- the round -------------------------------------------------------------------------
  /** One villager's own decision has landed: this is the only thing that puts them to work. */
  onAct(act) {
    const b = this.blobs.get(act.id);
    if (b && act.task) this.told(b, act.task);
  },
  /** A round settled: everybody's shift is over until they have made up their mind about the next. */
  settle(round) {
    if (typeof round !== 'number' || !this.blobs.size) return false;
    const first = this.round === null;
    if (!first && round <= this.round) return false;
    this.round = round; this.beat++;
    if (first) return false;
    for (const b of this.blobs.values()) { b.busy = this.brief && b.job !== START; b.made = null; if (b.deal) this.endDeal(b); }
    return true;
  },
  /** The round's own news, with what each villager made and what they bought and sold. */
  onRound(e) {
    if (this.strolling) return;
    if (e.roundMs > 0) this.hurry(this.took = this.took > 0 ? Math.min(3 * e.roundMs, 2 * this.took, this.took * 0.6 + e.roundMs * 0.4) : e.roundMs);     // one slow round is not a slow village
    if (!this.settle(e.round)) return;
    const R = (e.roundMs || 0) / 1000 * this.haste;              // in the crowd's own seconds, as everything here is
    this.next = R > 0 && !this.brief ? this.clock + R * 1000 : 0;
    if (this.brief) return;
    for (const a of e.agents ?? []) {
      const b = this.blobs.get(a.id), made = b && a.made && Object.keys(a.made)[0];
      if (!made) continue;
      b.made = GOODS[made] ?? null;
      if (b.here === b.st && b.st.tool === 'cast' && made === 'food') b.landing = true;     // the catch comes in
    }
    this.meet(e.trades ?? [], R);
  },
  /**
   * Buyers and sellers of the same good meet over a counter, as many as have the time: there, across,
   * and back at work before the next round. In a short round that is only those who work close by, in a
   * very short one nobody, and nobody goes twice running.
   */
  meet(trades, R) {
    if (!(R > 4) || !this.pairs.length) return;
    const now = this.clock, hub = p => this.pairs.reduce((a, q) => Math.hypot(q.x - p.x, q.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? q : a), can = new Map(), limit = R - 0.2;
    const time = (b, d) => d / (quickest(b) - 0.4) + 0.6;
    const okay = b => {
      if (can.has(b)) return can.get(b);
      if (!b.st.far) { const h = hub(b.st); b.st.far = distance(b.st.x, b.st.z, h.x, h.z); }
      const t = b.here === b.st && b.st.area !== MARKET && b.went !== this.beat - 1 && time(b, b.st.far) * 2 + 0.2 + SWAP <= limit && time(b, b.st.far);
      can.set(b, t);
      return t;
    };
    let left = Math.min(this.pairs.length, Math.ceil(this.blobs.size * (R < 10 ? 0.1 : 0.2)));
    const names = Object.keys(GOODS), turn = this.beat;
    for (let k = 0; k < names.length && left > 0; k++) {
      const good = names[(k + turn) % names.length];
      const who = side => trades.filter(t => t.good === good && t.side === side).map(t => this.blobs.get(t.agent))
        .filter(b => b && !b.deal && okay(b)).sort((a, b) => rand(a.id + turn, 5) - rand(b.id + turn, 5));
      const sells = who('sell'), buys = who('buy').filter(b => !sells.includes(b));
      for (let i = 0; i < Math.min(sells.length, buys.length) && left > 0; i++) {
        const a = sells[i], b = buys[i], ta = can.get(a), tb = can.get(b);
        let post = null, bd = Infinity;
        for (const p of this.pairs) if (p.who === null && p.mate.who === null) {
          const d = Math.hypot(p.x - a.x, p.z - a.z) + Math.hypot(p.mate.x - b.x, p.mate.z - b.z);
          if (d < bd) { bd = d; post = p; }
        }
        if (!post) return;
        post.who = a.id; post.mate.who = b.id; left--;
        const mid = [(post.at[0] + post.mate.at[0]) / 2, (post.at[1] + post.mate.at[1]) / 2, (post.at[2] + post.mate.at[2]) / 2];
        const by = now + (Math.max(ta, tb) + 3) * 1000, wait = rand(a.id + turn, 6) * 300;
        a.deal = { post, mate: b, good, sells: true, mid, by, t: -1, over: false };
        b.deal = { post: post.mate, mate: a, good, sells: false, mid, by, t: -1, over: false };
        a.went = b.went = this.beat;
        a.leave = now + wait + Math.max(0, tb - ta) * 800; b.leave = now + wait + Math.max(0, ta - tb) * 800;   // so neither stands waiting long
      }
    }
  },
  endDeal(b) {
    if (b.deal.post.who === b.id) b.deal.post.who = null;
    b.deal = null;
  },

  // One instance per blob, rebuilt when the village changes size; the matrices, colours
  // and faces are written every frame in walk(). The face mesh reads the body's matrices.
  syncBlobs() {
    if (!this.blobGeo) return;
    const n = this.blobs.size;
    if (!this.ring) {                                  // drawn round the feet of whoever is being followed
      this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.84, 48).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false }));
      this.ring.visible = false;
      this.scene.add(this.ring);
    }
    for (const m of this.blobMeshes || []) { this.scene.remove(m); m.dispose(); }
    this.face?.geometry.dispose();
    this.blobMeshes = [];
    this.body = this.face = null;
    this._facesSent = false;
    if (!n) return;
    const add = (geo, mat, count) => {
      const m = new THREE.InstancedMesh(geo, mat, count);
      m.frustumCulled = false;
      this.scene.add(m); this.blobMeshes.push(m);
      return m;
    };
    this.body = add(this.blobGeo, this.blobMat, n);
    this.body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
    this.face = add(this.faceGeo.clone(), this.faceMat, n);
    this.face.instanceMatrix = this.body.instanceMatrix;
    this.face.geometry.setAttribute("aFace", new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2));
    const counts = this.extras.map(() => 0);
    for (const b of this.blobs.values()) if (b.extra >= 0) b.extraAt = counts[b.extra]++;
    this.extraMeshes = this.extras.map((e, k) => counts[k] ? add(e.geo, e.mat, counts[k]) : null);
    this.things?.dispose();
    this.things = new Things(this.scene, n);
    this.layPosts(n);
  },

  /**
   * How far round from `theta` the camera has to be to have villager b in sight, past houses, trees and
   * the mountain: as little as will do from where it is, or from where the viewer has just put it.
   * Among trees, where no small turn helps, it looks down more steeply for a while (`steep`).
   */
  turnFor(b, theta, phi) {
    if (this._seen !== b || performance.now() - (this._handled || -1e9) < 12000) { this._seen = b; this._turn = this.orbit.ttheta - theta; }
    const now = performance.now(), seen = (phi, tries) => {
      for (let k = 0; k < tries; k++) { const a = this._turn + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.35; if (!hiddenFrom(b.x, b.y, b.z, theta + a, phi)) { this._turn = a; return true; } }
      return false;
    };
    if (now > (this._level || 0) || !seen(STEEP, 7)) {
      this.steep = null;
      if (!seen(phi, 7) && (seen(STEEP, 7) || !seen(phi, 19) && seen(STEEP, 19))) { this.steep = STEEP; this._level = now + 4000; }
    }
    return this._turn;
  },

  // ---- every frame -----------------------------------------------------------------------
  // Set off along a trail to `post`. `quickly`: the seconds they have for it, if there is a hurry.
  setOff(b, post, straight) {
    const now = this.clock;
    if (!straight) {
      const from = b.here;
      if (b.deal && b.goal === b.deal.post) { if (b.deal.sells) b.load = b.deal.good; }
      else if (from === null || from.area !== post.area) b.load ??= b.made;            // they take along what they made
      b.made = null; b.here = null; b.leg = 0; b.landing = b.caught = false;
    }
    const k = Math.min(2.2, b.v * 0.3), dir = b.v > 2 && (post.x - b.x) * b.dx + (post.z - b.z) * b.dz > 0 ? [b.dx * k, b.dz * k] : null;
    b.path = trail(b.x, b.z, post.x, post.z, 0.25 + 0.6 * b.own, dir, straight);
    b.s = 0; b.wide = 1; b.sw = b.swv = b.off = 0; b.nx = b.x; b.nz = b.z; b.ox = b.oz = 0; b.jam = 0;
    if (!dir) b.v = 0;
    const pace = straight ? 5 : b.pace * this.legs * (1 - 0.16 * b.weak), spare = this.next ? (this.next - now) / 1000 - (b.deal && !b.deal.over ? SWAP + 1.2 + b.st.far / 10 : EDGE + 1) : this.brief ? 0 : 99;
    b.go = straight ? pace : clamp(spare > 0.5 ? b.path.len / spare : 99, pace, quickest(b) * this.legs);
  },

  // Walkers see others coming: they fall in behind someone going the same way at a fair pace and step
  // to one side of anyone else, in good time. What they do not see coming, collide() settles.
  giveWay() {
    const all = this._all;
    for (let p = 0; p < all.length; p++) {
      const A = all[p];
      if (!A.path) continue;
      A.cap = 99; let want = 0, side = A.ox * -A.dz + A.oz * A.dx + A.off;                   // side: how far to the right of their line they are
      for (let q = 0; q < all.length; q++) {
        const B = all[q], x = B.x - A.x, z = B.z - A.z;
        if (x > 9 || x < -9 || z > 9 || z < -9 || p === q) continue;
        const f = x * A.dx + z * A.dz, room = A.r + B.r + 0.12;
        if (f < -room || f > room + 5.5) continue;
        const l = z * A.dx - x * A.dz + side;                                                  // l: how far to the right of that line the other is
        if (l > room || l < -room) continue;
        if (B.path && B.dx * A.dx + B.dz * A.dz > 0.4 && (f <= 0 || B.v > A.go * 0.5)) { if (f > 0) A.cap = Math.min(A.cap, Math.max(1.2, B.v + (f - room * 1.05) * 2.5)); continue; }
        if (f > 0 && l < room - 0.3 && l > 0.3 - room) A.cap = Math.min(A.cap, (B.path ? 6 : 3) * this.legs + Math.max(0, f - room) * 5);       // not clear of them yet: slower
        const to = A.sw > 0.15 ? l + room : A.sw < -0.15 ? l - room : l > 0 ? l - room : l + room, near = clamp((room + 5.5 - f) / 2.5) * clamp((f + room) / 1.2);
        if (Math.abs(to * near) > Math.abs(want)) want = clamp(to * near, -2.8, 2.8);
      }
      A.want = want;
    }
  },

  /**
   * Nobody goes through anybody. Everyone has a place they mean to be (nx, nz: on their line, or at their
   * work) and how far the others have pushed them from it (ox, oz), which wears off. Bodies in contact part
   * by weight: those on foot give way and slide round, those at work budge a little and come back.
   */
  collide(dt) {
    const all = this._all, n = all.length, half = this._zoom * 0.49;
    if (!this._next || this._next.length < n) { this._next = new Int16Array(n); this._near = new Int16Array(n * 60); }
    const next = this._next, near = this._near;
    HEAD.fill(-1);
    for (let i = 0; i < n; i++) {
      const b = all[i], tight = b.jam > 0.3 || b.press;
      b.slim += clamp((tight ? SQUEEZE : 1) - b.slim, -1.4 * dt, 0.5 * dt); b.press = false;
      b.r = half * b.girth * b.slim;
      const wear = Math.exp(-dt * (b.path ? 2.5 : 4)); b.ox *= wear; b.oz *= wear;
      b.wx = b.x; b.wz = b.z; b.x = b.nx + b.ox; b.z = b.nz + b.oz;
      const far = Math.hypot(b.ox, b.oz) / REACH;
      b.m = b.path ? b.jam > 0.4 ? 0.1 + b.own * b.own * 2 : 1 : (b.deal ? 0.1 : b.job === START ? 0.5 : 0.22) * Math.max(0.04, 1 - far * far);
      const c = cellAt(b.z) * SIDE + cellAt(b.x); next[i] = HEAD[c]; HEAD[c] = i;
    }
    let k = 0;
    for (let i = 0; i < n; i++) {
      const A = all[i], cx = cellAt(A.x), cz = cellAt(A.z);
      for (let v = Math.max(0, cz - 1); v <= Math.min(SIDE - 1, cz + 1); v++) for (let u = Math.max(0, cx - 1); u <= Math.min(SIDE - 1, cx + 1); u++)
        for (let j = HEAD[v * SIDE + u]; j >= 0; j = next[j]) if (j > i && k < near.length - 1) {
          const B = all[j], x = A.x - B.x, z = A.z - B.z, r = A.r + B.r + 0.5;
          if (x * x + z * z < r * r) { near[k++] = i; near[k++] = j; }
        }
    }
    for (let turn = 0; turn < (this.cost > DEAR ? 4 : 6); turn++) {
      for (let p = 0; p < k; p += 2) {
        const A = all[near[p]], B = all[near[p + 1]], r = (A.r + B.r) * (A.ghost > 0 || B.ghost > 0 ? 0.78 : 1); let x = A.x - B.x, z = A.z - B.z, d = Math.hypot(x, z);
        if (d >= r) continue;
        if (d < 1e-3) { x = Math.sin(A.phase); z = Math.cos(A.phase); d = 1; }
        x /= d; z /= d;
        const deep = r - Math.min(d, r), a = A.m / (A.m + B.m);
        if (A.jam > 0.4) B.press = true; if (B.jam > 0.4) A.press = true;
        A.x += x * deep * a; A.z += z * deep * a; B.x -= x * deep * (1 - a); B.z -= z * deep * (1 - a);
        if (turn < 2) { this.slide(A, B, x, z, dt); this.slide(B, A, -x, -z, dt); }
      }
      for (let i = 0; i < n; i++) {
        const b = all[i];
        if (!b.path && !b.leg) { const x = b.x - b.nx, z = b.z - b.nz, d = Math.hypot(x, z); if (d > REACH) { b.x = b.nx + x / d * REACH; b.z = b.nz + z / d * REACH; } }
        if (b.x === b.nx && b.z === b.nz) continue;
        keepOut(b, b.path ? 0.55 : WALL);
        if (!dry(b.x + (b.x - b.nx) * 0.3, b.z + (b.z - b.nz) * 0.3)) {            // at the water's edge: along it if that will do, or not at all
          if (dry(b.x, b.wz)) b.z = b.wz; else if (dry(b.wx, b.z)) b.x = b.wx; else if (dry(b.wx, b.wz)) { b.x = b.wx; b.z = b.wz; } else { b.x = b.nx; b.z = b.nz; }
        }
      }
    }
    for (let i = 0; i < n; i++) {
      const b = all[i]; let x = b.x - b.wx, z = b.z - b.wz; const d = Math.hypot(x, z), most = (b.path ? 13 * this.legs : 3.5) * dt;
      if (d > most) { x *= most / d; z *= most / d; }
      const u = x - b.gx * dt, w = z - b.gz * dt, jolt = Math.hypot(u, w), soft = 240 * this.legs * dt * dt;      // nor does a bump stop anybody dead
      if (jolt > soft && dt > 0) { x = b.gx * dt + u * soft / jolt; z = b.gz * dt + w * soft / jolt; }
      if (dt > 0) { b.gx = x / dt; b.gz = z / dt; }
      b.x = b.wx + x; b.z = b.wz + z;
      if (!dry(b.x, b.z) && dry(b.wx, b.wz)) { b.x = b.wx; b.z = b.wz; b.gx = b.gz = 0; }
      b.ox = b.x - b.nx; b.oz = b.z - b.nz;
      if (b.ghost > 0) b.ghost -= dt;
      if (!b.path) { b.jam = 0; continue; }
      const on = dt > 0 ? (x * b.dx + z * b.dz) / dt : b.v, back = -(b.ox * b.dx + b.oz * b.dz);
      if (back > 0) {                                              // held up: they are only as far along as they have got
        const k = Math.min(back, b.s); b.s -= k; b.nx -= b.dx * k; b.nz -= b.dz * k; b.ox += b.dx * k; b.oz += b.dz * k;
        b.v = Math.min(b.v, Math.max(0.8, on + 0.6));
      }
      const was = b.jam;
      b.jam = on < 0.9 && b.off0 < 0.8 ? b.jam + dt : Math.max(0, b.jam - dt * 1.5);
      if (b.jam === 0) b.way = 0; else if (was < 0.9 && b.jam >= 0.9) b.way = -b.way;
      if (b.jam > 2.2 && !b.leg) { const g = b.go; b.tries++; this.setOff(b, b.goal); b.go = g; b.jam = 0.5; if (b.tries > 1) b.ghost = 1.2; }
    }
  },
  // Walking into somebody head on, A goes round: past whichever side they are already on, or the right,
  // and if that gets them nowhere, the other.
  slide(A, B, x, z, dt) {
    if (!A.path || x * A.dx + z * A.dz > -0.35 || B.path && B.jam < 0.4 && B.dx * A.dx + B.dz * A.dz > 0.3) return;
    if (!A.way) A.way = x * -A.dz + z * A.dx < -0.08 ? -1 : 1;
    const k = Math.min(A.go, 9) * 0.45 * dt * A.way;                // at right angles to the line between the two
    A.x += z * k; A.z -= x * k;
  },

  // Everybody a step on: where they are going is their own business, by their own decision and their
  // own trade. Nothing is allocated in here; a trail is worked out when somebody sets off.
  walk(dt, now) {
    if (!this.body || this.body.count !== this.blobs.size) return;
    const mats = this.body.instanceMatrix.array, col = this.body.instanceColor.array, T = this.things;
    const faces = this.face.geometry.attributes.aFace;
    const M = this._bm || (this._bm = { m: new THREE.Matrix4(), q: new THREE.Quaternion(), e: new THREE.Euler(0, 0, 0, 'YXZ'), p: new THREE.Vector3(), s: new THREE.Vector3() });
    // zoomed right out a villager is a few pixels: let them grow with the distance, so the
    // village stays readable from the far orbit and is life-size once you come down to it
    const zoom = this.blobSize(), k = zoom / BLOB, plain = calm.matches, all = this._all || (this._all = []);
    all.length = 0;
    for (const b of this.blobs.values()) all.push(b);
    this._zoom = zoom;
    // One picture, but several short steps to get there when time runs fast, so that nobody goes through anybody.
    this.pace *= Math.exp(Math.log(this.haste / this.pace) * (1 - Math.exp(-dt * 4)));
    if (Math.abs(this.pace - this.haste) < 0.01) this.pace = this.haste;
    const real = dt, steps = clamp(Math.ceil(dt * this.pace / (this.cost > DEAR ? 0.05 : STEP) - 0.2), 1, STEPS), tiny = Math.min(LONGEST, dt * this.pace / steps), most = Math.min(tiny * steps, dt * HANDS);
    const began = performance.now();
    for (let k = 0; k < steps; k++) {
      this.clock += tiny * 1000;
      this.giveWay();
      this.whoseTurn(this.clock);
      for (let i = 0; i < all.length; i++) { this.step(all[i], tiny, this.clock); this.turnTo(all[i], tiny); }
      this.collide(tiny);
    }
    this.cost += (Math.min(30, performance.now() - began) - this.cost) * 0.05;
    dt = tiny * steps; this.slow += most * 1000;
    const slow = this.slow;
    T.begin();
    // In the small picture beside the charts nobody's tools can be made out, except round whoever it is following.
    const seen = this.inset ? this.blobs.get(this.followed) ?? null : undefined;
    let faceDirty = false;
    for (let i = 0; i < all.length; i++) {
      const b = all[i], d = b.deal, busy = b.busy && !this.over, at = b.here, tool = at && at === b.st && !b.path ? at.tool : null;
      // ---- at work
      const using = tool && tool !== 'trade' && tool !== 'build';
      if (using) {
        if (b.use !== at) { b.use = at; startClock(b, tool); }
        if (!plain) tick(b, tool, b.grip > 0.9 ? most : 0, busy);
        if (tool === 'chop' && !plain && busy && struck(b) && at.tree !== undefined) this.scenery?.shakeTree?.(at.tree, 0.6 + b.own * 0.4);
      }
      b.grip = clamp(b.grip + (using && b.off0 < 0.25 ? dt * 3 : -dt * 5));
      lean.pitch = lean.roll = lean.twist = 0;
      if (b.grip > 0 && b.use && !plain) posture(b, b.use.tool);
      const pace = Math.min(1, b.v / 8), g = b.grip, still = 1 - pace;
      b.stride += Math.min(b.v * dt * 0.8, real * 20);
      const sway = plain ? 0 : Math.sin(b.stride) * pace;
      let pitch = lean.pitch * g + 0.09 * pace, roll = lean.roll * g + 0.05 * sway, twist = lean.twist * g + 0.05 * sway;
      if (d && d.t >= 0 && !b.path) pitch += this.swap(b, d, dt, plain);
      else if (d && !b.path && at === d.post && d.mate.here === d.mate.deal?.post && b.off0 < 0.3) d.t = 0;
      if (b.leg === 2 || b.bend > 0) pitch += b.bend;
      if (busy && at && (b.job === MARKET || at.tool === null) && !plain || at?.area === START && !plain) twist += 0.4 * Math.sin(slow * 0.0005 + b.phase) * Math.sin(slow * 0.00031 + b.phase * 2) * still;   // passing the time: a look about
      lean.twist = twist;
      b.low += (b.weak - b.low) * Math.min(1, dt * 2);
      const tall = (1 + (plain ? 0 : 0.012 * Math.sin(slow * 0.0017 + b.phase))) * (1 - 0.06 * b.low);
      b.y += (groundAt(b.x, b.z) - b.y) * Math.min(1, dt * 12);
      M.e.set(b.leanX * 0.6 + pitch + 0.07 * b.low, b.yaw + twist, b.leanZ * 0.6 + roll);
      M.p.set(b.x, b.y - 0.03 + (plain ? 0 : (1 - Math.cos(b.stride * 2)) * 0.03 * pace), b.z);
      const wide = zoom * b.girth * b.slim;
      M.s.set(wide, zoom * b.tall * tall * (1 + (1 - b.slim) * 0.6), wide);
      M.m.compose(M.p, M.q.setFromEuler(M.e), M.s).toArray(mats, i * 16);
      if (b.extra >= 0) M.m.toArray(this.extraMeshes[b.extra].instanceMatrix.array, b.extraAt * 16);
      // Coloured by job, but by the one they are at: the new colour comes as they leave the old place.
      if (!at || at === b.st || d && at === d.post) b.wear = b.job;
      const to = b.wear === START ? this.pale.get(b.born.id) : this.areaRGB.get(b.wear.id), rgb = b.tint, blend = 1 - Math.exp(-real * 9);
      if (rgb[0] < 0) for (let j = 0; j < 3; j++) rgb[j] = to[j]; else for (let j = 0; j < 3; j++) rgb[j] += (to[j] - rgb[j]) * blend;
      col[i * 3] = rgb[0]; col[i * 3 + 1] = rgb[1]; col[i * 3 + 2] = rgb[2];
      // ---- what is in their hands
      T.put('shade', null, b.x, b.y + 0.05, b.z, 0, 1, 0, 1, 0, 0, zoom * b.girth * 0.62, 1, zoom * b.girth * 0.62);
      const e = M.m.elements;
      if (seen === undefined || seen !== null && Math.abs(b.x - seen.x) + Math.abs(b.z - seen.z) < 30) {
        if (g > 0.02 && b.use) hands(T, b, e, k, rgb, b.use.tool, b.use.at, slow, plain);
        if (b.caught) layFish(T, b);
        if (b.load && g < 0.5) carry(T, b, e, k, rgb, b.load, d && d.t >= 0 ? b.across : 0, d ? d.mid : null);
        if (b.board === 1) carry(T, b, e, k, rgb, 'board', b.leg === 0 ? b.across : 0, b.leg === 0 && at ? this.onto(b, at) : null);
        else if (b.board === 2 && b.here) setBoard(T, this.onto(b, b.here), b.here.yaw);
        if (b.here?.pile) for (let j = 0; j < 4; j++) { const p = b.here.pile; T.put('box', T.rgb.board, p.x, b.y + 0.1 + j * 0.15, p.z, 0, 1, 0, Math.cos(p.yaw + j * 0.05 - 0.07), 0, -Math.sin(p.yaw + j * 0.05 - 0.07), 2.7, 0.12, 0.42 + (j < 2 ? 0.4 : 0)); }
        if (busy && using && g > 0.5 && b.task === 'smoke_fish') smoke(T, at.at, slow, b.phase, plain);
      }

      const cell = b.mood * 2 + ((now * 0.001 + b.phase) % b.blinkEvery < 0.13 ? 1 : 0);
      if (faces.array[i * 2] !== cell) { faces.array[i * 2] = cell; faceDirty = true; }
      faces.array[i * 2 + 1] = FACE_LOOKS - 1 - b.look;
    }
    T.end();
    this.body.instanceMatrix.needsUpdate = this.body.instanceColor.needsUpdate = true;
    for (const m of this.extraMeshes) if (m) { m.visible = seen !== null; m.instanceMatrix.needsUpdate = true; }
    if (faceDirty || !this._facesSent) faces.needsUpdate = this._facesSent = true;
  },

  // They turn to face it: a spring that never overshoots.
  turnTo(b, dt) {
    let err = b.face - b.yaw; err -= Math.round(err / 6.283185307) * 6.283185307;
    const k = b.path ? 11 : 6;
    b.turn = clamp((b.turn + k * k * dt * err) / (1 + 2 * k * dt + k * k * dt * dt), -5, 5);
    b.yaw += b.turn * dt; b.off0 = Math.abs(err);
  },

  // Where one villager means to be a moment from now, and which way they face there (`face`).
  step(b, dt, now) {
    const d = b.deal, busy = b.busy && !this.over;
    if (b.restless && now > b.restless && b.here) {                  // title screen: something else for a change
      b.restless = now + 25000 + Math.random() * 40000;
      const a = AREAS[Math.floor(Math.random() * AREAS.length)]; this.assign(b, a.tasks[Math.floor(Math.random() * a.tasks.length)]);
    }
    if (b.then && this.free(b)) { this.assign(b, this.brief ? this.mostly(b, performance.now()) : b.then); this.turn = null; }
    if (d && !d.over && (now > d.by && d.t < 0 || d.mate.deal?.mate !== b)) d.over = true;     // the other never came
    if (d && d.over) { this.endDeal(b); b.leave = now + b.own * 350; }                          // done: back to work with it
    const goal = b.deal ? b.deal.post : b.st;
    if (goal !== b.goal && now >= b.leave) { b.goal = goal; b.tries = 0; this.setOff(b, goal); }
    const at = b.here;
    if (b.path) b.face = this.stride(b, dt);
    else if (at) {
      b.face = b.leg === 2 ? at.fetch.yaw : at.yaw;
      if (at.tool === 'build' && at.fetch) this.build(b, at, dt, busy, now);
    }
  },

  // One step along the trail. Returns the way they should be facing.
  stride(b, dt) {
    const t = b.path, rem = t.len - b.s;
    // up to speed and down again at a steady rate; slower while still turning to face the way
    const top = Math.min(b.go, b.cap, Math.sqrt(2 * SLOW * this.legs * 0.9 * rem) + 0.2) * clamp(1.6 - b.off0 * 1.1, 0.05, 1);
    b.v += clamp(top - b.v, -SLOW * this.legs * 1.6 * dt, GATHER * this.legs * dt);
    b.s += Math.min(b.v * dt / b.wide, rem);
    if (t.len - b.s < 0.015) {
      b.nx = t.x[t.n - 1]; b.nz = t.z[t.n - 1]; b.ox = b.x - b.nx; b.oz = b.z - b.nz; b.path = null; b.v = b.off = b.sw = b.swv = 0;
      if (b.leg) { b.leg = b.leg === 1 ? 2 : 0; b.t = 0; }
      else { b.here = b.goal; b.stay = this.clock + STAY + b.own * STAY; if (b.here === b.st) { b.load = null; b.t = 9; b.board = 0; } }
      return b.yaw;
    }
    while (t.i < t.n - 2 && t.at[t.i + 1] < b.s) t.i++;
    while (t.i > 0 && t.at[t.i] > b.s) t.i--;                        // somebody held them up, and they lost ground
    const i = t.i, f = clamp((b.s - t.at[i]) / (t.at[i + 1] - t.at[i] || 1)), g = 1 - f;
    let rx = t.rx[i] * g + t.rx[i + 1] * f, rz = t.rz[i] * g + t.rz[i + 1] * f;
    const l = Math.hypot(rx, rz) || 1; rx /= l; rz /= l;
    b.swv = (b.swv + 16 * dt * (b.want - b.sw)) / (1 + 8 * dt + 16 * dt * dt); b.sw += b.swv * dt;
    const was = b.off;
    b.off = clamp(b.sw, -(t.left[i] * g + t.left[i + 1] * f), t.right[i] * g + t.right[i + 1] * f);
    let x = t.x[i] * g + t.x[i + 1] * f + rx * b.off, z = t.z[i] * g + t.z[i + 1] * f + rz * b.off;
    if (b.off && !dry(x, z)) { b.off *= 0.8; x = t.x[i] * g + t.x[i + 1] * f + rx * b.off; z = t.z[i] * g + t.z[i + 1] * f + rz * b.off; }
    if (b.v > 1 && dt > 0) b.wide = clamp(b.wide * Math.hypot(x - b.nx, z - b.nz) / (b.v * dt), 1, 2);      // the outside of a bend is the longer way: same pace
    b.nx = x; b.nz = z;
    b.dx = rz; b.dz = -rx;
    // the way ahead a step or so off, so a bend is met by turning into it
    let j = i; while (j < t.n - 1 && t.at[j] < b.s + 1.2 + b.v * 0.1) j++;
    let ax = t.x[j] - x, az = t.z[j] - z;
    const a = Math.hypot(ax, az); if (a < 0.4) { ax = b.dx; az = b.dz; } else { ax /= a; az /= a; }
    const side = b.v > 2 && dt > 0 ? clamp((b.off - was) / dt / b.v, -0.5, 0.5) * 0.7 : 0;
    return Math.atan2(ax + rx * side, az + rz * side);
  },

  // Where a board goes: up on the frame once there is one, and before that on the ground it will stand on.
  onto(b, at) { return this.scenery?.frameOf?.(b.id) === at.frame ? at.at : at.low; },
  // A builder: a board from the pile, over to the frame, held up and set; then back for another.
  build(b, at, dt, busy, now) {
    b.t += dt;
    if (b.leg === 0) {
      if (b.board === 1) { b.across = span(b.t, 0.35, 1.3); b.bend = (this.onto(b, at) === at.at ? 0.22 : 0.42) * span(b.t, 0.3, 1.1) * (1 - span(b.t, 1.7, 2.2)); if (b.t > 1.7) b.board = 2; }
      else b.bend = Math.max(0, b.bend - dt * 0.5);
      if (busy && b.t > 2.4 + b.own) { b.leg = 1; b.bend = 0; this.setOff(b, at.fetch, true); }
    } else if (b.leg === 2) {
      b.bend = 0.42 * span(b.t, 0.2, 0.8) * (1 - span(b.t, 0.95, 1.6));
      if (b.t > 0.85) { b.board = 1; b.across = 0; }
      if (busy && b.t > 1.8) { b.leg = 3; b.bend = 0; this.setOff(b, at, true); }
    }
  },

  // Across the counter: one puts the goods down, the other takes them up. Returns the bow it takes.
  swap(b, d, dt, plain) {
    d.t += dt;
    const t = d.t * 1.2, nod = 0.1 * span(t, 1.95, 2.15) * (1 - span(t, 2.15, 2.4));
    if (d.sells) { b.across = span(t, 0.2, 0.9); if (t > 1.35) b.load = null; }
    else { if (t > 1.35) b.load = d.good; b.across = 1 - span(t, 1.45, 1.95); }
    if (d.t >= SWAP) { d.over = true; b.across = 0; }
    if (plain) return 0;
    return nod + 0.26 * (d.sells ? span(t, 0.1, 0.8) * (1 - span(t, 1.1, 1.6)) : span(t, 0.9, 1.4) * (1 - span(t, 1.6, 2)));
  },
};

// Hungry or cold, nobody hurries as well.
const quickest = b => FASTEST - 2.5 * b.weak;
const bestAt = skills => skills && Object.keys(skills).reduce((a, k) => skills[k] > skills[a] ? k : a);
function newcomer(id, job, task) {
  return { id, job, wear: job, born: job, tint: [-1, 0, 0], task: job.tasks.includes(task) ? task : job.tasks[id % job.tasks.length] ?? null, then: null, did: {}, stay: 0,
           nx: 0, nz: 0, ox: 0, oz: 0, wx: 0, wz: 0, gx: 0, gz: 0, r: 1, m: 1, slim: 1, press: false, jam: 0, way: 0, tries: 0, ghost: 0, face: 0, busy: false, mood: HAPPY, weak: 0, low: 0, own: rand(id, 33), pace: 7.4 + rand(id, 34) * 2, ...bodyOf(id),
           x: undefined, z: undefined, y: 0, yaw: 0, turn: 0, off0: 0, dx: 0, dz: 1, v: 0, go: 8, cap: 99, want: 0, sw: 0, swv: 0, off: 0, wide: 1, s: 0, stride: rand(id, 35) * 6,
           st: null, goal: null, here: null, leave: 0, went: -9, path: null, deal: null, use: null, grip: 0, clock: 0, hit: -1, landing: false, caught: false,
           load: null, made: null, across: 0, leg: 0, t: 9, board: 0, bend: 0, restless: 0 };
}
