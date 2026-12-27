// The charts. One frame (axes, event markers, crosshair, read-out) that every chart over time
// draws inside, so they all read alike. A chart fills whatever box it is put in.
import React, { useState } from 'react';
import { useSize } from './hooks.js';
import { cap } from '../words.js';

// Everything around the plot is measured in the size of its text, so it holds when the text is enlarged:
// the foot of a chart, and how wide a digit is.
const BOTTOM = 1.85, CHAR = 0.57;
const niceStep = (max, n) => { const raw = max / n, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };

function scaleY(max, whole) {
  let step = niceStep(Math.max(max, whole ? 2 : 1e-6), 3);
  if (whole) step = Math.max(1, Math.round(step));
  const top = Math.ceil(max / step - 1e-9) * step || step;
  return { top, ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, i) => +(i * step).toFixed(6)) };
}
/** Round numbers of rounds, and the first round too where there is room to name it. */
function ticksX(first, last, room, text) {
  const px = room / (last - first), xs = [];
  let step = niceStep(4.3 * text / px, 1);
  if (step < 5 && last - first < 12) step = 5;              // a village's first rounds: 1, 5, 10
  for (let r = Math.ceil(first / step) * step; r <= last; r += step) xs.push(r);
  if (xs[0] !== first && (xs[0] - first) * px > 2.3 * text) xs.unshift(first);
  return xs;
}

/** `ends` are the labels at the right-hand end of the lines: pushed apart until none overlap. */
function spread(ends, lo, hi, line) {
  const gap = Math.min(line, (hi - lo) / Math.max(1, ends.length - 1)), xs = ends.map(e => ({ ...e, ly: Math.max(lo, e.y) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < xs.length; i++) xs[i].ly = Math.max(xs[i].ly, xs[i - 1].ly + gap);
  if (xs.length && xs.at(-1).ly > hi) { xs.at(-1).ly = hi; for (let i = xs.length - 2; i >= 0; i--) xs[i].ly = Math.min(xs[i].ly, xs[i + 1].ly - gap); }
  return xs;
}

/** The width of the longest of these labels, in ems: the room to keep for them beside a plot. */
const ruler = document.createElement('canvas').getContext('2d');
function widest(texts) {
  ruler.font = `100px ${getComputedStyle(document.body).fontFamily}`;
  return Math.max(...[...new Set(texts)].map(t => ruler.measureText(t).width)) / 100;
}
/** Which round a place on the chart is nearest to. In an old village a point stands for several rounds. */
function nearest(rounds, r) {
  let a = 0, b = rounds.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (rounds[m] <= r) a = m; else b = m; }
  return r - rounds[a] <= rounds[b] - r ? a : b;
}
const LEAD = 18;                                            // from the end of a line to its label, in pixels

export function Plot({ rounds, max, whole, columns, tick = String, gutter, marks = [], tip, ends, children, label }) {
  const [ref, w, h, text] = useSize(), [at, setAt] = useState(null), k = gutter ? LEAD + (gutter + 0.2) * text : text;
  const n = rounds.length, first = rounds[0], last = Math.max(rounds[n - 1], first + 9);
  const { top, ticks } = scaleY(max, whole), LEFT = Math.max(...ticks.map(t => tick(t).length)) * CHAR * text + 12;
  const TOP = marks.length ? 2 * text : 8;                  // events are named in a band of their own
  const lo = columns ? first - 0.5 : first, hi = columns ? last + 0.5 : last;             // a column needs its own width at either end
  const wide = Math.max(1, w - LEFT - k), x = r => LEFT + (r - lo) / (hi - lo) * wide, base = h - BOTTOM * text;
  const y = v => base - v / top * (base - TOP);
  const move = e => {
    const px = e.clientX - ref.current.getBoundingClientRect().left;
    setAt(nearest(rounds, (px - LEFT) / wide * (hi - lo) + lo));
  };
  const key = e => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) { e.preventDefault(); setAt(i => Math.min(n - 1, Math.max(0, (i ?? n - 1 - by) + by))); }
  };
  const i = at != null && at < n ? at : null, tx = i != null ? x(rounds[i]) : 0;
  // names over the event lines, the latest first, each starting at its own line. One without the
  // room for that goes unnamed up here (the read-out for its round names it); the last may turn back.
  // A named line reaches up beside its name, so that no name is read as another line's
  let edge = w;
  const named = [...marks].reverse().map((m, k) => {
    const mx = x(m.round), wide = m.text.length * 0.52 * text + 6, fits = mx + wide <= edge, back = !fits && !k;
    if (fits || back) edge = (back ? mx - wide : mx) - text;
    return { ...m, mx, at: fits ? mx + 6 : back ? mx - 6 : null, back };
  });
  const here = i != null ? marks.filter(m => m.round <= rounds[i] && (!i || m.round > rounds[i - 1])) : [];
  return <div className="plot" ref={ref} tabIndex="0" role="img" aria-label={label} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)} onKeyDown={key} onBlur={() => setAt(null)}>
    {w > 0 && h > 0 && <svg width={w} height={h}>
      {ticks.map(t => <g key={t}><line className={t ? 'grid' : 'axis'} x1={LEFT} x2={w - k} y1={y(t)} y2={y(t)} /><text x={LEFT - 10} y={y(t) + 0.35 * text} textAnchor="end">{tick(t)}</text></g>)}
      {ticksX(first, last, wide, text).map(r => <text key={r} x={x(r)} y={h - 5} textAnchor="middle">{r}</text>)}
      {children({ x, y, base })}
      {named.map((m, k) => <g key={k} className="mark"><line x1={m.mx} x2={m.mx} y1={m.at != null ? 2 : TOP - 8} y2={base} />{m.at != null && <text x={m.at} y={0.95 * text} textAnchor={m.back ? 'end' : 'start'}>{m.text}</text>}</g>)}
      {i != null && <line className="cross" x1={tx} x2={tx} y1={TOP} y2={base} />}
      {ends && spread(ends({ y, i: i ?? n - 1 }), TOP + 4, base - 2, 1.45 * text).map(e => { const ex = x(rounds[n - 1]); return <g key={e.key} className="end">
        <path d={`M${ex + 5} ${e.y}L${ex + LEAD - 4} ${e.ly}`} stroke={e.color} />
        <text x={ex + LEAD} y={e.ly + 0.35 * text}>{e.text}</text></g>; })}
      {i != null && ends && <text className="at" x={tx} y={h - 5} textAnchor={tx < w * 0.2 ? 'start' : tx > w * 0.8 ? 'end' : 'middle'}>{[`Round ${rounds[i]}`, ...here.map(m => m.text)].join(', ')}</text>}
    </svg>}
    {i != null && tip && <div className="tip" style={tx > w / 2 ? { right: w - tx + 12 } : { left: tx + 12 }}>
      <b>Round {rounds[i]}</b>{here.map(m => <div key={m.text}>{m.text}</div>)}
      <table><tbody>{tip(i).map(([name, value, color]) => <tr key={name}><td>{color && <i style={{ background: color }} />}{name}</td><td>{value}</td></tr>)}</tbody></table>
    </div>}
  </div>;
}

