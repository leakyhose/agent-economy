import React, { useEffect, useRef } from 'react';
import { useDismiss, useVillage } from './hooks.js';
import { useDials } from './Settings.jsx';
import { cap } from '../words.js';

/** The shocks: each one is a few of the simulation's own settings, pulled together. */
export default function Events({ onClose, onSettings }) {
  const { t, send, waiting } = useDials(), ref = useRef(null), policy = useVillage()?.policy ?? [];
  useDismiss(ref, onClose);
  useEffect(() => {
    const from = document.activeElement;
    ref.current.focus();
    // back to the button it was opened with, unless the reader has already gone somewhere else
    return () => { if (document.activeElement === document.body) from?.focus?.(); };
  }, []);
  const moved = !!t?.tunables.some(d => d.live && d.moved);
  const since = id => policy.findLast(p => p.event?.id === id && !p.event.off)?.round;
  return <div className="popover" ref={ref} role="dialog" aria-label="Events" tabIndex={-1}>
    {waiting}
    <ul className="events">
      {t?.presets.filter(p => p.id !== 'baseline').map(p => <li key={p.id}>
        <button role="switch" aria-checked={p.active} onClick={() => send({ preset: p.id, off: p.active })}>
          <span><b>{cap(p.label)}</b>{p.active && since(p.id) && <em>Since round {since(p.id)}</em>}<small>{p.note}</small></span>
          <i className="toggle" aria-hidden="true" />
        </button>
      </li>)}
    </ul>
    <div className="popover-foot">
      <button className="link" aria-disabled={!moved} onClick={() => moved && send({ preset: 'baseline' })}>Back to normal</button>
      <button className="link" onClick={onSettings}>All settings</button>
    </div>
  </div>;
}
