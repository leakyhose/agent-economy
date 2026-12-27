// Solana bridge. The ledger account is the source of truth for every balance.
// Instructions are hand-encoded: Anchor's JS coder caps instruction data at 1000
// bytes, which a full village order book overflows.
import {
  ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, Transaction,
  TransactionInstruction, sendAndConfirmTransaction,
} from '@solana/web3.js';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { CFG, ROOT } from './config.mjs';

const idl = JSON.parse(fs.readFileSync(process.env.PROGRAM_IDL || path.join(ROOT, 'chain/target/idl/chain.json'), 'utf8'));
const DISC = Object.fromEntries(idl.instructions.map(i => [i.name, Buffer.from(i.discriminator)]));
/** Whether the program built here can take transactions in turn, which running ahead of it needs (ahead.mjs). */
export const CAN_TURN = !!DISC.turn;
/** The program's own words for refusing something, by the error's name. */
export const refusal = name => idl.errors.find(e => e.name === name)?.msg ?? name;
export const PROGRAM_ID = new PublicKey(idl.address);

// Must match lib.rs. The layout is decoded by hand in fetch() below.
export const N_GOODS = 5;              // food, wood, nets, smoked fish, houses
export const FOOD = 0, WOOD = 1, NETS = 2, SMOKED = 3, HOUSES = 4;
export const MAX_AGENTS = 137;
export const PLEDGEABLE = [false, true, true, false, true];  // food rots and can't be collateral; smoked fish is eaten, not pledged
export const FIRE_SALE_BPS = 8000;     // foreclosure values seized goods at 80% of the last price
export const FORGIVE_BELOW = 100;      // a repay that leaves less than one coin owing closes the loan
export const DIVIDEND_SHARE_BPS = 5000; // pay_dividend pays half the surplus above the capital required
export const BANK = 0xffff;            // order "agent" id for the bank's foreclosure sales
const SLOT = 72;                       // cash u64, goods [u32;5], locked [u32;5], debt, principal u64, due_slot, accrued_slot u32
const HEADER = 8 + 360;                // discriminator + everything before slots (see Ledger in lib.rs)
const LEDGER_SIZE = HEADER + MAX_AGENTS * SLOT;
const MAX_ORDERS_PER_TX = 96;          // ~1220 bytes: the legacy transaction ceiling
// An auction selling the bank's seized goods also carries the mint, its vault and the
// token program: 3 more account keys, ~99 bytes, so fewer orders fit in that one call.
const MAX_ORDERS_BANK_TX = 84;
const MAX_DELTAS_PER_TX = 120;
// One purse per agent in a settle_cash or init_purses call. 20 purses is ~640 bytes of
// account keys and at most 20 transfer CPIs: inside both the 1232-byte legacy
// transaction and the default 200,000 compute units, so neither needs raising.
const MAX_PURSES_PER_TX = 20;
const PURSE_UNITS = 1_000_000;        // compute budget for a purse transaction (see send)
// Opening a ledger (openLedger) makes a purse and fills it in one transaction: three calls into other
// programs each, of the 64 a transaction may make. The first one also carries `initialize`.
const FIRST_PURSES = 12, OPEN_PURSES = 18, OPEN_UNITS = 1_400_000;

// The SPL Token program, and the SETTLERS mint's decimals. Cash is held in cents and the
// mint has 2 decimals, so one token base unit is one cent: no conversion, anywhere.
export const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
export const SETTLERS_DECIMALS = 2;

// On a public cluster the link must name it; a customUrl pointing at 127.0.0.1 resolves
// to the reader's own machine, where nothing is listening.
const CLUSTER = /devnet/.test(CFG.RPC) ? 'devnet'
              : /testnet/.test(CFG.RPC) ? 'testnet'
              : /mainnet|api\.solana\.com/.test(CFG.RPC) ? null
              : `custom&customUrl=${encodeURIComponent(CFG.RPC)}`;
export const explorer = (kind, id) =>
  `https://explorer.solana.com/${kind}/${id}${CLUSTER ? `?cluster=${CLUSTER}` : ''}`;
export const IS_PUBLIC = CLUSTER === 'devnet' || CLUSTER === 'testnet' || CLUSTER === null;

