// Does the village answer its dials the way an economy should? Runs the same village with and
// without ONE change, on the free scripted villagers, and checks which way things moved.
// Nothing in the villagers knows about any of these: a sign that fails is a finding.
//
//   backend/scripts/validator.sh                       (its own terminal)
//   node backend/scripts/signs.mjs [--only famine,cold] [--seeds 12345,7,42] [--rounds 75] [--jobs 3]
//
// The change lands at round 41; the figures are means from round 45 on, as the ratio of changed to
// unchanged, averaged over the seeds. `birth` changes apply from round 1. Costs nothing: PROVIDER=stub.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2), opt = (k, d) => argv.includes(k) ? argv[argv.indexOf(k) + 1] : d;
const SEEDS = opt('--seeds', '12345,7,42').split(',').map(Number), ROUNDS = +opt('--rounds', 75), JOBS = +opt('--jobs', 3), ONLY = opt('--only', '').split(',').filter(Boolean);
const AT = 41, up = (k, min = 1.03) => [k, '↑', x => x > min], down = (k, max = 0.97) => [k, '↓', x => x < max], flat = (k, tol = 0.15) => [k, '≈', x => Math.abs(x - 1) <= tol];

const TESTS = {
  famine:    { what: 'every catch falls to 60%', set: 'CATCH=0.6', want: [up('price of food', 1.1), up('hungry'), down('helpings eaten'), down('houses built'), down('wellbeing')] },
  plenty:    { what: 'every catch rises to 150%', set: 'CATCH=1.5', want: [down('price of food', 0.9), up('helpings eaten'), down('share fishing')] },
  forest:    { what: 'a cutting shift brings twice the wood', set: 'TASKS.gather_wood.yield=24', want: [down('price of wood', 0.9), up('houses built'), down('share cutting')] },
  cold:      { what: 'a fire burns 7 wood, not 3', set: 'FIRE_WOOD=7', want: [up('price of wood', 1.1), up('share cutting'), down('houses built')] },
  blight:    { what: '40% of food rots a round, not 10%', set: 'SPOIL.0=0.4', want: [up('price of food', 1.1), down('helpings eaten')] },
  wear:      { what: 'nets tear on half of fishing shifts', set: 'NET_WEAR=0.5', want: [down('fishers with a net')] },
  // (nets SOLD may go either way: they wear out faster, but are worth less to buy)
  hurricane: { what: '5% of houses are lost each round', set: 'SPOIL.4=0.05', want: [down('houses standing'), up('price of a house'), down('wellbeing')] },
  comfort:   { what: 'a first and second house are worth double', set: 'WELLBEING.HOUSE.0=3,WELLBEING.HOUSE.1=1.8', want: [up('price of a house', 1.01)] },
  dull:      { what: 'smoked fish gives no pleasure', set: 'WELLBEING.SMOKED=0', want: [down('smoked fish sold', 0.6), down('smoked fish made', 0.8)] },
  crunch:    { what: 'the bank stops lending', set: 'BANK.CREDIT=0', want: [down('new loans', 0.2), down('money'), down('house sales')] },
  tight:     { what: 'loans only to 25% of collateral, not 60%', set: 'BANK.LTV=0.25', want: [down('new loans'), down('money')] },
  dear:      { what: 'interest of 2.5% a round, not 0.79%', birth: 'BANK.RATE_PER_ROUND=0.025', want: [down('new loans', 0.85), down('owed', 0.85)] },
  cheap:     { what: 'interest of 0.2% a round, not 0.79%', birth: 'BANK.RATE_PER_ROUND=0.002', want: [up('new loans', 1.1), up('owed', 1.1)] },
  money:     { what: 'everyone is born with twice the coins', env: { START_CASH: 20000 }, want: [up('price index', 1.15), up('price of a house', 1.15), flat('real output', 0.15)] },
};
const names = Object.keys(TESTS).filter(k => !ONLY.length || ONLY.includes(k));

