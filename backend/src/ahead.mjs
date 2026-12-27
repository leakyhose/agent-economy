// A village that does not wait for its chain.
//
// Every trade, loan and coin settles on the program, but a village need not stand still until each has.
// The program is plain arithmetic, so it is done here first, line for line as lib.rs does it, and the
// round goes on from the answer; the same instructions follow to the chain in the same order, packed as
// tightly as they fit. world.mjs plays against this exactly as it plays against chain.mjs.
//
// What makes it safe is `turn` (lib.rs), which opens every transaction: the program runs them in the order
// they were numbered or not at all, and counts loans in the village's rounds, so what it does cannot depend
// on when it gets round to it. And it is checked: every few seconds, and at the end, the ledger and
// every purse are read back and must be what was worked out here, to the cent. If they ever are not, the
// chain is right: the village is told, and carries on from what the chain says.
import crypto from 'node:crypto';
import { ComputeBudgetProgram, PublicKey } from '@solana/web3.js';
import {
  accruedDebt, dividendPerAgent, lockedValue, refusal, rpc as post,
  BANK, FIRE_SALE_BPS, FOOD, FORGIVE_BELOW, N_GOODS, PROGRAM_ID,
} from './chain.mjs';

const ROUNDS_BEHIND = 40;                 // the chain may be this far behind the village before the village waits for it
const CHECK_MS = 5000;                    // how often the two are compared
// Transactions on their way at once. The validator says what has become of one when the slot it ran in is over,
// 200 ms on ours, so this is the most a slot can settle: at 24 a village of a hundred was held to 930 rounds a minute.
// When some have to go again there are fewer for a while, never under the second figure.
const IN_FLIGHT = 80, AT_LEAST = 24;
const PER_MESSAGE = 24;                   // sent in one message to the validator, which takes 50 KB
const LOST_MS = 2500;                     // one not heard of for this long is looked into
const STEPS = 700, STEP = 1.01;           // see `offer`
const TX_BYTES = 1232, TX_UNITS = 1_400_000;
const G = [...Array(N_GOODS).keys()];
const nap = ms => new Promise(r => setTimeout(r, ms));
const now = () => performance.now();