const path = pts => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');

/** One line, with its colour laid thinly under it, or several. `series`: { key, color, values, end? }. With `end`, each line is named at
    its end, and the names carry the values for the round under the pointer: nothing covers the lines. */
export function Lines({ rounds, series, ...rest }) {
  const max = Math.max(...series.flatMap(s => s.values), 0), k = rounds.length - 1;
  const gutter = series[0].end && widest(rounds.flatMap((_, i) => series.map(s => s.end(i))));       // for every round, so that nothing shifts under the pointer
  return <Plot rounds={rounds} max={max} gutter={gutter} {...rest}
    ends={series[0].end ? ({ y, i }) => series.map(s => ({ key: s.key, color: s.color, text: s.end(i), y: y(s.values[k]) })) : null}>
    {({ x, y, base }) => series.map(s => {
      const pts = s.values.map((v, i) => [x(rounds[i]), y(v)]);
      return <g key={s.key}>
        {series.length === 1 && <path d={`${path(pts)}V${base}H${pts[0][0]}Z`} fill={s.color} fillOpacity=".16" />}
        <path d={path(pts)} fill="none" stroke={s.color} strokeWidth={x(2) - x(1) > 2 ? 2 : 1.25} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={pts[k][0]} cy={pts[k][1]} r="4" fill={s.color} className="ring" />
      </g>;
    })}
  </Plot>;
}

