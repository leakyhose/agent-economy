// THE SCRIPTED VILLAGERS. Free, instant, no API key: what a visitor watches when nobody has
// brought a model. They act through exactly the tools the models use and see only what
// observe() would tell a model (tools.mjs view()), so nothing else can tell them apart.
//
// No outcome is written here — no price, no quota, no "if famine then". Each villager puts its
// own value on things and compares it with the market's price; the rest has to follow:
//   - a coin has other uses, so what a villager pays for a treat depends on its income and
//     its patience. That is what makes demand slope;
//   - the better a shift pays the more often it is chosen, but never always: need, habit, skill and
//     work half done all pull too. If every villager took the best-paid job every round they would
//     all move at once, and the village would lurch from glut to famine;
//   - a maker buys the next shift's materials before it needs them, and finishes what it starts;
//   - its stall and shopping list do the everyday trading. It steps in for a reason (a bare larder, a
//     cold hearth, work without materials, a heap going to waste) and reads its price off last round's book;
//   - it bids for a house what the keenest buyer bid, and sells one to the keenest buyer;
//   - it borrows when what the loan buys is worth more to it than the interest costs.
// Temperament comes from the two traits every villager is born with (risk, patience).
// How it reads to somebody watching is checked by scripts/watch.mjs; whether the economy
// answers its dials the right way, by scripts/signs.mjs.
import { CFG, GOODS } from '../config.mjs';
import { voice } from './voice.mjs';

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
// HOW LONG A TURN TAKES, in ms, as gpt-6-luna's do (four runs of 2026-10-13, 5,460 turns). An answer
// comes after 2.8s and never under 1.4s; one in eighteen hangs, whoever asked. A quarter of the turns
// come in two steps, orders first and the shift 1.3s later (a model that has not named one yet, or is
// putting a refused order right), more often with a debt or a cold hearth to deal with. Some rounds are
// slow for everybody, and the bold think a little longer than the cautious.
// The round closes on them as it does on a model's (DECIDE_QUORUM): the last few get no say in it.
const bell = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
const answerMs = () => (1350 + 1400 * Math.exp(0.52 * bell())) * (Math.random() < 0.055 ? 2 - 2 * Math.log(1 - Math.random()) : 1);
const secondMs = a => Math.random() < (a.debt || a.cold ? 0.4 : 0.25) ? 800 + 500 * Math.exp(0.75 * bell()) : 0;
const slowness = a => Math.exp(0.17 * (a.traits.risk - 0.5));

// Waiting. Everybody waits on one clock, which runs as fast as the viewer has set it (STUB_PACE: 1 is a
// model's own time, 0.1 ten times that) and can be changed in the middle of a round. However fast it goes
// the village acts in the order it would have: the earlier of two equal orders is filled first, the bank
// lends to whoever asks first and the round closes on the slowest, so answering in the order of the
// register is a different economy. At 0, or with nobody watching, nobody waits at all.
// The clock moves only from one turn to the next. The time this machine takes to think for them is not
// theirs: counted, at a fast pace it came to seconds a round, and on a busy machine most of the village
// was found to have missed its turn.
function waiter() {
  let now = 0, real = Date.now(), timer = null, soon = null, count = 0;
  // who is waiting, the next to go at the top (a heap: each before the two below it; first come first of two equals)
  const due = [], before = (x, y) => x.at < y.at || x.at === y.at && x.n < y.n;
  const put = (w, k) => { due[k] = w; w.k = k; };
  const settle = (w, k) => {                         // finds w its place, starting from k
    for (let up; k > 0 && before(w, due[up = (k - 1) >> 1]); k = up) put(due[up], k);
    for (let c; (c = 2 * k + 1) < due.length; k = c) { if (c + 1 < due.length && before(due[c + 1], due[c])) c++; if (!before(due[c], w)) break; put(due[c], k); }
    put(w, k);
  };
  const drop = w => { const { k } = w, last = due.pop(); w.k = -1; if (last !== w) settle(last, k); };
  const next = () => {
    soon = null;
    if (!due.length) return;
    const w = due[0], pace = CFG.STUB_PACE, was = now;
    drop(w);
    now = Math.max(now, w.at); real = pace ? Math.min(Date.now(), real + (now - was) * pace) : Date.now();
    w.go();
    if (due.length) arm();                           // one at a time: the turn it lets go ends before the next begins
  };
  const arm = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    if (soon || !due.length) return;
    const left = (due[0].at - now) * CFG.STUB_PACE - (Date.now() - real);
    if (left >= 1) timer = setTimeout(next, left); else soon = setImmediate(next);
  };
  const wait = (ms, given = {}) => new Promise(go => {
    if (!due.length) real = Date.now();
    const w = { at: now + ms, n: count++, go, k: 0 };
    given.cancel = () => { if (w.k >= 0) drop(w); };
    due.push(w); settle(w, due.length - 1);
    if (!soon) arm();
  });
  /** The pace has changed: `set` changes it, once the time already gone has been counted at the old one. */
  wait.repace = set => {
    const t = Date.now(), pace = CFG.STUB_PACE;
    if (pace && due.length) now += Math.max(0, Math.min((t - real) / pace, due[0].at - now));
    real = t; set(); arm();
  };
  return wait;
}
// How people put a figure on an order, per kind: the share of lots of 7 and up in fives, of prices to one
// decimal and in whole coins, and how often last round's price is simply named again.
const HABIT = {
  'buy food': [0.75, 0.6, 0, 0.25], 'buy wood': [0.55, 0.5, 0.05, 0.4], 'buy net': [0, 0.1, 0.5, 0.3], 'buy smoked_fish': [0, 0.05, 0, 0.4], 'buy house': [0, 0, 0.45, 0.1],
  'sell food': [0.6, 0.45, 0.15, 0.4], 'sell wood': [0.4, 0.4, 0, 0.3], 'sell net': [0, 0.4, 0.35, 0.15], 'sell smoked_fish': [0.4, 0.4, 0.1, 0.2], 'sell house': [0, 0, 0.6, 0],
};
const DEALS = { food: 0, wood: 0.35, smoked_fish: 0.3, net: 0.15, house: 0.2 };   // what tends to come to mind first
const MAKES = { craft_net: true, build_house: true, smoke_fish: true };