// Straight to a validator on this machine, several calls to a message: it takes them in the order they are
// written. Node's own http, on a line that stays open: web3.js checks every account it reads against a schema,
// and `fetch` is a stream or two an answer, which at a hundred messages a second is a good part of a round.
const lines = { 'http:': new http.Agent({ keepAlive: true }), 'https:': new https.Agent({ keepAlive: true }) };
export async function rpc(url, calls) {
  const body = JSON.stringify(calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params })));
  const ask = () => new Promise((done, fail) => {
    const { protocol } = new URL(url), req = (protocol === 'https:' ? https : http).request(url, { method: 'POST', agent: lines[protocol], timeout: 10_000, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } }, res => {
      const got = [];
      res.on('data', d => got.push(d)); res.on('error', fail);
      res.on('end', () => { const text = Buffer.concat(got).toString(); try { done(JSON.parse(text)); } catch { fail(new Error(`the validator answered ${res.statusCode}: ${text.slice(0, 100)}`)); } });
    });
    req.on('timeout', () => req.destroy(new Error('the validator did not answer in 10s')));
    req.on('error', e => fail(Object.assign(e, { stale: req.reusedSocket && e.code === 'ECONNRESET' })));
    req.end(body);
  });
  // a line the validator has hung up since is dialled again; whatever it did hear, it hears twice and does once
  const out = (await ask().catch(e => { if (e.stale) return ask(); throw e; }));
  if (!Array.isArray(out)) throw new Error(out?.error?.message ?? 'the validator gave no answer');
  const bad = out.find(o => o.error);
  if (bad) throw new Error(bad.error.message);
  return out.sort((a, b) => a.id - b.id).map(o => o.result);
}

