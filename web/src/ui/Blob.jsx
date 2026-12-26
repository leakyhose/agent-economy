// A villager's portrait: the island's own model, painted into a small canvas. Always painted
// at one size and scaled by CSS, so the shared renderer behind it is built only once.
import React, { useEffect, useRef } from 'react';
import { paintBlob } from '../island/blob3d.js';
import { drawBlob, bodyOf, moodOf } from '../island/blob.js';
import { PLACES, whereIs } from '../words.js';

const W = 96, H = 108;

export default function Blob({ agent, size = 40, alive = false }) {
  const ref = useRef(null), mood = moodOf(agent), color = PLACES[whereIs(agent)].skin, id = agent.id;
  useEffect(() => {
    const el = ref.current, ctx = el.getContext('2d'), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (el.width !== W * dpr) { el.width = W * dpr; el.height = H * dpr; }
    const paint = (yaw, breath, blink) => {
      if (paintBlob(ctx, { id, mood, blink, color, yaw, breath, w: W, h: H, dpr })) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
      drawBlob(ctx, { id, mood, blink, color, dark: '#0008', cx: W / 2, base: H - 4, unit: 62 });
    };
    if (!alive || matchMedia('(prefers-reduced-motion: reduce)').matches) { paint(0.12, 0, false); return; }
    const { phase, blinkEvery } = bodyOf(id);
    let raf = 0, last = 0;
    const tick = t => {
      raf = requestAnimationFrame(tick);
      if (t - last < 33) return;
      last = t; const s = t / 1000;
      paint(Math.sin(s * 0.7 + phase) * 0.3, Math.sin(s * 2.2 + phase) * 0.018, (s + phase) % blinkEvery < 0.13);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [id, mood, color, alive]);
  return <canvas ref={ref} className="blob" style={{ width: size, height: size * H / W }} aria-hidden="true" />;
}
