// Pull to refresh (touch screens). Only when the page is scrolled to the very top.
// The spinner moves with transform only, so it stays smooth.
import { h, icon } from './ui.js';

export function pullToRefresh(host, onRefresh) {
  if (!('ontouchstart' in window)) return () => {};
  const ind = h('div', { class: 'ptr', 'aria-hidden': 'true' }, h('span', { class: 'ptr-ic' }, icon('refresh')));
  host.prepend(ind);
  const LIMIT = 72;
  let y0 = null, dy = 0, busy = false;
  const set = (d, anim) => {
    ind.style.transition = anim ? 'transform 200ms ease, opacity 200ms ease' : 'none';
    ind.style.transform = `translate3d(-50%, ${Math.min(d, LIMIT + 20) - 48}px, 0) rotate(${d * 3}deg)`;
    ind.style.opacity = String(Math.min(1, d / LIMIT));
    ind.classList.toggle('ready', d >= LIMIT);
  };
  const start = (e) => {
    if (busy || window.scrollY > 0 || e.touches.length > 1 || document.querySelector('.sheet-backdrop, .popover, .story-viewer, .story-editor')) { y0 = null; return; }
    y0 = e.touches[0].clientY; dy = 0;
  };
  const move = (e) => {
    if (y0 == null) return;
    const d = e.touches[0].clientY - y0;
    if (d <= 0 || window.scrollY > 0) { if (dy) set(0, false); dy = 0; return; }
    dy = d * 0.5;                                   // resistance
    if (e.cancelable && dy > 6) e.preventDefault();
    set(dy, false);
  };
  const end = async () => {
    if (y0 == null) return;
    y0 = null;
    if (dy < LIMIT) { set(0, true); dy = 0; return; }
    busy = true; ind.classList.add('spin'); set(LIMIT, true);
    navigator.vibrate?.(6);
    try { await onRefresh(); } finally {
      ind.classList.remove('spin'); set(0, true); busy = false; dy = 0;
    }
  };
  addEventListener('touchstart', start, { passive: true });
  addEventListener('touchmove', move, { passive: false });
  addEventListener('touchend', end);
  addEventListener('touchcancel', end);
  return () => {
    removeEventListener('touchstart', start); removeEventListener('touchmove', move);
    removeEventListener('touchend', end); removeEventListener('touchcancel', end);
    ind.remove();
  };
}
