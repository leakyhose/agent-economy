import React, { useState, useCallback, useRef } from 'react';
import { command } from '../store.js';
import { plural } from '../words.js';
import Events from './Events.jsx';
import { decidedBy } from './measures.js';

export const VIEWS = { island: { name: 'Island', path: '/', key: 'i' }, economy: { name: 'Economy', path: '/economy', key: 'e' } };

// How fast a scripted village goes. The slider is what was asked for; the figure is what the village
// really does, counted by the server (game.mjs setSpeed). One request at a time, always the latest.
function Speed({ speed, offline }) {
  const [own, setOwn] = useState(null), want = useRef(null), busy = useRef(false);
  const now = own ?? speed;
  const send = async at => {
    want.current = at;
    setOwn(was => ({ perMinute: (was ?? speed).perMinute, at }));
    if (busy.current) return;
    busy.current = true;
    while (want.current != null) {
      const next = want.current; want.current = null;
      const got = await command('/speed', { at: next }).catch(() => null);
      if (want.current == null) setOwn(null); else if (got) setOwn(was => ({ ...was, perMinute: got.perMinute }));
    }
    busy.current = false;
  };
  return <label className="speed"><span>Speed</span>
    <input type="range" aria-label="Speed" min="0" max="1" step="0.05" value={now.at} disabled={offline} onChange={e => send(+e.target.value)}
      aria-valuetext={`${now.perMinute} rounds a minute`} style={{ '--at': now.at }} />
    <output><b>{now.perMinute}</b> <span>rounds </span>a minute</output></label>;
}

export default function Header({ s, view, onView, offline, onMenu, onSettings }) {
  const [events, setEvents] = useState(false);
  const live = s.running, held = s.paused || s.pausing;
  const total = s.hosted && s.maxRounds < 10_000 ? ` of ${s.maxRounds}` : '';        // a cap nobody will reach is not worth a mention
  // While it runs, the round being played: the last to settle is the one before it.
  const last = s.hosted && s.maxRounds || Infinity, at = Math.min(s.round + 1, last);
  const close = useCallback(() => setEvents(false), []);
  // real links, so either view can be opened in a tab of its own
  const go = id => e => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onView(id); };
  return <header className="top">
    <div className="what">
      <h1 tabIndex={-1}>Settlers of Solana</h1>
      <div className="now"><span className="round">{!live ? `Finished after ${plural(s.round, 'round')}` : s.paused && s.round ? `Paused after round ${s.round}${total}` : `Round ${at}${total}`}</span>
        <span className="by">{decidedBy(s)}</span></div>
    </div>
    <nav className="switch" aria-label="View">{Object.entries(VIEWS).map(([id, v]) =>
      <a key={id} href={v.path} aria-current={view === id ? 'page' : undefined} aria-keyshortcuts={v.key} onClick={go(id)}>{v.name}</a>)}</nav>
    <div className="tools">
    {live && s.speed && <Speed speed={s.speed} offline={offline} />}
    <nav className="acting" aria-label="Village">
      {live && <>
        <button aria-disabled={offline || undefined} onClick={() => !offline && command(held ? '/resume' : '/pause').catch(() => {})}>{held ? 'Resume' : 'Pause'}</button>
        <div className="anchor">
          <button aria-expanded={events} onPointerDown={e => events && e.stopPropagation()} onClick={() => setEvents(o => !o)}>Events</button>
          {events && <Events onClose={close} onSettings={() => { close(); onSettings(); }} />}
        </div>
        <button onClick={onSettings}>Settings</button>
      </>}
      <button onClick={onMenu}>{live ? 'Menu' : 'New village'}</button>
    </nav>
    </div>
  </header>;
}
