// The middle of the economy view: charts, and the records behind them. On a phone there is no room
// for columns, so the indicators and the villagers are tabs here as well (`more`).
import React, { memo } from 'react';
import { GOODS, JOBS, PLACES, jobName, jobOf, whereIs } from '../words.js';
import { measure, show, workIn } from './measures.js';
import { Bars, Lines, Stack, marksOf } from './charts.jsx';
import { Mark } from './Indicators.jsx';
import { Loans, Market, Solana } from './Records.jsx';

const MORE = [['prices', 'All prices'], ['jobs', 'Work'], ['needs', 'Hungry and cold'], ['wealth', 'Wealth']];
const count = v => Math.round(v).toLocaleString('en'), small = v => String(+v.toFixed(2));

/** Names for the colours in a chart. Written out beside the lines they would take a third of its width. */
const Legend = ({ of }) => <p className="legend">{of.map(([ink, name]) => <span key={name}><Mark ink={ink} />{name}</span>)}</p>;

function Chart({ id, s, picked, onPick }) {
  const h = s.life ?? s.history, rounds = h.map(r => r.round), marks = marksOf(s.policy, s.round), k = h.length - 1;
  const over = (title, chart, legend) => <figure><figcaption>{title}</figcaption>{legend}{chart}</figure>;
  if (id === 'prices') return over(`Prices, as a multiple of round ${rounds[0]}`,
    <Lines rounds={rounds} marks={marks} label="Price of each good as a multiple of its first price" tick={v => `${small(v)}×`}
      series={GOODS.map((g, i) => ({ key: g.key, color: g.ink, values: h.map(r => r.prices[i] / h[0].prices[i]), end: at => `${(h[at].prices[i] / h[0].prices[i]).toFixed(1)}×` }))} />,
    <Legend of={GOODS.map(g => [g.ink, g.name])} />);
  if (id === 'jobs') {
    const jobs = workIn(h).map(w => ({ key: w.id, name: w.name, color: w.ink, values: h.map(w.of) }));
    return over('Villagers by work', <Stack rounds={rounds} marks={marks} total={s.agents.length} whole label="Villagers at each kind of work, round by round" series={jobs} />, <Legend of={jobs.map(j => [j.color, j.name])} />);
  }
  if (id === 'needs') return over('Villagers hungry and cold',
    <Lines rounds={rounds} marks={marks} whole label="Villagers hungry and villagers cold, round by round" tick={count}
      series={['hungry', 'cold'].map(measure).map(m => ({ key: m.id, color: m.ink, values: h.map(m.of), end: at => `${m.name} ${Math.round(m.of(h[at]))}` }))} />);
  if (id === 'wealth') {                                     // in the colour of what each of them is doing now, as in the list
    const rows = [...s.agents].sort((a, b) => b.wealth - a.wealth), at = new Set(rows.map(whereIs));
    return over('Net worth by villager, coins',
      <Bars items={rows.map(a => ({ id: a.id, name: a.name, value: Math.max(0, a.wealth), color: PLACES[whereIs(a)].ink, note: jobName(jobOf(a)) }))} tick={count} picked={picked} onPick={onPick} label="Net worth of each villager, richest first" />,
      <Legend of={Object.keys(PLACES).filter(p => at.has(p)).map(p => [PLACES[p].ink, p === 'market' ? JOBS.idle.name : PLACES[p].name])} />);
  }
  const m = measure(id);
  return over(<><Mark ink={m.ink} />{m.title}<b>{show(m, m.of(h[k]))}</b></>, <Lines rounds={rounds} marks={marks} whole={m.kind === 'people'} label={`${m.title}, round by round. Now ${show(m, m.of(h[k]))}`} tick={m.kind === 'price' ? small : count}
    series={[{ key: id, color: m.ink, values: h.map(m.of) }]} tip={i => [[m.name, show(m, m.of(h[i])), m.ink]]} />);
}

const working = s => s.agents.map(jobOf).join();
const Charts = memo(function Charts({ s, charted, picked, onPick }) {
  if (!s.history.length) return <p className="empty">The first round is being played</p>;
  return <div className="charts">{charted.map((id, i) => <Chart key={i} id={id} s={s} picked={picked} onPick={onPick} />)}</div>;
}, (a, b) => a.s.round === b.s.round && a.s.policy?.length === b.s.policy?.length && a.charted === b.charted && a.picked === b.picked
  && !(b.charted.includes('wealth') && working(a.s) !== working(b.s)));

const RECORDS = { Market, Loans, Solana };

export default function Band({ s, tab, onTab, charted, onChart, picked, onPick, more }) {
  const tabs = more ? ['Charts', 'Indicators', 'Villagers', 'Market', 'Loans', 'Solana'] : ['Charts', 'Market', 'Loans', 'Solana'];
  const at = tabs.includes(tab) ? tab : 'Charts', Record = RECORDS[at];
  const key = e => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    const next = tabs[(tabs.indexOf(at) + by + tabs.length) % tabs.length];
    onTab(next); e.currentTarget.children[tabs.indexOf(next)].focus();
  };
  return <section className="band">
    <div className="band-head">
      <div className="tabs" role="tablist" aria-label="Records" onKeyDown={key}>{tabs.map(t => <button key={t} id={`tab-${t}`} role="tab" aria-selected={t === at} aria-controls="band-body" tabIndex={t === at ? 0 : -1} onClick={() => onTab(t)}>
        {t}{t === 'Solana' && !more && <span>{s.chain.transactions.toLocaleString('en')} transactions</span>}</button>)}</div>
      {at === 'Charts' && s.history.length > 0 && <div className="compare" role="group" aria-label="More charts">
        {MORE.map(([id, name]) => <button key={id} aria-pressed={charted.includes(id)} onClick={() => onChart(id)}><i className="box" />{name}</button>)}</div>}
    </div>
    <div className="band-body" id="band-body" role="tabpanel" aria-labelledby={`tab-${at}`}>
      {more?.[at] ?? (Record ? <Record s={s} onPick={onPick} /> : <Charts s={s} charted={charted} picked={picked} onPick={onPick} />)}
    </div>
  </section>;
}
