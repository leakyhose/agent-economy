// One village: the clock, its chain, its log, and a small HTTP API over them.
//   GET  /state   JSON snapshot        GET /events  live event stream (SSE)
//   GET  /agent   one villager's log   GET|POST /tunables  the dials
//   POST /start   start a new world    POST /stop   stop it
//   POST /pause   pause after the current round      POST /resume  continue
//   POST /speed   how fast a scripted village goes: { at: 0 to 1 }
// The front door (server.mjs) runs one of these per visitor, as a child process: the dials
// move CFG, which is the whole process's, so a process each is what keeps villages apart.
// With RUN_SECONDS or RUN_ROUNDS it runs one village headless and exits.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { CFG, GOODS, ROOT, HOUSES } from './config.mjs';
import { connectChain, explorer, PROGRAM_ID, IS_PUBLIC, CAN_TURN, lockedValue, MAX_AGENTS } from './chain.mjs';
import { goAhead } from './ahead.mjs';
import { createWorld } from './world.mjs';
import { makeTools, toolDefs } from './tools.mjs';
import { stubBrain } from './brains/stub.mjs';
import { providerNames, providerBrain, modelFor, missing, setRuntimeKey, clearRuntimeKeys, hasEnvKey, offered, checkKey } from './brains/providers.mjs';
import { systemPrompt } from './brains/prompt.mjs';
import { nameOf, snapshot as tunableSnapshot, apply as applyTunables, preset as presetChanges, resetLive, REV } from './tunables.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Dials from the environment, for headless A/B runs — the same dials the panel pulls
// (tunables.mjs), by the same keys:
//   DIALS='TASKS.gather_wood.yield=24,BANK.RATE_PER_ROUND=0.002'   set before the village is born
//   SCHEDULE='50:CATCH=0.5;80:CATCH=1'                             pulled as that round is decided
const parseDials = s => Object.fromEntries(s.split(',').map(kv => kv.split('=').map(x => x.trim())).filter(kv => kv.length === 2)
  .map(([k, v]) => [k, v === 'true' ? true : v === 'false' ? false : +v]));
const BIRTH_DIALS = parseDials(process.env.DIALS ?? '');
if (Object.keys(BIRTH_DIALS).length) {
  const moved = applyTunables(BIRTH_DIALS);
  const unknown = Object.keys(BIRTH_DIALS).filter(k => !moved.some(m => m.key === k));
  console.log(`dials: ${moved.map(m => `${m.label} ${m.fromShown} → ${m.toShown}`).join('; ')}${unknown.length ? `   (unchanged or unknown: ${unknown.join(', ')})` : ''}`);
}
const SCHEDULE = (process.env.SCHEDULE ?? '').split(';').map(x => x.trim()).filter(Boolean)
  .map(x => ({ round: +x.slice(0, x.indexOf(':')), changes: parseDials(x.slice(x.indexOf(':') + 1)) })).sort((a, b) => a.round - b.round);
const coins = c => (c / 100).toFixed(2);

// How fast a scripted village lives. Its villagers wait before they answer, as long as a model would, and
// the viewer can shorten that wait: `at` runs from 0, their own pace, to 1, no wait at all, when a round is
// as quick as this machine can work it out: the village runs ahead and the chain settles it from just behind
// (ahead.mjs). In between each step shortens the round by the same factor. The model's villagers think as
// fast as they think, so there it is refused.
const BASE_PACE = CFG.STUB_PACE;
// A village on a chain of our own runs ahead of it. On a public one, and headless, where runs are compared
// with those of before, each round waits for its transactions.
const AHEAD = !IS_PUBLIC && CAN_TURN && !!BASE_PACE;
const ownPace = () => { CFG.STUB_PACE = BASE_PACE; };
const roundAtPace = pace => CFG.DECIDE_MS_EXPECTED * pace + sim.chainMs;
function paceAt(at) {
  if (at <= 0) return BASE_PACE || 1;
  if (at >= 1) return 0;
  const slow = roundAtPace(BASE_PACE || 1);
  return Math.max(0, slow * (sim.chainMs / slow) ** at - sim.chainMs) / CFG.DECIDE_MS_EXPECTED;
}
function setSpeed({ at }) {
  if (!sim) return { error: 'No village is running.' };
  if (sim.brain.name !== 'stub') return { error: 'Only a scripted village can be hurried.' };
  if (typeof at !== 'number' || !Number.isFinite(at)) return { error: 'send { at: 0 to 1 }' };
  sim.speed = Math.min(1, Math.max(0, at)); sim.lately = []; sim.mixed = true;       // the round under way is part one, part the other
  sim.brain.repace(() => { CFG.STUB_PACE = paceAt(sim.speed); });
  sim.brain.quick(CFG.STUB_PACE < 0.05);
  sim.W.expectRounds(roundAtPace(CFG.STUB_PACE));
  return speedNow();
}
// What it comes to: rounds a minute over the last few at this speed, or before there are any, what to expect.
const speedNow = () => sim.brain.name !== 'stub' ? null : { at: sim.speed,
  perMinute: Math.round(60_000 / (sim.lately.length ? sim.lately.reduce((a, b) => a + b, 0) / sim.lately.length : roundAtPace(CFG.STUB_PACE))) };

// Which providers a run can think with (brains/providers.mjs). .env picks the default; the
// dashboard's dropdown passes a choice to /start, so two can be compared without a restart.
//
// The brain is built once per run: its token tallies belong to that run, so the choice is
// made at /start and holds until the run stops. A provider that can't run — no key, no
// model — falls back to the stub rather than killing the run.
function makeBrain(choice = CFG.PROVIDER, model) {
  if (choice === 'stub') return stubBrain();
  const why = missing(choice, model);
  if (!why) return providerBrain(choice, model);
  console.warn(`\n  provider=${choice}: ${why}. Using the stub.\n`);
  return stubBrain();
}

// HOSTED=1 is the public site: the server may hold no API key (a visitor pastes one for their
// own run), and MAX_ROUNDS stops a run by itself, so a forgotten tab can't spend anyone's key.
const HOSTED = process.env.HOSTED === '1';
const MAX_ROUNDS = +process.env.MAX_ROUNDS || 0;
// A scripted village costs nobody anything: it goes on until somebody stops it (or closes the page, server.mjs).
const roundsFor = brain => brain?.name === 'stub' ? 0 : MAX_ROUNDS;
// So its log may not grow for ever either. Past this many bytes it keeps one round in a hundred and what the
// viewer changed, and past twice that nothing more. A headless run is there to be read, and is logged whole.
const LOG_FULL = (+process.env.LOG_FULL_MB || 200) * 1e6;
const HEADLESS = !!(CFG.RUN_SECONDS || CFG.RUN_ROUNDS);
const logs = (s, e) => s.logged < LOG_FULL || s.brain.name !== 'stub' || HEADLESS || s.logged < 2 * LOG_FULL && (e.type === 'round' ? e.round % 100 === 0 : e.type === 'policy' || e.type === 'prompt');
const trim = map => { if (map.size > 2000) for (const k of map.keys()) { map.delete(k); if (map.size <= 1000) break; } };
const tell = msg => { if (process.send) process.send(msg); };       // the front door, if there is one

