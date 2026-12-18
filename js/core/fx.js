// Sweet little animations: heart burst, floating hearts, confetti.
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion');

/** Big heart that pops in the middle of an element (double-tap like). Short: pop 220 ms, fade 200 ms. */
export function heartBurst(container) {
  const el = document.createElement('div');
  el.className = 'heart-burst'; el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<svg viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8 3.6 4.5 7.1 4.5c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.5 0 5.6 3.5 4.4 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/></svg>';
  container.append(el);
  setTimeout(() => el.remove(), 750);
}

/** Kept for older callers: the calm look has no floating hearts. */
export function floatHearts() {}

/** Confetti rain for ~2.5 s (welcome / approval). */
export function confetti() {
  document.body.dataset.confetti = String(Date.now());   // lets tests (and you) see it ran
  if (reduced()) return;
  const c = document.createElement('canvas');
  c.className = 'confetti-canvas'; c.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(devicePixelRatio || 1, 2);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr;
  document.body.append(c);
  const ctx = c.getContext('2d'); ctx.scale(dpr, dpr);
  const colors = ['#c8366c', '#f08bb0', '#f6b38f', '#ffd9e5', '#86b996', '#5f8f6e'];
  const parts = Array.from({ length: Math.min(160, Math.round(innerWidth / 3)) }, () => ({
    x: Math.random() * innerWidth, y: -20 - Math.random() * innerHeight * 0.5,
    w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, vy: 2 + Math.random() * 3.5, vx: (Math.random() - 0.5) * 2,
    rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.25,
    color: colors[(Math.random() * colors.length) | 0], heart: Math.random() < 0.25,
  }));
  const start = performance.now();
  (function frame(t) {
    const elapsed = t - start;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.globalAlpha = elapsed > 2200 ? Math.max(0, 1 - (elapsed - 2200) / 600) : 1;
    for (const p of parts) {
      p.x += p.vx; p.y += p.vy; p.rot += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillStyle = p.color;
      if (p.heart) { ctx.font = '16px serif'; ctx.fillText('♥', -6, 6); }
      else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    }
    if (elapsed < 2800) requestAnimationFrame(frame); else c.remove();
  })(start);
}
