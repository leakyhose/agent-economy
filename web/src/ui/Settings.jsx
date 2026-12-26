// Every number the simulation runs on. The events are the quick way in; this is all of it.
import React, { useEffect, useRef, useState } from 'react';
import { command } from '../store.js';
import { cap } from '../words.js';

// How a value reads while its slider is still moving; the server's own wording replaces it.
function reads(t, v) {
  if (t.bool) return v ? 'On' : 'Off';
  const places = (String(t.step).split('.')[1] ?? '').length;
  return t.shown.includes('%') ? `${+(v * 100).toFixed(2)}%` : t.shown.endsWith('×') ? `${+v.toFixed(2)}×`
    : t.key.endsWith('_MS') ? `${(v / 1000).toFixed(1)}s` : t.key.startsWith('START_') && t.min >= 0 && /\.\d\d$/.test(t.shown) ? (v / 100).toFixed(2) : String(+v.toFixed(places)).replace('-', '−');
}

/** The dials as the server has them: asked for until they come, and `send` moves some (true if they moved). */
export function useDials() {
  const [t, setT] = useState(null), [waiting, setWaiting] = useState(false);
  useEffect(() => {
    let on = true, timer;
    const ask = () => fetch('/tunables').then(r => r.ok ? r.json() : null).catch(() => null).then(next => {
      if (!on) return;
      if (next?.tunables) setT(was => was ?? next); else timer = setTimeout(ask, 2000);
      setWaiting(!next?.tunables);
    });
    ask();
    return () => { on = false; clearTimeout(timer); };
  }, []);
  const send = async body => { const next = await command('/tunables', body).catch(() => null); if (next?.tunables) setT(next); return !!next?.tunables; };
  return { t, send, waiting: waiting && <p className="waiting" role="status">Can’t read the settings. Trying again.</p> };
}

function Dial({ t, send }) {
  const [v, setV] = useState(t.value), timer = useRef(0);
  useEffect(() => setV(t.value), [t.value]);
  const change = x => { setV(x); clearTimeout(timer.current); timer.current = setTimeout(async () => { if (!await send({ changes: { [t.key]: x } })) setV(t.value); }, 150); };
  return <li className="dial">
    <label htmlFor={t.key} title={t.help || undefined}>{cap(t.label).replace("'", '’')}</label>
    {t.bool
      ? <button id={t.key} role="switch" aria-checked={!!v} onClick={() => change(!v)}><i className="toggle" /></button>
      : <input id={t.key} type="range" min={t.min} max={t.max} step={t.step} value={v} aria-valuetext={reads(t, v)} onChange={e => change(t.int ? Math.round(+e.target.value) : +e.target.value)} style={{ '--at': (v - t.min) / (t.max - t.min) }} />}
    <output htmlFor={t.key}>{reads(t, v)}</output>
    {v !== t.dflt && <button className="link" onClick={() => { change(t.dflt); document.getElementById(t.key).focus(); }} aria-label={`Reset ${t.label} to ${reads(t, t.dflt)}`}>Reset to {reads(t, t.dflt)}</button>}
  </li>;
}

export default function Settings({ onClose }) {
  const ref = useRef(null), { t, send, waiting } = useDials(), [group, setGroup] = useState('nature');
  useEffect(() => { ref.current.showModal(); ref.current.querySelector('.settings-head button:last-child').focus(); }, []);
  // what a village is born with cannot change under it: those dials get a page of their own
  const by = live => (t?.groups ?? []).map(g => ({ id: g.id, title: cap(g.title), dials: t.tunables.filter(d => d.live === live && d.group === g.id && d.key !== 'AGENTS') })).filter(g => g.dials.length);
  const pages = [...by(true).map(g => ({ id: g.id, title: g.title, parts: [g] })), { id: 'next', title: 'Next village', parts: by(false) }];
  const page = pages.find(x => x.id === group), moved = t?.tunables.filter(d => d.moved) ?? [];
  return <dialog ref={ref} className="settings" onClose={onClose} onClick={e => { if (e.target === ref.current) ref.current.close(); }} aria-label="Settings">
    <div className="settings-in">
      <div className="settings-head"><h2>Settings</h2>
        <button className="link" aria-disabled={!moved.length} onClick={() => moved.length && send({ changes: Object.fromEntries(moved.map(d => [d.key, d.dflt])) })}>Reset all</button>
        <button className="link" onClick={() => ref.current.close()}>Close</button></div>
      {t && <nav aria-label="Groups">{pages.map(x => <button key={x.id} aria-current={x.id === group ? 'true' : undefined} onClick={() => setGroup(x.id)}>{x.title}</button>)}</nav>}
      <div className="dials" key={group}>{waiting}{t && page?.parts.map(g => <section key={g.id}>{page.parts.length > 1 && <h3>{g.title}</h3>}<ul>{g.dials.map(d => <Dial key={d.key} t={d} send={send} />)}</ul></section>)}</div>
    </div>
  </dialog>;
}
