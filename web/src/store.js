// One /state poll and one /events stream for the whole app.
//
// There is one of each, shared by everything on the page, so the scene and the feed never restart.

const POLL_MS = 1000, SOONEST_MS = 700;     // rounds can come ten a second: the whole state is not fetched for each

let snapshot = null;        // the last successful /state
let error = null;           // the last fetch error, or null
let inFlight = null;
let timer = null;
const subs = new Set();     // (snapshot, error) => void
const sseSubs = new Set();  // (message) => void
let events = null;

// Every transaction seen to settle, newest first. /state only carries the last round or two, so
// the page keeps its own list for as long as it is open.
const KEEP = 200;
let settled = [], ledger = null;
function keepSettled(s) {
  if (s.chain?.ledger !== ledger) { ledger = s.chain?.ledger; settled = []; }              // another village
  const seen = new Set(settled.map(t => t.sig));
  // a village that runs ahead of its chain lists them as they settle; one that waits, with their rounds
  const all = [...(s.chain?.settled ?? []), ...(s.events ?? []).flatMap(e => (e.sigs ?? []).map(t => ({ sig: t.sig, what: t.what, round: e.round })))];
  const fresh = all.filter(t => !seen.has(t.sig) && seen.add(t.sig));
  if (fresh.length) settled = [...fresh, ...settled].sort((a, b) => b.round - a.round).slice(0, KEEP);
}
export const getSettled = () => settled;

function emit() {
  for (const fn of subs) {
    try { fn(snapshot, error); } catch (e) { console.error('store subscriber failed:', e); }
  }
}

/** Ask for /state, one call at a time. `fresh`: an answer already on its way was asked too early to do. */
export function refresh(fresh) {
  if (inFlight) return fresh === true ? inFlight.then(() => refresh()) : inFlight;
  return inFlight = ask();
}
let soon = null, askedAt = 0;
function refreshSoon() {
  if (document.hidden) return;
  soon ??= setTimeout(() => { soon = null; refresh(); }, Math.max(0, askedAt + SOONEST_MS - Date.now()));
}
// The run so far, for the charts, is most of a /state: only the rows the page does not have yet are asked
// for. The last two may still change, one being the latest round and one the average it is going into.
let life = [], lifeOf = null, every = 0;
const since = () => life.length > 2 ? `?since=${life.at(-3).round},${every}` : '';
function withLife(s) {
  if (s.since != null && s.chain?.ledger !== lifeOf) { life = []; const { life: _, ...rest } = s; return rest; }   // another village: all of it, next time
  life = s.since != null ? [...life.filter(r => r.round <= s.since), ...s.life] : s.life ?? [];
  lifeOf = s.chain?.ledger; every = s.every;
  return s.life ? { ...s, life } : s;
}
async function ask() {
  askedAt = Date.now();
  try {
    const res = await fetch(`/state${since()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`state request failed (${res.status})`);
    snapshot = withLife(await res.json());
    keepSettled(snapshot);
    error = null;
  } catch (e) {
    error = e.message || String(e);
  } finally {
    inFlight = null;
  }
  emit();
  return snapshot;
}

function openEvents() {
  if (events) return;
  events = new EventSource('/events');
  events.onmessage = ev => {
    let message;
    try { message = JSON.parse(ev.data); } catch { return; }   // the poll is the fallback
    for (const fn of sseSubs) {
      try { fn(message); } catch (e) { console.error('sse subscriber failed:', e); }
    }
    if (message.type === 'round' || message.type === 'error') refreshSoon();
  };
  // A dropped connection comes back by itself. One answered with an error (the village was just
  // changing hands, say) is closed for good, so that one is opened again here; the poll covers the gap.
  events.onerror = () => {
    if (events.readyState !== EventSource.CLOSED) return;
    events = null; setTimeout(openEvents, 2000);
  };
}

function start() {
  if (timer) return;
  openEvents();
  refresh();
  // nobody is looking at a hidden page: it is brought up to date when they come back to it
  timer = setInterval(() => { if (!document.hidden && Date.now() - askedAt >= SOONEST_MS) refresh(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

/** Subscribe to every snapshot. Called at once with what we already have. */
export function subscribe(fn) {
  subs.add(fn);
  start();
  if (snapshot || error) { try { fn(snapshot, error); } catch (e) { console.error(e); } }
  return () => subs.delete(fn);
}

/** Subscribe to the raw SSE messages (round, error, policy…). */
export function subscribeEvents(fn) {
  sseSubs.add(fn);
  start();
  return () => sseSubs.delete(fn);
}

export const getState = () => snapshot;
export const getError = () => error;

/** POST one of the backend's control endpoints, then refresh. Throws on a refusal. */
export async function command(endpoint, body) {
  const res = await fetch(endpoint, {
    method: 'POST',
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  let parsed = null;
  try { parsed = await res.json(); } catch { /* an empty body is fine */ }
  if (!res.ok) throw new Error(parsed?.error || `${endpoint} failed`);
  // a new village answers from a process of its own: the stream is opened again to listen to that one
  if (endpoint === '/start') { events?.close(); events = null; openEvents(); }
  await refresh(true);
  return parsed;
}

/** Somebody is at the menu, about to start a village of so many: the server makes one ready. */
export const warm = agents => { fetch('/warm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agents }) }).catch(() => {}); };
