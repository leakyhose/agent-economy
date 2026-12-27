// What the right-hand column shows: everyone, one villager, one place, or the market.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { JOBS, PLACES, GOODS, jobName, jobOf, placeOf, plural, whereIs } from '../words.js';
import { useAgentLog, useVillage } from './hooks.js';
import { turnsOf, spellsOf, purse, count, sayAction, sayOrder, outcome } from '../turns.js';
import Blob from './Blob.jsx';

const whole = v => Math.round(v).toLocaleString('en').replace('-', '−');
const money = v => Math.abs(v) >= 1e5 ? whole(v) : v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace('-', '−');   // hundredths of a fortune are noise
const nth = n => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
const Bar = ({ of, ink }) => <i className="bar-of" style={{ width: `${Math.min(1, of) * 100}%`, minWidth: of > 0 ? 3 : 0, background: ink }} />;

// A panel takes the place of whatever was pressed to open it, so the keyboard has to follow it in.
function Panel({ label, head, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.focus({ preventScroll: true }); }, []);
  return <section className="panel" ref={ref} tabIndex={-1} aria-label={label}>
    <div className="panel-head">{head}<button className="close" onClick={onClose}>Close</button></div>
    <div className="scroll">{children}</div>
  </section>;
}

// ---- one villager ------------------------------------------------------------------
const SKILLS = [['gather_food', 'Fishing'], ['gather_wood', 'Woodcutting'], ['craft_net', 'Crafting']];

export function AgentPanel({ agent: a, round, onClose }) {
  const s = useVillage(), log = useAgentLog(a.id, round), live = s.running;
  // a village that stops while the next round is being decided never plays it: nothing came of those decisions
  const turns = useMemo(() => log ? turnsOf(log).filter(t => live || t.round <= round) : [], [log, live, round]), spells = useMemo(() => spellsOf([...turns].reverse()), [turns]);
  const [shown, setShown] = useState(20), rows = useRef(null);
  // the last press of "Earlier rounds" takes the button away: go on at the first round it brought
  useEffect(() => { if (shown > 20 && document.activeElement === document.body) rows.current.children[shown - 40]?.querySelector('button').focus({ preventScroll: true }); }, [shown]);
  const rank = by => `${nth(1 + s.agents.filter(x => x[by] > a[by]).length)} of ${s.agents.length}`;
  const last = turns.at(-1), best = Math.max(...s.agents.flatMap(x => SKILLS.map(([k]) => x.skills[k])));
  const quote = !live && last ? last.why : (last?.outcome ?? 'ok') === 'ok' ? a.thought : null;
  const held = [a.food, a.wood, a.nets, a.smoked], pledged = GOODS.map((g, i) => a.locked[i] > 0 && count(a.locked[i], g.key)).filter(Boolean);
  const goods = GOODS.map((g, i) => [g, i < 4 ? held[i] + a.locked[i] : a.houses]).filter(([, n]) => n > 0);
  return <Panel label={a.name} onClose={onClose} head={<>
    <Blob agent={a} size={48} alive />
    <div><h2>{a.name}</h2><p>{jobName(jobOf(a))}</p></div></>}>
    {quote && <blockquote>“{quote}”</blockquote>}
    <table className="data facts"><tbody>
      <tr className="purse"><th scope="row">Money</th><td><Purse a={a} log={log} turns={turns} start={s.bank.startSupply / s.agents.length} /></td><td>{money(a.cash)}</td></tr>
      <tr><th scope="row">Net worth</th><td>{rank('wealth')}</td><td>{money(a.wealth)}</td></tr>
      <tr><th scope="row">Wellbeing so far</th><td>{rank('wellbeing')}</td><td>{a.wellbeing.toLocaleString('en', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).replace('-', '−')}</td></tr>
      <tr><th scope="row">Meals</th><td colSpan="2" className={a.hunger ? 'words bad' : 'words'}>{a.hunger ? `Hungry, missed ${a.hunger}` : 'Fed'}</td></tr>
      <tr><th scope="row">Fire</th><td colSpan="2" className={a.cold >= 2 ? 'words bad' : 'words'}>{a.cold >= 2 ? `Cold, missed ${a.cold}` : a.cold ? 'Missed 1' : 'Warm'}</td></tr>
      {a.debt > 0 && <tr><th scope="row">Owes the bank</th><td>{a.dueIn == null ? '' : a.dueIn > 0 ? `due in ${plural(a.dueIn, 'round')}` : 'due now'}</td><td>{money(a.debt)}</td></tr>}
      {pledged.length > 0 && <tr><th scope="row">Pledged to it</th><td colSpan="2" className="words">{pledged.join(', ')}</td></tr>}
      {a.building != null && <tr><th scope="row">House going up</th><td colSpan="2" className="words">{a.building} of {plural(a.buildShifts, 'shift')} done</td></tr>}
    </tbody></table>
    <h3>Owns</h3>
    {goods.length ? <ul className="goods">{goods.map(([g, n]) => <li key={g.key}><b>{whole(n)}</b> {count(n, g.key).replace(/^\S+ /, '')}</li>)}</ul> : <p className="empty">No goods</p>}
    <h3>Skill</h3>
    <table className="data skill"><tbody>{SKILLS.map(([k, name]) => <tr key={k}><th scope="row">{name}</th><td><Bar of={a.skills[k] / best} ink={PLACES[placeOf(k)].ink} /></td><td>{a.skills[k].toFixed(2)}×</td></tr>)}</tbody></table>
    <h3>Decisions by round</h3>
    <ol className="turns" ref={rows}>{spells.flatMap(sp => sp.turns.map((t, i) => <Turn key={t.round} t={t} spell={i ? null : sp} quoted={t === last && !!quote && t.why === quote} playing={t.round > round} />)).slice(0, shown)}</ol>
    {turns.length > shown && <button className="btn" onClick={() => setShown(n => n + 40)}>Earlier rounds</button>}
  </Panel>;
}