const basket = p => GOODS.reduce((sum, g, i) => sum + CFG.PRICE_BASKET[i] * p[g], 0), BASKET_THEN = CFG.PRICE_BASKET.reduce((sum, q, i) => sum + q * CFG.START_PRICES[i] / 100, 0);
export function stubBrain() {
  // Every villager has its own dice, so who answers first does not change what anybody decides.
  // (`me` is set as a decision begins to be made. The one wait after that, before the shift, comes
  // when the last of `rnd` has been drawn: draw nothing from it below that line.)
  let me = null;
  const rnd = () => ((me.seed = (me.seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const say = voice(), minds = new Map(), wait = waiter();
  let day = { round: 0, slow: 1 };                 // what this round is like for everybody
  const mindOf = a => {
    if (!minds.has(a.id)) minds.set(a.id, { seed: (CFG.SEED * 7919 + (a.id + 1) * 104729 + (+process.env.STUB_DICE || 0) * 15485863) & 0x7fffffff, trade: null, since: 0, worth: {}, seen: {}, houseAsk: 0, homes: 0, scare: 0, own: {} });
    return minds.get(a.id);
  };

  return {
    name: 'stub',
    stats: () => ({ calls: 0, cost: 0 }),
    repace: wait.repace, wait, quick: say.quick,
    async decide(a, t) {
      const { round } = t.now;
      if (day.round !== round) day = { round, slow: Math.exp(0.11 * bell()) };
      const drag = day.slow * slowness(a), first = drag * answerMs(), more = drag * secondMs(a);
      const given = {};
      t.quit = () => given.cancel?.();             // the round has gone on without it: it stops waiting
      await wait(first, given);
      if (t.signal?.aborted || first > CFG.DECIDE_TIMEOUT_MS) return;                          // the round went on without it
      const m = me = mindOf(a), v = t.view(), p = v.prices, { risk, patience } = a.traits;
      const WB = CFG.WELLBEING, MEAL = CFG.MEAL, F = CFG.TASKS.gather_food, S = CFG.TASKS.smoke_fish, craft = v.skills.craft_net;
      // It makes up its mind about every order first and posts them all together, in whatever order they come
      // to it (`post`, below). Coins a bid will hold back are counted as gone from the moment it is decided.
      const orders = [], placed = new Set();       // one order a good: the first is the one it meant
      const promised = () => orders.reduce((c, o) => c + (o.side === 'buy' && o.good !== 'house' ? o.quantity * o.price : 0), 0);
      const cash = () => t.availCash() / 100 - promised();
      const plan = {};                             // what the orders are for, so each can say so
      const order = (side, good, quantity, price) => {
        if (placed.has(good)) return false;
        const most = side === 'buy' ? Infinity : quantity, last = m.own[side + good];
        // People name round figures, and often the one they named last time while it is still about right. How
        // often is counted from two gpt-6-luna runs (2026-10-13), good by good.
        const [five, tenth, some, keep] = HABIT[side + ' ' + good], whole = good === 'house' ? (a.id * 0.618 % 1 < some ? 0.95 : 0.03) : some;   // with a house, some people always name whole coins
        if (last && last.round >= v.round - 2 && Math.abs(last.price / price - 1) < 0.15 && rnd() < keep) price = last.price;
        else if (rnd() < whole && price >= 2) price = Math.round(price); else if (rnd() < tenth && price >= 0.3) price = Math.round(price * 10) / 10;
        price = Math.round(price * 100) / 100;
        if (quantity >= 7 && rnd() < five) quantity = 5 * (side === 'buy' ? Math.round(quantity / 5) : Math.floor(Math.min(quantity, most) / 5));
        // It keeps a little back rather than spend its last coin, and what it can afford is a round lot too.
        const afford = good === 'house' ? 1 : side === 'buy' ? cash() * (quantity > 1 ? 0.88 : 1) / price : Infinity;
        if (quantity > afford) quantity = afford >= 5 && rnd() < five ? 5 * Math.floor(afford / 5) : afford;
        quantity = Math.floor(quantity + 1e-9);
        if (quantity < 1 || price < 0.01 || side === 'sell' && quantity < 3 && (good === 'food' || good === 'wood')) return false;   // a stick or two is not worth the walk
        placed.add(good); m.own[side + good] = { round: v.round, price };
        orders.push({ side, good, quantity, price, reason: say.order(a, { side, good, price, quantity, v, p, cash: cash(), ...plan }) });
        return true;
      };
      // The stall and the shopping list do the everyday trading, and most rounds a villager leaves them
      // to it. It steps in when something calls for it: `pull` adds up its reasons, and one that posted
      // an order last round looks again this round. How much each reason counts was fitted to 1,919 decisions
      // of two gpt-6-luna runs (2026-10-13). Nobody deals before the first market has been held.
      const pressing = pull => rnd() < 1 / (1 + Math.exp(-pull)), again = (side, good) => m.own[side + good]?.round === v.round - 1 ? 1.5 : 0;
      const steps = (side, good, pull) => v.round > 1 && pressing(pull + again(side, good));
      // What it writes on an order is read off last round's book. A buyer goes to the front of the queue, or
      // near it, and to its list's ceiling the more it needs it (`desperate`, the odds of that); everybody pays the clearing price anyway.
      const bidFor = (good, desperate) => {
        const bids = v.book[good].bids.filter(x => x < p[good] * (rnd() < 0.4 ? 9 : 1.6)), r = rnd(), going = p[good] * (1.03 + 0.2 * rnd());   // one bid far out of line is no guide
        const x = r < desperate ? v.ceiling[good] : r < 0.6 ? bids[0] : r < 0.85 ? bids[1 + Math.floor(2 * rnd())] : going;
        return clamp(x || going, p[good], Math.max(p[good], v.ceiling[good]));
      };
      // A seller matches the cheapest asks it was shown, but does not follow a giveaway far below the last sale.
      const askFor = good => {
        const asks = v.book[good].asks.filter(x => x <= p[good] && x >= p[good] * (rnd() < 0.3 ? 0 : 0.5));
        return asks.length && rnd() < 0.8 ? asks[Math.floor(rnd() * rnd() * asks.length)] : p[good] * (0.78 + 0.2 * rnd());
      };
      // what it is used to paying: a slow memory of prices, longer in the patient
      const slow = 0.05 + 0.1 * (1 - patience);
      for (const g in p) m.seen[g] = m.seen[g] == null ? p[g] : m.seen[g] + slow * (p[g] - m.seen[g]);
      // Ten coins are nothing to fall back on while a meal costs five, and a fortune once it costs a third of
      // one. So what it calls few coins or many follows what living costs it, once that has fallen.
      const level = Math.min(1, basket(m.seen) / BASKET_THEN), few = x => x * level;

      // ---- how much each shift appeals to it ----
      const house = Math.min(Math.max(p.houses, v.book.houses.bid), m.seen.houses * 1.2);     // one good sale is not a new price
      const queue = v.book.houses.wanted / Math.max(1, v.book.houses.offered);
      // It rolls dice weighted by how each job looks to it. A job weighs what a shift of it can be
      // counted on to bring (`sure`, the figure a model is shown), so many times over for each reason
      // below. The weights are fitted to 1,900 shifts of two gpt-6-luna runs (2026-10-13); on a third
      // run they do as well, and nothing else tried (stock levels, the round, temperament) added to them.
      const ranked = [...v.jobs].sort((x, y) => y.sure - x.sure), top = ranked[0].task, ready = ranked.find(j => j.can).task;
      const halfBuilt = v.building != null, woodShort = halfBuilt ? v.trancheWood - v.wood : 0;
      const appeal = {};
      for (const { task: j, sure } of ranked) {
        let x = (1 + Math.max(0, sure) / 100) * v.skills[MAKES[j] ? 'craft_net' : j] ** 0.3;     // it likes what it is good at
        if (j === 'build_house' && halfBuilt) x *= 50;                                           // a house begun gets finished, pay or no pay
        else x *= (j === top ? 8.5 : 1) * (j === ready ? 3 : 1);                                 // the best paid of all; the best it has the materials for
        if (MAKES[j]) x *= 0.02;                                                                 // goods in now, a buyer some other day: food and wood are wanted every day
        if (j === 'craft_net') x *= 0.15;                                                        // and a single net is all or nothing
        if (j === 'gather_wood' && woodShort > 0) x *= 6;                                        // the house in hand waits for it
        if (j === 'gather_wood' && v.cold) x *= 10;
        if (j === 'gather_food' && v.hunger) x *= 2.6;
        if (j === v.lastJob) x *= 1.2;
        appeal[j] = x;
        // what it has come to expect of a shift: one good round is not a living
        m.worth[j] = m.worth[j] == null ? sure / 100 : m.worth[j] + (0.15 + 0.2 * risk) * (sure / 100 - m.worth[j]);
      }
      const income = Math.max(few(4), ...Object.values(m.worth));
      // coins it will part with for one point of wellbeing today. The better off spend more
      // easily; the patient would rather keep the coins for something that lasts.
      // Nobody sits on more than they could spend: what lies there, spread over the rounds they look ahead, is theirs to part with too.
      const horizon = 25 + 55 * patience;          // rounds of a house's comfort it counts when it asks what one is worth
      const perPoint = Math.max(few(8 + 9 * (1 - patience)) * clamp(Math.sqrt(income / few(18)), 0.6, 1.8), v.cash / 100 / horizon);
      const houseWorth = n => (WB.HOUSE[Math.min(n, WB.HOUSE.length) - 1] ?? 0) * perPoint * horizon;
      const cushion = few(6 + 22 * (1 - risk));         // coins it does not like to go below

      // ---- the table: one more helping is worth what it adds, against what the food would fetch ----
      // It asks itself afresh every round, and it is nearly always a close thing. Fitted to 2,168
      // choices in two gpt-6-luna runs (2026-10-13): a bare larder, a dear price, an empty purse and a missed
      // meal each tip it towards less, and only the bold think a third helping worth it. What is left is
      // undecided, in the models too: with nothing changed they chose differently 48% of the time.
      let diet = null;
      const tempted = n => 4.45 + 5 * Math.log(Math.max(1e-3, WB.EAT[n] - WB.EAT[n - 1]) / Math.max(1e-3, WB.EAT[1])) - 0.6 * Math.log(MEAL * p.food / perPoint)
        + 0.7 * Math.log((v.food / MEAL + 0.8) / 2.4) - (cash() < few(10) ? 0.9 : 0) - (v.hunger ? 0.6 : 0) + (n === 3 ? 1.8 * (risk - 0.5) : 0);
      const takes = n => rnd() < 1 / (1 + Math.exp(-tempted(n))), was = v.lifestyle, eat = takes(2) ? takes(3) ? 3 : 2 : 1;
      if (eat !== was || rnd() < 0.75) {                                                          // most of the time it says so even when it stays as it was
        const why = eat === was ? 'same' : eat > was ? (v.food > v.reserve.food + 2 * MEAL ? 'heap' : 'worth') : cash() < few(10) ? 'broke' : v.food < 2.4 * MEAL ? 'thin' : 'dear';
        diet = { level: eat, reason: say.table(a, { v, p, usual: m.seen.food, from: was, eat, why, cash: cash(), goal: v.building != null ? 'my unfinished house' : v.homes ? 'another house' : 'a house' }) };
        v.lifestyle = eat; v.due.food = Math.min(v.food, eat * MEAL);                            // it shops for the meals it has just settled on
      }

      // ---- the shift it wants today ----
      const from = m.trade, held = v.round - m.since;
      let dice = rnd() * Object.values(appeal).reduce((s, x) => s + x, 0);
      m.trade = Object.keys(appeal).find(j => (dice -= appeal[j]) <= 0) ?? ready;
      if (m.trade !== v.lastJob) m.since = v.round;
      const paid = j => ranked.find(x => x.task === j)?.sure ?? 0;
      const changed = !!from && from === v.lastJob && m.trade !== from && held > 2 && paid(m.trade) > paid(from);   // worth a word: it leaves work it had settled in, for better pay
      const fishes = m.trade === 'gather_food' && v.lastJob === 'gather_food';                 // a day on the water is not a trade: no net for that
      const netWorth = (F.netYield - F.yield) * v.skills.gather_food * (v.yields.food / Math.max(0.01, F.yield * v.skills.gather_food)) * p.food * Math.min(1, 0.4 + v.sellThrough.food) / Math.max(0.02, CFG.NET_WEAR);
      const needsNet = fishes && !v.netsUsable && netWorth > p.nets;

      // ---- the bank ----
      // What it pledges is what it can best spare: wood first, then nets, then houses, no more than the sum takes.
      // `least`: a sum short of this is no use to it.
      let loan = null;
      const borrow = (sum, gives, chance, what, { wood, nets, least = 0 }) => {
        const f = t.now, need = sum / CFG.BANK.LTV / 0.97, give = {}; let back = 0;
        for (const [k, have, price] of [['wood', wood, p.wood], ['nets', nets ?? f.nets, p.nets], ['houses', f.houses, p.houses]]) {
          if (!least && back > 0.6 * need) { give[k] = 0; continue; }                            // a net that brings most of it is enough: the house stays free
          give[k] = clamp(Math.ceil((need - back) / price), 0, Math.max(0, Math.floor(have))); back += give[k] * price;
        }
        const can = Math.min(back * CFG.BANK.LTV * 0.97, f.maxLoan / 100 * 0.97), want = Math.min(can, sum), lot = (want > few(40) && rnd() < 0.6 ? 10 : 5) * (level > 0.5 ? 1 : level > 0.1 ? 0.2 : 0.02);
        const up = lot * Math.ceil(want / lot), amount = rnd() < 0.15 ? want : up <= can ? up : least || want < lot ? want : lot * Math.floor(want / lot);   // people borrow in fives and tens
        // A loan costs its interest every round it runs. The dearest rate it will stand rises with its nerve,
        // and with what the thing gives it each round for each coin borrowed; the nearer the rate comes to
        // that, the longer it thinks it over.
        const keen = 1 - f.rate / (gives * (0.1 + 0.4 * risk));
        const carries = amount * (1 / f.term + f.rate) <= income * (0.12 + 0.7 * risk);         // the bold think they can carry anything
        if (f.debt || !f.credit || amount < Math.max(few(5), least) || !carries || rnd() > chance * keen) return;
        t.exec('borrow', { amount: +amount.toFixed(2), ...give, reason: say.borrow(a, { gap: amount, what, homes: v.homes }) });
        if (t.now.debt) loan = what;
      };
      // No coins, but goods the bank will lend on: enough for a couple of days' food and fire, and the next shift's wood.
      if (cash() < few(10)) borrow(2.5 * (v.lifestyle * MEAL * p.food + CFG.FIRE_WOOD * p.wood) + ({ build_house: v.trancheWood, craft_net: v.netWood, smoke_fish: S.wood }[m.trade] ?? 0) * p.wood,
        0.1, 0.04 + 0.24 * risk, 'keep', { wood: v.wood - v.due.wood - CFG.FIRE_WOOD * 2 });

      // ---- the larder and the woodpile ----
      if (v.hunger) m.scare = 12; else if (m.scare) m.scare--;
      const nextMeal = v.lifestyle * MEAL, foodAfter = v.food - v.due.food, woodAfter = v.wood - v.due.wood, fire = v.due.wood || CFG.FIRE_WOOD;
      const mk = m.trade, woodFor = mk === 'build_house' ? v.trancheWood : mk === 'craft_net' ? v.netWood : mk === 'smoke_fish' ? S.wood : 0;
      Object.assign(plan, { woodFor, making: mk });
      const most = { build_house: (house * 0.95 - v.buildShifts * Math.max(m.worth.gather_food, m.worth.gather_wood) * 0.7) / v.houseWood, craft_net: (p.nets - few(5)) / v.netWood, smoke_fish: 3 * p.wood }[mk] ?? 0;   // what wood is worth to its work
      // One order a good, for the house and the work together: what this shift will use, and the next one's materials.
      const foodFor = mk === 'smoke_fish' ? S.food : 0, laden = cash() < few(45) ? 1 : v.sellThrough.wood < 0.5 ? 3 : 2;      // stocks up while wood is easy to get
      const works = woodAfter >= woodFor && foodAfter >= foodFor, foodLeft = foodAfter - (works ? foodFor : 0), woodLeft = woodAfter - (works ? woodFor : 0);
      // The list orders materials only for work already begun: whoever is about to take it up has to ask for them.
      const unlistedFood = foodFor > 0 && foodLeft < foodFor && v.lastJob !== mk, unlistedWood = woodFor > 0 && woodLeft < woodFor && v.lastJob !== mk;
      const penniless = cash() < few(10) ? 2 : 0;
      if (steps('buy', 'food', -2.6 + (foodLeft <= 0 ? 2.4 : foodLeft < nextMeal ? 1.1 : foodLeft < 2 * nextMeal ? 0.6 : -1.2) + (v.hunger ? 1.3 : 0) + (unlistedFood ? 2 : 0) - (fishes ? 0.7 : 0) - penniless))
        order('buy', 'food', Math.max(nextMeal, (nextMeal * 3 + (m.scare ? MEAL : 0) + foodFor - foodLeft) * ((v.hunger ? 0.8 : 0.5) + 0.5 * rnd())), bidFor('food', v.hunger ? 0.35 : foodLeft <= 0 ? 0.1 : 0));
      const purseFor = Math.max(0, cash() - (woodLeft < fire ? 0 : nextMeal * p.food * 1.5));     // supper before planks
      if (steps('buy', 'wood', -3 + (woodLeft < CFG.SHOP[1].target ? 0.9 : 0) + (woodLeft < fire ? 0.7 : 0) + (v.cold ? 1.7 : 0) + (woodFor ? 0.5 : 0) + (woodLeft < woodFor ? 0.8 : 0) + (v.building != null || v.lastJob === 'build_house' ? 0.9 : 0) + (unlistedWood ? 2 : 0) - penniless)) {
        const bid = Math.min(bidFor('wood', v.cold ? 0.35 : woodLeft < fire ? 0.1 : 0), woodLeft < fire * 2 ? Infinity : Math.max(p.wood, most));
        order('buy', 'wood', Math.min(purseFor / bid, fire * (4 + 4 * rnd()) + woodFor * laden - woodLeft), bid);
      }

      // ---- what is over ----
      // The stall offers it all every round. A villager with a heap of it, or in want of coins, gets
      // rid of it faster by asking what the cheapest sellers ask; only roughly what is over, as people do.
      const heapFood = foodAfter - Math.max(CFG.SHOP[0].target, 2 * nextMeal), heapWood = woodAfter - (cash() < few(30) ? fire * 2 : CFG.SHOP[1].target) - woodFor;   // short of coins, the woodpile is the purse
      if (heapFood >= 1 && steps('sell', 'food', -3.2 + 0.06 * Math.min(80, heapFood) + (fishes ? 1.3 : 0) + (cash() < few(30) ? 0.6 : 0)))
        order('sell', 'food', Math.min(foodAfter - nextMeal - foodFor, Math.max(1, v.food - v.reserve.food) * (0.8 + 0.5 * rnd())), askFor('food'));
      if (heapWood >= 1 && steps('sell', 'wood', -1.8 + 0.03 * Math.min(80, heapWood) + (mk === 'gather_wood' ? 0.8 : 0) + 0.9 * (risk - 0.5) - Math.min(3, cash() / few(100))))
        order('sell', 'wood', Math.min(woodAfter - fire - woodFor, Math.max(1, v.wood - v.reserve.wood) * (0.8 + 0.5 * rnd())), askFor('wood'));
      // Its stall never learned what these fetch: it asks what it asked at the start. So it names the going price itself.
      const going = good => { const { asks, bid } = v.book[good], near = asks.filter(x => x > p[good] * 0.5), r = rnd(); return r < 0.55 && near.length ? near[Math.floor(rnd() * near.length)] : r < 0.9 || !bid ? p[good] : bid; };
      if (v.smoked > 2 && steps('sell', 'smoked_fish', -1.1 + 0.3 * Math.min(8, v.smoked) + 1.6 * (risk - 0.5) + (cash() < few(50) ? 0.5 : 0))) { const spare = v.smoked - (rnd() < 0.5 ? 2 : 1); order('sell', 'smoked_fish', rnd() < 0.35 ? 1 + Math.floor(rnd() * Math.min(3, spare)) : spare, going('smoked fish')); };
      const spareNets = v.nets - (fishes && !penniless ? 1 : 0);
      if (spareNets >= 1 && steps('sell', 'net', -1.9 + (cash() < few(50) ? 0.6 : 0) + penniless / 4 + 0.75 * (risk - 0.5) + (spareNets > 1 ? 0.5 : 0))) order('sell', 'net', spareNets, going('nets'));

      // Smoked fish is a treat its list buys by habit. It outbids the habit when it fancies one, and calls it off when one is worth little to it.
      const treat = WB.SMOKED * perPoint;
      if (v.smoked - v.due.smoked < 1) {
        if (treat < 0.5 * p['smoked fish']) order('buy', 'smoked_fish', 1, Math.max(0.01, Math.min(treat, cash())));
        else if (steps('buy', 'smoked_fish', -2.4 - (treat < p['smoked fish'] ? 1 : 0) + 0.35 * Math.log((cash() + few(5)) / few(75)) + (MAKES[mk] ? 0.4 : 0) + 0.7 * (risk - 0.5))) { const x = bidFor('smoked fish', 0.05); if (cash() >= x) order('buy', 'smoked_fish', 1, x); }
      }

      // ---- houses: ask what the keenest buyer bids, and mark down until it goes ----
      if (v.homes < m.homes) m.houseAsk = 0;
      m.homes = v.homes;
      const builder = craft >= 1.2, other = Math.max(m.worth.gather_food, m.worth.gather_wood);
      const cost = v.houseWood * p.wood + v.buildShifts * other * 0.8;                       // what one takes it to make
      const hardUp = clamp(0.35 + cash() / Math.max(1, house), 0.35, 1.5);                   // short of coins, a spare house means less than the coins
      const pressed = !!v.debt && v.dueIn <= 5 && v.cash < v.debtNow && v.houses >= 1;
      const strapped = cash() < few(12) && v.homes >= 2 && v.houses >= 1;                         // houses and no coins: one of them goes
      const selling = pressed || strapped || v.houses >= 1 && builder && v.homes === 1 && cash() < few(45) || v.houses >= 1 && v.homes >= (builder ? 2 : 3) && house > houseWorth(v.homes) * hardUp * (builder ? 0.8 : 0.95);
      if (selling && (pressed || pressing((strapped ? -0.5 : -2.5) + again('sell', 'house')))) {
        Object.assign(plan, { pressed, strapped });
        m.houseAsk = m.houseAsk ? m.houseAsk * (pressed || strapped ? 0.9 : 0.96) : v.book.houses.bid > cost ? v.book.houses.bid * (0.97 + 0.03 * rnd()) : house * (pressed || strapped ? 0.95 : 1.04);
        order('sell', 'house', 1, Math.max(pressed || strapped ? cost * 0.4 : cost * 0.9, m.houseAsk));
      } else if (!selling) m.houseAsk = 0;
      const worth = houseWorth(v.homes + 1), wary = v.debt && v.dueIn <= 4 + 10 * (1 - risk);  // saving for the deadline
      const makesOwn = builder && cost < house * 0.85 && cash() < 2 * house;
      const wantsHouse = !selling && !wary && v.building == null && !makesOwn && worth > house * 0.85;
      const keenest = v.book.houses.bid, price = Math.min(worth, Math.max(house * (1 + 0.05 * clamp(worth / house - 1, 0, 3) + 0.15 * clamp(cash() / house - 1, 0, 2)), keenest));   // what it reckons one will cost it
      const board = 2 * (nextMeal * p.food + fire * p.wood);                                   // two rounds' food and fire
      const keep = cushion * 0.4 + board + (needsNet ? p.nets : 0) + (MAKES[m.trade] ? woodFor * p.wood * 1.5 + foodFor * p.food : 0);

      // ---- the bank again: paying it back, or borrowing for something that lasts ----
      const f = t.now, purse = cash(), owed = f.debtNow / 100;
      if (f.debt && !loan) {
        // It pays when the loan falls due. Sooner if it has the coins over and the interest nags at it: the careful, and at a dear rate.
        if (purse - owed > 1 && (f.dueIn <= 1 + 4 * (1 - risk) || purse - owed > cushion && rnd() < f.rate * 12 * (1.2 - risk))) { t.exec('repay', { amount: +(owed + 0.5).toFixed(2) }); loan = 'repaid'; }
      } else if (needsNet && purse < p.nets * 1.1) {
        const gap = p.nets * 1.15 - purse + few(3);
        borrow(gap, 0.08, 0.6, 'net', { wood: f.wood - v.reserve.wood, nets: 0, least: gap });
      } else if (wantsHouse && price + keep - purse >= few(5)) {
        const gap = price + keep - purse, gives = worth / horizon / Math.max(1, price);
        borrow(gap, gives, 0.08 + 0.2 * risk, 'house', { wood: f.wood - v.reserve.wood - woodFor, least: gap });
        // The bold put what lies idle to work for a better bid, even if it does not bring the whole sum.
        if (!loan && risk > 0.6) borrow(gap, gives, 0.03 + 0.05 * risk, 'bid', { wood: f.wood - fire * 3 - woodFor });
      }
      // A net: what the keenest fisher bids, and when none was to be had, what its list would go to.
      let netBid = false;
      if (needsNet && cash() > few(8) && steps('buy', 'net', -0.8)) {
        const front = Math.max(p.nets, v.book.nets.bid), none = v.book.nets.wanted > 0 && !v.book.nets.sold;
        netBid = order('buy', 'net', 1, Math.min(cash() - few(2), netWorth, none && rnd() < 0.5 ? Math.max(front, v.ceiling.nets) : front));
      }
      // A house: a bid holds no coins back, and it is how builders learn there is a buyer. So it bids what the keenest
      // buyer bid, short of the coins or not (the tool posts it at what it has), and those who can go over that at times do, the oftener the more one is worth to them.
      // With a few to its name it is in no hurry for another, unless they are going for a good deal less than one is worth to it.
      let bidding = false;
      const low = keenest < 0.95 * p.houses, bid = !keenest ? p.houses : rnd() < (low ? 0.65 : 0.25 * clamp(worth / house / 3, 0.3, 3)) ? low ? p.houses : Math.max(keenest, Math.min(cash(), keenest * (1 + 0.15 * rnd()))) : keenest;
      if (!selling && cash() > few(1) && (loan === 'house' || loan === 'bid' || pressing(-0.9 + 0.75 * Math.log((cash() + few(5)) / few(75)) - Math.max(0, 0.4 * v.homes - Math.max(0, Math.log(worth / house))) - (v.hunger ? 0.8 : 0) - (wary ? 1 : 0) + (MAKES[mk] ? 0.4 : 0) + 1.35 * again('buy', 'house')))) bidding = order('buy', 'house', 1, Math.min(worth, bid));

      // ---- the shift ----
      const now = t.now, open = now.jobs, can = j => open.find(x => x.task === j).can && (j !== 'smoke_fish' || now.food - S.food >= MEAL);
      const catches = v.yields.food * (v.netsUsable ? F.netYield / Math.max(0.01, F.yield) : 1);
      let pick = m.trade, short = null, why = changed ? 'change' : 'trade';
      if (MAKES[pick] && !can(pick)) {
        const need = { wood: pick === 'build_house' ? v.trancheWood : pick === 'craft_net' ? v.netWood : S.wood, food: pick === 'smoke_fish' ? S.food + MEAL : 0 };
        short = { of: pick, wood: Math.max(0, need.wood - now.wood), food: Math.max(0, need.food - now.food) }; why = 'short';
        pick = ranked.find(j => can(j.task)).task;                                              // waiting on materials: the best it can do without them
        if (!MAKES[pick]) short.how = pick === 'gather_wood' && short.wood ? 'cut' : 'earn';
      } else if (pick === 'gather_food' && v.hunger && foodAfter < MEAL) why = 'hungry';
      else if (pick === 'gather_wood' && v.cold && v.wood < CFG.FIRE_WOOD) why = 'cold';
      else if (pick === 'gather_wood' && woodShort > 0) { short = { of: 'build_house', wood: woodShort, food: 0, how: 'cut' }; why = 'short'; }
      const reason = say.shift(a, { v, p, why, pick, short, from, trade: m.trade, pieces: Math.round(S.yield * clamp(craft, ...CFG.CRAFT_CLAMP)), builder,
        ordered: placed.has(short?.wood ? 'wood' : 'food'), bidding, wantsHouse, netBid, loan, pressed, strapped, cash: cash(), catches });
      // ---- and now it says so ----
      // The shift, the meal and the orders in no fixed order, as they come to mind: most often it settles its meal
      // or its work first. A turn in two steps deals first and goes to work after.
      const food = diet && [() => t.exec('set_lifestyle', diet)], work = [() => t.exec(pick, { reason })];
      const deals = orders.map(o => ({ o, at: DEALS[o.good] + (o.side === 'sell' ? 0.25 : 0) + rnd() })).sort((x, y) => x.at - y.at).map(({ o }) => () => {
        const have = o.side === 'sell' && o.good !== 'house' ? t.now[{ smoked_fish: 'smoked', net: 'nets' }[o.good] ?? o.good] : Infinity;      // what the shift or a pledge has taken since is not for sale
        if (Math.min(have, o.quantity) >= 1) t.exec('place_order', { ...o, quantity: Math.min(have, o.quantity) });
      });
      const turn = [...deals], put = (x, at) => turn.splice(at, 0, ...x), u = rnd();
      if (!more) put(work, rnd() < 0.6 ? 0 : turn.length);
      const by = turn.indexOf(work[0]);                                                          // the meal goes with the work, or comes first of all
      if (food) put(food, u < 0.42 ? 0 : by >= 0 && u < 0.9 ? by + (rnd() < 0.7 ? 1 : 0) : turn.length);
      for (const act of turn) act();
      if (!more) return;
      await wait(more, given);
      if (!t.signal?.aborted) work[0]();
    },
  };
}