/** Shares of a whole, a step for each round: one shape a series, however many rounds there are. */
export function Stack({ rounds, series, total, ...rest }) {
  const sums = rounds.map((_, i) => { let at = 0; return series.map(s => [at, at += s.values[i]]); }), k = rounds.length - 1;
  return <Plot rounds={rounds} max={total} columns gutter={widest(series.flatMap(s => s.values.map(v => String(Math.round(v)))))} {...rest}
    ends={({ y, i }) => series.map((s, j) => ({ key: s.key, color: s.color, text: Math.round(s.values[i]), y: y((sums[k][j][0] + sums[k][j][1]) / 2) }))}>
    {({ x, y }) => series.map((s, j) => {
      const line = x(2) - x(1) > 3 ? 1 : 0;                  // a rule between the shapes, until the steps are as fine as it is
      const edge = side => rounds.flatMap((r, i) => [[x(i ? (rounds[i - 1] + r) / 2 : r - 0.5), y(sums[i][j][side])], [x(i < k ? (r + rounds[i + 1]) / 2 : r + 0.5), y(sums[i][j][side])]]);
      return <path key={s.key} stroke="var(--bg)" strokeWidth={line} d={`${path(edge(1))}${path(edge(0).reverse()).replace('M', 'L')}Z`} fill={s.color} fillOpacity=".66" />;
    })}
  </Plot>;
}

/** One bar for each villager, richest first; a bar is also a way in to who it is. */
export function Bars({ items, tick, picked, onPick, label }) {
  const TOP = 8;
  const [ref, w, h, text] = useSize(), [over, setOver] = useState(null);
  const { top, ticks } = scaleY(Math.max(...items.map(d => d.value), 0)), LEFT = Math.max(...ticks.map(t => tick(t).length)) * CHAR * text + 12;
  const base = h - BOTTOM * text, y = v => base - v / top * (base - TOP), slot = Math.max(1, w - LEFT) / items.length, bar = Math.max(2, Math.min(24, slot - 2));
  const o = over != null ? items[over] : null, ox = LEFT + (over + 0.5) * slot;
  const key = e => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (by) { e.preventDefault(); setOver(i => Math.min(items.length - 1, Math.max(0, (i ?? -1) + by))); }
    if (e.key === 'Enter' && o) onPick(o.id);
  };
  return <div className="plot" ref={ref} tabIndex="0" role="listbox" aria-label={label} aria-activedescendant={o ? `bar-${o.id}` : undefined}
    onKeyDown={key} onFocus={e => e.target.matches(':focus-visible') && setOver(i => i ?? 0)} onBlur={() => setOver(null)} onPointerLeave={() => setOver(null)}>
    {w > 0 && h > 0 && <svg width={w} height={h}>
      {ticks.map(t => <g key={t}><line className={t ? 'grid' : 'axis'} x1={LEFT} x2={w} y1={y(t)} y2={y(t)} /><text x={LEFT - 10} y={y(t) + 0.35 * text} textAnchor="end">{tick(t)}</text></g>)}
      {items.map((d, i) => { const tall = Math.max(1, base - y(d.value)); return <g key={d.id} id={`bar-${d.id}`} role="option" aria-selected={picked === d.id} aria-label={`${d.name}, ${tick(d.value)}`}
        className={`bar ${picked != null && picked !== d.id ? 'dim' : ''} ${over === i ? 'over' : ''}`} onClick={() => onPick(d.id)} onPointerEnter={() => setOver(i)}>
        <rect x={LEFT + i * slot} width={slot} y={TOP} height={base - TOP} fill="transparent" />
        <rect className="fill" fill={d.color} x={LEFT + (i + 0.5) * slot - bar / 2} width={bar} y={base - tall} height={tall} />
      </g>; })}
      <text x={LEFT} y={h - 5}>Richest</text><text x={w} y={h - 5} textAnchor="end">Poorest</text>
    </svg>}
    {o && <div className="tip" style={ox > w / 2 ? { right: w - ox + 14 } : { left: ox + 14 }}><b>{o.name}</b><table><tbody><tr><td>{o.color && <i style={{ background: o.color }} />}{o.note}</td><td>{o.value.toFixed(2)} coins</td></tr></tbody></table></div>}
  </div>;
}

const markLabel = p => p.event ? (p.event.id === 'baseline' ? 'Back to normal' : `${cap(p.event.label)}${p.event.off ? ' ends' : ''}`) : 'Settings changed';
/** The rounds something was changed, as the charts mark them: moving five dials at once is one mark. */
export function marksOf(policy = [], round) {
  const by = new Map();
  for (const p of policy) if (p.round <= round) by.set(`${p.round} ${markLabel(p)}`, { round: p.round, text: markLabel(p) });
  return [...by.values()];
}
