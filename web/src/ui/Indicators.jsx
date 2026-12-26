// The left-hand column: how the village is doing, a line for each figure. A row is also the
// way to its chart, and a row that is charted is marked as chosen.
import React, { memo } from 'react';
import { INDICATORS, basis, change, show, workIn } from './measures.js';

/** The colour a figure has in the charts, beside its name. */
export const Mark = ({ ink }) => <i className="mark" style={{ background: ink }} />;

const DOTS = 48;                                             // more points than this in so small a line is only noise
function Spark({ values: all, ink }) {
  if (!all.length) return null;
  const by = Math.ceil(all.length / DOTS), values = by === 1 ? all : Array.from({ length: Math.ceil(all.length / by) }, (_, i) => {
    const part = all.slice(Math.max(0, all.length - (i + 1) * by), all.length - i * by);
    return part.reduce((a, b) => a + b, 0) / part.length;
  }).reverse();
  const lo = Math.min(...values), hi = Math.max(...values), n = Math.max(1, values.length - 1);
  const pts = values.map((v, i) => [2 + i / n * 96, hi > lo ? 21 - (v - lo) / (hi - lo) * 18 : 21]);
  if (pts.length === 1) pts.push([4, pts[0][1]]);           // one round is a dash, not yet a line
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join('');
  return <svg className="spark" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true" style={{ color: ink }}>
    <path className="under" d={`${line}V24H${pts[0][0]}Z`} /><path d={line} vectorEffect="non-scaling-stroke" /></svg>;
}

function Table({ head, rows, since, charted, onChart }) {
  return <table className="ind">
    <thead><tr><th scope="col">{head}</th><td /><th scope="col">Now</th><th scope="col">{since && `Since round ${since}`}</th></tr></thead>
    <tbody>{rows.map(r => { const on = charted.includes(r.m.id); return <tr key={r.m.id} className={on ? 'on' : undefined}>
      <th scope="row"><button aria-pressed={on} aria-label={`${r.m.name}, chart`} onClick={() => onChart(r.m.id)}><Mark ink={r.m.ink} />{r.m.name}</button></th>
      <td><Spark values={r.values} ink={r.m.ink} /></td><td>{r.now}</td><td>{r.change}</td></tr>; })}</tbody>
  </table>;
}

// Before the first round has settled there is no history, but there is a village: what it holds is known.
const opening = s => ({ prices: Object.values(s.prices ?? {}), debt: s.bank?.debt, hungry: s.totals?.hungry, cold: s.totals?.cold, doing: {} });

// All of it, the work too, is the last settled round, as the charts are. The island has the live counts.
export default memo(function Indicators({ s, charted, onChart }) {
  const h = s.history, last = h.at(-1) ?? opening(s), b = basis(h, s.policy);
  const rows = list => list.map(m => ({ m, values: h.map(m.of), now: show(m, m.of(last)), change: b ? change(m, m.of(last), b.of(m)) : '' }));
  return <div className="indicators">{[['Indicator', INDICATORS], ['Work', workIn(h)]].map(([head, list]) =>
    <Table key={head} head={head} rows={rows(list)} since={b?.round} charted={charted} onChart={onChart} />)}</div>;
}, (a, b) => a.s.round === b.s.round && a.s.history.length === b.s.history.length && a.s.policy?.length === b.s.policy?.length && a.charted === b.charted);
