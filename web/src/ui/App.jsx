// One page, two views of one village. The island (`/`) is who is doing what; the economy (`/economy`)
// is what it adds up to. The 3D scene is mounted once and never unmounted: it fills the island view,
// stands behind the menu, and is the small picture beside the numbers. Whoever is picked stays picked.
import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useVillage, useOffline, useMedia } from './hooks.js';
import Menu from './Menu.jsx';
import Header, { VIEWS } from './Header.jsx';
import Indicators from './Indicators.jsx';
import Band from './Band.jsx';
import Settings from './Settings.jsx';
import Places from './Places.jsx';
import { AgentPanel, MarketPanel, PlacePanel, VillagerList } from './Panels.jsx';

const NONE = [];
// /state is asked for every second. What only a settled round can change waits for one.
const looks = agents => agents.map(a => `${a.job} ${a.wealth} ${a.hunger} ${a.cold}`).join();
const List = memo(VillagerList, (a, b) => a.picked === b.picked && looks(a.agents) === looks(b.agents));
const viewOf = path => /^\/economy\/?$/.test(path) ? 'economy' : 'island';
const PANEL = 400;                                          // the width of a panel over the island, as in page.css

export default function App() {
  const s = useVillage(), offline = useOffline(), narrow = useMedia('(max-width: 900px)'), wide = useMedia('(min-width: 1700px)');
  const [view, setView] = useState(() => viewOf(location.pathname));
  const [picked, pick] = useState(null);                    // { agent } | { place } | null
  const [menu, setMenu] = useState(() => !sessionStorage.getItem('playing'));
  const [settings, setSettings] = useState(false), [tab, setTab] = useState('Charts');
  const room = wide ? 6 : 4, [charts, setCharts] = useState(() => ['output', 'prices', 'jobs', 'needs', 'wealth', 'debt'].slice(0, room));
  const scene = useRef(null), app = useRef(null), side = useRef(null), order = useRef([]), from = useRef(null), tabNow = useRef(tab);
  tabNow.current = tab;

  const born = !!s?.agents?.length;                         // a village to look at, running or finished
  const open = menu || !born, economy = view === 'economy' && !open;
  const agent = born && picked?.agent != null ? s.agents.find(a => a.id === picked.agent) : null;
  const place = born ? picked?.place : null, detail = !open && !!(agent || place);

  const enter = useCallback(() => { sessionStorage.setItem('playing', '1'); setMenu(false); }, []);
  const choose = useCallback(next => { from.current ??= document.activeElement; pick(next); }, []);      // where somebody was when they opened a panel
  const close = useCallback(() => pick(null), []), settle = useCallback(() => setSettings(false), []);
  const onPick = useCallback(id => choose({ agent: id }), []), onPlace = useCallback(id => choose(p => p?.place === id ? null : { place: id }), []);
  const [hot, onHot] = useState(null);                      // the place whose name is pointed at

  // Going from one view to the other takes away most of the page. If the focus was in that part, it goes to the switch.
  const held = useRef(false);
  const go = useCallback(next => {
    held.current = document.activeElement !== document.body;
    if (viewOf(location.pathname) !== next) history.pushState(null, '', VIEWS[next].path);
    setView(next);
  }, []);
  const land = () => { if (document.activeElement === document.body) app.current.querySelector('.switch [aria-current]')?.focus({ preventScroll: true }); };
  useLayoutEffect(() => { if (held.current) land(); held.current = false; }, [view]);
  useEffect(() => { document.title = economy ? 'Economy, Settlers of Solana' : 'Settlers of Solana'; }, [economy]);

  // Another village has villagers of its own under the same numbers: nothing open carries over.
  const village = s?.chain?.ledger;
  useLayoutEffect(() => { from.current = null; pick(null); setSettings(false); }, [village]);
  // Between the title page and the village, what had the focus is gone: it goes to the heading.
  const was = useRef(null);
  useEffect(() => {
    if (!s) return;
    if (was.current != null && was.current !== open) app.current.querySelector(open ? '.menu h1' : '.top h1')?.focus({ preventScroll: true });
    was.current = open;
  }, [open, !s]);

  // A row puts its chart up and takes it down again. With no room left, the chart that has been up
  // longest makes way, in its place, so the others do not move. On a phone the newest is on top.
  const charted = charts.length > room ? charts.slice(0, room) : charts;
  const onChart = useCallback(id => {
    const seen = tabNow.current === 'Charts';               // from another tab, a chart already up only needs showing
    setTab('Charts');
    setCharts(all => {
      const now = all.slice(0, room), age = x => order.current.indexOf(x);
      if (now.includes(id) && !seen && !narrow) return now;
      if (now.includes(id)) return narrow ? [id, ...now.filter(x => x !== id)] : now.length > 1 ? now.filter(x => x !== id) : now;
      order.current = [...order.current.filter(x => x !== id), id];
      if (narrow) return [id, ...now].slice(0, room);
      if (now.length < room) return [...now, id];
      const oldest = now.reduce((m, x) => age(x) < age(m) ? x : m);
      return now.map(x => x === oldest ? id : x);
    });
    if (narrow) app.current?.scrollTo({ top: Math.min(app.current.scrollTop, tabsAt()) });
  }, [room, narrow]);
  const tabsAt = () => (app.current?.querySelector('.band')?.offsetTop ?? 0) - (app.current?.querySelector('.top')?.offsetHeight ?? 0);

  useEffect(() => {
    const pop = () => setView(viewOf(location.pathname));
    const onAgent = e => choose(p => p?.agent === e.detail ? null : { agent: e.detail });
    const key = e => {
      if (e.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (e.key === 'Escape') return pick(null);
      if (e.ctrlKey || e.metaKey || e.altKey || !document.querySelector('.switch') || e.target.closest?.('input, textarea, select')) return;
      const to = Object.keys(VIEWS).find(id => VIEWS[id].key === e.key.toLowerCase());
      if (to) go(to);
    };
    const all = { popstate: pop, 'village:agent': onAgent, 'village:place': e => onPlace(e.detail), keydown: key };
    for (const [type, fn] of Object.entries(all)) window.addEventListener(type, fn);
    return () => { for (const [type, fn] of Object.entries(all)) window.removeEventListener(type, fn); };
  }, []);

  // Whoever opened a panel from the keyboard is taken into it, and back to where they were when it closes.
  const shown = agent?.id ?? place;
  useLayoutEffect(() => {
    if (detail) { if (document.activeElement !== document.body) side.current?.focus({ preventScroll: true }); }
    else if (from.current && !open) {
      const was = from.current; from.current = null;
      if (was === document.body) return;
      if (was.isConnected) was.focus({ preventScroll: true });
      land();
    }
  }, [detail, shown]);

  // what the scene needs to know
  useEffect(() => {
    const el = scene.current;
    el.calm = open;
    el.inset = economy;
    el.toggleAttribute('hide-labels', open || economy);
    el.follow(open ? null : agent?.id ?? null);
    el.pad = open ? [narrow ? 0 : -Math.min(560, innerWidth * 0.42), 0] : [detail && !economy && !narrow ? PANEL : 0, 0];      // on a phone the island is given the room above the panel instead
  }, [open, economy, detail, agent?.id, narrow]);

  useEffect(() => { scene.current.hot = open || economy ? null : hot ?? place; }, [hot, place, open, economy]);

  const list = born && <List agents={s.agents} onPick={onPick} picked={agent?.id} />;
  const indicators = born && <Indicators s={s} charted={s.history.length && (tab === 'Charts' || narrow) ? charted : NONE} onChart={onChart} />;

  return <div className={`app ${open ? 'at-menu' : `at-${view}`} ${detail ? 'with-panel' : ''} ${s?.running && s.speed ? 'can-hurry' : ''}`} ref={app}>
    {!open && <Header s={s} view={view} onView={go} offline={offline} onMenu={() => setMenu(true)} onSettings={() => setSettings(true)} />}
    {economy && !narrow && indicators}
    <div className="scene"><island-3d ref={scene} />{economy && <button className="see-island" onClick={() => go('island')} aria-label="Go to the island" />}</div>
    {!open && !economy && <Places agents={s.agents} picked={place} onPick={onPlace} onHot={onHot} />}
    {economy && <Band s={s} tab={tab} onTab={setTab} charted={charted} onChart={onChart} picked={agent?.id} onPick={onPick} more={narrow ? { Indicators: indicators, Villagers: list } : null} />}
    {(detail || economy && !narrow) && <aside className="side">
      {/* the list stays where it was behind whatever is opened over it, scroll position and all */}
      {economy && !narrow && <div className="stay" inert={detail ? '' : undefined}>{list}</div>}
      {detail && <div className="detail" key="detail" ref={side} tabIndex="-1">
        {agent ? <AgentPanel key={agent.id} agent={agent} round={s.round} onClose={close} />
          : place === 'market' ? <MarketPanel s={s} onClose={close} />
          : <PlacePanel key={place} place={place} agents={s.agents} onPick={onPick} onClose={close} />}
      </div>}
    </aside>}
    {!open && settings && <Settings onClose={settle} />}
    {open && <Menu s={s} born={born} onEnter={enter} />}
    {offline && <div className="offline" role="status">Can’t reach the server. Trying again.</div>}
  </div>;
}
