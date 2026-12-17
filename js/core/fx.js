// Sweet little animations: heart burst, floating hearts, confetti.
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Big heart that pops in the middle of an element (double-tap like). */
export function heartBurst(container) {
  const el = document.createElement('div');
  el.className = 'heart-burst'; el.textContent = '💖'; el.setAttribute('aria-hidden', 'true');
  container.append(el);
  setTimeout(() => el.remove(), 900);
}

/** A few small hearts float up from a point (like button). */
export function floatHearts(anchor, count = 6) {
  if (reduced()) return;
  const r = anchor.getBoundingClientRect();
  const hearts = ['💖', '💕', '💗', '♡', '💞'];
  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.className = 'float-heart'; el.setAttribute('aria-hidden', 'true');
    el.textContent = hearts[i % hearts.length];
    el.style.left = `${r.left + r.width / 2 - 9}px`;
    el.style.top = `${r.top}px`;
    el.style.setProperty('--dx', `${(Math.random() - 0.5) * 80}px`);
    el.style.animationDelay = `${i * 60}ms`;
    document.body.append(el);
    setTimeout(() => el.remove(), 1300 + i * 60);
  }
}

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
  const colors = ['#ff7eb3', '#f0507f', '#9b6bff', '#ffd1e3', '#c9a7ff', '#ffb36b'];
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