// ---- one simulation at a time --------------------------------------------------
let sim = null;          // { W, chain, brain, clock, gen, startedAt, log }
let ended = null;        // the last run, kept to be read after it stops: { snapshot, agents, agentLog }
let gen = 0;
const sseClients = new Set();

// A hurried village has more news than a page can show or a disk should hold: hundreds of decisions between
// two frames. Then the page is sent the latest of everything ten times a second, in the order it happened,
// and what only repeats a decision is left out of the log.
const HURRIED_MS = 700, REPEATS = new Set(['order', 'activity', 'lifestyle', 'shop_plan', 'sale_plan']);
let news = null;                     // { round, decided: agent -> its latest decision }, waiting to go out
const send = text => { for (const res of sseClients) res.write(text); };
function sendNews() {
  const n = news; news = null;
  if (!n) return;
  const lines = [...n.decided.values()].filter(d => !n.round || d.round <= n.round.round);
  if (n.round) lines.push(n.round);
  if (n.round) lines.push(...[...n.decided.values()].filter(d => d.round > n.round.round));
  send(lines.map(x => `data: ${JSON.stringify(x)}\n\n`).join(''));
}
const writeLines = s => { if (s.lines) { s.log.write(s.lines); s.lines = ''; } };
function broadcast(e) {
  const hurried = sim && sim.speed > 0 && sim.W.roundMs < HURRIED_MS, logged = (!hurried || !REPEATS.has(e.type)) && (!sim || logs(sim, e));
  const all = !hurried || e.type === 'error' || e.type === 'ended' || e.type === 'tunables' || e.type === 'policy';
  const text = logged || all ? JSON.stringify(e) : '';
  if (all) { sendNews(); if (sseClients.size) send(`data: ${text}\n\n`); }
  else if (sseClients.size) {
    if (!news) { news = { round: null, decided: new Map() }; setTimeout(sendNews, 100); }
    if (e.type === 'round') news.round = { type: 'round', t: e.t, round: e.round, roundMs: Math.round(sim.W.roundMs), prices: e.prices, volumes: e.volumes, ms: e.ms, trades: [], agents: e.agents.map(a => ({ id: a.id, activity: a.activity, made: a.made })) };
    else if (e.type === 'decision') news.decided.set(e.agent, { type: 'decision', t: e.t, agent: e.agent, name: e.name, round: e.round, ms: e.ms, outcome: e.outcome, kept: e.kept, activity: e.activity, place: e.place, orders: [] });
  }
  if (logged && sim) {                       // a few lines at a time: a write each was a call to the disk for every order
    const s = sim;
    s.lines += text + '\n'; s.logged += text.length + 1;
    if (s.lines.length > 1 << 16) writeLines(s); else s.writing ??= setTimeout(() => { s.writing = null; writeLines(s); }, 100);
  }
  // Each villager's decisions, kept for the dashboard's per-agent log (GET /agent). The
  // observation (`saw`) is left out — it is kilobytes a turn and is in events.jsonl anyway.
  if (e.type === 'decision' && sim?.agentLog) {
    const log = sim.agentLog.get(e.agent) ?? [];
    if (!log.length) sim.agentLog.set(e.agent, log);
    log.push({ t: e.t, round: e.round, outcome: e.outcome, ms: e.ms, kept: e.kept, thought: e.thought, activity: e.activity,
               orders: e.orders, ...(e.straggler ? { straggler: true } : {}),
               // what each job was worth to it that turn (cents it could count on), and the model's own
               // thinking where the provider returns it: the panel sets the choice beside its options
               jobs: (e.jobValues ?? []).map(j => ({ task: j.task, sure: Math.round(j.sure), can: !!j.can })),
               ...(e.reasoning?.length ? { reasoning: [].concat(e.reasoning).join('\n').slice(0, 2000) } : {}),
               actions: (e.actions ?? []).map(x => ({ tool: x.tool, input: x.input, result: String(x.result ?? '').slice(0, 400), ...(x.rejected ? { rejected: true } : {}) })) });
    if (log.length > sim.keep) log.shift();
  }
  if (e.type === 'round') {
    // the bank's collect signature for each collection / foreclosure, for the dashboard's bank feed
    for (const f of [...e.foreclosures, ...e.collected]) if (f.sig) sim.sigs.set(`${e.round}|${f.kind}|${f.name}`, f.sig);
    trim(sim.sigs); trim(sim.sigOf);
    const W = sim.W, acts = {};
    for (const a of W.agents) { const k = a.activity?.task ?? 'deciding'; acts[k] = (acts[k] ?? 0) + 1; }
    const st = sim.brain.stats();
    if (sim.speed > 0 && sim.W.roundMs < HURRIED_MS && e.round % (e.round < 1000 ? 50 : 1000)) return;
    console.log(`round ${String(e.round).padStart(3)} | money ${coins(e.bank.supply)} debt ${coins(e.bank.debtTotal)} equity ${coins(e.bank.equity)} | ` +
      GOODS.map((g, i) => `${g} ${coins(e.prices[i])} (${e.volumes[i]})`).join('  ') +
      ` | fish ${acts.gather_food ?? 0} wood ${acts.gather_wood ?? 0} craft ${acts.craft_net ?? 0} smoke ${acts.smoke_fish ?? 0} build ${acts.build_house ?? 0} idle ${acts.idle ?? 0}` +
      ` | hungry ${W.agents.filter(a => a.hunger > 0).length} cold ${W.agents.filter(a => a.cold >= 2).length}` +
      ` | real gdp ${coins(e.metrics.realGdp)} houses ${e.metrics.homeowners}+${e.metrics.building}` +
      (e.decide ? ` | decide p50 ${(e.decide.p50 ?? e.decide.median) / 1000 | 0}.${String(Math.round(((e.decide.p50 ?? e.decide.median) % 1000) / 100))}s` +
        ` waited ${(e.decide.slowest / 1000).toFixed(1)}s${e.decide.timeouts ? ` (${e.decide.timeouts} timed out)` : ''}` +
        `${e.decide.stragglers ? ` (${e.decide.stragglers} left behind)` : ''}` : '') +
      (e.collected.length ? ` | collected ${e.collected.map(f => f.name).join(', ')}` : '') +
      (e.foreclosures.length ? ` | FORECLOSED ${e.foreclosures.map(f => f.name).join(', ')}` : '') + ` | ${e.txs} tx ${e.ms}ms` +
      // where the chain half of the round went, so a slow round can be read, not guessed
      (e.phases ? ` [${Object.entries(e.phases).filter(([, v]) => v >= 20).map(([k, v]) => `${k} ${v}`).join(' ')}]` : '') +
      (st.calls ? ` | llm ${st.calls} calls $${st.cost.toFixed(3)}${st.rateLimited ? ` ${st.rateLimited} 429s` : ''}` : ''));
  }
  if (e.type === 'error') console.error(`  ! ${e.message}`);
}

