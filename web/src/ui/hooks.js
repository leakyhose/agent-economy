import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { subscribe, getState, getError } from '../store.js';

export const useVillage = () => useSyncExternalStore(subscribe, getState);
export const useOffline = () => useSyncExternalStore(subscribe, () => !!getError());

/** One villager's whole run, asked for again each time a round settles. */
export function useAgentLog(id, round) {
  const [log, setLog] = useState(null);
  useEffect(() => {
    let on = true;
    fetch(`/agent?id=${id}`).then(r => r.ok ? r.json() : null).then(l => { if (on && l) setLog(l); }, () => {});
    return () => { on = false; };
  }, [id, round]);
  return log?.id === id ? log : null;
}

/** The box an element has been given and the size of its text, in pixels: [ref, width, height, text]. */
export function useSize() {
  const ref = useRef(null), [[w, h, text], set] = useState([0, 0, 0]);
  useLayoutEffect(() => {
    const el = ref.current, read = () => { const now = [el.clientWidth, el.clientHeight, parseFloat(getComputedStyle(el).fontSize)]; set(was => now.every((v, i) => v === was[i]) ? was : now); };
    const ro = new ResizeObserver(read);
    read(); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w, h, text];
}

export function useMedia(query) {
  return useSyncExternalStore(fn => { const m = matchMedia(query); m.addEventListener('change', fn); return () => m.removeEventListener('change', fn); },
    () => matchMedia(query).matches);
}

/** Close on Escape or on a press outside; `ref` is what counts as inside. */
export function useDismiss(ref, close) {
  useEffect(() => {
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    const press = e => { if (!ref.current?.contains(e.target)) close(); };
    window.addEventListener('keydown', key, true); window.addEventListener('pointerdown', press);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', press); };
  }, [close]);
}
