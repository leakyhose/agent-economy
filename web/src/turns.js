// One villager's log as turns: what they chose, why, what else they did, and what came of it.
import { coins, cap, jobName, plural, GOODS, JOBS } from './words.js';

const isJob = tool => tool in JOBS;
const list = xs => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`;
// A model may write "house" or "houses", and the ledger keeps "nets" whatever the number.
export const count = (n, good) => { const g = String(good ?? '').replace(/_/g, ' ').replace(/^(net|house)s$/, '$1'); return `${n} ${/^(net|house)$/.test(g) && +n !== 1 ? `${g}s` : g}`; };

// The village's own lines to a villager, said about them. `long` marks the ones that hold more
// than fits in a sentence: those are given in full as well when a turn is opened. News of a dial
// matches none of these, and is only shown in full.
const SAID = [
  [/^You caught (\d+) food( using your net)?/, m => `Caught ${m[1]} food${m[2] ? ' with a net' : ''}`],
  [/^You cut (\d+) wood/, m => `Cut ${m[1]} wood`],
  [/^You finished crafting a net/, () => 'Made a net'],
  [/^You smoked (\d+) smoked fish/, m => `Made ${m[1]} smoked fish`],
  [/^You worked on your house: (\d+) more/, m => `Worked on a house, with ${plural(+m[1], 'shift')} to go`],
  [/^You finished building a house/, () => 'Finished building a house'],
  [/^One of your nets tore/, () => 'One net tore'],
  [/^You went hungry \((\d+)/, m => `Went hungry${m[1] > 1 ? `, ${m[1]} rounds running` : ''}`],
  [/^You had no wood for your fire and went cold \((\d+)/, m => `Had no wood for a fire${m[1] > 1 ? `, ${m[1]} times running` : ''}`],
  [/^You had no wood for the upkeep of (\d+)/, m => `Had no wood to keep up ${+m[1] === 1 ? 'a house' : `${m[1]} houses`}`],
  [/^The bank lent you ([\d.]+) new coins for (\d+) rounds/, m => `Borrowed ${m[1]} from the bank for ${plural(+m[2], 'round')}`, 'long'],
  [/^The bank added ([\d.]+)/, m => `Borrowed ${m[1]} more from the bank`, 'long'],
  [/^You repaid ([\d.]+)/, m => `Paid the bank back ${m[1]}`],
  [/^The bank refused your (\w+): (.*?)\.?$/, m => `The bank refused a ${m[1] === 'borrow' ? 'loan' : 'repayment'}: ${m[2]}`],
  [/^Your loan came due and the bank collected it from your cash: ([\d.]+)/, m => `The loan came due and the bank collected ${m[1]}`, 'long'],
  [/^FORECLOSED: your loan of ([\d.]+)/, m => `Could not repay a loan of ${m[1]}, and the bank foreclosed`, 'long'],
  [/^The bank paid a dividend of ([\d.]+)/, m => `The bank paid every villager a dividend of ${m[1]}`],
  [/^(The bank took y|Y)our unfinished house/, () => 'Lost the unfinished house'],
];
const TRADE = /^Market: you (bought|sold) (\d+) (.+) at ([\d.]+)\.$/;

function cameOf(lines) {
  const said = [], trades = [], full = [];
  for (const l of lines) {
    const t = l.match(TRADE);
    if (t) { trades.push(`${cap(t[1])} ${count(t[2], t[3])} at ${t[4]}`); continue; }
    const s = SAID.find(([re]) => re.test(l));
    if (s) said.push(s[1](l.match(s[0])));
    if (!s || s[2]) full.push(cap(l.replace(/^Village news: /, '').replace(/^FORECLOSED: your/, 'Your')));
  }
  return { came: said.length ? `${said.join('. ')}.` : '', trades: trades.sort().reverse(), full };
}

/** /agent's answer as a list of turns, oldest first. */
export function turnsOf(log) {
  // A journal line belongs to the turn it followed: it is what that round did to them. A
  // "Rejected:" line repeats a refusal already shown against the call that caused it.
  const turns = log.decisions.map(d => ({ ...d, told: [] }));
  for (const j of log.journal) {
    if (/^Rejected:/.test(j.line)) continue;
    for (let i = turns.length - 1; i >= 0; i--) if (turns[i].t <= j.t) { turns[i].told.push(j.line); break; }
  }
  return turns.map(d => {
    const shift = d.actions.find(x => isJob(x.tool) && !x.rejected);
    const own = d.actions.filter(x => x.tool === 'place_order' && !x.rejected), left = [...own];
    return { ...d, ...cameOf(d.told),
      // a villager who did not answer in time is logged with what they said the round before
      why: d.outcome === 'ok' ? shift?.input?.reason ?? null : null,
      // a job there was no wood or food for is swapped for the best one there was
      instead: shift && shift.tool !== d.activity ? `Asked for ${jobName(shift.tool).toLowerCase()}${short(shift.result)}` : '',
      jobs: [...(d.jobs ?? [])].sort((x, y) => y.can - x.can || y.sure - x.sure),
      // the stall and the shopping list post orders of their own every round
      standing: (d.orders ?? []).filter(o => { const i = left.findIndex(x => x.input.side === o.side && +x.input.quantity === o.qty && count(1, x.input.good) === count(1, o.good)); return i < 0 || !left.splice(i, 1); }),
      // calls that changed nothing say nothing: a shift chosen twice, a plan already in force
      did: d.actions.filter(x => x !== shift && !(isJob(x.tool) && !x.rejected) && x.tool !== 'check_market' && !/^Already set/.test(x.result ?? '')) };
  });
}
const short = result => { const m = /^You are (.+?) short for that/.exec(result ?? ''); return m ? ` but was ${m[1]} short` : ''; };

/** Turns, newest first, gathered into unbroken runs of the same job. */
export function spellsOf(turns) {
  const spells = [];
  for (const t of turns) { const s = spells.at(-1); if (s?.activity === t.activity) s.turns.push(t); else spells.push({ activity: t.activity, turns: [t] }); }
  return spells;
}

/** Why a turn has no reason of its own. The job is then picked for them: the best paying one they have the materials for. */
export const outcome = t => t.straggler || t.outcome === 'timeout' ? 'Did not answer in time and was given the best paying job open to them'
  : t.outcome !== 'ok' ? 'Gave no answer and was given the best paying job open to them'
    : t.kept ? 'Named no job and was given the best paying one open to them' : 'Gave no reason';

/** One tool call as a sentence. */
export function sayAction(x) {
  const i = x.input ?? {};
  if (isJob(x.tool)) return `Asked for ${jobName(x.tool).toLowerCase()}`;
  switch (x.tool) {
    case 'place_order': return i.side === 'buy' ? `Offered to buy ${count(i.quantity, i.good)} at ${coins(i.price)}` : `Put ${count(i.quantity, i.good)} up for sale at ${coins(i.price)}`;
    case 'set_lifestyle': return `Set meals to ${plural(i.level, 'helping')}`;
    case 'borrow': {
      const pledge = [['wood', i.wood], ['nets', i.nets], ['houses', i.houses]].filter(([, q]) => q > 0).map(([g, q]) => count(q, g));
      return `Asked the bank for ${coins(i.amount)}${pledge.length ? `, pledging ${list(pledge)}` : ''}`;
    }
    case 'repay': return `Repaid the bank ${coins(i.amount)}`;
    default: return cap(x.tool.replace(/_/g, ' '));
  }
}
export const sayOrder = o => o.side === 'buy' ? `Buy ${count(o.qty, o.good)} at ${coins(o.limit / 100)} or less` : `Sell ${count(o.qty, o.good)} at ${coins(o.limit / 100)} or more`;

// ---- money -------------------------------------------------------------------------
// Every line that moves coins says how many, so a purse can be added up from the first round on.
const MOVES = [[TRADE, m => (m[1] === 'sold' ? 1 : -1) * m[2] * m[4]], [/^The bank (?:lent you|added) ([\d.]+)/, m => +m[1]], [/^You repaid ([\d.]+)/, m => -m[1]],
  [/^Your loan came due .*? cash: ([\d.]+)/, m => -m[1]], [/^The bank paid a dividend of ([\d.]+)/, m => +m[1]],
  [/^FORECLOSED: .*? it\. ([\d.]+) of your coins(?:.*refunded you ([\d.]+))?/, m => (+m[2] || 0) - m[1]]];
const KEPT = 3000;                                          // as many lines as the server keeps

/** What a villager had at the end of each round, or null where it cannot be told: `start` is what everyone began with, `now` what they hold. */
export function purse(log, turns, start, now) {
  if (turns.length < 3 || log.journal.length >= KEPT) return null;      // without the first lines there is no sum
  let sum = start;
  const sums = turns.map(t => {
    for (const l of t.told) for (const [re, by] of MOVES) { const m = l.match(re); if (m) { sum += by(m); break; } }
    return sum;
  });
  // The bank does not mention a dividend under half a coin, so the sum runs a little short; the difference
  // is spread over the rounds. Between rounds a loan can be in the purse before the line about it: then
  // the sum stands as it is. A larger gap than either explains means something is missing, and no line.
  const gap = now - sum, bank = turns.at(-1).actions.some(x => (x.tool === 'borrow' || x.tool === 'repay') && !x.rejected);
  if (gap < -0.05 || gap > 1 + turns.length / 10) return bank ? sums : null;
  return sums.map((v, i) => Math.max(0, v + gap * (i + 1) / sums.length));
}