// How many villagers, from the page or from .env. The ledger has room for MAX_AGENTS
// and the program refuses more, so the dial stops where the chain does.
function setAgents(n) {
  const want = Math.round(+n);
  if (!Number.isFinite(want) || want < 1) return CFG.AGENTS;
  CFG.AGENTS = Math.min(want, MAX_AGENTS);
  return CFG.AGENTS;
}

// { provider, model, agents, apiKey, replace } from the page; whatever is left out is what .env says, or the last run's.
let starting = false, openChain = null;
async function start(opts = {}) {
  if ((sim && !opts.replace) || starting) return 'already running';
  starting = true;
  try {
    // `replace`: the village running now makes way, but only once the new one is known to be
    // able to start. A mistyped key must not cost anybody the village they had.
    const plan = await check(opts);
    if (plan.error) return plan;
    if (sim || ending) await stop('replaced');
    return await begin(plan);
  } catch (e) {
    console.error(`start failed: ${e.message ?? e}`);
    clearRuntimeKeys(); openChain?.close(); openChain = laid = null;
    return { error: String(e.message ?? e).slice(0, 300) };
  } finally { starting = false; }
}
// Who will play it, and whether they can. Nothing is changed here.
async function check({ provider: choice, model, agents, apiKey, dials }) {
  if (HOSTED && choice && !offered().includes(choice)) return { error: 'That provider is not offered here.' };
  const pick = offered().includes(choice) ? choice : CFG.PROVIDER;
  if (apiKey != null && pick !== 'stub') {
    const key = String(apiKey).trim();
    if (!/^[\x21-\x7e]{20,400}$/.test(key)) return { error: 'That does not look like an API key.' };
    const refused = await checkKey(pick, key, model);
    return refused ? { error: `The provider refused that key: ${refused}` } : { pick, model, agents, key, dials };
  }
  // At a desk a provider without a key falls back to the stub and says so on the console;
  // nobody on the hosted site reads that console, so there it is an answer.
  if (HOSTED && pick !== 'stub' && missing(pick, model)) return { error: 'That provider needs an API key.' };
  return { pick, model, agents, dials };
}
// How many, and what the visitor set for their next village in the last one's settings (the front door
// carries those over: every village is a process of its own).
function populate(agents, dials) {
  if (dials) applyTunables(dials);
  if (agents != null) setAgents(agents);
  if (HOSTED && CFG.AGENTS > 100) setAgents(100);   // however the number was set
}

// Laying a ledger takes the chain a second or two and depends on nothing but how many will live there
// and on what terms. So the front door asks for one while the visitor is still on the menu (`prepare`),
// and a start on the same terms finds it laid. Any other start lays its own.
let laid = null;                     // { key, chain }
function ledgerFor(pace) {
  const key = JSON.stringify([CFG.AGENTS, CFG.START_CASH, CFG.START_FOOD, CFG.START_WOOD, CFG.START_PRICES, CFG.BANK, pace]);
  if (laid?.key !== key) {
    laid?.chain.then(c => c.close(), () => {});
    laid = { key, chain: layLedger(pace) };
  }
  return laid.chain;
}
function prepare({ agents, dials }) {
  if (sim || starting || IS_PUBLIC) return;         // on a public cluster a ledger costs real rent
  populate(agents, dials);
  const mine = ledgerFor(CFG.STUB_PACE);
  mine.catch(() => { if (laid?.chain === mine) laid = null; });       // the start will try again, and say why
}

// The slots are timed for a second first. A visitor who presses Start inside that second is not kept waiting
// for it where the validator is the front door's own: what it was started with says how long its slots are.
let slotMs = null, hurry = null;
const NOMINAL_MS = process.env.MANAGED_VALIDATOR === '1' ? (+process.env.TICKS_PER_SLOT || 16) * 6.25 : 0;
async function layLedger(pace) {
  const chain = await connectChain();
  // The bank's terms, fixed on-chain for the life of the ledger. Interest is
  // BANK.RATE_PER_ROUND per ROUND held. Terms are chosen in rounds, whose length the chain
  // can't know, so the chain accepts any whole number of slots (unit 1) and the sim sends
  // each new loan's term as rounds × the measured slots per round (world.mjs termSlots).
  // No credit (CREDIT=0) is LTV 0, which the program enforces: every borrow fails.
  const B = CFG.BANK, money = CFG.AGENTS * CFG.START_CASH, bps = x => Math.round(x * 10_000);
  // Measure the cluster's slot length rather than assume it. The chain can only count
  // slots, so a rate per round has to be sent as a rate per so many slots — and a validator
  // run with shorter slots (backend/scripts/validator.sh TICKS_PER_SLOT) puts more slots in
  // the same round. Measured once here and written back to CFG, which world.mjs reads live,
  // so neither the slot length nor the round length changes the rate the dial names.
  CFG.SLOT_MS = slotMs ??= Math.min(NOMINAL_MS * 2 || Infinity, Math.round(await Promise.race([chain.measureSlotMs(), new Promise(r => { hurry = () => r(NOMINAL_MS); if (starting && NOMINAL_MS) hurry(); })])));          // a busy moment is not how the whole run will go
  // A round is the decisions plus the settling, which is a matter of slots whether they last 120ms or 400ms:
  // about two on a validator of our own, 4.6 a call at a time. (A headless village that does not wait is
  // held to the 4.6 it was always priced for.) Assumed to be 6s everywhere, a round charged the hosted
  // site's villagers a quarter more than the dial says.
  if (!process.env.ROUND_MS_EXPECTED) CFG.ROUND_MS_EXPECTED = Math.round(CFG.DECIDE_MS_EXPECTED * pace + (pace && !IS_PUBLIC ? 2 : 4.6) * CFG.SLOT_MS);
  const roundSlots = Math.max(1, Math.round(CFG.ROUND_MS_EXPECTED / CFG.SLOT_MS));
  console.log(`slot ${CFG.SLOT_MS}ms measured — a round of interest is ${roundSlots} slots ` +
    `(${(CFG.ROUND_MS_EXPECTED / 1000).toFixed(1)}s), ${(B.RATE_PER_ROUND * 100).toFixed(2)}% a round`);
  // Every agent gets a purse with it: an SPL token account of their own, so the coins they earn
  // and spend are real SETTLERS moving between real addresses, not a number in our ledger.
  await chain.openLedger(CFG.AGENTS, CFG.START_CASH, CFG.START_FOOD, CFG.START_WOOD, CFG.START_PRICES,
    Math.round(B.SEED * money), {
      // The ledger's LTV is the run's hard ceiling, enforced by the program and unchangeable
      // once the ledger exists. The bank's policy today (CFG.BANK.LTV, which the control
      // panel moves) is applied inside it by world.mjs — so the panel can tighten credit
      // mid-run and can never loosen it past what the chain agreed to.
      ltvBps: B.CREDIT ? bps(Math.max(B.LTV, B.LTV_CEILING)) : 0, rateBps: bps(B.RATE_PER_ROUND), ratePeriodSlots: AHEAD ? 1 : roundSlots,      // ahead, loans are counted in rounds
      // marginBps 10000 is the loosest lib.rs allows (ltv_bps <= margin_bps <= 10000); the
      // keeper never cites a margin call anyway, so the chain's margin path is dead.
      penaltyBps: bps(B.PENALTY), kappaBps: bps(B.KAPPA), marginBps: bps(B.MARGIN),
      termUnitSlots: 1, maxTermUnits: 65_535, equityFloor: Math.round(B.EQUITY_FLOOR * money),
    });
  return chain;
}

