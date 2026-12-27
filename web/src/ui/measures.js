// Everything the page keeps count of, each with its name in the tables and over its chart. One
// list, so a row, the chart it opens and the change beside it are always the same number.
import { GOODS, PLACES } from '../words.js';

// The chain, in the same words wherever it comes up: the title page, How it works, the Solana tab.
export const NETWORK = 'a private Solana network, a test validator run by this site';

/** Who decides for the villagers. Nearly always one model, but each villager can have their own. */
export function decidedBy(s) {
  if (s.provider === 'stub') return `${s.agents.length} scripted villagers`;
  const models = new Set(s.agents.map(a => a.model ?? /\(([^,)]*)/.exec(s.provider ?? '')?.[1] ?? s.config?.model ?? s.provider));
  return `${s.agents.length} villagers run by ${models.size === 1 ? [...models][0].split('/').at(-1) : `${models.size} AI models`}`;
}

const ONE = { nets: 'Net', houses: 'House' };              // "Net price", where the list of goods says "Nets"

// `of` reads the value off one round of /state's history. `kind` decides how a change is put:
// prices and output as a percentage; money owed and people as a plain difference, because a
// percentage of a small number says nothing (from 2 hungry to 13 is not "up 550%").
// Every one has its `ink`. A good and a kind of work bring their own; the four that are neither have
// colours of their own, clear of those and of one another (hungry and cold share a chart).
export const INDICATORS = [
  { id: 'output', name: 'Output, coins', title: 'Output, coins a round', of: r => r.realGdp, kind: 'output', ink: 'var(--plot)' },
  ...GOODS.map((g, k) => ({ id: g.key, name: `${ONE[g.key] ?? g.name} price`, title: `Price of ${g.name.toLowerCase()}, coins`, of: r => r.prices[k], kind: 'price', ink: g.ink })),
  { id: 'debt', name: 'Bank loans, coins', title: 'Owed to the bank, coins', of: r => r.debt, kind: 'coins', ink: '#cf3fa8' },
  { id: 'hungry', name: 'Hungry', title: 'Villagers hungry', of: r => r.hungry, kind: 'people', ink: '#7ca811' },
  { id: 'cold', name: 'Cold', title: 'Villagers cold', of: r => r.cold, kind: 'people', ink: '#3a6cf0' },
];
export const WORK = [['docks', ['gather_food']], ['forest', ['gather_wood']], ['workshop', ['craft_net', 'smoke_fish']], ['site', ['build_house']], ['market', ['idle']]]
  .map(([id, tasks]) => ({ id, name: id === 'market' ? 'Resting' : PLACES[id].name, title: `Villagers ${id === 'market' ? 'resting' : PLACES[id].doing}`,
    of: r => tasks.reduce((n, t) => n + (r.doing[t] ?? 0), 0), kind: 'people', ink: PLACES[id].ink }));
/** Resting has a row only in a village where somebody has rested. */
export const workIn = h => WORK.filter(w => w.id !== 'market' || h.some(r => w.of(r) > 0));
export const measure = id => INDICATORS.find(m => m.id === id) ?? WORK.find(m => m.id === id);

const whole = v => Math.round(v).toLocaleString('en');
export const show = (m, v) => v == null ? '' : m.kind === 'price' ? v.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: v >= 1e4 }) : whole(v);

/** What "now" is held against: the three rounds before the last event, or else ten rounds ago. */
export function basis(h, policy = []) {
  const now = h.at(-1)?.round;
  if (h.length < 2) return null;
  const event = policy.filter(p => p.round <= now && p.round > h[0].round && now - p.round < 25).at(-1);
  const rows = event ? h.filter(r => r.round < event.round).slice(-3) : [h[Math.max(0, h.length - 11)]];
  return { round: event ? event.round : rows[0].round, of: m => rows.reduce((t, r) => t + m.of(r), 0) / rows.length };
}
const signed = (d, text) => `${d > 0 ? '+' : d < 0 ? '−' : ''}${text}`;
export function change(m, now, base) {
  if (base == null || now == null) return '';
  if (m.kind === 'people' || m.kind === 'coins') { const d = Math.round(now - base); return signed(d, whole(Math.abs(d))); }
  if (!(base > 0.005)) return '';
  const d = Math.round((now / base - 1) * 100);
  return signed(d, `${whole(Math.abs(d))}%`);
}