// Their money at the end of every round, added up from what they bought, sold, borrowed and repaid.
function Purse({ a, log, turns, start }) {
  const sums = useMemo(() => log && purse(log, turns, start, a.cash), [log]);
  if (!sums) return null;
  const lo = Math.min(...sums), hi = Math.max(...sums);
  return <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" role="img" aria-label={`Between ${money(lo)} and ${money(hi)} since round 1`}>
    <path d={sums.map((v, i) => `${i ? 'L' : 'M'}${(2 + i / (sums.length - 1) * 96).toFixed(1)} ${(hi > lo ? 21 - (v - lo) / (hi - lo) * 18 : 21).toFixed(1)}`).join('')} vectorEffect="non-scaling-stroke" /></svg>;
}

// `spell`: an unbroken run of one job, which its newest turn is headed by. `quoted`: the reason already
// stands at the head of the panel. `playing`: the round has not settled, so nothing has come of it yet.
function Turn({ t, spell, quoted, playing }) {
  const [open, setOpen] = useState(false), refused = t.did.filter(x => x.rejected).length;
  const came = [t.instead && `${t.instead}.`, t.came, refused > 0 && `${plural(refused, 'request')} refused.`, playing && 'This round is still being played.'].filter(Boolean).join(' ');
  return <li className={spell ? 'new' : ''}>
    <button className="turn" aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <span className="when">{t.round}</span>{' '}
      <span>{spell && <b><span>{jobName(t.activity)}</span>{' '}{spell.turns.length > 1 && <span>{spell.turns.length} rounds</span>}</b>}{' '}{!(quoted && (came || t.trades.length)) && (t.why ? `“${t.why}”` : `${outcome(t)}.`)}{' '}{came && <span className="came">{came}</span>}{t.trades.length > 0 && <span className="came trades">{t.trades.map((x, i) => <span key={i}>{x}</span>)}</span>}</span>
    </button>
    {open && <div className="more">
      {t.full.length > 0 && <><h4>In full</h4><ul>{t.full.map((l, i) => <li key={i}>{l}</li>)}</ul></>}
      {t.jobs.length > 0 && <table className="data"><thead><tr><th scope="col">Choice of work</th><th scope="col">Worth, coins</th></tr></thead>
        <tbody>{t.jobs.map(j => <tr key={j.task} className={j.task === t.activity ? 'took' : ''}><th scope="row">{jobName(j.task)}{j.task === t.activity && <>{' '}<small>chosen</small></>}</th><td>{j.can ? money(j.sure / 100) : 'No materials'}</td></tr>)}</tbody></table>}
      {t.did.length > 0 && <><h4>Also decided</h4>
        <ul>{t.did.map((x, i) => <li key={i}>{sayAction(x)}{x.input?.reason && <small>“{x.input.reason}”</small>}{x.rejected && <small className="refused">Refused: {x.result}</small>}</li>)}</ul></>}
      {t.standing.length > 0 && <><h4>Automatic orders</h4>
        <ul>{t.standing.map((o, i) => <li key={i}>{sayOrder(o)}</li>)}</ul></>}
      {t.reasoning && <><h4>The model’s thinking</h4><p className="thinking">{t.reasoning}</p></>}
    </div>}
  </li>;
}

// ---- lists of villagers ------------------------------------------------------------
// How each list was last sorted. Kept out here so that it outlives the list.
const lists = {};
const order = Object.keys(JOBS);
const NAME = { name: 'Villager', of: a => a.name }, WORTH = { name: 'Worth', unit: ', coins', of: a => -a.wealth, show: a => whole(a.wealth) };
const WORK = { name: 'Work', of: a => order.indexOf(jobOf(a)), show: a => jobName(jobOf(a)) };
const skill = k => ({ name: 'Skill', of: a => -a.skills[k], show: a => `${a.skills[k].toFixed(2)}×`, num: true });
const MIDDLE = { docks: skill('gather_food'), forest: skill('gather_wood'), workshop: WORK, market: WORK,
  site: { name: 'Shifts done', num: true, of: a => -(a.building ?? 0) / a.buildShifts, show: a => `${a.building ?? 0} of ${a.buildShifts}` } };