export async function connectChain() {
  const conn = new Connection(CFG.RPC, 'confirmed');
  const authority = Keypair.fromSecretKey(Uint8Array.from(
    JSON.parse(fs.readFileSync(`${process.env.HOME}/.config/solana/id.json`, 'utf8'))));
  const ledger = Keypair.generate();
  // A stranger with no authority over the ledger. It pays dividends, to prove on every
  // call that `pay_dividend` really is open to anyone.
  const keeper = Keypair.generate();
  // The coin. Both are PDAs of this ledger, so neither has a private key: the mint is
  // its own mint and freeze authority, and it owns the vault that holds every SETTLER.
  const [mint] = PublicKey.findProgramAddressSync(
    [Buffer.from('settlers'), ledger.publicKey.toBuffer()], PROGRAM_ID);
  const [vault] = PublicKey.findProgramAddressSync(
    [Buffer.from('vault'), ledger.publicKey.toBuffer()], PROGRAM_ID);
  // An agent's purse: an SPL token account at ["purse", ledger, agent] that owns itself,
  // so no key that could spend it exists. The bump is sent with every call and checked
  // on-chain against the account actually passed.
  const purses = new Map();
  const purseOf = agent => {
    if (!purses.has(agent)) {
      const index = Buffer.alloc(2); index.writeUInt16LE(agent);
      const [pda, bump] = PublicKey.findProgramAddressSync(
        [Buffer.from('purse'), ledger.publicKey.toBuffer(), index], PROGRAM_ID);
      purses.set(agent, { pubkey: pda, bump });
    }
    return purses.get(agent);
  };
  let txCount = 0;

  // web3.js puts a blockhash on every transaction out of a cache it holds for 30 seconds,
  // refilled from `getLatestBlockhash('finalized')`. A blockhash is good for 150 slots —
  // 60s at the default 400ms slot, but only 20s on a validator run with shorter slots, and
  // then every send is rejected with "Blockhash not found". So retire the cache well inside
  // 150 slots and let web3.js refill it: it is also what stops two identical instructions
  // sent moments apart from colliding on one signature, so we don't set blockhashes ourselves.
  // Never more than 10s, whatever the slot was measured at: a validator that has only just come
  // up reads far slower than it runs, and a village measured that way stopped settling.
  const BLOCKHASH_TTL = () => Math.min(10_000, CFG.SLOT_MS * 50);
  const freshenBlockhash = () => {
    const info = conn._blockhashInfo;
    if (info?.latestBlockhash && Date.now() - info.lastFetch > BLOCKHASH_TTL()) info.latestBlockhash = null;
  };

  // How long a slot really takes on this cluster. The bank's interest is a rate per ROUND
  // and the chain can only count slots, so a validator with a different slot length puts a
  // different number of slots in the same round and would quietly change the rate. Measured
  // once, at startup (server.mjs turns it into the interest period, and it also sizes the
  // blockhash cache above); CFG.SLOT_MS is the fallback if the read fails.
  // The validator's own count over its last minute, where it has one: watching a dozen slots go by on a
  // busy machine came out anywhere from 0.7 to 1.8 times the truth, and that sets the run's interest.
  async function measureSlotMs(overMs = 1200) {
    try {
      const [s] = await conn.getRecentPerformanceSamples(1).catch(() => []);
      if (s?.numSlots > 0) return s.samplePeriodSecs * 1000 / s.numSlots;
      const a = await conn.getSlot('confirmed'), t0 = Date.now();
      await new Promise(r => setTimeout(r, overMs));
      const b = await conn.getSlot('confirmed'), dt = Date.now() - t0;
      return b > a ? dt / (b - a) : CFG.SLOT_MS;
    } catch { return CFG.SLOT_MS; }
  }

  // `units`: a compute budget above the default 200,000, for the calls that make one SPL Token
  // CPI per purse. On the validator this was written against the token program is p-token and
  // twenty purses fit easily; the classic token program an older validator ships (the hosted
  // site runs one: Dockerfile) costs ~4,500 units a call, and init_purses ran out on some
  // ledgers and not others, by how long its PDA bumps took to find.
  async function send(ix, extraSigners = [], signers = [authority, ...extraSigners], units = 0) {
    freshenBlockhash();
    const tx = new Transaction();
    if (units) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }));
    tx.add(...[].concat(ix));
    try {
      const sig = await sendAndConfirmTransaction(conn, tx, signers, { commitment: 'confirmed' });
      txCount++;
      return sig;
    } catch (e) {
      const logs = e.transactionLogs ?? e.logs ?? [];
      const why = logs.find(l => l.includes('Error Message')) ?? e.message;
      throw new Error(`chain tx failed: ${why}`);
    }
  }

  // ---- a round's own transactions, on a validator of our own ---------------------------------
  // `send` waits for each transaction to be confirmed, a slot or two. A round is several that build on
  // one another, and waiting for each in turn is most of what a round used to take. Here one goes off
  // and hands back a promise at once: `.sent` resolves when the validator has it, the promise itself when
  // it has run. A single validator has no forks, so what it has processed stays processed. The program
  // is the judge as ever: a transaction that is refused rejects, with the program's reason.
  const local = !IS_PUBLIC, flying = new Map();              // signature -> { raw, at, tries, done, fail }
  let hash = null, hashAt = 0, watching = false;
  const spent = new Set();                                   // signatures already used under this blockhash
  const nap = ms => new Promise(r => setTimeout(r, ms));
  async function newHash() {
    const { blockhash } = await conn.getLatestBlockhash('processed');
    hashAt = Date.now();
    if (blockhash !== hash) { hash = blockhash; spent.clear(); }
  }
  function go(ix, { signers = [authority], units = 0, preflight = false } = {}) {
    let accepted; const sent = new Promise(r => { accepted = r; });
    const landed = (async () => {
      try {
        if (!hash || Date.now() - hashAt > Math.min(3000, CFG.SLOT_MS * 20)) await newHash();
        let tx, id;
        // Two identical calls under one blockhash are one transaction, and the second would never run.
        for (;;) {
          tx = new Transaction({ feePayer: signers[0].publicKey, recentBlockhash: hash });
          if (units) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }));
          tx.add(...[].concat(ix)); tx.sign(...signers);
          id = tx.signature.toString('base64');
          if (!spent.has(id)) break;
          await nap(20); await newHash();
        }
        spent.add(id);
        const raw = tx.serialize();
        const sig = await conn.sendRawTransaction(raw, { skipPreflight: !preflight, preflightCommitment: 'processed' });
        const run = new Promise((done, fail) => flying.set(sig, { raw, at: Date.now(), tries: 0, done, fail }));
        accepted(); watch();
        return await run;
      } catch (e) {
        const logs = e.transactionLogs ?? e.logs ?? [];
        throw new Error(`chain tx failed: ${(Array.isArray(logs) ? logs : []).find(l => l.includes('Error Message')) ?? e.message}`);
      } finally { accepted(); }
    })();
    landed.catch(() => {});                                  // whoever sent it asks in their own time
    landed.sent = sent;
    return landed;
  }
  // One question for everything in the air, asked until nothing is.
  async function watch() {
    if (watching) return;
    watching = true;
    try {
      while (flying.size) {
        const sigs = [...flying.keys()].slice(0, 256);
        const seen = await conn.getSignatureStatuses(sigs).then(r => r.value, () => []);
        sigs.forEach((sig, i) => {
          const f = flying.get(sig), s = seen[i];
          if (s) { flying.delete(sig); if (s.err) reasonFor(sig, s.err).then(f.fail); else { txCount++; f.done(sig); } }
          else if (Date.now() - f.at > 60_000) { flying.delete(sig); f.fail(new Error('the transaction was never picked up')); }
          else if (Date.now() - f.at > 1500 * (f.tries + 1)) { f.tries++; conn.sendRawTransaction(f.raw, { skipPreflight: true }).catch(() => {}); }   // the same signature: it can only run once
        });
        if (flying.size) await nap(12);
      }
    } finally { watching = false; }
  }
  async function reasonFor(sig, err) {
    for (let k = 0; k < 20; k++) {                           // its log can be read once it is confirmed
      const tx = await conn.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }).catch(() => null);
      if (tx) return Object.assign(new Error(JSON.stringify(err)), { logs: tx.meta?.logMessages ?? [] });
      await nap(60);
    }
    return new Error(JSON.stringify(err));
  }
  // the round's calls go this way at home, and the careful way on a public cluster
  const run = (ix, opts = {}) => local ? go(ix, opts) : send(ix, [], opts.signers, opts.units);
  // How long to leave between two that must run in the order they were sent: the validator takes them as they come.
  const inOrder = () => nap(12);

  // 0.05 SOL is thousands of pay_dividend calls at 5,000 lamports a signature.
  async function fundKeeper(lamports = 5e7) {
    if (await conn.getBalance(keeper.publicKey) >= lamports) return;
    try {
      const sig = await conn.requestAirdrop(keeper.publicKey, lamports);
      await conn.confirmTransaction(sig, 'confirmed');
      return;
    } catch { /* no faucet here: pay the keeper out of the authority's pocket */ }
    await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({
      fromPubkey: authority.publicKey, toPubkey: keeper.publicKey, lamports,
    })), [authority], { commitment: 'confirmed' });
  }

  const writeKeys = () => [
    { pubkey: ledger.publicKey, isSigner: false, isWritable: true },
    { pubkey: authority.publicKey, isSigner: true, isWritable: false },
  ];
  // The three accounts every instruction that mints or burns must carry.
  const coinKeys = () => [
    { pubkey: mint, isSigner: false, isWritable: true },
    { pubkey: vault, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
  ];
  // Anchor reads an absent optional account as the program's own id, which is already in
  // the transaction — so leaving the coin off an ordinary auction costs 3 bytes, not 96.
  const noCoinKeys = () => Array.from({ length: 3 }, () =>
    ({ pubkey: PROGRAM_ID, isSigner: false, isWritable: false }));
  const writeMintKeys = () => [...writeKeys(), ...coinKeys()];

  // prices: opening last price per good (N_GOODS of them), in cents. bankSeed: the bank's opening cash.
  // terms: { ltvBps, rateBps, ratePeriodSlots, penaltyBps, kappaBps, marginBps,
  //          termUnitSlots, maxTermUnits, equityFloor }  — ltvBps 0 = no credit.
  // Interest is rateBps per ratePeriodSlots, by slot; a loan term is 1..maxTermUnits × termUnitSlots.
  async function initialize(...args) {
    const ix = initializeIx(...args);
    // The keeper pays its own fees to prove pay_dividend really is permissionless. A local
    // validator will airdrop; a public faucet usually won't, so fall back to a transfer.
    await fundKeeper();
    return send(ix, [ledger]);
  }
  function initializeIx(n, cash, food, wood, prices, bankSeed, terms) {
    if (prices.length !== N_GOODS) throw new Error(`initialize: need ${N_GOODS} prices`);
    const d = Buffer.alloc(8 + 4 + 8 + 4 + 4 + 8 * N_GOODS + 8 + 6 * 2 + 3 * 8);
    DISC.initialize.copy(d, 0);
    d.writeUInt32LE(n, 8); d.writeBigUInt64LE(BigInt(cash), 12); d.writeUInt32LE(food, 20); d.writeUInt32LE(wood, 24);
    prices.forEach((p, g) => d.writeBigUInt64LE(BigInt(p), 28 + g * 8));
    d.writeBigUInt64LE(BigInt(bankSeed), 68);
    d.writeUInt16LE(terms.ltvBps, 76); d.writeUInt16LE(terms.rateBps, 78); d.writeUInt16LE(terms.penaltyBps, 80);
    d.writeUInt16LE(terms.kappaBps, 82); d.writeUInt16LE(terms.marginBps, 84); d.writeUInt16LE(terms.maxTermUnits, 86);
    d.writeBigUInt64LE(BigInt(terms.ratePeriodSlots), 88); d.writeBigUInt64LE(BigInt(terms.termUnitSlots), 96);
    d.writeBigUInt64LE(BigInt(terms.equityFloor ?? 0), 104);
    return new TransactionInstruction({
      programId: PROGRAM_ID, data: d, keys: [
        { pubkey: authority.publicKey, isSigner: true, isWritable: true },
        { pubkey: ledger.publicKey, isSigner: true, isWritable: true },
        ...coinKeys(),
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
    });
  }

  // A whole village at once: the ledger, the coin, and a purse for everybody with their first coins in it.
  // The first transaction makes the ledger and as many purses as it has room for; the rest only need that
  // one to have run, so they go out together.
  async function openLedger(n, ...rest) {
    const ids = Array.from({ length: n }, (_, i) => i), groups = [];
    for (let i = FIRST_PURSES; i < n; i += OPEN_PURSES) groups.push(ids.slice(i, i + OPEN_PURSES));
    const purses = c => [initPursesIx(c), settleCashIx(c)];
    await run([
      SystemProgram.transfer({ fromPubkey: authority.publicKey, toPubkey: keeper.publicKey, lamports: 5e7 }),
      initializeIx(n, ...rest), ...purses(ids.slice(0, FIRST_PURSES)),
    ], { signers: [authority, ledger], units: OPEN_UNITS });
    await Promise.all(groups.map(c => run(purses(c), { units: OPEN_UNITS })));
  }

  // Encode `agents: Vec<u16>` then `bumps: Vec<u8>` — the shape both purse calls take —
  // and pass each agent's purse as a remaining account, in the same order.
  function purseCall(disc, agents, keys) {
    const d = Buffer.alloc(8 + 4 + agents.length * 2 + 4 + agents.length);
    disc.copy(d, 0);
    d.writeUInt32LE(agents.length, 8);
    agents.forEach((a, k) => d.writeUInt16LE(a, 12 + k * 2));
    const at = 12 + agents.length * 2;
    d.writeUInt32LE(agents.length, at);
    agents.forEach((a, k) => d.writeUInt8(purseOf(a).bump, at + 4 + k));
    return new TransactionInstruction({
      programId: PROGRAM_ID, data: d,
      keys: [...keys, ...agents.map(a =>
        ({ pubkey: purseOf(a).pubkey, isSigner: false, isWritable: true }))],
    });
  }

  // Give every agent a purse of their own. Once per ledger, after initialize; re-running
  // it is a no-op per purse, so an interrupted pass can just be run again.
  function initPursesIx(agents) {
    const keys = [
      ...writeKeys(),
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ];
    // The authority pays rent for each purse, so it must be writable here.
    keys[1] = { pubkey: authority.publicKey, isSigner: true, isWritable: true };
    return purseCall(DISC.init_purses, agents, keys);
  }
  async function initPurses(n) {
    // Disjoint purses again, so the chunks go out together: one wait at startup, not n/20.
    const groups = [];
    for (let i = 0; i < n; i += MAX_PURSES_PER_TX)
      groups.push(Array.from({ length: Math.min(MAX_PURSES_PER_TX, n - i) }, (_, k) => i + k));
    return Promise.all(groups.map(g => send(initPursesIx(g), [], undefined, PURSE_UNITS)));
  }

  const settleCashIx = agents => purseCall(DISC.settle_cash, agents, [
    ...writeKeys(),
    { pubkey: mint, isSigner: false, isWritable: false },
    { pubkey: vault, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
  ]);

  // Move real SETTLERS between the agents named, until every purse holds what the ledger
  // says that agent has. The program derives the transfers; we only say who to look at.
  //
  // A chunk pays its own receivers out of its own payers and settles the remainder against
  // the vault, so a chunk that is short pulls coins the vault may not hold yet. That is why
  // the chunks cannot simply all go out at once: whichever the validator happened to run
  // first could find the vault empty (SPL "insufficient funds") and lose the whole pass.
  // With `cashOf` we can read every purse in ONE call, sort the agents so the payers come
  // first, and send the chunks in two waves — everything that pays into the vault, then
  // everything that draws on it. Inside a wave the order cannot matter: the first wave only
  // ever adds, and after it the vault holds the whole of what the second wave takes out
  // (vault + purses = supply + bank cash is the program's own invariant). Two waits instead
  // of one per chunk — five at a hundred agents.
  const cut = xs => { const out = []; for (let i = 0; i < xs.length; i += MAX_PURSES_PER_TX) out.push(xs.slice(i, i + MAX_PURSES_PER_TX)); return out; };
  const waves = (agents, owed) => {                            // owed > 0: this purse must be paid
    const groups = cut([...agents].sort((a, b) => owed(a) - owed(b))), net = c => c.reduce((t, a) => t + owed(a), 0);      // payers first, receivers last
    return [groups.filter(c => net(c) <= 0), groups.filter(c => net(c) > 0)];
  };
  /** The same two waves, sent one behind the other without waiting. Returns a promise for each transaction. */
  async function payPurses(agents, owed) {
    const out = [];
    for (const wave of waves(agents, owed)) {
      if (out.length && wave.length) await inOrder();
      const now = wave.map(c => run(settleCashIx(c), { units: PURSE_UNITS }));
      out.push(...now);
      await Promise.all(now.map(p => p.sent));
    }
    return out;
  }
  async function settleCash(agents, cashOf = null) {
    const list = [...new Set(agents)].sort((a, b) => a - b);
    const chunk = c => run(settleCashIx(c), { units: PURSE_UNITS });
    if (!cashOf || list.length <= MAX_PURSES_PER_TX) {
      const out = []; for (const c of cut(list)) out.push(await chunk(c)); return out;
    }
    // what each purse holds now, in one read
    let held;
    try {
      held = new Map();
      for (let i = 0; i < list.length; i += 100) {
        const part = list.slice(i, i + 100);
        const infos = await conn.getMultipleAccountsInfo(part.map(a => purseOf(a).pubkey), 'confirmed');
        part.forEach((a, k) => held.set(a, infos[k] ? Number(infos[k].data.readBigUInt64LE(64)) : 0));
      }
    } catch { held = null; }
    if (!held) { const out = []; for (const c of cut(list)) out.push(await chunk(c)); return out; }
    const [pays, draws] = waves(list, a => cashOf(a) - held.get(a));
    const first = await Promise.all(pays.map(chunk));
    return [...first, ...await Promise.all(draws.map(chunk))];
  }

  // Who paid whom in a settle_cash transaction, read back off the chain: the SPL
  // transfers it actually made, with each purse resolved to the agent who owns it.
  // This is the transaction's own record, not our account of it.
  async function transfersIn(sig) {
    const tx = await conn.getParsedTransaction(sig,
      { commitment: 'confirmed', maxSupportedTransactionVersion: 0 });
    const who = new Map([[vault.toBase58(), 'the bank']]);
    for (const [agent, p] of purses) who.set(p.pubkey.toBase58(), agent);
    return (tx?.meta?.innerInstructions ?? []).flatMap(g => g.instructions)
      .filter(i => i.parsed?.type === 'transfer')
      .map(i => ({ from: who.get(i.parsed.info.source) ?? null,
                   to: who.get(i.parsed.info.destination) ?? null,
                   amount: Number(i.parsed.info.amount) }));
  }

  // What an agent's purse actually holds on chain, in cents.
  async function purseBalance(agent) {
    const info = await conn.getAccountInfo(purseOf(agent).pubkey, 'confirmed');
    return info ? Number(info.data.readBigUInt64LE(64)) : 0;
  }

  // Signed goods deltas: catches, meals, crafting, wear. Chunked to fit a transaction.
  // The chunks go out together, not one after another: they all write the same ledger, so
  // the validator runs them in turn inside one block instead of making us wait a slot each.
  // Callers must hand in at most ONE line per (agent, good) — world.mjs nets them first —
  // so which chunk lands first can't decide whether a balance dips below zero.
  function settleIx(chunk) {
    const d = Buffer.alloc(8 + 4 + chunk.length * 7);
    DISC.settle.copy(d, 0);
    d.writeUInt32LE(chunk.length, 8);
    chunk.forEach((x, k) => {
      const o = 12 + k * 7;
      d.writeUInt16LE(x.agent, o); d.writeUInt8(x.good, o + 2); d.writeInt32LE(x.delta, o + 3);
    });
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: writeKeys() });
  }
  function settle(deltas) {
    const chunks = [];
    for (let i = 0; i < deltas.length; i += MAX_DELTAS_PER_TX) chunks.push(deltas.slice(i, i + MAX_DELTAS_PER_TX));
    const all = chunks.map(c => run(settleIx(c))), landed = Promise.all(all);
    landed.catch(() => {});
    landed.sent = Promise.all(all.map(p => p.sent));
    return landed;
  }

  // One good's batch auction. bids desc, asks asc — the program verifies it.
  // Price: the last price clamped into [max(last filled ask, next unfilled bid),
  // min(last filled bid, next unfilled ask)] (a partly filled order counts as unfilled).
  function clearIx(good, bids, asks) {
    const enc = arr => {
      const b = Buffer.alloc(4 + arr.length * 10);
      b.writeUInt32LE(arr.length, 0);
      arr.forEach((o, k) => {
        const off = 4 + k * 10;
        b.writeUInt16LE(o.agent, off); b.writeUInt32LE(o.qty, off + 2); b.writeUInt32LE(o.limit, off + 6);
      });
      return b;
    };
    const data = Buffer.concat([DISC.clear_auction, Buffer.from([good]), enc(bids), enc(asks)]);
    // Only a bank sale can destroy coins here, so only then does the mint ride along.
    const bankSelling = asks.some(o => o.agent === BANK);
    return new TransactionInstruction({
      programId: PROGRAM_ID, data,
      keys: [...writeKeys(), ...(bankSelling ? coinKeys() : noCoinKeys())],
    });
  }
  const clear = (good, bids, asks) => run(clearIx(good, bids, asks));

  // ---- the bank ---------------------------------------------------------------
  // termSlots: 1 to maxTermUnits × termUnitSlots; used only when opening a loan (a top-up keeps
  // its due slot, so any value is accepted then; an overdue loan can't be topped up).
  // collateral: N_GOODS counts to add to the pledge, food must be 0.
  function borrowIx(agent, amount, termSlots, collateral) {
    const d = Buffer.alloc(8 + 2 + 8 + 8 + 4 * N_GOODS);
    DISC.borrow.copy(d, 0);
    d.writeUInt16LE(agent, 8); d.writeBigUInt64LE(BigInt(amount), 10); d.writeBigUInt64LE(BigInt(termSlots), 18);
    collateral.forEach((q, g) => d.writeUInt32LE(q, 26 + g * 4));
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: writeMintKeys() });
  }
  const borrow = async (...args) => run(borrowIx(...args), { preflight: true });
  // The purse of the agent whose coins an instruction is about to burn, sent as a trailing
  // (remaining) account. Repaying principal and foreclosing both DESTROY coins, and the
  // coins they destroy are the debtor's own — they sit in the debtor's purse, while the
  // vault a burn reads holds only the bank's cash. Without this the bank had to front every
  // burn, and once write-offs had eaten its cash the vault was empty and the SPL burn failed
  // with "insufficient funds" (0x1): foreclosures reverted for good. The program checks the
  // account against the purse PDA and draws only what the burn is short (lib.rs fund_burn),
  // so this moves coins the round would have moved anyway, a few seconds earlier.
  const purseKey = agent => ({ pubkey: purseOf(agent).pubkey, isSigner: false, isWritable: true });
  // Interest accrued to the chain's slot is paid first. Leaving < FORGIVE_BELOW owing closes the loan.
  function repayIx(agent, amount) {
    const d = Buffer.alloc(8 + 2 + 8);
    DISC.repay.copy(d, 0);
    d.writeUInt16LE(agent, 8); d.writeBigUInt64LE(BigInt(amount), 10);
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: [...writeMintKeys(), purseKey(agent)] });
  }
  const repay = async (...args) => run(repayIx(...args), { preflight: true });
  // Signed and paid for by the keeper alone — the authority is not on this transaction.
  const anyone = name => {
    const d = Buffer.alloc(8);
    DISC[name].copy(d, 0);
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: [
      { pubkey: ledger.publicKey, isSigner: false, isWritable: true },
      { pubkey: keeper.publicKey, isSigner: true, isWritable: false },
    ] });
  };
  // The bank collects a loan that has come due, or forecloses it: allowed once overdue or
  // under margin (see collectable()). An overdue loan whose debtor has the cash is simply
  // repaid from it — no penalty, collateral released (see collects()); otherwise it's a
  // foreclosure with the penalty. Signed by the authority, like every other write. The
  // debtor's purse rides along, as it does on a repay, so their SETTLERS move with the books.
  function collectIx(agent) {
    const d = Buffer.alloc(8 + 2);
    DISC.collect.copy(d, 0);
    d.writeUInt16LE(agent, 8);
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: [...writeMintKeys(), purseKey(agent)] });
  }
  const collect = async agent => run(collectIx(agent), { preflight: true });
  // Pay half the bank's equity above its capital requirement to every agent equally. A no-op without a surplus.
  const dividendIx = () => anyone('pay_dividend');
  const payDividend = () => run(dividendIx(), { signers: [keeper] });
  // Its place in line, and the round it is (ahead.mjs): opens every transaction of a village that runs ahead.
  function turnIx(seq, round) {
    const d = Buffer.alloc(14);
    DISC.turn.copy(d, 0);
    d.writeUInt16LE(seq, 8); d.writeUInt32LE(round, 10);
    return new TransactionInstruction({ programId: PROGRAM_ID, data: d, keys: writeKeys() });
  }

  // Read the whole ledger back. Zero-copy layout, decoded by hand (offsets: Ledger in lib.rs, +8).
  // `debt` is as last accrued on-chain; `debtNow` adds the interest accrued up to `slot`,
  // the slot this read was taken at.
  // At home it is read as last processed, the state a round's transactions have just left, and the coin
  // is read with it: `settlers` is what the mint says exists, `purses` what every purse holds.
  let agentsHere = 0;                                          // known from the first read on
  async function fetch() {
    const keys = [ledger.publicKey];
    if (local && agentsHere) keys.push(mint, ...Array.from({ length: agentsHere }, (_, a) => purseOf(a).pubkey));
    const parts = Array.from({ length: Math.ceil(keys.length / 100) }, (_, k) => keys.slice(k * 100, k * 100 + 100));
    const [{ context, value: [acct, coin, ...held] }, ...more] = local
      ? (await rpc(CFG.RPC, parts.map(p => ['getMultipleAccounts', [p.map(k => k.toBase58()), { commitment: 'processed', encoding: 'base64' }]])))
        .map(({ context, value }) => ({ context, value: value.map(v => v && { data: Buffer.from(v.data[0], 'base64') }) }))
      : await Promise.all(parts.map(p => conn.getMultipleAccountsInfoAndContext(p, 'confirmed')));
    for (const m of more) held.push(...m.value);
    const b = acct.data, now = context.slot;
    const u64 = o => Number(b.readBigUInt64LE(8 + o));
    const u32 = o => b.readUInt32LE(8 + o);
    const u16 = o => b.readUInt16LE(8 + o);
    const G = [...Array(N_GOODS).keys()];
    const slot = o => ({
      cash: u64(o),
      goods: G.map(g => u32(o + 8 + g * 4)),
      locked: G.map(g => u32(o + 28 + g * 4)),
      debt: u64(o + 48), principal: u64(o + 56), dueSlot: u32(o + 64), accruedSlot: u32(o + 68),
    });
    const n = u16(32);
    const books = {
      startMoney: u64(96), bankSeed: u64(104), minted: u64(112), principalRepaid: u64(120),
      interestIncome: u64(128), penalties: u64(136), recovered: u64(144), writtenOff: u64(152),
      badDebt: u64(160), dividendsPaid: u64(168), seizedValue: u64(176), soldBook: u64(184),
      refunds: u64(192), forgiven: u64(200),
    };
    const bankBook = G.map(g => u64(208 + g * 8));
    const terms = { equityFloor: u64(248), ratePeriodSlots: u64(256), termUnitSlots: u64(264),
                    ltvBps: u16(272), rateBps: u16(274), penaltyBps: u16(276), kappaBps: u16(278),
                    marginBps: u16(280), maxTermUnits: u16(282) };
    const bank = slot(288);
    const debtTotal = u64(88);
    const inventory = bankBook.reduce((t, v) => t + v, 0);
    const equity = bank.cash + inventory - books.badDebt;
    const capitalRequired = Math.floor(debtTotal * terms.kappaBps / 10_000) + terms.equityFloor;
    const out = {
      numAgents: n, round: u32(36), clock: u32(284), nextSeq: u16(34),
      lastPrice: G.map(g => u64(40 + g * 8)),
      supply: u64(80), debtTotal, badDebt: books.badDebt,
      books, terms, bank, bankBook, inventory,
      equity,                                                                   // cash + seized goods at book − bad debt
      lendingCap: Math.floor(Math.max(0, equity) * 10_000 / terms.kappaBps),    // max debtTotal
      capitalRequired,
      creditOn: terms.ltvBps > 0,
      slots: [],
    };
    for (let i = 0; i < n; i++) out.slots.push(slot(HEADER + i * SLOT - 8));
    out.slot = out.clock || now;                                // loans are counted in the ledger's own rounds once it has a clock
    for (const s of out.slots) s.debtNow = accruedDebt(s, terms, out.slot);
    out.debtTotalNow = out.slots.reduce((t, s) => t + s.debtNow, 0);
    if (coin) { out.settlers = Number(coin.data.readBigUInt64LE(36)); out.purses = held.map(p => p ? Number(p.data.readBigUInt64LE(64)) : 0); }
    agentsHere = n;
    return out;
  }

  // What the SPL mint itself says exists, in cents. The program checks this against
  // `supply + bank.cash` after every instruction that can move either, so a mismatch
  // here means a transaction that should have failed did not.
  async function settlersSupply() {
    const acct = await conn.getAccountInfo(mint, 'confirmed');
    return acct ? Number(acct.data.readBigUInt64LE(36)) : null;   // SPL mint layout: supply at 36
  }

  return {
    // Hang up for good. web3.js keeps redialling a validator that has gone, an error a
    // second for ever; a managed validator (server.mjs) is stopped after every run.
    close() { const ws = conn._rpcWebSocket; try { ws.reconnect = false; clearTimeout(ws.reconnect_timer_id); ws.close(); } catch { /* never opened */ } },
    conn, authority, ledger, keeper, openLedger, initialize, settle, clear, fetch, borrow, repay, collect, payDividend,
    local, inOrder, payPurses, fundKeeper, initPurses, settleCash, purseBalance, transfersIn, measureSlotMs,
    purseOf: agent => purseOf(agent).pubkey,
    MAX_PURSES_PER_TX, MAX_DELTAS_PER_TX, PURSE_UNITS,
    ix: { settle: settleIx, clear: clearIx, borrow: borrowIx, repay: repayIx, collect: collectIx, dividend: dividendIx, purses: settleCashIx, turn: turnIx },
    slot: () => conn.getSlot('confirmed'),
    mint, vault, settlersSupply,
    MAX_ORDERS_PER_TX, MAX_ORDERS_BANK_TX, LEDGER_SIZE, txCount: () => txCount,
  };
}

