// The names of the places, under the island: what each colour stands for, and how many are at it.
// Pointing at one draws a line round where it is; pressing it opens it.
import React, { useEffect } from 'react';
import { PLACES, plural, whereIs } from '../words.js';
import { Mark } from './Indicators.jsx';

export default function Places({ agents, picked, onPick, onHot }) {
  const off = () => onHot(null);
  useEffect(() => off, []);
  return <nav className="places" aria-label="Places">{Object.entries(PLACES).map(([id, p]) => {
    const n = agents.filter(a => whereIs(a) === id).length, open = id === 'market';      // everyone passes through the market: a number there would say nothing
    return <button key={id} aria-pressed={picked === id} aria-label={open ? p.name : `${p.name}, ${plural(n, 'villager')}`} onClick={() => onPick(id)}
      onPointerEnter={e => e.pointerType === 'mouse' && onHot(id)} onPointerLeave={off} onFocus={e => e.target.matches(':focus-visible') && onHot(id)} onBlur={off}><Mark ink={p.ink} /><i className="name">{p.name}</i>{!open && <span>{n}</span>}</button>;
  })}</nav>;
}
