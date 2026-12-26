// The first thing anyone sees, on a plain sheet beside the live island: what this is, who should
// decide for the villagers, and the village already running, if there is one.
import React, { useEffect, useId, useRef, useState } from 'react';
import { command, warm } from '../store.js';
import { plural } from '../words.js';
import { NETWORK, decidedBy } from './measures.js';

const PROVIDERS = {
  openai: { name: 'OpenAI', keys: 'https://platform.openai.com/api-keys' },
  anthropic: { name: 'Anthropic', keys: 'https://console.anthropic.com/settings/keys' },
  deepinfra: { name: 'DeepInfra', keys: 'https://deepinfra.com/dash/api_keys' },
};

export default function Menu({ s, born, onEnter }) {
  const [page, setPage] = useState(null);                       // null | 'new' | 'how'
  const sheet = useRef(null), was = useRef(null);
  // a new page starts at its top, and a screen reader starts at its heading
  useEffect(() => {
    if (was.current === page) return;
    was.current = page;
    const el = sheet.current;
    el.scrollTop = 0; el.parentElement.scrollTop = 0;
    el.querySelector('[tabindex="-1"]')?.focus({ preventScroll: true });
  }, [page]);

  const live = born && s.running;
  return <main className={`menu ${page === 'how' ? 'reading' : ''}`}>
    <div className="sheet" ref={sheet}>
      {page === 'how' ? <How onBack={() => setPage(null)} /> : <>
        <h1 tabIndex={-1}>Settlers of Solana</h1>
        <p className="lede">The villagers on this island run their own economy. They fish, cut wood and build houses, then trade at the market and borrow from the bank.</p>
        <p className="lede">Open any of them to see what they decided and why. Every trade and loan settles on a private Solana network.</p>
        <button className="link" onClick={() => setPage('how')}>How it works</button>
        {!s ? null : born && page !== 'new'
          ? <Existing s={s} onOpen={onEnter} onNew={() => setPage('new')} />
          : <NewVillage s={s} replacing={live} onStarted={onEnter} onBack={born ? () => setPage(null) : null} />}
      </>}
    </div>
  </main>;
}

function Existing({ s, onOpen, onNew }) {
  useEffect(() => warm(sizeOf(s)), []);                     // a new one may well be next
  const live = s.running, total = s.hosted && s.maxRounds < 10_000 ? ` of ${s.maxRounds}` : '';
  return <section className="block">
    <h2>Your village</h2>
    <dl>
      <div><dt>Progress</dt><dd>{live ? s.paused && s.round ? `Paused after round ${s.round}${total}` : `Round ${Math.min(s.round + 1, s.hosted && s.maxRounds || Infinity)}${total}` : `${s.ended === 'finished' ? 'Finished' : 'Stopped'} after ${plural(s.round, 'round')}`}</dd></div>
      <div><dt>Villagers</dt><dd>{decidedBy(s).replace(' villagers', '')}</dd></div>
    </dl>
    <div className="acts">
      <button className="btn primary" onClick={onOpen}>{live ? 'Continue' : 'See the results'}</button>
      <button className="btn big" onClick={onNew}>New village</button>
    </div>
  </section>;
}

// What went wrong, in words that say what to do about it. A provider's own answer is kept: it is the
// only thing that tells a mistyped key from an account with no credit.
function explain(x, name) {
  if (x instanceof TypeError) return ['The server could not be reached. Check your connection and try again.'];
  const refused = /^The provider refused that key: (.*)/s.exec(x.message)?.[1];
  if (refused) return [`${name} did not accept this key. Check that all of it was copied and that it is still active.`, `${name} answered: ${refused}`];
  if (/does not look like an API key/.test(x.message)) return [`This does not look like a key from ${name}. Copy the whole key and paste it again.`];
  return [/^\/start failed/.test(x.message) ? 'The village could not be started. Try again in a moment.' : x.message];
}

// About a dollar for 30 villagers over 100 rounds, and each villager is one more call a round.
const cost = n => `$${(Math.max(1, Math.round(n / 15)) / 2).toFixed(2).replace('.00', '')}`;

// As many villagers as the last village had: a new one is most often the same again.
const sizeOf = s => Math.max(10, Math.round((s.agents?.length || 30) / 5) * 5);

