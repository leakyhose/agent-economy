// What would somebody WATCHING this village notice? The other scripts read the economy;
// this one reads a run the way a visitor does: does anyone act like a person, does anything
// look broken or silly, is there a story. Works on model runs and scripted runs alike, so
// the two can be set side by side.
//
//   node backend/scripts/watch.mjs runs/<a> [runs/<b> ...] [--rounds N] [--show]
//
// --show prints examples (villager, round, what it said) for everything that looks off.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const argv = process.argv.slice(2), SHOW = argv.includes('--show');
const N = argv.includes('--rounds') ? +argv[argv.indexOf('--rounds') + 1] : Infinity;
const dirs = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--rounds');
if (!dirs.length) { console.error('usage: node backend/scripts/watch.mjs runs/<a> [runs/<b> ...] [--rounds N] [--show]'); process.exit(1); }

const avg = xs => xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0;
const med = xs => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[v.length >> 1] : 0; };
const pc = x => `${(x * 100).toFixed(1)}%`, n1 = x => x.toFixed(1), n2 = x => x.toFixed(2);
const FOOD = 0, WOOD = 1, NETS = 2, HOUSES = 4, NAMES = ['food', 'wood', 'nets', 'smoked fish', 'houses'];
// a line with its figures and names taken out: "Food is 1.20" and "Food is 0.90" are the same line to a reader
const shape = s => s.toLowerCase().replace(/[\d.,]+/g, '#').replace(/[^a-z# ]/g, '').replace(/\s+/g, ' ').trim();
const ABOUT = { gather_food: /fish|food|dock|water|catch|net|hungry|larder|eat|boat|lines/i, gather_wood: /wood|fire|cut|forest|tree|cold|log|axe/i, craft_net: /net|craft/i,
  build_house: /hous|build|home|roof|shift/i, smoke_fish: /smok|fish|rack/i };

async function read(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json')));
  const D = new Map(), R = [];
  for await (const line of readline.createInterface({ input: fs.createReadStream(path.join(dir, 'events.jsonl')) })) {
    const dec = line.includes('"type":"decision"'), rnd = !dec && line.includes('"type":"round"');
    if (!dec && !rnd) continue;
    const e = JSON.parse(line);
    if (e.round > N) { if (rnd) break; continue; }
    if (rnd && e.type === 'round') R.push(e);
    else if (e.type === 'decision') { if (!D.has(e.agent)) D.set(e.agent, []); D.get(e.agent).push(e); }
  }
  const odd = {}, seen = {};
  const flag = (k, who, round, text) => { odd[k] = (odd[k] ?? 0) + 1; (seen[k] ??= []).push(`r${round} ${who}: ${text}`); };
  const n = meta.agents.length, rounds = R.length, ar = n * rounds, per100 = k => n1((odd[k] ?? 0) / ar * 100);
  const S = R.map(r => r.agents), name = i => meta.agents[i]?.name ?? i;

  // ---- one villager at a time: does it live like a person ----
  const streaks = [], jobs = [], flips = [], switches = R.map(() => 0), lifeMoves = []; let moves = 0;
  for (let i = 0; i < n; i++) {
    const js = S.map(s => s[i].activity); let run = 1; jobs.push(new Set(js).size);
    for (let k = 1; k < js.length; k++) {
      if (js[k] === js[k - 1]) run++; else { streaks.push(run); run = 1; switches[k]++; moves++; }
      if (k > 1 && js[k] !== js[k - 1] && js[k] === js[k - 2]) flips.push(k);
    }
    streaks.push(run);
    let lm = 0;
    let idleBuild = 0, broke = 0;
    for (let k = 1; k < rounds; k++) {
      const a = S[k][i], b = S[k - 1][i], P = R[k].prices, who = name(i);
      if (a.lifestyle !== b.lifestyle) { lm++; if (k > 1 && a.lifestyle === S[k - 2][i].lifestyle) flag('changed its diet and straight back', who, k + 1, `${b.lifestyle} → ${a.lifestyle}`); }
      if (a.hunger && a.cash > 20 * P[FOOD]) flag('went hungry with money in its pocket', who, k + 1, `${n2(a.cash / 100)} coins, food at ${n2(P[FOOD] / 100)}`);
      if (a.cold && a.cash > 20 * P[WOOD]) flag('sat in the cold with money in its pocket', who, k + 1, `${n2(a.cash / 100)} coins, wood at ${n2(P[WOOD] / 100)}`);
      if (a.goods[FOOD] > 90) flag('sat on a heap of rotting food', who, k + 1, `${a.goods[FOOD]} food`);
      if (a.building && a.activity !== 'build_house') { if (++idleBuild === 15) flag('left a house half-built for 15 rounds', who, k + 1, a.activity); } else idleBuild = 0;
      if (a.cash > 4 * P[HOUSES] / 1 && a.homes < 3) flag('rich, badly housed and not spending', who, k + 1, `${n2(a.cash / 100)} coins, ${a.homes} houses`);
      if (b.homes === 1 && a.homes === 0 && !R[k].foreclosures.some(f => (f.agent ?? f.id) === i || f.name === who)) flag('sold the roof over its head', who, k + 1, `${n2(a.cash / 100)} coins`);
      if (a.cash < 100) broke++;
      if (a.debt && a.cash > 2 * a.debtNow && a.cash > 5000) flag('paying interest on a loan it could clear', who, k + 1, `owes ${n2(a.debtNow / 100)}, holds ${n2(a.cash / 100)}`);
    }
    lifeMoves.push(lm / rounds * 100);
    for (let k = 10; k < rounds; k++) if (S.slice(k - 9, k + 1).every(s => s[i].cash < 300)) flag('no coins at all, ten rounds running', name(i), k + 1, `${n2(S[k][i].cash / 100)} coins, ${S[k][i].activity}`);
    if (broke > rounds * 0.4) flag('penniless for most of the run', name(i), rounds, `${broke} rounds`);
  }

  // ---- what they say ----
  const all = [...D.values()].flat().filter(d => d.outcome === 'ok' && !d.kept && d.thought), shapes = all.map(d => shape(d.thought));
  const count = shapes.reduce((m, s) => m.set(s, (m.get(s) ?? 0) + 1), new Map()), top = [...count].sort((x, y) => y[1] - x[1]);
  let echo = 0, talk = 0, match = 0, trades = 0, wash = 0, figures = 0;
  for (const ds of D.values()) {
    const last = [], waits = [];
    for (const d of ds) {
      if (d.outcome !== 'ok' || d.kept || !d.thought) continue;
      talk++; const s = shape(d.thought);
      if (last.includes(s)) { echo++; flag('said the same thing again within 5 rounds', d.name, d.round, d.thought); }
      last.push(s); if (last.length > 5) last.shift();
      if (/\d/.test(d.thought)) figures++;
// however it is put: some plan is waiting on materials or on money
      waits.push(/\bshort\b|still need|waiting on|has to wait|until my|can't start|not enough|to go\. |cheaper to fetch|more wood and i can|earn some first|earning the coins|wood takes coins/i.test(d.thought)); if (waits.length > 8) waits.shift();
      if (waits.length === 8 && waits.filter(Boolean).length >= 7) flag('stuck: 7 of its last 8 turns spent waiting', d.name, d.round, d.thought);
      if (ABOUT[d.activity]?.test(d.thought)) match++; else flag('reason has nothing to do with the work', d.name, d.round, `[${d.activity}] ${d.thought}`);
      if (/(^|\. )(houses|nets) is\b|\bfood are\b|undefined|NaN|\[stub\]|null|-\d/i.test(d.thought)) flag('broken sentence', d.name, d.round, d.thought);
      for (const x of d.actions ?? []) if (x.rejected) flag('tried something it could not do', d.name, d.round, `${x.tool}: ${String(x.result).slice(0, 80)}`);
      const os = d.orders ?? [];
      for (const o of os) { trades++; if (o.side === 'buy' && os.some(q => q.side === 'sell' && q.good === o.good)) { wash++; flag('buying and selling the same thing at once', d.name, d.round, o.good); } }
    }
  }
  // two villagers with the very same words in the same round: side by side in the feed
  let chorus = 0;
  for (const r of R) { const c = new Map(); for (const ds of D.values()) { const d = ds.find(x => x.round === r.round); if (d?.thought && d.outcome === 'ok') { const s = shape(d.thought); c.set(s, (c.get(s) ?? 0) + 1); } } chorus += [...c.values()].filter(x => x > 1).reduce((a, x) => a + x, 0); }

  // ---- the village as a crowd ----
  const herd = switches.slice(1).map(x => x / n);
  herd.forEach((h, k) => { if (h > 0.4) flag('the whole village changed jobs at once', 'village', k + 2, pc(h)); });
  R.forEach((r, k) => { for (const j of ['gather_food', 'gather_wood']) { const share = S[k].filter(a => a.activity === j).length / n; if (share < 0.08 && k > 3) flag(`nobody ${j === 'gather_food' ? 'fishing' : 'cutting wood'}`, 'village', r.round, pc(share)); }
    const crowd = Math.max(...['gather_food', 'gather_wood', 'craft_net', 'build_house', 'smoke_fish'].map(j => S[k].filter(a => a.activity === j).length / n)); if (crowd > 0.7) flag('everyone doing the same job', 'village', r.round, pc(crowd)); });
  const jump = NAMES.map((_, g) => { const js = []; for (let k = 1; k < rounds; k++) { const a = R[k - 1].prices[g], b = R[k].prices[g]; if (R[k].volumes[g]) { js.push(Math.abs(b / a - 1)); if (Math.abs(b / a - 1) > 0.35) flag('a price leapt over 35% in one round', NAMES[g], R[k].round, `${n2(a / 100)} → ${n2(b / 100)}`); } } return avg(js); });
  // same trade, same life? spread of wealth and of work inside one trade
  const last = S.at(-1), rank = s => [...s].map((a, i) => [a.wealth, i]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
  const start = rank(S[Math.min(9, rounds - 1)]), end = rank(last), climb = avg(end.map((id, i) => Math.abs(start.indexOf(id) - i)));

  // ---- is there a story: something a viewer would point at ----
  const drama = R.map((r, k) => (r.foreclosures.length ? 3 : 0) + (r.collected?.length ? 1 : 0) + r.bank.loans.filter(l => l.kind === 'borrow' && l.ok).length + (r.made[HOUSES] ?? 0) + (r.volumes[HOUSES] ?? 0) + S[k].filter((a, i) => a.hunger === 1 && !(S[k - 1]?.[i].hunger)).length * 0.2);
  let quiet = 0, longest = 0; for (const d of drama) { quiet = d < 1 ? quiet + 1 : 0; longest = Math.max(longest, quiet); }
  const loans = R.flatMap(r => r.bank.loans.filter(l => l.kind === 'borrow' && l.ok)).length, fcl = R.flatMap(r => r.foreclosures).length, coll = R.flatMap(r => r.collected ?? []).length;

  const table = {
    'run': path.basename(dir), 'who decides': (meta.provider ?? '').slice(0, 26), 'villagers · rounds': `${n} · ${rounds}`,
    '— a villager': '',
    'rounds in a job before changing (mean)': n1(avg(streaks)), 'jobs one villager tries in a run': n1(avg(jobs)),
    'flip-flops: A, B, then A again (per 100)': n1(flips.length / ar * 100), 'diet changes per villager per 100 rounds': n1(avg(lifeMoves)),
    'places it moves up or down the rich list': n1(climb),
    '— what they say': '',
    'different lines, figures aside': count.size, 'share of all talk that is the top line': pc((top[0]?.[1] ?? 0) / Math.max(1, talk)), 'share that is the top 10 lines': pc(top.slice(0, 10).reduce((s, x) => s + x[1], 0) / Math.max(1, talk)),
    'same villager repeating itself within 5': pc(echo / Math.max(1, talk)), 'lines shared by two villagers in a round': pc(chorus / Math.max(1, talk)),
    'reason fits the work': pc(match / Math.max(1, talk)), 'quotes a real figure': pc(figures / Math.max(1, talk)), 'words per line (median)': med(all.map(d => d.thought.split(/\s+/).length)),
    '— the village': '',
    'share changing jobs in a round: mean': pc(avg(herd)), '   … and the worst round': pc(Math.max(0, ...herd)),
    'price move per round: food': pc(jump[0]), '   wood': pc(jump[1]), '   nets': pc(jump[2]), '   houses': pc(jump[4]),
    '— the story': '',
    'loans · paid from cash · foreclosed': `${loans} · ${coll} · ${fcl}`, 'houses standing at the end': last.reduce((s, a) => s + a.homes, 0), 'house sales': R.reduce((s, r) => s + r.volumes[HOUSES], 0),
    'longest stretch with nothing happening': `${longest} rounds`,
    '— things that look wrong (per 100 villager-rounds)': '',
  };
  return { table, odd, seen, per100, top, dir };
}

const out = []; for (const d of dirs) out.push(await read(d));
const w = 50, cw = 28, keys = Object.keys(out[0].table);
for (const k of keys) console.log(k.startsWith('—') ? `\n${k}` : k.padEnd(w) + out.map(o => String(o.table[k]).padEnd(cw)).join(''));
for (const k of [...new Set(out.flatMap(o => Object.keys(o.odd)))].sort((a, b) => (out.at(-1).odd[b] ?? 0) - (out.at(-1).odd[a] ?? 0))) console.log(k.padEnd(w) + out.map(o => `${o.per100(k)}  (${o.odd[k] ?? 0})`.padEnd(cw)).join(''));
if (SHOW) for (const o of out) {
  console.log(`\n══ ${path.basename(o.dir)}: examples`);
  for (const [k, v] of Object.entries(o.seen)) { console.log(`\n${k}:`); for (let i = 0; i < Math.min(4, v.length); i++) console.log(`   ${v[Math.floor(i * v.length / Math.min(4, v.length))]}`); }
  console.log('\nmost used lines:'); for (const [s, c] of o.top.slice(0, 12)) console.log(`   ${String(c).padStart(4)}  ${s}`);
}