async function begin({ pick, model, agents, key, dials }) {
  if (key) setRuntimeKey(pick, key);          // in memory, for this run only (providers.mjs)
  // A second village in this process starts from the usual world, not the last one's famine.
  if (gen) { resetLive(); applyTunables(BIRTH_DIALS); }
  populate(agents, dials);
  ownPace();
  const myGen = ++gen;
  const brain = makeBrain(pick, model);
  const pace = brain.name === 'stub' ? CFG.STUB_PACE : 1;
  if (NOMINAL_MS) hurry?.();
  // one laid beforehand may not have come off; that is no reason not to start
  const early = !!laid, ledger = await ledgerFor(pace).catch(e => { laid = null; if (!early) throw e; return ledgerFor(pace); });
  laid = null;                       // it is this village's now
  openChain = ledger;                // so a start that fails after this can hang up (start's catch)
  const kept = { settled: [], sigOf: new Map() };      // what has settled lately, and the signature each ticket came to
  const chain = AHEAD ? goAhead(ledger, await ledger.fetch().then(L => L.purses ? L : ledger.fetch()), {
    onError: message => W.emit('error', { message }),
    onSettled: (sig, ops) => {
      const whats = new Map(); for (const o of ops) if (o.what) { const k = o.what.replace(/ · .*/, ''); whats.set(k, (whats.get(k) ?? 0) + 1); }
      const what = [...whats].map(([k, n]) => n > 1 ? `${n} ${k === 'goods' ? k : k === 'coins move' ? 'coin moves' : `${k}s`}` : k).join(', ');
      kept.settled.unshift({ sig, what, round: ops.at(-1).round }); if (kept.settled.length > 200) kept.settled.pop();
      for (const o of ops) if (o.what === 'collection') kept.sigOf.set(o.ticket, sig);
    },
  }) : ledger;

  const W = createWorld(chain, await chain.fetch(), { onEvent: e => sim && broadcast(e) });

  // every run is saved: runs/<timestamp>/events.jsonl + meta.json (+ final.json on stop)
  // A folder of its own, even when two servers start a run in the same second (scripts/signs.mjs).
  fs.mkdirSync(path.join(ROOT, 'runs'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  let dir = path.join(ROOT, 'runs', stamp);
  for (let k = 2; ; k++) { try { fs.mkdirSync(dir); break; } catch (e) { if (e.code !== 'EEXIST') throw e; dir = path.join(ROOT, 'runs', `${stamp}-${k}`); } }
  fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({
    startedAt: new Date().toISOString(), provider: brain.name,
    program: PROGRAM_ID.toBase58(), ledger: chain.ledger.publicKey.toBase58(),
    keeper: chain.keeper.publicKey.toBase58(),
    mint: chain.mint.toBase58(), vault: chain.vault.toBase58(),
    config: { ...CFG, RPC: undefined },
    dials: BIRTH_DIALS,             // DIALS=… : what was moved off the defaults before the village was born
    agents: W.agents.map(a => ({ id: a.id, name: a.name, skills: a.skills, traits: a.traits })),
  }, null, 2));
  sim = { W, chain, brain, gen: myGen, startedAt: Date.now(), dir, sigs: new Map(), agentLog: new Map(), startSupply: CFG.AGENTS * CFG.START_CASH,
          paused: false, pausing: false, resumeClock: null, speed: 0, lately: [], mixed: false, chainMs: AHEAD ? 30 : 2 * CFG.SLOT_MS,
          ...kept, lines: '', logged: 0, rounds: roundsFor(brain), keep: Math.max(200, Math.min(1000, Math.round(30_000 / CFG.AGENTS))),       // what is kept of each villager's log
          log: fs.createWriteStream(path.join(dir, 'events.jsonl')) };
  ended = null;
  tell({ running: dir, endless: !sim.rounds });
  console.log(`logging to ${path.relative(ROOT, dir)}/`);
  console.log(`\nstarted   provider=${brain.name}   agents=${CFG.AGENTS}   ledger ${chain.ledger.publicKey.toBase58()}`);
  console.log(`SETTLERS  ${chain.mint.toBase58()}   (mint authority: itself — no key for it exists)`);

  W.hurried = brain.name === 'stub' && !!BASE_PACE;
  if (W.hurried) brain.quick(BASE_PACE < 0.05);

  const alive = () => sim && sim.gen === myGen && !sim.stopping;
  // One agent's turn: its brain decides, and the round waits up to DECIDE_TIMEOUT_MS — or
  // until a quorum of the village has answered (CFG.DECIDE_QUORUM), whichever comes first.
  // A late answer is discarded either way: the call is aborted, tools.close() refuses
  // anything it still tries, and endDecision has already emptied its draft — so a straggler
  // can neither touch the round that has run nor leak an order into the next one. Without an
  // answer the agent keeps its last job and has no orders this round.
  // `quorum` is the round's shared barrier: a promise that resolves once enough have answered.
  async function decideOne(a, quorum) {
    const t0 = Date.now(), tools = makeTools(W, a), ac = new AbortController();
    tools.signal = ac.signal;
    W.beginDecision(a);
    // what each job was worth to this villager as its turn began: the numbers behind the
    // "what one shift of yours is worth" lines in `saw`, so nobody has to parse them back out
    const jobValues = W.jobValues(a).map(j => ({ task: j.task, raw: Math.round(j.raw), sure: Math.round(j.sure), can: j.can }));
    let timer;
    const late = {}, onClock = brain.wait && BASE_PACE;      // a scripted villager's time runs as fast as the village does
    const outcome = await Promise.race([
      Promise.resolve().then(() => brain.decide(a, tools)).then(() => 'ok', e => { W.emit('error', { agent: a.id, message: e.message }); return 'error'; }),
      onClock ? brain.wait(CFG.DECIDE_TIMEOUT_MS, late).then(() => 'timeout')
        : new Promise(r => { timer = setTimeout(() => r('timeout'), CFG.DECIDE_TIMEOUT_MS); }),
      quorum.reached.then(() => 'straggler'),
    ]);
    clearTimeout(timer); late.cancel?.();
    tools.close();
    const straggler = outcome === 'straggler';
    if (outcome === 'timeout' || straggler) { ac.abort(); tools.quit?.(); }
    const ok = outcome === 'ok' && tools.answered();
    W.endDecision(a, ok);
    if (ok) a.decisions++;
    if (!a.activity) W.keepJob(a);
    // Anyone whose own call came back counts toward the quorum, answer or not — a village
    // where half the brains error out must still be able to close its round.
    if (outcome === 'ok' || outcome === 'error') quorum.answered();
    const ms = Date.now() - t0;
    // Per agent, the moment that agent's own decision lands — not batched at the round
    // barrier. `outcome` keeps its old vocabulary ('ok' | 'timeout' | 'error' | 'no answer')
    // so nothing downstream has to learn a new word; a villager the quorum left behind is a
    // 'timeout' carrying `straggler: true`.
    W.emit('decision', { agent: a.id, name: a.name, round: W.round + 1, ms,
                         outcome: ok ? 'ok' : outcome === 'ok' ? 'no answer' : straggler ? 'timeout' : outcome,
                         ...(straggler ? { straggler: true } : {}),
                         kept: !!a.activity?.kept, thought: a.thought, activity: a.activity?.task,
                         place: a.activity?.place ?? null,
                         orders: a.orders.map(o => ({ side: o.side, good: GOODS[o.good], qty: o.qty, limit: o.limit, seq: o.seq })),
                         ...(a.model ? { model: a.model } : {}),
                         jobValues, saw: tools.log.saw, actions: tools.log.actions,
                         // the model's own reasoning text, when the provider returns any (trace.mjs)
                         ...(tools.log.reasoning ? { reasoning: tools.log.reasoning } : {}) });
    return { ms, timedOut: outcome === 'timeout', straggler, ok };
  }
  // The decision phase's barrier. `reached` resolves the moment `need` villagers have
  // answered; every decision still in flight then sees it and gives up its turn.
  function makeQuorum(n) {
    const need = Math.max(1, Math.ceil(n * Math.min(1, Math.max(0, CFG.DECIDE_QUORUM))));
    let done = 0, fire, at = null;
    const reached = new Promise(r => { fire = r; });
    return {
      need, reached, closedAt: () => at,
      answered() { if (++done >= need && at === null) { at = Date.now(); fire(); } },
    };
  }
  // The clock: every round, all agents decide at once; the round waits for the slowest (up to
  // the timeout), then plays out — shifts, meals, fires, rot, the market — and settles on-chain.
  async function waitIfPaused() {
    if (!alive()) return;
    if (sim.pausing) {
      sim.pausing = false;
      sim.paused = true; tell({ paused: true });
      console.log(`paused after round ${W.round}`);
    }
    if (sim.paused) {
      const woken = new Promise(resolve => { sim.resumeClock = resolve; });   // before anything waits, or a resume could be missed
      const slotNow = () => chain.slot().catch(() => W.roundSlot), since = Date.now(), slot = await slotNow();
      await woken;
      if (sim) sim.resumeClock = null;
      if (!alive()) return;
      // A pause is not a round. Counted as one, 40 seconds of it had the villagers of a fast run quoted
      // seven times the interest they were paying before, and it took a dozen rounds to wear off.
      W.roundAt += Date.now() - since; W.roundSlot += Math.max(0, await slotNow() - slot);
    }
  }
  // The standing instructions and tool descriptions every villager is given, written to the
  // run log once and again whenever a dial rewrites them — so a decision's `saw` can always be
  // read beside the exact prompt that was in force (backend/scripts/trace.mjs --prompt).
  let promptRev = null;
  const logPrompt = () => {
    if (promptRev === REV) return;
    promptRev = REV;
    W.emit('prompt', { round: W.round + 1, system: systemPrompt(), tools: toolDefs() });
  };
  async function clock() {
    let began = Date.now();
    while (alive()) {
      await waitIfPaused();
      if (!alive()) return;
      logPrompt();
      if (chain.room) await Promise.race([chain.room(), new Promise(r => { sim.leave = r; })]);             // not too far ahead of the chain
      if (!alive()) return;
      const t0 = Date.now();
      const quorum = makeQuorum(W.agents.length);
      const res = await Promise.all(W.agents.map(a => decideOne(a, quorum)));
      if (!alive()) return;
      const ms = res.map(r => r.ms).sort((x, y) => x - y);
      const at = p => ms.length ? ms[Math.min(ms.length - 1, Math.round((ms.length - 1) * p))] : 0;
      const waited = Date.now() - t0;
      await W.playRound({ waitMs: waited, slowest: ms.at(-1), median: ms[ms.length >> 1],
                          // the barrier's shape: the round waits for the slowest, so the gap
                          // between p50 and max is exactly what waiting for it costs
                          p50: at(0.5), p90: at(0.9), p95: at(0.95), max: ms.at(-1) ?? 0,
                          timeouts: res.filter(r => r.timedOut).length, noAnswer: res.filter(r => !r.ok && !r.timedOut && !r.straggler).length,
                          // the quorum close, added beside the old fields and never in place of them:
                          // how many villagers the round needed, how many it left behind, and when it closed
                          quorum: CFG.DECIDE_QUORUM, quorumNeed: quorum.need,
                          quorumMs: quorum.closedAt() ? quorum.closedAt() - t0 : null,
                          stragglers: res.filter(r => r.straggler).length });
      chain.rest?.();
      // Interest is charged by the clock, so a headless village is held to the round it was priced for.
      // On a quiet machine this waits for nothing; what a busy one needs is a longer ROUND_MS_EXPECTED.
      if (brain.name === 'stub' && !BASE_PACE) await sleep(Math.max(0, t0 + CFG.ROUND_MS_EXPECTED - Date.now()));
      else if (sim) {
        const took = Date.now() - began; began = Date.now();
        sim.chainMs = Math.max(5, 0.8 * sim.chainMs + 0.2 * (took - waited));
        if (sim.mixed) sim.mixed = false; else { sim.lately.push(took); if (sim.lately.length > (took < 500 ? 60 : 12)) sim.lately.shift(); }
        if (sim.speed > 0 && sim.speed < 1) brain.repace(() => { CFG.STUB_PACE = paceAt(sim.speed); });       // the chain has its quick and slow spells
      }
      if (sim?.rounds && W.round >= sim.rounds) return;        // stopped below, within the second; it must not play on till then
      await waitIfPaused();
    }
  }
  sim.clock = clock().catch(e => console.error(`clock stopped: ${e.stack}`));
  return 'started';
}

function pause() {
  if (!sim) return 'not running';
  if (sim.paused) return 'already paused';
  sim.pausing = true;
  return 'pausing after this round';
}

function resume() {
  if (!sim) return 'not running';
  if (sim.pausing) {
    sim.pausing = false;
    return 'pause cancelled';
  }
  if (!sim.paused) return 'not paused';
  sim.paused = false; tell({ paused: false });
  sim.resumeClock?.();
  console.log(`resumed at round ${sim.W.round}`);
  return 'resumed';
}

// Whoever asks while a run is already ending waits for that same ending: its last
// act is to forget the visitor's key, and the next run may be about to bring one.
let ending = null;
let saved = Promise.resolve();     // the last of a village that has stopped: its chain catches up, and its run is written down
const stop = why => ending ??= end(why).finally(() => { ending = null; });
async function end(why = 'stopped') {
  if (!sim) return 'not running';
  const s = sim;
  s.stopping = true;
  s.leave?.();
  s.resumeClock?.();               // a paused clock must wake up so it can observe stopping
  await s.clock;                  // the round in progress finishes; a decision phase in progress is dropped
  // a round dropped in its decision phase never happened, so nobody's log ends with it
  for (const [id, log] of s.agentLog) s.agentLog.set(id, log.filter(d => d.round <= s.W.round));
  ownPace();
  ended = { snapshot: { ...state(), running: false, ended: why }, agents: s.W.agents, agentLog: s.agentLog };
  sim = null;
  broadcast({ type: 'ended', why });
  clearRuntimeKeys();                 // a visitor's key lives exactly as long as their run
  saved = save(s, ended.snapshot.chain);
  return 'stopped';
}
async function save(s, shown) {
  // what the village did last is still on its way
  await Promise.race([s.chain.settled?.(), sleep(30_000)]);
  Object.assign(shown, { transactions: s.chain.txCount(), behind: 0 });
  // whatever goes wrong with the last read of the chain, the slot is given back
  try {
    const real = s.chain.real ?? s.chain, L = await real.fetch();
    fs.writeFileSync(path.join(s.dir, 'final.json'), JSON.stringify({
      stoppedAt: new Date().toISOString(), rounds: s.W.round, transactions: s.chain.txCount(),
      policy: s.W.policyLog,          // every dial pulled, and the round it landed on
      llm: s.brain.stats(), chain: L,
      mint: s.chain.mint.toBase58(), settlersSupply: await real.settlersSupply(), ...(s.chain.stats ? { ahead: s.chain.stats() } : {}),
    }, null, 2));
    console.log(`saved ${path.relative(ROOT, s.dir)}/`);
  } catch (e) { console.error(`final.json was not written: ${e.message}`); }
  writeLines(s); s.log.end();
  console.log(`stopped after ${s.W.round} rounds, ${s.chain.txCount()} transactions`);
  if (process.send) s.chain.close();
  tell({ running: null });
}

// a ticket is not a signature yet (ahead.mjs)
const signed = sigs => (sigs ?? []).filter(s => s.sig[0] !== '~');

const inCoins = h => ({ ...h, prices: h.prices.map(p => p / 100),
  supply: h.supply / 100, debt: h.debt / 100, badDebt: h.badDebt / 100, equity: h.equity / 100, lendingCap: h.lendingCap / 100, writtenOff: h.writtenOff / 100,
  gdp: h.gdp / 100, realGdp: (h.realGdp ?? 0) / 100, slack: h.slack / 100, credit: h.credit / 100, money: h.money / 100 });

// ---- snapshot for the dashboard ------------------------------------------------
function state() {
  if (!sim && ended) return { ...ended.snapshot, starting };
  if (!sim) return { running: false, providers: offered(), maxAgents: MAX_AGENTS, hosted: HOSTED, starting, maxRounds: MAX_ROUNDS, keys: Object.fromEntries(providerNames().filter(n => n !== 'stub').map(n => [n, hasEnvKey(n)])),
                     config: { agents: CFG.AGENTS, maxAgents: MAX_AGENTS, provider: CFG.PROVIDER, model: modelFor(CFG.PROVIDER), decideTimeoutMs: CFG.DECIDE_TIMEOUT_MS, decideQuorum: CFG.DECIDE_QUORUM }, policy: [] };
  const { W, chain, brain } = sim;
  const sum = f => W.agents.reduce((s, a) => s + f(a), 0);
  const doing = {};
  for (const a of W.agents) { const k = a.activity?.task ?? 'deciding'; doing[k] = (doing[k] ?? 0) + 1; }
  return {
    running: true, paused: sim.paused, pausing: sim.pausing, provider: brain.name, providers: offered(),
    hosted: HOSTED, starting, maxRounds: sim.rounds, keys: Object.fromEntries(providerNames().filter(n => n !== 'stub').map(n => [n, hasEnvKey(n)])),
    config: { agents: CFG.AGENTS, maxAgents: MAX_AGENTS, provider: CFG.PROVIDER, model: modelFor(CFG.PROVIDER), decideTimeoutMs: CFG.DECIDE_TIMEOUT_MS, decideQuorum: CFG.DECIDE_QUORUM },
    round: W.round, roundMs: Math.round(W.roundMs), speed: speedNow(),
    decide: W.lastRound?.decide ?? null,
    // last round's wall-clock, phase by phase (ms): sim, settle, loans, read, keeper,
    // auctions, purses, books, emit. Added, never renamed — the dashboard may ignore it.
    phases: W.lastRound?.phases ?? null,
    seconds: Math.round((Date.now() - sim.startedAt) / 1000),
    prices: Object.fromEntries(GOODS.map((g, i) => [g, W.prices[i] / 100])),
    volumes: Object.fromEntries(GOODS.map((g, i) => [g, W.volumes[i]])),
    bank: { supply: W.bank.supply / 100, startSupply: sim.startSupply / 100,
            debt: W.bank.debtTotalNow / 100, badDebt: W.bank.badDebt / 100, goods: W.bank.goods,
            creditOn: W.ltvBps() > 0, ltv: W.ltvBps() / 10_000, ltvCeiling: W.bank.terms.ltvBps / 10_000,
            ratePerMin: W.ratePerMin(), ratePerRound: W.ratePerRound(), terms: W.termRounds(), autoRepaid: W.autoRepaid,
            equity: W.bank.equity / 100, lendingCap: W.bank.lendingCap / 100, capitalRequired: W.bank.capitalRequired / 100,
            books: Object.fromEntries(Object.entries(W.bank.books).map(([k, v]) => [k, v / 100])),
            overdue: W.overdue,
            keeper: chain.keeper.publicKey.toBase58() },
    totals: { money: sum(a => a.cash) / 100, food: sum(a => a.goods[0]), wood: sum(a => a.goods[1]),
              nets: sum(a => a.goods[2]), smoked: sum(a => a.goods[3]), houses: sum(a => W.houses(a)), homeowners: W.agents.filter(a => W.hasHouse(a)).length,
              building: W.agents.filter(a => a.building).length, housesBuilt: W.housesBuilt, hungry: W.agents.filter(a => a.hunger > 0).length,
              cold: W.agents.filter(a => a.cold >= 2).length },
    doing,
    chain: { program: PROGRAM_ID.toBase58(), ledger: chain.ledger.publicKey.toBase58(),
             explorer: explorer('address', chain.ledger.publicKey.toBase58()),
             mint: chain.mint.toBase58(), mintExplorer: explorer('address', chain.mint.toBase58()),
             settlers: W.settlersSupply,
             transactions: chain.txCount(), lastRound: W.lastRound && { ...W.lastRound, sigs: signed(W.lastRound.sigs) }, behind: chain.lag?.() ?? 0,
             // where the village runs ahead of it: what has settled lately, newest first, a transaction at a time
             settled: chain.ahead ? sim.settled : null },
    llm: brain.stats(),
    agents: W.agents.map(a => ({
      id: a.id, name: a.name, skills: Object.fromEntries(Object.entries(a.skills).map(([k, v]) => [k, +v.toFixed(2)])), cash: a.cash / 100,
      food: a.goods[0], wood: a.goods[1], nets: a.goods[2], smoked: a.goods[3], houses: W.houses(a), house: W.hasHouse(a),
      // a build in progress: shifts worked, out of what it takes this agent (crafting skill sets that)
      building: a.building?.shifts ?? null, buildShifts: (a.building?.shifts ?? 0) + W.buildShiftsLeft(a),
      locked: a.locked, hunger: a.hunger, cold: a.cold,
      debt: W.debtNow(a) / 100, dueIn: W.roundsUntilDue(a), wellbeing: a.wellbeing, wealth: W.wealth(a) / 100,
      orders: a.orders.map(o => `${o.side} ${o.qty} ${GOODS[o.good]} @ ${coins(o.limit)}`),
      activity: a.activity?.task ?? 'deciding',
      // the shift they are on, or while they make up their mind, the one they are coming from
      job: a.activity?.task ?? sim.agentLog.get(a.id)?.findLast(d => d.activity)?.activity ?? null,
      thought: a.thought, memory: a.memory,
      model: a.model ?? null,                     // the model this villager thinks with
    })),
    // every dial pulled this run, with the round it landed on: the charts mark those rounds,
    // so a kink in a price line can be read straight off against the lever that caused it
    policy: W.policyLog.map(p => ({ round: p.round, event: p.event ?? null, changes: p.changes.map(c => ({ key: c.key, label: nameOf(c), group: c.group, fromShown: c.fromShown, toShown: c.toShown })) })),
    events: W.events.filter(e => e.type === 'round' || e.type === 'error').slice(-15).reverse().map(e => e.sigs ? { ...e, sigs: signed(e.sigs) } : e),
    foreclosures: W.bankLog.filter(f => f.kind === 'foreclosed').slice(-8).reverse(),
    metrics: (h => h ? { ...h, gdp: h.gdp / 100, realGdp: (h.realGdp ?? 0) / 100, slack: h.slack / 100, credit: h.credit / 100, money: h.money / 100 } : null)(W.priceHistory.at(-1)),
    // live market: price history for the charts, last round's order book, recent trades
    // the last rounds one by one, and the whole run as the charts draw it (world.mjs `life`), ending in the last round itself
    history: W.priceHistory.slice(-60).map(inCoins),
    life: (W.every > 1 ? [...W.life.filter(r => r.round < W.round), W.priceHistory.at(-1)] : W.life).map(inCoins), every: W.every,
    // every loan, repayment and foreclosure, newest first
    bankFeed: W.bankLog.slice(-14).reverse().map(f => ({ ...f, amount: f.amount / 100, ...(f.debt ? { debt: f.debt / 100 } : {}),
      ...(f.refund ? { refund: f.refund / 100 } : {}), sig: (sig => sig?.[0] === '~' ? sim.sigOf.get(sig) ?? null : sig ?? null)(sim.sigs.get(`${f.round}|${f.kind}|${f.name}`)) })),
    market: (() => {
      const rounds = W.events.filter(e => e.type === 'round');
      const last = rounds.at(-1);
      return {
        book: last ? last.book.map((b, g) => ({ good: GOODS[g], ...b,
          bestBid: b.bestBid ? b.bestBid / 100 : null, bestAsk: b.bestAsk ? b.bestAsk / 100 : null, bankPrice: b.bankPrice ? b.bankPrice / 100 : null })) : [],
        ladder: (W.lastLadder ?? []).map((l, g) => ({ good: GOODS[g], asks: l.asks, bids: l.bids, price: l.price / 100, sold: l.sold,
          offered: l.offered, wanted: l.wanted, bankSale: (s => s && { qty: s.qty, price: s.price / 100 })(W.bankAsk(g)) })),
        live: last?.live ?? 0,
        trades: rounds.slice(-8).flatMap(r => (r.trades ?? []).filter(t => t.side === 'buy')
          .map(t => ({ round: r.round, name: W.agents[t.agent].name, good: t.good, qty: t.qty, price: t.price / 100 }))).slice(-12).reverse(),
      };
    })(),
  };
}

// ---- HTTP ----------------------------------------------------------------------
const json = (res, body, code = 200) => {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
  res.end(JSON.stringify(body));
};

const readBody = req => new Promise((resolve, reject) => {
  let s = '';
  req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
  req.on('error', reject);
});

// The control panel. GET is every dial with its value right now; POST moves them — either
// { changes: { "<key>": value } } or { preset: "<id>" }, which is only a bundle of changes.
// A change lands on the running world at once (the simulation reads CFG every round), is
// announced to the villagers as a plain fact, and is written to the run log.
function setTunables(body) {
  const changes = body.preset ? presetChanges(body.preset, body.off) : body.changes;
  if (!changes) return { error: 'send { changes: {...} } or { preset: "id" }' };
  const moved = applyTunables(changes, sim?.W ?? null);
  if (moved.length) {
    // which event this was, if it was one: the news and the charts name it
    const event = sim && body.preset && tunableSnapshot().presets.find(p => p.id === body.preset);
    if (event) sim.W.policyLog.at(-1).event = { id: event.id, label: event.label, note: event.note, off: !!body.off };
    const round = sim ? sim.W.round + 1 : null;
    // A running world has already emitted (and logged) the change itself, via W.notePolicy.
    console.log(`panel${round ? ` r${round}` : ''}: ${moved.map(m => `${m.label} ${m.fromShown} → ${m.toShown}${m.live ? '' : ' (next run)'}`).join('; ')}`);
  }
  return { moved, ...tunableSnapshot() };
}

const server = http.createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (pathname === '/state') {
      // The run so far is most of it, so a page says up to which round it has it (?since=<round>,<every>) and is
      // sent the rest, or all of it again once the rows have been averaged further (`every`).
      const s = state(), had = /[?&]since=(\d+),(\d+)/.exec(req.url);
      return json(res, had && s.life && s.every === +had[2] ? { ...s, since: +had[1], life: s.life.filter(r => r.round > +had[1]) } : s);
    }
    // one villager's whole run: every decision it made and every line it was told, oldest first
    if (pathname === '/agent' && req.method === 'GET') {
      const id = +new URL(req.url, 'http://localhost').searchParams.get('id');
      const from = sim ? { agents: sim.W.agents, agentLog: sim.agentLog } : ended;
      const a = from?.agents.find(x => x.id === id);
      if (!a) return json(res, { error: 'no such agent' }, 404);
      return json(res, { id: a.id, name: a.name, model: a.model ?? null, traits: a.traits,
                         decisions: from.agentLog.get(a.id) ?? [], journal: a.journal });
    }
    if (pathname === '/tunables' && req.method === 'GET')  return json(res, tunableSnapshot());
    if (pathname === '/tunables' && req.method === 'POST') return json(res, setTunables(await readBody(req)));
    // { provider: "deepinfra", agents: 30 } sets up the run; no body means what .env says
    if (pathname === '/start'  && req.method === 'POST') {
      const r = await start(await readBody(req));
      return r?.error ? json(res, r, 400) : json(res, { result: r });
    }
    // the front door, about to close this process, waits until everything is settled and saved (`?saved`)
    if (pathname === '/stop'   && req.method === 'POST') { const result = await stop(); if (req.url.includes('?saved')) await saved; return json(res, { result }); }
    if (pathname === '/speed'  && req.method === 'POST') {
      const r = setSpeed(await readBody(req));
      return json(res, r, r.error ? 400 : 200);
    }
    if (pathname === '/pause'  && req.method === 'POST') return json(res, { result: pause() });
    if (pathname === '/resume' && req.method === 'POST') return json(res, { result: resume() });
    if (pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'access-control-allow-origin': '*' });
      sseClients.add(res); req.on('close', () => sseClients.delete(res)); return;
    }
    return json(res, { error: 'not found' }, 404);
  } catch (e) {
    console.error(`${req.method} ${req.url} failed: ${e.stack ?? e.message}`);
    json(res, { error: e.message }, 500);
  }
});