function NewVillage({ s, replacing, onStarted, onBack }) {
  const models = (s.providers ?? []).filter(p => PROVIDERS[p]);
  const top = Math.min(s.maxAgents ?? 100, 100);
  const [ai, setAi] = useState(false), [provider, setProvider] = useState(models[0]);
  const [key, setKey] = useState(''), [agents, setAgents] = useState(Math.min(sizeOf(s), top));
  const [busy, setBusy] = useState(false), [error, setError] = useState(null), [slow, setSlow] = useState(false);
  const id = useId(), field = useRef(null), submit = useRef(null), alert = useRef(null), first = useRef(true);
  const P = PROVIDERS[provider], own = !!s.keys?.[provider], working = busy || s.starting;

  useEffect(() => {
    if (!working) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(t);
  }, [working]);
  // The server gets the village ready while they are still choosing, and keeps it so for as long as there
  // is somebody here: moving about says so, at most once a minute.
  useEffect(() => {
    if (working) return;
    let last = Date.now();
    const ready = () => { if (document.hidden || Date.now() - last < 60_000) return; last = Date.now(); warm(agents); };
    const soon = setTimeout(() => warm(agents), first.current ? 0 : 300), on = ['pointermove', 'pointerdown', 'keydown'];
    first.current = false;
    for (const e of on) window.addEventListener(e, ready, { passive: true });
    document.addEventListener('visibilitychange', ready);
    return () => { clearTimeout(soon); for (const e of on) window.removeEventListener(e, ready); document.removeEventListener('visibilitychange', ready); };
  }, [agents, working]);
  // whatever had the focus was disabled while the village was starting, and lost it
  useEffect(() => {
    if (!error) return;
    (error.key ? field : submit).current?.focus();
    alert.current.scrollIntoView({ block: 'nearest' });
  }, [error]);

  const start = async e => {
    e.preventDefault();
    if (working) return;
    if (ai && !own && !key.trim()) return setError({ key: true, text: [`Paste a key from ${P.name}, or choose scripted villagers.`] });
    setBusy(true); setError(null);
    try {
      await command('/start', { replace: replacing, provider: ai ? provider : 'stub', agents, ...(ai && key.trim() ? { apiKey: key.trim() } : {}) });
      onStarted();
    } catch (x) { setError({ key: ai && /\bkey\b/.test(x.message), text: explain(x, P?.name) }); setBusy(false); }
  };
  const choose = (set, v) => () => { set(v); setError(null); };

  return <form className="block" onSubmit={start} autoComplete="off" noValidate>
    <h2>New village</h2>
    <fieldset disabled={working}>
      <label className="line count">
        <span>Villagers</span>
        <input type="range" min="10" max={top} step="5" value={agents} onChange={e => setAgents(+e.target.value)} style={{ '--at': (agents - 10) / (top - 10) }} />
        <output>{agents}</output>
      </label>
      {models.length > 0 && <div className="who" role="radiogroup" aria-label="Who decides for the villagers">
        {[[false, 'Scripted villagers'], [true, 'AI villagers']].map(([v, name]) =>
          <label key={name}><input type="radio" name={`${id}who`} checked={ai === v} onChange={choose(setAi, v)} />{name}</label>)}
      </div>}
      {/* both are always laid out, one over the other, so that nothing moves when the choice changes */}
      <div className="ways">
        <p inert={ai ? '' : undefined}>They follow written rules. Free, with no account needed.</p>
        {models.length > 0 && <div inert={ai ? undefined : ''}>
          <div className="line" role="radiogroup" aria-label="AI company">
            <span>Company</span>
            <div>{models.map(p => <label key={p}><input type="radio" name={`${id}co`} checked={p === provider} onChange={() => { setProvider(p); setKey(''); setError(null); }} />{PROVIDERS[p].name}</label>)}</div>
          </div>
          <div className="line">
            <label htmlFor={`${id}key`}>API key</label>
            <input id={`${id}key`} ref={field} type="password" value={key} onChange={e => { setKey(e.target.value); setError(null); }} placeholder={own ? 'Using the key on this machine' : undefined}
              aria-required={!own} aria-invalid={!!error?.key} aria-describedby={`${error?.key ? `${id}err ` : ''}${id}about`} spellCheck="false" autoCapitalize="off" autoCorrect="off" autoComplete="off" />
          </div>
          <p id={`${id}about`}>Each is run by a language model. 100 rounds with {agents} villagers cost about {cost(agents)}. <a className="link" href={P.keys} target="_blank" rel="noreferrer">Create a key at {P.name}</a> and paste it here. It is never saved.</p>
        </div>}
      </div>
    </fieldset>
    {error && <div className="error" ref={alert} role="alert" id={`${id}err`}>{error.text.map(t => <p key={t}>{t}</p>)}</div>}
    <p className="note" role="status">{working && slow ? `Still starting.${s.hosted ? ' When no other village is running, the Solana network has to start first.' : ''}` : ''}</p>
    <div className="acts">
      {replacing && !working && <p className="note">Starting a new village ends the one that is running, now at round {s.round + 1}.</p>}
      <button ref={submit} className="btn primary" type="submit" aria-disabled={working || undefined}>{working ? 'Starting the village…' : 'Start the village'}</button>
      {onBack && !working && <button type="button" className="btn big" onClick={onBack}>Back</button>}
    </div>
  </form>;
}

