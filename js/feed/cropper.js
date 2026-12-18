// Photo crop for new posts: 1:1 · 4:5 · 4:3 · 16:9 · Free.
// Fixed ratios: drag to move, pinch / wheel / slider to zoom (the photo always fills the frame).
// Free: drag the corners or edges of the frame over the whole photo.
// Only transforms are animated, so it stays smooth on phones.
import { h, icon } from '../core/ui.js';

export const RATIOS = [
  { id: '1:1', label: '1:1', r: 1 },
  { id: '4:5', label: '4:5', r: 4 / 5 },
  { id: '4:3', label: '4:3', r: 4 / 3 },
  { id: '16:9', label: '16:9', r: 16 / 9 },
  { id: 'free', label: 'Free', r: null },
];

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/**
 * Crop editor for one photo.
 *   item: { url, crop? }  — crop is kept on the item, so switching photos keeps each one's crop.
 *   ratio: one of RATIOS ids.
 * Returns { el, setRatio(id), destroy() }. item.crop = { x, y, w, h } in the photo's own pixels (0..1 fractions).
 */
export function cropEditor(item, ratioId) {
  const stage = h('div', { class: 'crop-stage', tabindex: '0', 'aria-label': 'Crop area. Drag to move, use the slider to zoom.' });
  const img = h('img', { class: 'crop-img', src: item.url, alt: '', draggable: false });
  const frame = h('div', { class: 'crop-frame', 'aria-hidden': 'true' }, h('i', { class: 'g1' }), h('i', { class: 'g2' }), h('i', { class: 'g3' }), h('i', { class: 'g4' }));
  const handles = ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'].map(k => h('span', { class: `crop-h ${k}`, dataset: { k } }));
  frame.append(...handles);
  stage.append(img, frame);
  const zoomIn = h('input', { type: 'range', min: '1', max: '4', step: '0.01', value: '1', 'aria-label': 'Zoom', class: 'crop-zoom' });
  const zoomRow = h('div', { class: 'crop-zoom-row' }, icon('image', 'small-ic'), zoomIn, icon('image', 'big-ic'));
  const el = h('div', { class: 'crop' }, stage, zoomRow);

  let ratio = RATIOS.find(r => r.id === ratioId) || RATIOS[1];
  let nw = 1, nh = 1;                       // natural size
  let W = 0, H = 0;                         // stage size
  // fixed-ratio state: scale (1 = just covers), centre of view in photo fractions
  let z = 1, cx = 0.5, cy = 0.5;
  // free state: frame in photo fractions
  let fr = { x: 0, y: 0, w: 1, h: 1 };

  function layout() {
    const box = el.parentElement?.clientWidth || 360;
    const maxH = Math.min(innerHeight * 0.58, 560);
    if (ratio.r) {
      W = box; H = W / ratio.r;
      if (H > maxH) { H = maxH; W = H * ratio.r; }
    } else {
      const ir = nw / nh;
      W = box; H = W / ir;
      if (H > maxH) { H = maxH; W = H * ir; }
    }
    stage.style.width = `${W}px`; stage.style.height = `${H}px`;
    paint();
  }

  // ---- fixed ratio ----
  const cover = () => Math.max(W / nw, H / nh);
  function clampView() {
    const s = cover() * z;
    const halfW = W / s / nw / 2, halfH = H / s / nh / 2;          // half the view, in fractions
    cx = clamp(cx, halfW, 1 - halfW); cy = clamp(cy, halfH, 1 - halfH);
  }
  function paint() {
    if (!nw) return;
    el.classList.toggle('free', !ratio.r);
    zoomRow.hidden = !ratio.r;
    if (ratio.r) {
      clampView();
      const s = cover() * z;
      const tx = W / 2 - cx * nw * s, ty = H / 2 - cy * nh * s;
      img.style.width = `${nw}px`; img.style.height = `${nh}px`;
      img.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${s})`;
      frame.style.transform = 'none'; frame.style.width = '100%'; frame.style.height = '100%';
      const half = { w: W / s / nw, h: H / s / nh };
      item.crop = { x: cx - half.w / 2, y: cy - half.h / 2, w: half.w, h: half.h };
    } else {
      const s = W / nw;
      img.style.width = `${nw}px`; img.style.height = `${nh}px`;
      img.style.transform = `translate3d(0,0,0) scale(${s})`;
      frame.style.width = `${fr.w * W}px`; frame.style.height = `${fr.h * H}px`;
      frame.style.transform = `translate3d(${fr.x * W}px, ${fr.y * H}px, 0)`;
      item.crop = { ...fr };
    }
    item.ratio = ratio.id;
  }

  // ---- pointers: pan / pinch / free-frame drag ----
  const pts = new Map();
  let start = null;
  stage.addEventListener('pointerdown', (e) => {
    stage.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const k = e.target.dataset?.k;
    start = { cx, cy, z, fr: { ...fr }, k: k || (e.target === frame || frame.contains(e.target) ? 'move' : null),
              p: { x: e.clientX, y: e.clientY }, d: pts.size === 2 ? dist() : 0 };
  });
  stage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const dx = e.clientX - start.p.x, dy = e.clientY - start.p.y;
    if (ratio.r) {
      if (pts.size === 2) {
        if (!start.d) { start.d = dist(); start.z = z; }
        z = clamp(start.z * dist() / start.d, 1, 4); zoomIn.value = z;
      } else {
        const s = cover() * z;
        cx = start.cx - dx / s / nw; cy = start.cy - dy / s / nh;
      }
    } else if (start.k) {
      const fx = dx / W, fy = dy / H, f = { ...start.fr }, min = 0.08;
      if (start.k === 'move') { f.x = clamp(f.x + fx, 0, 1 - f.w); f.y = clamp(f.y + fy, 0, 1 - f.h); }
      else {
        if (start.k.includes('w')) { const nx = clamp(f.x + fx, 0, f.x + f.w - min); f.w += f.x - nx; f.x = nx; }
        if (start.k.includes('e')) f.w = clamp(f.w + fx, min, 1 - f.x);
        if (start.k.includes('n')) { const ny = clamp(f.y + fy, 0, f.y + f.h - min); f.h += f.y - ny; f.y = ny; }
        if (start.k.includes('s')) f.h = clamp(f.h + fy, min, 1 - f.y);
      }
      fr = f;
    }
    paint();
  });
  const end = (e) => { pts.delete(e.pointerId); if (!pts.size) start = null; else if (start) { start.d = 0; start.p = [...pts.values()][0]; start.cx = cx; start.cy = cy; } };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);
  stage.addEventListener('wheel', (e) => { if (!ratio.r) return; e.preventDefault(); z = clamp(z * (e.deltaY < 0 ? 1.08 : 0.93), 1, 4); zoomIn.value = z; paint(); }, { passive: false });
  stage.addEventListener('keydown', (e) => {
    const step = 0.02;
    if (!ratio.r) return;
    if (e.key === 'ArrowLeft') cx -= step; else if (e.key === 'ArrowRight') cx += step;
    else if (e.key === 'ArrowUp') cy -= step; else if (e.key === 'ArrowDown') cy += step;
    else if (e.key === '+' || e.key === '=') z = clamp(z * 1.1, 1, 4); else if (e.key === '-') z = clamp(z / 1.1, 1, 4);
    else return;
    e.preventDefault(); paint();
  });
  zoomIn.addEventListener('input', () => { z = Number(zoomIn.value); paint(); });
  function dist() { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; }

  // restore an earlier crop of this photo
  const ro = new ResizeObserver(() => layout());
  img.addEventListener('load', () => {
    nw = img.naturalWidth; nh = img.naturalHeight;
    if (item.crop && item.ratio === ratio.id) {
      if (ratio.r) { cx = item.crop.x + item.crop.w / 2; cy = item.crop.y + item.crop.h / 2; }
      else fr = { ...item.crop };
    }
    layout(); ro.observe(el);
  }, { once: true });

  return {
    el,
    setRatio(id) {
      ratio = RATIOS.find(r => r.id === id) || ratio;
      if (!ratio.r) fr = { x: 0, y: 0, w: 1, h: 1 };
      z = 1; zoomIn.value = 1;
      layout();
    },
    destroy() { ro.disconnect(); },
  };
}

/** Applies item.crop to the photo file. Returns a new File (or the original if there is nothing to crop). */
export async function applyCrop(item) {
  const c = item.crop;
  if (!c || (c.x <= 0.001 && c.y <= 0.001 && c.w >= 0.999 && c.h >= 0.999)) return item.file;
  const bmp = await createImageBitmap(item.file, { imageOrientation: 'from-image' }).catch(() => null);
  const src = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = item.url; });
  const sw = src.width || src.naturalWidth, sh = src.height || src.naturalHeight;
  const sx = Math.round(c.x * sw), sy = Math.round(c.y * sh), cw = Math.round(c.w * sw), ch = Math.round(c.h * sh);
  const scale = Math.min(1, 2048 / Math.max(cw, ch));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(cw * scale)); canvas.height = Math.max(1, Math.round(ch * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, cw, ch, 0, 0, canvas.width, canvas.height);
  bmp?.close?.();
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.93));
  return new File([blob], (item.file.name || 'photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
}
