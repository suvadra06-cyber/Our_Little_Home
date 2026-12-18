// Small animation helper. Rules for every animation in the app:
//   • only transform + opacity (smooth on mid-range phones)
//   • short: 150–250 ms
//   • never stacked: starting a new animation on an element cancels the old one
//     cleanly (it does not jump; the new one starts from where the old one was).
const running = new WeakMap();
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion');
export const EASE = 'cubic-bezier(.2, .8, .2, 1)';
export const EASE_IN = 'cubic-bezier(.4, 0, 1, 1)';

/** Runs one animation on el. Resolves when it ends (or is replaced). */
export function animate(el, keyframes, { duration = 200, easing = EASE, fill = 'none' } = {}) {
  if (!el?.animate) return Promise.resolve();
  const prev = running.get(el);
  if (prev) {
    // Start from where the previous animation currently is → no jump.
    try { prev.commitStyles?.(); } catch {}
    prev.cancel();
  }
  const anim = el.animate(keyframes, { duration: reduced() ? 1 : duration, easing, fill });
  running.set(el, anim);
  const done = anim.finished.then(() => {
    if (running.get(el) === anim) { running.delete(el); if (fill !== 'none') { try { anim.commitStyles?.(); } catch {} anim.cancel(); } }
  }, () => {});
  // Never wait longer than the animation should take (e.g. a paused background tab).
  return Promise.race([done, new Promise(r => setTimeout(r, (reduced() ? 1 : duration) + 80))]);
}

/** Fade + lift in (pop-ups, bars). */
export const popIn = (el, { from = 'translateY(6px) scale(.97)', duration = 180 } = {}) =>
  animate(el, [{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }], { duration });

/** Fade + shrink out; resolves when done (then remove the element). */
export const popOut = (el, { to = 'translateY(4px) scale(.97)', duration = 150 } = {}) =>
  animate(el, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: to }], { duration, easing: EASE_IN, fill: 'forwards' });

/** Removes an element after a short exit animation. */
export async function removeAnimated(el, opts) {
  if (!el?.isConnected) return;
  el.style.pointerEvents = 'none';
  await popOut(el, opts);
  el.remove();
}