// Value of a slot's pledged goods at the given prices (cents).
export const lockedValue = (s, prices) => s.locked.reduce((v, q, g) => v + q * prices[g], 0);

// A slot's debt at `nowSlot`: the stored debt plus simple interest on the principal since
// accruedSlot, rateBps per ratePeriodSlots, rounded down — exactly what the program adds
// when it next touches the loan (borrow, repay, collect) at that slot.
export function accruedDebt(s, terms, nowSlot) {
  if (!s.debt || !s.principal) return s.debt;
  const held = BigInt(Math.max(0, nowSlot - s.accruedSlot));
  return s.debt + Number(BigInt(s.principal) * BigInt(terms.rateBps) * held / (10_000n * BigInt(terms.ratePeriodSlots)));
}

// Why `collect` would succeed on this slot right now — 'overdue', 'margin' or null.
// 'overdue' covers both outcomes: collects() says whether it's a direct debit or a foreclosure.
// Same rule as the program: overdue once the chain slot passes dueSlot; a margin call
// once accrued debt × 10000 > locked value at the last prices × marginBps.
export function collectable(s, L, nowSlot) {
  if (!s.debt) return null;
  if (nowSlot > s.dueSlot) return 'overdue';
  if (accruedDebt(s, L.terms, nowSlot) * 10_000 > lockedValue(s, L.lastPrice) * L.terms.marginBps) return 'margin';
  return null;
}

// True when `collect` at nowSlot would repay the loan from the debtor's cash (overdue, and
// cash covers the accrued debt): no penalty, nothing seized. False = foreclosure, or not allowed.
// The program decides at the slot the transaction lands, when a little more interest is owed.
export function collects(s, L, nowSlot) {
  return !!s.debt && nowSlot > s.dueSlot && s.cash >= accruedDebt(s, L.terms, nowSlot);
}

// What pay_dividend would pay each agent right now (0 = nothing): half the equity above
// capitalRequired, at most the bank's cash, split equally and rounded down.
export function dividendPerAgent(L) {
  const surplus = L.equity - L.capitalRequired;
  if (surplus <= 0 || !L.numAgents) return 0;
  return Math.floor(Math.min(Math.floor(surplus * DIVIDEND_SHARE_BPS / 10_000), L.bank.cash) / L.numAgents);
}