let port = +opt('--port', 8840);
function run(seed, t) {
  return new Promise(resolve => {
    const env = { ...process.env, NO_DOTENV: '1', PROVIDER: 'stub', OPEN_BROWSER: '0', HOSTED: '', MANAGED_VALIDATOR: '', AGENTS: '30', SEED: String(seed), RUN_ROUNDS: String(ROUNDS), PORT: String(port++),
      ROUND_MS_EXPECTED: process.env.ROUND_MS_EXPECTED || '500',      // scripted rounds take about half a second: interest is charged by the clock, so a round's worth is set from that
      ...(t?.env ? Object.fromEntries(Object.entries(t.env).map(([k, v]) => [k, String(v)])) : {}), ...(t?.set ? { SCHEDULE: `${AT}:${t.set}` } : {}), ...(t?.birth ? { DIALS: t.birth } : {}) };
    for (const k of Object.keys(env)) if (/_API_KEY$/.test(k)) delete env[k];
    const p = spawn('node', [path.join(ROOT, 'backend/src/server.mjs')], { cwd: ROOT, env }); let out = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('exit', () => { const d = out.match(/runs\/[0-9TZ:-]+/)?.[0]; resolve(d ? read(path.join(ROOT, d)) : console.error(`a run failed: ${out.slice(-300)}`)); });
  });
}
function read(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'))), born = meta.agents.map(a => Object.entries(a.skills).sort((x, y) => y[1] - x[1])[0][0]);
  const R = fs.readFileSync(path.join(dir, 'events.jsonl'), 'utf8').split('\n').filter(l => l.includes('"type":"round"')).map(l => JSON.parse(l)).filter(e => e.type === 'round' && e.round >= AT + 4 && e.round <= ROUNDS);
  const m = f => R.reduce((s, r) => s + f(r), 0) / Math.max(1, R.length), A = (r, f) => r.agents.reduce((s, a) => s + f(a), 0) / r.agents.length;
  const fishers = r => r.agents.filter(a => born[a.id] === 'gather_food');
  return { stretch: m(r => r.roundMs ?? 0) / meta.config.ROUND_MS_EXPECTED, 'price of food': m(r => r.prices[0]), 'price of wood': m(r => r.prices[1]), 'price of smoked fish': m(r => r.prices[3]), 'price of a house': m(r => r.prices[4]), 'price index': m(r => r.metrics.priceIndex),
    hungry: m(r => A(r, a => a.hunger > 0)), 'helpings eaten': m(r => A(r, a => a.ate)), wellbeing: m(r => r.metrics.wbRound), 'real output': m(r => r.metrics.realGdp),
    'share fishing': m(r => A(r, a => a.activity === 'gather_food')), 'share cutting': m(r => A(r, a => a.activity === 'gather_wood')), 'houses built': m(r => r.made[4]), 'houses standing': R.at(-1)?.agents.reduce((s, a) => s + a.homes, 0),
    'house sales': m(r => r.volumes[4]), 'nets made': m(r => r.made[2]), 'nets sold': m(r => r.volumes[2]), 'smoked fish made': m(r => r.made[3]), 'smoked fish sold': m(r => r.volumes[3]), 'fishers with a net': m(r => fishers(r).filter(a => a.goods[2] + a.locked[2] > 0).length),
    'new loans': m(r => r.bank.loans.filter(l => l.kind === 'borrow' && l.ok).reduce((s, l) => s + l.amount, 0)), owed: m(r => r.bank.debtTotalNow), money: m(r => r.bank.supply) };
}

const queue = [], got = {};
for (const k of ['same', ...names]) for (const s of SEEDS) queue.push([k, s]);
await Promise.all(Array.from({ length: JOBS }, async (_, i) => {
  await new Promise(r => setTimeout(r, 1300 * i));             // a run's folder is named by the second
  while (queue.length) { const [k, s] = queue.shift(); (got[k] ??= {})[s] = await run(s, TESTS[k]); await new Promise(r => setTimeout(r, 200 + 1100 * i)); }
}));
// Interest is charged by the clock: on a busy machine rounds run long and every loan costs more than its dial says.
const slow = Object.entries(got).filter(([, v]) => Object.values(v).some(x => x && x.stretch > 1.3)).map(([k]) => k);
if (slow.length) console.log(`\nNOT VALID for money and loans: rounds ran over 1.3 times their priced length in ${slow.join(', ')}. Set ROUND_MS_EXPECTED higher, use fewer --jobs, or wait for a quieter machine.`);
let ok = 0, all = 0;
for (const k of names) {
  console.log(`\n${k}: ${TESTS[k].what}`);
  for (const [key, arrow, test] of TESTS[k].want) {
    const seeds = SEEDS.filter(s => got[k][s] && got.same[s]), a = seeds.reduce((t, s) => t + got[k][s][key], 0), b = seeds.reduce((t, s) => t + got.same[s][key], 0), x = b ? a / b : a ? Infinity : 1;
    const agree = seeds.filter(s => test((got[k][s][key] || 1e-9) / (got.same[s][key] || 1e-9))).length, pass = test(x); all++; ok += pass;
    console.log(`  ${pass ? 'ok  ' : 'FAIL'} ${key.padEnd(24)} expected ${arrow}   ${x === Infinity ? 'from nothing' : `${x >= 1 ? '+' : ''}${((x - 1) * 100).toFixed(0)}%`}`.padEnd(66) + `${agree} of ${seeds.length} villages`);
  }
}
console.log(`\n${ok} of ${all} signs right`);
process.exitCode = ok === all ? 0 : 1;