// Figures are the simulation's own defaults (backend/src/config.mjs), and Settings can move them.
const ROUND = [
  ['Decide', 'All villagers choose at once: a job for the round, what to buy or sell and at what price, and whether to borrow or repay.'],
  ['Work', 'Each works a shift, then eats a meal and burns wood to keep warm. Everyone is born several times better at one trade than at another, and improves with practice.'],
  ['Trade', 'The bank makes and collects loans. Then an auction for each good matches buyers with sellers at a single price.'],
  ['Settle', `A Solana program holds every coin and good and carries out each trade and loan. It runs on ${NETWORK}, so the coins have no value outside the village.`],
];
const GOODS = [
  ['Food', '10, or 20 with a net', '5 to 15 eaten each round. A tenth of what is left spoils.'],
  ['Wood', '12', '3 burned each round for warmth. Also used for nets, smoking and building.'],
  ['Nets', '1, from 10 to 40 wood', 'Doubles a catch. Tears about once in five shifts.'],
  ['Smoked fish', '1 to 5, from 10 food and 5 wood', 'An extra at meals, one piece a round.'],
  ['Houses', 'Part of one: 60 wood, 3 to 24 shifts in all', 'A better life every round. Can be sold.'],
];
function How({ onBack }) {
  return <article className="howto">
    <header><h1 tabIndex={-1}>How it works</h1><button className="link" onClick={onBack}>Back</button></header>
    <section>
      <h2>A round</h2>
      <ol>{ROUND.map(([name, text]) => <li key={name}><b>{name}</b><p>{text}</p></li>)}</ol>
    </section>
    <section>
      <h2>What villagers need</h2>
      <p>Each villager is after the best life they can have, which means eating well, staying warm and owning a house. Coins count only for what they buy.</p>
      <p>Wellbeing is the score of that life. Every round it goes up for eating, keeping warm, having smoked fish and owning houses, and down for going hungry or cold.</p>
      <p>The bank lends new coins against wood, nets and houses. If a loan falls due and the villager cannot pay, the bank takes what was pledged.</p>
    </section>
    <section>
      <table>
        <thead><tr><th scope="col">Good</th><th scope="col">Made in a shift</th><th scope="col">Use</th></tr></thead>
        <tbody>{GOODS.map(([name, made, use]) => <tr key={name}><th scope="row">{name}</th><td>{made}</td><td>{use}</td></tr>)}</tbody>
      </table>
      <p className="note">Output varies with skill. The figures for food and wood are for average skill.</p>
    </section>
    <section>
      <h2>What you can do</h2>
      <p>Open a villager to see their money, their goods and every decision they have made, with the reason they gave for it.</p>
      <p>Bring on a bad fishing season, a cold snap or a credit crunch, and follow what it does to prices, jobs and wealth. You can also pause the village and change its settings.</p>
    </section>
    <button className="btn big" onClick={onBack}>Back</button>
  </article>;
}