function Villagers({ id, agents, middle, onPick, picked }) {
  const was = lists[id] ??= { by: 2, down: true }, [, redraw] = useState(0);
  const cols = [NAME, middle, WORTH], by = cols[was.by].of;
  const rows = [...agents].sort((x, y) => { const p = by(x), q = by(y); return (p < q ? -1 : p > q ? 1 : 0) * (was.down ? 1 : -1) || y.wealth - x.wealth; });
  // `down` is each column's natural way round (A to Z, most first); what it means to a reader depends on the column
  const sorted = i => i !== was.by ? 'none' : (i === 0 || cols[i] === WORK) === was.down ? 'ascending' : 'descending';
  return <table className="data people">
    <thead><tr>{cols.map((c, i) => <th key={c.name} scope="col" colSpan={i ? 1 : 2} aria-sort={sorted(i)} className={c.num ? 'n' : ''}>
      <button onClick={() => { was.down = was.by === i ? !was.down : true; was.by = i; redraw(n => n + 1); }}>{c.name}{c.unit && <span className="unit">{c.unit}</span>}</button></th>)}</tr></thead>
    <tbody>{rows.map(a => <tr key={a.id} className={picked === a.id ? 'on' : ''} onClick={() => onPick(a.id)}>
      <td><Blob agent={a} size={24} /></td><th scope="row"><button aria-current={picked === a.id ? 'true' : undefined}>{a.name}</button></th>
      <td className={middle.num ? 'n' : ''}>{middle.show(a)}</td><td>{WORTH.show(a)}</td></tr>)}</tbody>
  </table>;
}

export function VillagerList({ agents, onPick, picked }) {
  return <section className="panel all" aria-label="Villagers"><div className="scroll"><Villagers id="all" agents={agents} middle={WORK} onPick={onPick} picked={picked} /></div></section>;
}

// What each place makes, by the good's place in the ledger, and the word for making it.
const MAKES = { docks: [[0, 'Food caught']], forest: [[1, 'Wood cut']], workshop: [[2, 'Nets made'], [3, 'Smoked fish made']], site: [[4, 'Houses finished']] };

export function PlacePanel({ place, agents, onPick, onClose }) {
  const s = useVillage(), h = s.history?.at(-1), here = agents.filter(a => whereIs(a) === place), P = PLACES[place];
  return <Panel label={P.name} onClose={onClose} head={<div><h2>{P.name}</h2><p>{here.length ? plural(here.length, 'villager') : 'Nobody'} here now</p></div>}>
    {h && MAKES[place] && <table className="data"><thead><tr><th scope="col">Round {h.round}</th><th scope="col">Amount</th><th scope="col">Price</th></tr></thead>
      <tbody>{MAKES[place].map(([g, name]) => <tr key={g}><th scope="row">{name}</th><td>{whole(h.made[g])}</td><td>{money(h.prices[g])}</td></tr>)}</tbody></table>}
    {here.length > 0 && <Villagers id={place} agents={here} middle={MIDDLE[place]} onPick={onPick} />}
  </Panel>;
}

// ---- the market --------------------------------------------------------------------
export function MarketTable({ ladder }) {
  return <table className="ladder"><thead><tr><th scope="col">Good</th><th scope="col">Price</th><th scope="col">Sold</th><th scope="col">For sale</th><th scope="col">Wanted</th></tr></thead>
    <tbody>{ladder.map((l, i) => <tr key={l.good}><th scope="row">{GOODS[i].name}</th><td>{money(l.price)}</td><td>{whole(l.sold)}</td><td>{whole(l.offered)}</td><td>{whole(l.wanted)}</td></tr>)}</tbody></table>;
}

const Side = ({ title, n, of, ink, side, further }) => <div><h4>{title} <span>{whole(n)}</span></h4><Bar of={n / of} ink={ink} />
  <ul>{side.top.map(([at, q]) => <li key={at}><span>{whole(q)}</span> at {money(at / 100)}</li>)}{side.more > 0 && <li className="further">{further(side.more)}</li>}</ul></div>;

// Everyone passes through the market and nobody works there: it shows the trade instead, one good
// at a time, what sellers asked on the left and what buyers offered on the right, best price first.
export function MarketPanel({ s, onClose }) {
  return <Panel label="Market" onClose={onClose} head={<div><h2>Market</h2><p>Round {s.round}</p></div>}>
    {s.market.ladder.map((l, i) => { const both = { of: Math.max(l.offered, l.wanted, 1), ink: GOODS[i].ink }; return <section className="book" key={l.good}>
      <h3><span>{GOODS[i].name}</span><span>{l.sold ? `${whole(l.sold)} sold at ${money(l.price)}` : `None sold, last price ${money(l.price)}`}</span></h3>
      <Side title="For sale" n={l.offered} {...both} side={l.asks} further={n => `and ${n} higher`} />
      <Side title="Wanted" n={l.wanted} {...both} side={l.bids} further={n => `and ${n} lower`} />
      {l.bankSale && <p>The bank asks {money(l.bankSale.price)} {l.bankSale.qty > 1 && 'each '}for {count(l.bankSale.qty, l.good)} it seized</p>}
    </section>; })}
    {!s.market.ladder.length && <p className="empty">No trades yet</p>}
  </Panel>;
}
