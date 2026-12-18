// Story editor: put stickers on a photo before sharing it as a story.
//   • emoji stickers, text (4 fonts, 7 colours, optional background), time/date sticker
//   • drag to move; pinch with two fingers to resize + rotate;
//     with a mouse: drag, the round corner handle (resize + rotate) or the wheel (shift = rotate)
// The stickers are drawn into the photo itself, so viewers see exactly what you made.
// editStory(file) → Promise<{ file, caption } | null>
import { h, icon, iconBtn } from '../core/ui.js';
import { animate, popIn } from '../core/anim.js';
import { openEmojiPicker } from '../core/emoji-picker.js';

const FONTS = [
  { id: 'classic', label: 'Classic', css: '600 1em Georgia, "Times New Roman", serif' },
  { id: 'script', label: 'Script', css: '700 1.15em "Dancing Script", "Segoe Script", cursive' },
  { id: 'bold', label: 'Bold', css: '800 1em system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { id: 'type', label: 'Typewriter', css: '600 0.95em "Courier New", Courier, monospace' },
];
const COLORS = ['#ffffff', '#1d1020', '#ff6fa5', '#f0507f', '#9b6bff', '#ffd166', '#5ad1a5'];
const SIZE = { emoji: 0.16, text: 0.075, time: 0.07 };      // font size as a share of the story width
const OUT_W = 1080, OUT_H = 1920;
const emOf = (css) => parseFloat(css.match(/(\d*\.?\d+)em/)?.[1] || '1');   // e.g. Script is 1.15em

export function editStory(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const stickers = [];
    let selected = null, seq = 0, done = false;
    const prevFocus = document.activeElement;

    const bg = h('img', { class: 'se-bg', src: url, alt: 'Your story photo' });
    const layer = h('div', { style: { position: 'absolute', inset: '0' } });
    const caption = h('input', { class: 'input', maxLength: 200, placeholder: 'Add a caption…', 'aria-label': 'Story caption' });
    const share = h('button', { type: 'button', class: 'btn primary' }, 'Share');
    const tool = (name, label, fn) => h('button', { type: 'button', class: 'se-tool', 'aria-label': label, title: label, onclick: fn }, icon(name));
    const emojiTool = tool('smile', 'Add emoji sticker', () => openEmojiPicker(emojiTool, (e) => add({ type: 'emoji', text: e })));
    const top = h('div', { class: 'se-top' },
      iconBtn('close', 'Cancel', () => finish(null)),
      h('span', { class: 'grow' }),
      tool('text', 'Add text', () => textPanel()),
      emojiTool,
      tool('clock', 'Add time & date sticker', () => add({ type: 'time', mode: 0 })));
    const stage = h('div', { class: 'se-stage' }, bg, layer, top, h('div', { class: 'se-bottom' }, caption, share));
    const root = h('div', { class: 'story-editor', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Story editor' }, stage);
    document.body.append(root);
    animate(root, [{ opacity: 0 }, { opacity: 1 }], { duration: 200 });

    const W = () => stage.clientWidth, H = () => stage.clientHeight;
    const timeText = (mode) => {
      const d = new Date();
      const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
      const dt = d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
      return [t, dt, `${t} · ${dt}`][mode % 3];
    };

    // ---------- stickers ----------
    function add(s) {
      const st = { id: ++seq, x: 0.5, y: [0.3, 0.5, 0.7, 0.4, 0.6][stickers.length % 5], scale: 1, rot: 0,   // new stickers don't pile up
       font: 'bold', color: '#ffffff', bg: false, ...s };
      stickers.push(st);
      st.el = h('div', { class: 'sticker', tabindex: '0', role: 'img', 'aria-label': st.type === 'emoji' ? `Sticker ${st.text}` : 'Text sticker' });
      layer.append(st.el);
      bind(st);
      draw(st);
      select(st);
      const at = st.el.style.transform;           // pop in where it sits (keep its position)
      animate(st.el, [{ opacity: 0, transform: `${at} scale(.6)` }, { opacity: 1, transform: at }], { duration: 180 });
      return st;
    }

    function content(st) {
      if (st.type === 'time') return timeText(st.mode);
      return st.text;
    }

    function draw(st) {
      const fs = SIZE[st.type] * W();
      const el = st.el;
      el.replaceChildren(content(st),
        h('button', { type: 'button', class: 'del', 'aria-label': 'Remove sticker', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); remove(st); } }, '×'),
        h('span', { class: 'handle', 'aria-hidden': 'true', dataset: { handle: '1' } }, '⤡'));
      el.style.fontSize = `${fs}px`;
      if (st.type === 'emoji') { el.style.font = `${fs}px system-ui`; el.style.background = 'none'; el.style.textShadow = 'none'; }
      else if (st.type === 'time') {
        el.style.font = FONTS.find(f => f.id === 'bold').css; el.style.fontSize = `${fs}px`;
        el.style.background = 'rgba(255,255,255,.92)'; el.style.color = '#f0507f'; el.style.textShadow = 'none';
        el.style.padding = '.25em .6em'; el.style.borderRadius = '.6em';
      } else {
        const f = FONTS.find(x => x.id === st.font);
        el.style.font = f.css; el.style.fontSize = `${fs * emOf(f.css)}px`;
        el.style.color = st.bg ? contrast(st.color) : st.color;
        el.style.background = st.bg ? st.color : 'none';
        el.style.textShadow = st.bg ? 'none' : '0 1px 6px rgba(0,0,0,.45)';
        el.style.padding = '.2em .45em'; el.style.borderRadius = '.35em';
      }
      place(st);
    }
    function place(st) {
      st.el.style.transform = `translate(${st.x * W()}px, ${st.y * H()}px) translate(-50%, -50%) rotate(${st.rot}rad) scale(${st.scale})`;
    }
    function select(st) {
      selected = st;
      stickers.forEach(s => s.el.classList.toggle('sel', s === st));
    }
    function remove(st) {
      stickers.splice(stickers.indexOf(st), 1);
      st.el.remove();
      if (selected === st) selected = null;
    }

    // One or two fingers / a mouse on a sticker.
    function bind(st) {
      const pts = new Map();
      let start = null, lastTap = 0, downAt = null;
      const snapshot = () => ({ x: st.x, y: st.y, scale: st.scale, rot: st.rot, pts: new Map([...pts].map(([k, v]) => [k, { ...v }])) });
      st.el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        const wasSelected = selected === st;
        select(st);
        st.el.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY, handle: !!e.target.dataset?.handle });
        start = snapshot();
        downAt = { x: e.clientX, y: e.clientY, t: Date.now(), handle: !!e.target.dataset?.handle, wasSelected };
      });
      st.el.addEventListener('pointermove', (e) => {
        if (!pts.has(e.pointerId) || !start) return;
        pts.set(e.pointerId, { ...pts.get(e.pointerId), x: e.clientX, y: e.clientY });
        const r = stage.getBoundingClientRect();
        const cx = r.left + st.x * W(), cy = r.top + st.y * H();
        const [a, b] = [...pts.values()];
        const [a0, b0] = [...start.pts.values()];
        if (pts.size >= 2 && b && b0) {
          // pinch: scale by distance, rotate by angle, move by midpoint
          const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1, d1 = Math.hypot(b.x - a.x, b.y - a.y);
          const an0 = Math.atan2(b0.y - a0.y, b0.x - a0.x), an1 = Math.atan2(b.y - a.y, b.x - a.x);
          st.scale = clamp(start.scale * d1 / d0, 0.3, 6);
          st.rot = start.rot + (an1 - an0);
          st.x = clamp(start.x + ((a.x + b.x) / 2 - (a0.x + b0.x) / 2) / W(), 0, 1);
          st.y = clamp(start.y + ((a.y + b.y) / 2 - (a0.y + b0.y) / 2) / H(), 0, 1);
        } else if (a0?.handle) {
          // corner handle: resize + rotate around the centre
          const v0 = { x: a0.x - cx, y: a0.y - cy }, v1 = { x: a.x - cx, y: a.y - cy };
          st.scale = clamp(start.scale * Math.hypot(v1.x, v1.y) / (Math.hypot(v0.x, v0.y) || 1), 0.3, 6);
          st.rot = start.rot + Math.atan2(v1.y, v1.x) - Math.atan2(v0.y, v0.x);
        } else {
          st.x = clamp(start.x + (a.x - a0.x) / W(), 0, 1);
          st.y = clamp(start.y + (a.y - a0.y) / H(), 0, 1);
        }
        place(st);
      });
      const up = (e) => {
        pts.delete(e.pointerId); start = pts.size ? snapshot() : null;
        // A double-tap (two quick taps without moving, not on the handle) edits text / changes the time style.
        const isTap = downAt && !downAt.handle && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 6 && Date.now() - downAt.t < 300;
        if (!isTap) { lastTap = 0; return; }
        if (downAt.wasSelected && Date.now() - lastTap < 350) {
          lastTap = 0;
          if (st.type === 'text') textPanel(st);
          if (st.type === 'time') { st.mode = (st.mode + 1) % 3; draw(st); }
        } else lastTap = Date.now();
      };
      st.el.addEventListener('pointerup', up);
      st.el.addEventListener('pointercancel', up);
      st.el.addEventListener('wheel', (e) => {
        e.preventDefault();
        if (e.shiftKey) st.rot += e.deltaY * 0.004;
        else st.scale = clamp(st.scale * (1 - e.deltaY * 0.0015), 0.3, 6);
        place(st);
      }, { passive: false });
      st.el.addEventListener('keydown', (e) => {
        const k = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
        if (k) { e.preventDefault(); st.x = clamp(st.x + k[0], 0, 1); st.y = clamp(st.y + k[1], 0, 1); place(st); }
        if (e.key === '+' || e.key === '=') { st.scale = clamp(st.scale * 1.1, 0.3, 6); place(st); }
        if (e.key === '-') { st.scale = clamp(st.scale / 1.1, 0.3, 6); place(st); }
        if (e.key === 'Delete' || e.key === 'Backspace') remove(st);
      });
    }
    // Two fingers that start on the photo (not on a sticker) also pinch the selected sticker.
    const stagePts = new Map(); let stageStart = null;
    stage.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sticker, .se-top, .se-bottom, .se-text-panel')) return;
      stagePts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (stagePts.size === 1) { select(null); stageStart = null; }
      if (stagePts.size === 2 && selected) stageStart = { scale: selected.scale, rot: selected.rot, pts: [...stagePts.values()].map(p => ({ ...p })) };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!stagePts.has(e.pointerId)) return;
      stagePts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (!stageStart || !selected || stagePts.size < 2) return;
      const [a, b] = [...stagePts.values()], [a0, b0] = stageStart.pts;
      selected.scale = clamp(stageStart.scale * Math.hypot(b.x - a.x, b.y - a.y) / (Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1), 0.3, 6);
      selected.rot = stageStart.rot + Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
      place(selected);
    });
    const stageUp = (e) => { stagePts.delete(e.pointerId); if (stagePts.size < 2) stageStart = null; };
    stage.addEventListener('pointerup', stageUp);
    stage.addEventListener('pointercancel', stageUp);

    // ---------- text panel ----------
    function textPanel(existing) {
      let font = existing?.font || 'bold', color = existing?.color || '#ffffff', withBg = existing?.bg || false;
      const ta = h('textarea', { rows: 3, maxLength: 160, placeholder: 'Type something…', 'aria-label': 'Sticker text', value: existing?.text || '' });
      const preview = () => {
        ta.style.font = FONTS.find(f => f.id === font).css; ta.style.fontSize = '30px';
        ta.style.color = withBg ? contrast(color) : color;
        ta.style.background = withBg ? color : 'transparent';
        ta.style.borderRadius = '14px';
        fonts.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.f === font)));
        colors.querySelectorAll('button[data-c]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === color)));
        bgBtn.setAttribute('aria-pressed', String(withBg));
      };
      const fonts = h('div', { class: 'se-fonts', role: 'group', 'aria-label': 'Font' },
        FONTS.map(f => h('button', { type: 'button', dataset: { f: f.id }, style: { font: f.css, fontSize: '15px' }, onclick: () => { font = f.id; preview(); } }, f.label)));
      const bgBtn = h('button', { type: 'button', class: 'se-tool', 'aria-label': 'Text background', title: 'Background', onclick: () => { withBg = !withBg; preview(); } }, 'A');
      const colors = h('div', { class: 'se-colors', role: 'group', 'aria-label': 'Colour' },
        COLORS.map(c => h('button', { type: 'button', dataset: { c }, style: { background: c }, 'aria-label': `Colour ${c}`, onclick: () => { color = c; preview(); } })), bgBtn);
      const doneBtn = h('button', { type: 'button', class: 'btn primary small', onclick: () => {
        const text = ta.value.trim();
        panel.remove();
        if (!text) { if (existing) remove(existing); return; }
        if (existing) { Object.assign(existing, { text, font, color, bg: withBg }); draw(existing); select(existing); }
        else add({ type: 'text', text, font, color, bg: withBg });
      } }, 'Done');
      const panel = h('div', { class: 'se-text-panel' },
        h('div', { class: 'row between' }, h('button', { type: 'button', class: 'btn small', onclick: () => panel.remove() }, 'Cancel'), doneBtn),
        ta,
        h('div', { style: { display: 'grid', gap: '10px' } }, fonts, colors));
      stage.append(panel);
      popIn(panel, { from: 'scale(.98)', duration: 160 });
      preview();
      ta.focus();
    }

    // ---------- export ----------
    async function render() {
      try { await document.fonts?.load('700 40px "Dancing Script"'); } catch {}
      const c = document.createElement('canvas'); c.width = OUT_W; c.height = OUT_H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#1b101e'; ctx.fillRect(0, 0, OUT_W, OUT_H);
      // background: same "cover" crop as on screen
      const iw = bg.naturalWidth, ih = bg.naturalHeight;
      const s = Math.max(OUT_W / iw, OUT_H / ih);
      ctx.drawImage(bg, (OUT_W - iw * s) / 2, (OUT_H - ih * s) / 2, iw * s, ih * s);
      for (const st of stickers) {
        const fs = SIZE[st.type] * OUT_W;
        ctx.save();
        ctx.translate(st.x * OUT_W, st.y * OUT_H);
        ctx.rotate(st.rot);
        ctx.scale(st.scale, st.scale);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        if (st.type === 'emoji') {
          ctx.font = `${fs}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
          ctx.fillText(st.text, 0, 0);
        } else {
          const isTime = st.type === 'time';
          const fdef = FONTS.find(f => f.id === (isTime ? 'bold' : st.font));
          const F = fs * emOf(fdef.css);                          // same size as on screen
          ctx.font = fdef.css.replace(/(\d*\.?\d+)em/, `${F}px`);
          const lines = content(st).split('\n');
          const lh = F * 1.15;
          const w = Math.max(...lines.map(l => ctx.measureText(l).width));
          const pad = isTime ? [F * 0.6, F * 0.25] : [F * 0.45, F * 0.2];
          const boxW = w + pad[0] * 2, boxH = lh * lines.length + pad[1] * 2;
          const fill = isTime ? 'rgba(255,255,255,.92)' : st.bg ? st.color : null;
          if (fill) { ctx.fillStyle = fill; roundRect(ctx, -boxW / 2, -boxH / 2, boxW, boxH, isTime ? F * 0.6 : F * 0.35); ctx.fill(); }
          ctx.fillStyle = isTime ? '#f0507f' : st.bg ? contrast(st.color) : st.color;
          if (!fill) { ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = F * 0.2; ctx.shadowOffsetY = F * 0.03; }
          lines.forEach((l, i) => ctx.fillText(l, 0, (i - (lines.length - 1) / 2) * lh));
        }
        ctx.restore();
      }
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.92));
      return new File([blob], `story-${Date.now()}.jpg`, { type: 'image/jpeg' });
    }

    share.onclick = async () => {
      share.disabled = true; share.textContent = 'Preparing…';
      try {
        const out = stickers.length ? await render() : file;
        finish({ file: out, caption: caption.value.trim() });
      } catch { share.disabled = false; share.textContent = 'Share'; }
    };

    // ---------- open / close ----------
    const onKey = (e) => { if (e.key === 'Escape' && !root.querySelector('.se-text-panel') && !document.querySelector('.popover')) finish(null); };
    const onResize = () => stickers.forEach(draw);
    const onNav = () => finish(null);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('olh:navigate', onNav);

    async function finish(result) {
      if (done) return; done = true;
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('olh:navigate', onNav);
      await animate(root, [{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' });
      root.remove(); URL.revokeObjectURL(url);
      prevFocus?.focus?.();
      resolve(result);
    }
    bg.decode?.().catch(() => {});
    share.focus();
  });
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
function contrast(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#1d1020' : '#ffffff';
}
function roundRect(ctx, x, y, w, hgt, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hgt, r); ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