// Under the front door: any free port, on this machine only, and gone when the door is.
if (process.send) {
  server.listen(0, '127.0.0.1', () => tell({ port: server.address().port }));
  process.on('disconnect', () => process.exit(0));
  process.on('message', m => { if (m.prepare) prepare(m.prepare); });
}
// the hosted cap: a run on somebody's key that reaches MAX_ROUNDS stops itself
if (MAX_ROUNDS) setInterval(() => { if (sim?.rounds && !sim.stopping && sim.W.round >= sim.rounds) stop('finished').catch(e => console.error(`auto-stop: ${e.message}`)); }, 1000).unref();

// ---- headless mode: RUN_SECONDS=45 or RUN_ROUNDS=100 starts immediately, prints a summary, exits ---
// A round cap is what makes two runs comparable: by the clock, a slower model plays fewer rounds.
if (CFG.RUN_SECONDS || CFG.RUN_ROUNDS) {
  await start();
  const until = CFG.RUN_SECONDS ? Date.now() + CFG.RUN_SECONDS * 1000 : Infinity;
  while (Date.now() < until && !(CFG.RUN_ROUNDS && sim.W.round >= CFG.RUN_ROUNDS)) {
    // a scheduled dial lands once the round before it has settled, exactly as the panel's would
    while (SCHEDULE.length && sim.W.round >= SCHEDULE[0].round - 1) setTunables({ changes: SCHEDULE.shift().changes });
    await sleep(200);
  }
  const { W, chain, brain, dir } = sim;
  await stop(); await saved;
  console.log(`analyze with: node backend/scripts/analyze.mjs ${path.relative(ROOT, dir)}`);
  const L = await (chain.real ?? chain).fetch(), b = L.books;
  const rich = W.agents.slice().sort((x, y) => y.cash - x.cash);
  const sumS = f => L.slots.reduce((s, x) => s + f(x), 0);
  const cash = sumS(x => x.cash), debt = sumS(x => x.debt), principal = sumS(x => x.principal);
  const ok = x => x ? 'ok' : 'BROKEN';
  // every book the program keeps (lib.rs header)
  const inv = [
    ['supply = Σ cash', L.supply === cash],
    ['Σ cash + bank cash = start + seed + minted − repaid − written off', cash + L.bank.cash === b.startMoney + b.bankSeed + b.minted - b.principalRepaid - b.writtenOff],
    ['bank cash = seed + interest + penalties + recovered − refunds − written off − dividends',
      L.bank.cash === b.bankSeed + b.interestIncome + b.penalties + b.recovered - b.refunds - b.writtenOff - b.dividendsPaid],
    ['minted = Σ principal + repaid + written off + bad debt', b.minted === principal + b.principalRepaid + b.writtenOff + b.badDebt],
    ['Σ bank book = seized − sold', L.inventory === b.seizedValue - b.soldBook],
    ['debt total = Σ debt', L.debtTotal === debt],
    ['bad debt ⇒ bank cash 0', !b.badDebt || !L.bank.cash],
    ['per agent: principal ≤ debt; no debt ⇒ nothing owed or locked', L.slots.every(x => x.principal <= x.debt && (x.debt || (!x.principal && !lockedValue(x, L.lastPrice))))],
  ];
  const settlers = await (chain.real ?? chain).settlersSupply();
  inv.push(['SETTLERS supply = Σ cash + bank cash', settlers === cash + L.bank.cash]);
  // What the agents' own purses actually hold. settle_cash proves this inside the program
  // on every pass; reading it back here is the same claim made from outside.
  const held = [];
  for (let i = 0; i < L.slots.length && i < CFG.AGENTS; i++) held.push(await chain.purseBalance(i));
  const purseTotal = held.reduce((t, x) => t + x, 0);
  inv.push(['every agent purse = that agent\'s cash',
    held.every((x, i) => x === L.slots[i].cash)]);
  console.log(`\ninvariants: ${inv.map(([k, v]) => `${k} ${ok(v)}`).join('; ')}`);
  console.log(`SETTLERS ${chain.mint.toBase58()}: ${coins(settlers)} in existence, all of it minted by the bank's rules`);
  console.log(`purses: ${coins(purseTotal)} held by ${CFG.AGENTS} agents in token accounts of their own, ` +
    `${coins(settlers - purseTotal)} in the bank's vault`);
  console.log(`bank: equity ${coins(L.equity)} (seed ${coins(b.bankSeed)}), lending cap ${coins(L.lendingCap)}, interest ${coins(b.interestIncome)}, ` +
    `penalties ${coins(b.penalties)}, recovered ${coins(b.recovered)}, refunds ${coins(b.refunds)}, written off ${coins(b.writtenOff)}, bad debt ${coins(b.badDebt)}; ` +
    `${W.autoRepaid} collected at the deadline, ${W.overdue} foreclosed overdue`);
  const m = W.priceHistory.at(-1) ?? {};
  console.log(`houses built ${W.housesBuilt}, being built ${W.agents.filter(a => a.building).length}, homeowners ${m.homeowners}   ` +
    `GDP ${coins(W.priceHistory.reduce((s, h) => s + h.gdp, 0))} over the run   avg wellbeing ${m.wellbeing}   price index ${m.priceIndex}   wealth gini ${m.gini}`);
  console.log(`hungry ${W.agents.filter(a => a.hunger > 0).length}/${CFG.AGENTS}   nets ${sumS(x => x.goods[2])}`);
  console.log(`richest ${rich.slice(0, 3).map(a => `${a.name} ${coins(a.cash)}`).join(', ')}`);
  console.log(`poorest ${rich.slice(-3).map(a => `${a.name} ${coins(a.cash)}`).join(', ')}`);
  const st = brain.stats(); if (st.calls) console.log(`llm ${st.calls} calls, ${st.errors} errors, $${st.cost.toFixed(3)}`);
  process.exit(0);
}