export function goAhead(chain, first, { onError = () => {}, onSettled = () => {} } = {}) {
  const { ix, conn, authority, keeper, MAX_DELTAS_PER_TX, MAX_PURSES_PER_TX } = chain;

  // ---- the program's books, kept here ------------------------------------------------------------
  let L, purse, vault, seq;
  function adopt(real) {                  // take the chain's word for everything
    L = structuredClone(real);
    purse = [...real.purses]; vault = real.settlers - purse.reduce((a, b) => a + b, 0);
    seq = real.nextSeq;
  }
  adopt(first);
  let round = L.clock;
  // The books as chain.fetch() gives them: a copy, so that nobody but the functions below can change them.
  const slotCopy = s => ({ ...s, goods: [...s.goods], locked: [...s.locked] });
  function read() {
    const slots = L.slots.map(slotCopy), { terms } = L;
    for (const s of slots) s.debtNow = accruedDebt(s, terms, round);
    const inventory = L.bankBook.reduce((t, v) => t + v, 0), equity = L.bank.cash + inventory - L.books.badDebt;
    return { ...L, clock: round, slot: round, slots, bank: slotCopy(L.bank), books: { ...L.books }, bankBook: [...L.bankBook], lastPrice: [...L.lastPrice],
      badDebt: L.books.badDebt, inventory, equity, lendingCap: Math.floor(Math.max(0, equity) * 10_000 / terms.kappaBps),
      capitalRequired: Math.floor(L.debtTotal * terms.kappaBps / 10_000) + terms.equityFloor,
      debtTotalNow: slots.reduce((t, s) => t + s.debtNow, 0),
      settlers: L.supply + L.bank.cash, purses: slots.map(s => s.cash) };          // the coins themselves are seen to below
  }
  const equity = () => L.bank.cash + L.bankBook.reduce((t, v) => t + v, 0) - L.books.badDebt;
  const need = (ok, name) => { if (!ok) throw new Error(`chain tx failed: Error Message: ${refusal(name)}.`); };

  // From here to the auction, each is the function of the same name in lib.rs. The checks all come before
  // the first change, for here nothing puts a half-made one back.
  function owing(s) {                     // accrue: what the debt will be, and what of it is new
    const debt = accruedDebt(s, L.terms, round);
    return { debt, add: debt - s.debt };
  }
  const accrue = (s, { debt, add }) => { s.debt = debt; s.accruedSlot = round; L.debtTotal += add; };
  function creditEquity(amount) {
    const cover = Math.min(amount, L.books.badDebt);
    L.books.badDebt -= cover; L.books.writtenOff += cover; L.bank.cash += amount - cover;
    return cover;
  }
  function writeOff(principal) {
    const gone = Math.min(principal, L.bank.cash);
    L.bank.cash -= gone; L.books.writtenOff += gone; L.books.badDebt += principal - gone;
    return gone;
  }
  function release(s) {
    for (const g of G) { s.goods[g] += s.locked[g]; s.locked[g] = 0; }
    s.principal = 0; s.dueSlot = 0; s.accruedSlot = 0;
  }
  // settle_money, where an instruction destroys coins: they come out of the debtor's own purse as far as
  // the vault is short of them, or the purse holds more than its owner now has.
  function burn(amount, agent = null) {
    if (!amount) return;
    if (agent !== null) {
      const held = purse[agent], take = Math.min(held, Math.max(held - L.slots[agent].cash, amount - vault, 0));
      purse[agent] -= take; vault += take;
    }
    vault -= amount;
  }

  function settleGoods(deltas) {
    for (const d of deltas) need(L.slots[d.agent].goods[d.good] + d.delta >= 0, 'InsufficientGoods');
    for (const d of deltas) L.slots[d.agent].goods[d.good] += d.delta;
  }
  function borrow(agent, amount, term, collateral) {
    const s = L.slots[agent], T = L.terms, due = owing(s), fresh = due.debt === 0;
    need(amount > 0, 'BadAmount'); need(T.ltvBps > 0, 'CreditOff'); need(collateral[FOOD] === 0, 'FoodNotCollateral');
    need(fresh || round <= s.dueSlot, 'Overdue');
    if (fresh) need(term > 0 && term % T.termUnitSlots === 0 && term / T.termUnitSlots <= T.maxTermUnits, 'BadTerm');
    need((L.debtTotal + due.add + amount) * T.kappaBps <= Math.max(0, equity()) * 10_000, 'DebtCapReached');
    for (const g of G) need(s.goods[g] >= collateral[g], 'InsufficientGoods');
    const locked = s.locked.map((q, g) => q + collateral[g]);
    need((due.debt + amount) * 10_000 <= lockedValue({ locked }, L.lastPrice) * T.ltvBps, 'NotEnoughCollateral');
    accrue(s, due);
    for (const g of G) s.goods[g] -= collateral[g];
    s.locked = locked;
    if (fresh) s.dueSlot = round + term;
    s.debt += amount; s.principal += amount; s.cash += amount;
    L.debtTotal += amount; L.supply += amount; L.books.minted += amount;
    vault += amount;
  }
  function repay(agent, amount) {
    const s = L.slots[agent];
    need(s.debt > 0, 'NoLoan');
    const due = owing(s), paid = Math.min(amount, due.debt, s.cash);
    need(paid > 0 || due.debt < FORGIVE_BELOW, 'BadAmount');
    accrue(s, due);
    const interest = Math.min(paid, s.debt - s.principal), principal = paid - interest;
    s.cash -= paid; s.debt -= paid; s.principal -= principal;
    const forgiven = s.debt < FORGIVE_BELOW ? s.debt : 0, lost = s.debt < FORGIVE_BELOW ? s.principal : 0;
    if (s.debt < FORGIVE_BELOW) { s.debt = 0; release(s); }
    L.books.interestIncome += interest;
    let burned = creditEquity(interest) + principal;
    L.books.principalRepaid += principal;
    L.debtTotal -= paid + forgiven; L.supply -= paid; L.books.forgiven += forgiven;
    burned += writeOff(lost);
    burn(burned, agent);
  }
  function collect(agent) {
    const s = L.slots[agent], price = L.lastPrice, T = L.terms;
    need(s.debt > 0, 'NoLoan');
    const due = owing(s), overdue = round > s.dueSlot;
    need(overdue || due.debt * 10_000 > lockedValue(s, price) * T.marginBps, 'NotCollectable');
    accrue(s, due);
    if (overdue && s.cash >= s.debt) {
      const paid = s.debt, principal = s.principal, interest = paid - principal;
      s.cash -= paid; s.debt = 0; release(s);
      L.books.interestIncome += interest;
      const burned = creditEquity(interest) + principal;
      L.books.principalRepaid += principal;
      L.debtTotal -= paid; L.supply -= paid;
      return burn(burned, agent);
    }
    const debt = s.debt, interest = s.debt - s.principal, penalty = Math.floor(debt * T.penaltyBps / 10_000), owed = debt + penalty;
    const collected = Math.min(owed, s.cash);
    s.cash -= collected;
    const toEquity = Math.min(collected, interest + penalty), burned = collected - toEquity, short = owed - collected;
    const lost = s.principal - burned;
    const unit = price.map(p => Math.max(1, Math.floor(p * FIRE_SALE_BPS / 10_000)));
    const order = [...G].sort((a, b) => unit[b] - unit[a]), seized = G.map(() => 0);
    let rem = short, last = null;
    for (const g of order) { const take = Math.min(Math.floor(rem / unit[g]), s.locked[g]); seized[g] = take; rem -= take * unit[g]; }
    for (const g of [...order].reverse()) {
      if (!rem) break;
      const take = Math.min(Math.ceil(rem / unit[g]), s.locked[g] - seized[g]);
      if (!take) continue;
      seized[g] += take; rem = Math.max(0, rem - take * unit[g]); last = g;
    }
    let value = G.reduce((t, g) => t + seized[g] * unit[g], 0), refund = Math.max(0, value - short);
    const interestPaid = Math.min(toEquity, interest);
    L.books.interestIncome += interestPaid; L.books.penalties += toEquity - interestPaid;
    let gone = creditEquity(toEquity) + burned;
    if (refund > L.bank.cash) { if (last !== null) { seized[last]--; value -= unit[last]; } refund = 0; }
    for (const g of G) { s.goods[g] += s.locked[g] - seized[g]; s.locked[g] = 0; }
    s.debt = 0; s.principal = 0; s.dueSlot = 0; s.accruedSlot = 0; s.cash += refund;
    L.bank.cash -= refund; L.books.refunds += refund;
    for (const g of G) { L.bank.goods[g] += seized[g]; L.bankBook[g] += seized[g] * unit[g]; }
    L.books.seizedValue += value; L.books.principalRepaid += burned;
    gone += writeOff(lost);
    L.debtTotal -= debt; L.supply += refund - collected;
    burn(gone, agent);
  }
  function dividend() {
    const each = dividendPerAgent({ numAgents: L.numAgents, bank: L.bank, equity: equity(), capitalRequired: Math.floor(L.debtTotal * L.terms.kappaBps / 10_000) + L.terms.equityFloor }), total = each * L.numAgents;
    if (!each) return;
    for (const s of L.slots) s.cash += each;
    L.bank.cash -= total; L.supply += total; L.books.dividendsPaid += total;
  }
  function auction(g, bids, asks) {
    for (let k = 1; k < bids.length; k++) need(bids[k - 1].limit >= bids[k].limit, 'BidsNotSorted');
    for (let k = 1; k < asks.length; k++) need(asks[k - 1].limit <= asks[k].limit, 'AsksNotSorted');
    let i = 0, j = 0, volume = 0, lb = 0, la = 0, br = bids[0]?.qty, ar = asks[0]?.qty;
    while (i < bids.length && j < asks.length && bids[i].limit >= asks[j].limit) {
      const q = Math.min(br, ar);
      volume += q; lb = bids[i].limit; la = asks[j].limit; br -= q; ar -= q;
      if (!br && ++i < bids.length) br = bids[i].qty;
      if (!ar && ++j < asks.length) ar = asks[j].qty;
    }
    const price = Math.max(1, Math.floor((lb + la) / 2)), cash = new Map(), goods = new Map(), who = a => a === BANK ? L.bank : L.slots[a];
    let left = volume;
    for (const o of bids) { const q = Math.min(o.qty, left); if (!q) break; const c = (cash.get(o.agent) ?? who(o.agent).cash) - q * price; need(c >= 0, 'InsufficientCash'); cash.set(o.agent, c); left -= q; }
    left = volume;
    let sold = 0;
    for (const o of asks) { const q = Math.min(o.qty, left); if (!q) break; const h = (goods.get(o.agent) ?? who(o.agent).goods[g]) - q; need(h >= 0, 'InsufficientGoods'); goods.set(o.agent, h); if (o.agent === BANK) sold += q; left -= q; }
    // coins the bank takes for seized goods go to its bad debt first, and are burned: out of the vault, for
    // nobody's purse is on this call. With too little there the whole auction is refused.
    if (Math.min(sold * price, L.books.badDebt) > vault) throw new Error('chain tx failed: insufficient funds');
    L.round++;
    if (!volume) return;
    left = volume;
    for (const o of bids) { const q = Math.min(o.qty, left), s = L.slots[o.agent]; s.cash -= q * price; s.goods[g] += q; left -= q; }
    left = volume;
    let sales = 0, cost = 0;
    for (const o of asks) {
      const q = Math.min(o.qty, left); left -= q;
      if (!q) continue;
      if (o.agent === BANK) {
        const c = Math.floor(L.bankBook[g] * q / L.bank.goods[g]);
        L.bankBook[g] -= c; L.bank.goods[g] -= q; sales += q * price; cost += c;
      } else { const s = L.slots[o.agent]; s.goods[g] -= q; s.cash += q * price; }
    }
    L.supply -= sales; L.books.recovered += sales; L.books.soldBook += cost;
    burn(creditEquity(sales));
    L.lastPrice[g] = price;
  }

  // ---- in line for the chain ---------------------------------------------------------------------
  // { ix, bytes, keys, units, round, ticket, what } an instruction; { check } a place to stop and compare.
  let line = [], wake = null, closed = false, dead = false, tickets = 0, landed = 0, resent = 0, compared = 0, waited = 0, lastCheck = now();
  const waiting = [];                                          // those held up until the chain has caught up
  const names = new Map(), nameOf = k => { const id = k._bn; let s = names.get(id); if (!s) { if (names.size > 20_000) names.clear(); names.set(id, s = k.toBase58()); } return s; };
  // what a transaction is made of, for packing: every account once, and each instruction's own bytes
  const pack = i => ({ keys: [nameOf(PROGRAM_ID), ...i.keys.map(k => nameOf(k.pubkey))], bytes: 1 + 1 + i.keys.length + (i.data.length < 128 ? 1 : 2) + i.data.length });
  function queue(i, units, extra = {}) {
    line.push({ ix: i, ...pack(i), units, round, ticket: `~${++tickets}`, ...extra });
    wake?.();
    return line.at(-1).ticket;
  }
  // Done here at once and sent after. Like chain.mjs's calls it gives a promise with `.sent` on it, and
  // what it comes to is a ticket: the transaction has no signature until it is made (`sigOf`).
  function call(work, ins, units, extra) {
    let p;
    try { work(); p = Promise.resolve(queue(ins(), units, extra)); }
    catch (e) { p = Promise.reject(e); p.catch(() => {}); }
    p.sent = Promise.resolve();
    return p;
  }
  // The coins themselves. What moves between the books and the purses is worked out when it is sent, not
  // trade by trade: however many rounds that is, everybody ends with what the books say they have.
  function moveCoins() {
    const owed = a => L.slots[a].cash - purse[a];
    const list = L.slots.map((_, a) => a).filter(owed).sort((a, b) => owed(a) - owed(b));       // payers first, so the vault never runs short
    for (let i = 0; i < list.length; i += MAX_PURSES_PER_TX) {
      const some = list.slice(i, i + MAX_PURSES_PER_TX);
      queue(ix.purses(some), 60_000 + some.length * 18_000, { what: `coins move · ${some.length} purses` });
      for (const a of some) { vault -= owed(a); purse[a] = L.slots[a].cash; }
    }
    return list.length;
  }
  // Would burning this much work, with the purses as they stand? If not they are put right first.
  function fundsFor(agent, most) { if (vault + purse[agent] < most) moveCoins(); }
  function mark(done) {                                        // here the chain should be exactly where we are
    moveCoins();
    line.push({ check: { slots: L.slots.map(slotCopy), bank: slotCopy(L.bank), books: { ...L.books }, bankBook: [...L.bankBook], lastPrice: [...L.lastPrice], supply: L.supply, debtTotal: L.debtTotal, round: L.round, purses: [...purse] }, round, done });
    lastCheck = now(); wake?.();
  }

  // ---- the chain's side ----------------------------------------------------------------------------
  // Node's own signing is ten times as quick as web3.js's, and there are hundreds a second to sign.
  const keyOf = pair => crypto.createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(pair.secretKey.slice(0, 32))]), format: 'der', type: 'pkcs8' });
  const me = keyOf(authority), other = keyOf(keeper), headKeys = [authority.publicKey.toBase58(), ComputeBudgetProgram.programId.toBase58()];
  const turnBytes = pack(ix.turn(0, 1)).bytes;
  // the longest auctions that leave room for the turn in front of them
  const bare = 3 + 1 + 32 + 1 + 1 + 65 + (1 + 1 + 1 + 5) + (1 + 1 + 1 + 9) + 32 * headKeys.length + turnBytes;
  const longest = (n, seller) => {
    for (;; n--) { const p = pack(ix.clear(0, Array(n - 1).fill({ agent: 0, qty: 1, limit: 1 }), [{ agent: seller, qty: 1, limit: 1 }])); if (bare + p.bytes + 32 * new Set(p.keys.filter(k => !headKeys.includes(k))).size <= TX_BYTES) return n; }
  };
  const most = { MAX_ORDERS_PER_TX: longest(chain.MAX_ORDERS_PER_TX, 0), MAX_ORDERS_BANK_TX: longest(chain.MAX_ORDERS_BANK_TX, BANK) };
  let hash = null, hashAt = 0, chainSeq = seq, step = STEPS, window = IN_FLIGHT, sent = [];      // sent: { ops, units, at, next, sigs, tries }, oldest first; how they are packed never changes
  const rpc = calls => post(conn.rpcEndpoint, calls);
  async function fresh() {
    if (hash && now() - hashAt < 1000) return;
    hash = new PublicKey((await conn.getLatestBlockhash('processed')).blockhash).toBuffer(); hashAt = now();
  }
  /** As many of the next in line as one transaction holds. */
  function take(from) {
    const keys = new Set(headKeys), ops = [];
    let bytes = bare, units = 10_000, turns = 1, clock = null;
    for (let k = from; k < line.length; k++) {
      const o = line[k];
      if (o.check) break;
      let more = o.bytes, fee = o.units;
      for (const x of o.keys) if (!keys.has(x)) more += 32;
      if (o.signer) more += 64;
      if (clock !== null && o.round !== clock) { more += turnBytes; fee += 5_000; }
      if (ops.length && (bytes + more > TX_BYTES || units + fee > TX_UNITS || turns > 20)) break;
      if (clock !== null && o.round !== clock) turns++;
      clock = o.round; bytes += more; units += fee; for (const x of o.keys) keys.add(x); ops.push(o);
    }
    return { ops, units: Math.min(TX_UNITS, units) };
  }
  // Of the transactions it is holding, a validator runs first the one that pays most for what it costs, not the
  // one that came first. So each offers a little less than the one before it, for STEPS of them, and then
  // the line empties and it begins again from the top. What it costs has to be reckoned as the validator does it,
  // to better than a STEP: with a guess at the accounts, a small one behind a big one went first, and everything
  // behind the two had to be sent again. (cost_model.rs: the units asked for, 720 a signature, 300 a writable
  // account, a quarter of the instructions' bytes, the loaded data; half the 5,000 lamports for a signature counts already.)
  function offer(units, { signed, writable, bytes }) {
    const cost = units + 720 * signed + 300 * writable + Math.floor(bytes / 4) + 16_384 + 1;
    return Math.max(1, Math.round((200_000 * STEP ** step * cost / 1e6 - 2500 * signed) * 1e6 / units));
  }
  // The bytes that are signed, as Solana lays them out: who signs and who may change, the accounts (each once,
  // the payer first, signers before the rest and those that change before those only read), the blockhash, and
  // the instructions by the places of their accounts. web3.js does the same at ten times the cost. `weighed` is
  // told what it comes to before the instructions are written down, for the one that names the fee.
  const short = n => n < 128 ? [n] : [n & 0x7f | 0x80, n >> 7];
  function message(ins, weighed) {
    const all = new Map([[nameOf(authority.publicKey), { key: authority.publicKey, s: true, w: true }]]);
    const put = (key, s, w) => { const k = nameOf(key), x = all.get(k); if (x) { x.s ||= s; x.w ||= w; } else all.set(k, { key, s, w }); };
    for (const i of ins) { for (const k of i.keys) put(k.pubkey, k.isSigner, k.isWritable); put(i.programId, false, false); }
    const rank = x => (x.s ? 0 : 2) + (x.w ? 0 : 1), list = [...all].sort((a, b) => rank(a[1]) - rank(b[1])), place = new Map(list.map(([k], i) => [k, i])), count = r => list.filter(([, x]) => rank(x) === r).length;
    weighed({ signed: count(0) + count(1), writable: count(0) + count(2), bytes: ins.reduce((t, i) => t + i.data.length, 0) });
    const parts = [Buffer.from([count(0) + count(1), count(1), count(3), ...short(list.length)]), ...list.map(([, x]) => x.key.toBuffer()), hash, Buffer.from(short(ins.length))];
    for (const i of ins) parts.push(Buffer.from([place.get(nameOf(i.programId)), ...short(i.keys.length), ...i.keys.map(k => place.get(nameOf(k.pubkey))), ...short(i.data.length)]), i.data);
    return { msg: Buffer.concat(parts), signers: list.filter(([, x]) => x.s).map(([k]) => k) };
  }
  function make(b) {
    const again = b.tries++;
    const units = again ? TX_UNITS - again : b.units;           // a second try is not the same transaction
    const price = ComputeBudgetProgram.setComputeUnitPrice({ microLamports: 1 }), ins = [ComputeBudgetProgram.setComputeUnitLimit({ units }), price];
    let clock = null, n = b.at;
    for (const o of b.ops) {
      if (o.round !== clock) { ins.push(ix.turn(n & 0xffff, o.round)); n++; clock = o.round; }
      ins.push(o.ix);
    }
    const { msg, signers } = message(ins, x => price.data.writeBigUInt64LE(BigInt(offer(units, x)), 1));
    step--;
    b.next = n; b.done = null; b.sentAt = now();
    return Buffer.concat([Buffer.from([signers.length]), ...signers.map(k => crypto.sign(null, msg, k === authority.publicKey.toBase58() ? me : other)), msg]).toString('base64');
  }
  async function send(some) {
    for (let i = 0; i < some.length; i += PER_MESSAGE) {
      const part = some.slice(i, i + PER_MESSAGE);
      await fresh();
      (await rpc(part.map(b => ['sendTransaction', [make(b), { encoding: 'base64', skipPreflight: true }]]))).forEach((sig, k) => part[k].sigs.push(sig));
    }
  }
  const heard = async sigs => sigs.length ? (await rpc([['getSignatureStatuses', [sigs]]]))[0].value : [];
  function arrived(b, sig) { chainSeq = b.next; landed++; if (window < IN_FLIGHT) window++; onSettled(sig, b.ops); }
  async function settleLine() {
    // fill the window
    const more = [];
    if (step < 1 && !sent.length) step = STEPS;
    for (let at = sent.at(-1)?.next ?? chainSeq; sent.length < window && more.length < step;) {
      const t = take(0);
      if (!t.ops.length) break;
      line.splice(0, t.ops.length);
      const b = { ...t, at, next: at + new Set(t.ops.map(o => o.round)).size, sigs: [], tries: 0, refused: 0 };
      more.push(b); sent.push(b); at = b.next;
    }
    await send(more);
    // hear what has become of them
    if (!more.length) await nap(lag() > 1 ? 20 : 8);
    const asked = sent.filter(b => b.sigs.length), value = await heard(asked.map(b => b.sigs.at(-1)));
    asked.forEach((b, i) => { b.done = value[i]; });
    while (sent.length && sent[0].done && !sent[0].done.err) arrived(sent[0], sent.shift().sigs.at(-1));
    const stuck = sent.find(b => b.done?.err) ?? (sent.length && now() - sent[0].sentAt > LOST_MS ? sent[0] : null);
    if (!stuck) return;
    // Something ran out of its turn, or was lost. The chain knows how far it has got: what it has done is
    // done, whichever try did it, and the rest goes again.
    await nap(60);
    const at = (await chain.fetch()).nextSeq, upTo = sent.findIndex(b => (b.next & 0xffff) === at);
    for (const b of sent.splice(0, upTo + 1)) { const which = await heard(b.sigs); arrived(b, b.sigs.find((_, i) => which[i] && !which[i].err) ?? b.sigs.at(-1)); }
    if (!sent.length) return;
    if ((sent[0].at & 0xffff) !== at) throw new Error(`the chain refused what the village had worked out: it is at ${at}, not ${sent[0].at & 0xffff}`);
    if (sent[0].done?.err && ++sent[0].refused > 3) throw new Error(`the chain refused what the village had worked out: ${JSON.stringify(sent[0].done.err)} (${sent[0].ops.map(o => o.what).join(', ')})`);
    resent += sent.length; hash = null; step = STEPS; window = Math.max(AT_LEAST, window >> 1);
    if (process.env.AHEAD_DEBUG) console.log(`DBG again ${sent.length}: ${JSON.stringify(sent[0].done?.err ?? 'lost')} try ${sent[0].tries}`);
    await send(sent);
  }
  // What the chain says, beside what was worked out here.
  function differs(real, was) {
    const out = [], same = (name, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) out.push(`${name} ${JSON.stringify(a)} here, ${JSON.stringify(b)} there`); };
    const slot = s => [s.cash, s.goods, s.locked, s.debt, s.principal, s.dueSlot, s.accruedSlot];
    was.slots.forEach((s, a) => same(`villager ${a}`, slot(s), slot(real.slots[a])));
    same('bank', slot(was.bank), slot(real.bank));
    for (const k of ['bankBook', 'lastPrice', 'supply', 'debtTotal', 'round', 'purses']) same(k, was[k], real[k]);
    same('books', was.books, real.books);
    same('coins in being', was.supply + was.bank.cash, real.settlers);
    return out;
  }
  async function keepUp() {
    while (!closed) {
      if (!line.length && !sent.length) {
        waiting.splice(0).forEach(f => f());
        await new Promise(r => { wake = r; }); wake = null;
        continue;
      }
      try {
        if (!sent.length && line[0].check) {
          const { check, done } = line.shift(), real = await chain.fetch(), off = differs(real, check);
          compared++;
          if (off.length) throw new Error(`the ledger is not what was worked out: ${off.slice(0, 3).join('; ')}${off.length > 3 ? `; and ${off.length - 3} more` : ''}`);
          done?.();
        } else await settleLine();
        dead = false;
        waiting.splice(0).forEach(f => f());
      } catch (e) {
        if (closed) return;
        // The chain has the last word. What it did not take is lost, and the village goes on from what it holds.
        if (/refused what|not what was|too large/.test(e.message)) {
          onError(e.message);
          const dones = line.filter(o => o.done).map(o => o.done);
          line = []; sent = []; hash = null;
          try { const real = await chain.fetch(); adopt(real); chainSeq = seq; round = Math.max(round, real.clock); } catch (x) { onError(x.message); await nap(500); }
          dones.forEach(f => f());
        } else { if (!dead) onError(e.message); dead = true; await nap(500); }          // the line itself went dead: it is all still there
      }
    }
    waiting.splice(0).forEach(f => f());
  }
  keepUp();

  const lag = () => sent.length ? round - sent[0].ops[0].round : line.length ? round - line[0].round : 0;
  return {
    ...chain, real: chain, ahead: true, local: true, ...most,
    fetch: async () => read(),
    slot: async () => round,
    settlersSupply: async () => L.supply + L.bank.cash,
    txCount: () => chain.txCount() + landed,
    inOrder: async () => {},
    /** The village starts on round n: from here on that is what loans are counted by. */
    turn(n) { round = n; },
    /** The round is over: a good moment to move the coins, and now and then to compare the books. */
    rest() {
      if (now() - lastCheck > CHECK_MS) mark();
      else if (lag() < 1) moveCoins();
    },
    settle(deltas) {
      const all = [];
      try {
        settleGoods(deltas);
        for (let i = 0; i < deltas.length; i += MAX_DELTAS_PER_TX) { const c = deltas.slice(i, i + MAX_DELTAS_PER_TX); all.push(queue(ix.settle(c), 6_000 + c.length * 250, { what: `goods · ${c.length} changes` })); }
      } catch (e) { const p = Promise.reject(e); p.catch(() => {}); p.sent = Promise.resolve(); return p; }
      const p = Promise.resolve(all); p.sent = Promise.resolve();
      return p;
    },
    clear: (g, bids, asks) => call(() => auction(g, bids, asks), () => ix.clear(g, bids, asks), 12_000 + (bids.length + asks.length) * 900 + (asks.some(o => o.agent === BANK) ? 60_000 : 0), { what: 'auction', good: g }),
    borrow: (a, ...rest) => call(() => borrow(a, ...rest), () => ix.borrow(a, ...rest), 90_000, { what: 'loan' }),
    repay: (a, amount) => call(() => { fundsFor(a, Math.min(amount, L.slots[a].cash) + FORGIVE_BELOW); repay(a, amount); }, () => ix.repay(a, amount), 140_000, { what: 'repayment' }),
    collect: a => call(() => { fundsFor(a, L.slots[a].cash + L.slots[a].principal); collect(a); }, () => ix.collect(a), 140_000, { what: 'collection' }),
    payDividend: () => call(dividend, () => ix.dividend(), 40_000, { what: 'dividend', signer: true }),
    payPurses: async () => [],                                 // `rest` does
    settleCash: async () => [],
    /** Resolves once the chain is close enough behind for another round. */
    async room() {
      if (closed || lag() < ROUNDS_BEHIND) return;
      const since = now();
      while (!closed && lag() >= ROUNDS_BEHIND) await new Promise(r => waiting.push(r));
      waited += now() - since;
    },
    /** Everything so far is on the chain, and has been compared. */
    settled: () => closed ? Promise.resolve() : new Promise(r => mark(r)),
    lag,
    stats: () => ({ landed, resent, compared, waited: Math.round(waited), waiting: line.length + sent.length }),
    close() { closed = true; wake?.(); chain.close(); },
  };
}
