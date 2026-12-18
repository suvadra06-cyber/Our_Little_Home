// Story editor: put stickers on a photo before sharing it as a story.
//   • emoji stickers, text (4 fonts, 7 colours, optional background), time/date sticker
//   • drag to move; pinch with two fingers to resize + rotate;
//     with a mouse: drag, the round corner handle (resize + rotate) or the wheel (shift = rotate)
//   • interactive stickers (poll, questions, quiz, emoji slider, countdown, mention, location)
//   • drawing pen and photo filters
// Text, emoji, clock, drawings and filters are painted into the photo, so viewers see exactly
// what you made. Interactive stickers are saved next to it (stories.stickers) so they can be tapped.
// editStory(file) → Promise<{ file, caption, stickers } | null>
import { h, icon, iconBtn, toast } from '../core/ui.js';
import { animate, popIn } from '../core/anim.js';
import { openEmojiPicker } from '../core/emoji-picker.js';
import { INTERACTIVE, STICKER_TILES, stickerFace, stickerForm } from './story-stickers.js';

// Photo filters: CSS for the preview, the same CSS for the canvas (ctx.filter), and a colour
// matrix for browsers whose canvas has no filter support.
export const FILTERS = [
  { id: 'normal', label: 'Normal', css: 'none' },
  { id: 'warm', label: 'Warm', css: 'sepia(.22) saturate(1.25) brightness(1.03)' },
  { id: 'cool', label: 'Cool', css: 'hue-rotate(-12deg) saturate(1.1) brightness(1.04)' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.55) contrast(1.06)' },
  { id: 'fade', label: 'Fade', css: 'contrast(.88) brightness(1.08) saturate(.8)' },
  { id: 'mono', label: 'Mono', css: 'grayscale(1) contrast(1.12)' },
  { id: 'dream', label: 'Dream', css: 'brightness(1.07) saturate(1.3) hue-rotate(10deg)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.45) brightness(.92)' },
];
const PEN_COLORS = ['#ffffff', '#1d1020', '#ff4f8b', '#ffd166', '#5ad1a5', '#4ea8ff', '#9b6bff'];

const FONTS = [
  { id: 'classic', label: 'Classic', css: '600 1em Georgia, "Times New Roman", serif' },
  { id: 'script', label: 'Script', css: '700 1.15em "Dancing Script", "Segoe Script", cursive' },
  { id: 'bold', label: 'Bold', css: '800 1em system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
  { id: 'type', label: 'Typewriter', css: '600 0.95em "Courier New", Courier, monospace' },
];
const COLORS = ['#ffffff', '#1d1020', '#ff6fa5', '#f0507f', '#9b6bff', '#ffd166', '#5ad1a5'];
const SIZE = { emoji: 0.16, text: 0.075, time: 0.07, interactive: 0.042 };      // font size as a share of the story width
const OUT_W = 1080, OUT_H = 1920;
const emOf = (css) => parseFloat(css.match(/(\d*\.?\d+)em/)?.[1] || '1');   // e.g. Script is 1.15em

export function editStory(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const stickers = [];
    let selected = null, seq = 0, done = false;
    let filter = 'normal';
    const strokes = [];              // { color, width, pts: [[x, y], …] } in fractions of the stage
    const prevFocus = document.activeElement;

    const bg = h('img', { class: 'se-bg', src: url, alt: 'Your story photo' });
    const layer = h('div', { style: { position: 'absolute', inset: '0' } });
    const caption = h('input', { class: 'input', maxLength: 200, placeholder: 'Add a caption…', 'aria-label': 'Story caption' });
    const share = h('button', { type: 'button', class: 'btn primary' }, 'Share');
    const tool = (name, label, fn) => h('button', { type: 'button', class: 'se-tool', 'aria-label': label, title: label, onclick: fn }, icon(name));
    const stickerTool = tool('sticker', 'Stickers', () => stickerTray());
    const drawTool = tool('edit', 'Draw', () => drawMode(true));
    const filterTool = tool('palette', 'Filters', () => filterBar());
    const top = h('div', { class: 'se-top' },
      iconBtn('close', 'Cancel', () => finish(null)),
      h('span', { class: 'grow' }),
      tool('text', 'Add text', () => textPanel()),
      stickerTool, drawTool, filterTool);
    const ink = h('canvas', { class: 'se-ink', 'aria-hidden': 'true' });
    const bottom = h('div', { class: 'se-bottom' }, caption, share);
    const stage = h('div', { class: 'se-stage' }, bg, ink, layer, top, bottom);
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
      if (INTERACTIVE.has(st.type) && !st.sid) st.sid = `s${Date.now().toString(36)}${seq}`;
      stickers.push(st);
      st.el = h('div', { class: `sticker ${INTERACTIVE.has(st.type) ? 'interactive' : ''}`, tabindex: '0', role: 'img', 'aria-label': st.type === 'emoji' ? `Sticker ${st.text}` : `${st.type} sticker` });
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
      const el = st.el;
      if (INTERACTIVE.has(st.type)) {
        el.replaceChildren(stickerFace({ ...st.data, type: st.type, id: st.sid }, 'edit'),
          h('button', { type: 'button', class: 'del', 'aria-label': 'Remove sticker', onpointerdown: (e) => e.stopPropagation(), onclick: (e) => { e.stopPropagation(); remove(st); } }, '×'),
          h('span', { class: 'handle', 'aria-hidden': 'true', dataset: { handle: '1' } }, '⤡'));
        el.style.fontSize = `${SIZE.interactive * W()}px`;
        el.style.padding = '0'; el.style.background = 'none';
        place(st);
        return;
      }
      const fs = SIZE[st.type] * W();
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
          if (INTERACTIVE.has(st.type) && st.type !== 'mention') stickerForm(stage, st.type, st.data).then((d) => { if (d) { st.data = d; draw(st); } });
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
      if (drawing || e.target.closest('.sticker, .se-top, .se-bottom, .se-text-panel, .se-pen, .se-filters')) return;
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

    // ---------- sticker tray ----------
    function stickerTray() {
      closePanels();
      const tray = h('div', { class: 'se-text-panel se-tray', role: 'dialog', 'aria-label': 'Stickers' },
        h('div', { class: 'row between' }, h('b', null, 'Stickers'), h('button', { type: 'button', class: 'btn small', onclick: () => tray.remove() }, 'Close')),
        h('div', { class: 'se-tiles' }, STICKER_TILES.map(t => h('button', { type: 'button', class: `se-tile t-${t.type}`, onclick: async (e) => {
          if (t.type === 'emoji') { tray.remove(); openEmojiPicker(stickerTool, (em) => add({ type: 'emoji', text: em })); return; }
          tray.remove();
          if (t.type === 'time') { add({ type: 'time', mode: 0 }); return; }
          if (stickers.some(x => x.type === t.type) && ['poll', 'quiz', 'question', 'slider', 'countdown'].includes(t.type)) { toast('One of each kind per story.'); return; }
          const data = await stickerForm(stage, t.type);
          if (data) add({ type: t.type, data });
          e.preventDefault();
        } }, h('span', { class: 'se-tile-ic' }, icon(t.icon)), h('span', null, t.label)))));
      stage.append(tray);
      popIn(tray, { from: 'translateY(12px)', duration: 180 });
    }
    const closePanels = () => stage.querySelectorAll('.se-text-panel, .se-filters, .se-pen').forEach(x => x.remove());

    // ---------- drawing pen ----------
    let drawing = false;
    function sizeInk() {
      const dpr = Math.min(2, devicePixelRatio || 1);
      ink.width = Math.round(W() * dpr); ink.height = Math.round(H() * dpr);
      paintInk();
    }
    function paintInk(ctx = ink.getContext('2d'), w = ink.width, hh = ink.height) {
      ctx.clearRect(0, 0, w, hh);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const s of strokes) {
        ctx.strokeStyle = s.color; ctx.lineWidth = s.width * w;
        ctx.beginPath();
        s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * w, y * hh) : ctx.moveTo(x * w, y * hh)));
        if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] * w + 0.1, s.pts[0][1] * hh);
        ctx.stroke();
      }
    }
    function drawMode(on) {
      closePanels();
      drawing = on;
      root.classList.toggle('drawing', on);
      if (!on) return;
      let color = '#ffffff', width = 0.012;
      const undo = h('button', { type: 'button', class: 'btn small', onclick: () => { strokes.pop(); paintInk(); } }, icon('undo'), 'Undo');
      const sizes = h('input', { type: 'range', min: '0.004', max: '0.04', step: '0.002', value: String(width), 'aria-label': 'Pen size', oninput: (e) => { width = Number(e.target.value); } });
      const colors = h('div', { class: 'se-colors', role: 'group', 'aria-label': 'Pen colour' }, PEN_COLORS.map(c => h('button', { type: 'button', dataset: { c }, 'aria-pressed': String(c === color), style: { background: c }, 'aria-label': `Colour ${c}`,
        onclick: () => { color = c; colors.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.c === c))); } })));
      const pen = h('div', { class: 'se-pen' }, h('div', { class: 'row between' }, undo, h('b', null, 'Draw'), h('button', { type: 'button', class: 'btn small primary', onclick: () => drawMode(false) }, 'Done')), colors, sizes);
      stage.append(pen);
      let cur = null;
      ink.onpointerdown = (e) => {
        if (!drawing) return;
        ink.setPointerCapture(e.pointerId);
        const r = ink.getBoundingClientRect();
        cur = { color, width, pts: [[(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]] };
        strokes.push(cur); paintInk();
      };
      ink.onpointermove = (e) => {
        if (!cur) return;
        const r = ink.getBoundingClientRect();
        cur.pts.push([(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]);
        paintInk();
      };
      ink.onpointerup = ink.onpointercancel = () => { cur = null; };
    }

    // ---------- filters ----------
    function filterBar() {
      closePanels(); drawMode(false);
      const row = h('div', { class: 'se-filters', role: 'radiogroup', 'aria-label': 'Photo filter' },
        FILTERS.map(f => h('button', { type: 'button', role: 'radio', 'aria-checked': String(f.id === filter), class: 'se-filter', onclick: () => {
          filter = f.id; bg.style.filter = f.css === 'none' ? '' : f.css;
          row.querySelectorAll('.se-filter').forEach(b => b.setAttribute('aria-checked', String(b.dataset.f === filter)));
        }, dataset: { f: f.id } },
          h('img', { src: url, alt: '', style: { filter: f.css } }), h('span', null, f.label))),
        h('button', { type: 'button', class: 'btn small primary se-filters-done', onclick: () => row.remove() }, 'Done'));
      stage.append(row);
      popIn(row, { from: 'translateY(10px)', duration: 160 });
    }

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
      const f = FILTERS.find(x => x.id === filter);
      const canFilter = 'filter' in ctx;
      if (f.css !== 'none' && canFilter) ctx.filter = f.css;
      ctx.drawImage(bg, (OUT_W - iw * s) / 2, (OUT_H - ih * s) / 2, iw * s, ih * s);
      ctx.filter = 'none';
      if (f.css !== 'none' && !canFilter) applyMatrix(ctx, f.id);
      if (strokes.length) {
        const off = document.createElement('canvas'); off.width = OUT_W; off.height = OUT_H;
        paintInk(off.getContext('2d'), OUT_W, OUT_H);
        ctx.drawImage(off, 0, 0);
      }
      for (const st of stickers) {
        if (INTERACTIVE.has(st.type)) continue;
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
        const interactive = stickers.filter(x => INTERACTIVE.has(x.type));
        const out = stickers.length || strokes.length || filter !== 'normal' ? await render() : file;
        // Interactive stickers need the 9:16 picture, so their places match for every viewer.
        const saved = interactive.map(x => ({ id: x.sid, type: x.type, x: +x.x.toFixed(4), y: +x.y.toFixed(4), scale: +x.scale.toFixed(3), rot: +x.rot.toFixed(3), ...x.data }));
        finish({ file: out, caption: caption.value.trim(), stickers: saved });
      } catch { share.disabled = false; share.textContent = 'Share'; }
    };

    // ---------- open / close ----------
    const onKey = (e) => { if (e.key === 'Escape' && !root.querySelector('.se-text-panel, .se-filters, .se-pen') && !document.querySelector('.popover')) finish(null); };
    const onResize = () => { stickers.forEach(draw); sizeInk(); };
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
    requestAnimationFrame(sizeInk);
    share.focus();
  });
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// Colour matrices for browsers whose canvas can't use CSS filters (close to the CSS look).
const MATRIX = {
  warm: [1.15, 0.1, 0, 0, 8, 0.05, 1.05, 0, 0, 4, 0, 0, 0.9, 0, 0],
  cool: [0.92, 0, 0.05, 0, 0, 0, 1.02, 0.05, 0, 2, 0.05, 0.05, 1.12, 0, 8],
  vivid: [1.4, -0.2, -0.2, 0, 0, -0.2, 1.4, -0.2, 0, 0, -0.2, -0.2, 1.4, 0, 0],
  fade: [0.8, 0.05, 0.05, 0, 30, 0.05, 0.8, 0.05, 0, 30, 0.05, 0.05, 0.8, 0, 30],
  mono: [0.33, 0.56, 0.11, 0, -10, 0.33, 0.56, 0.11, 0, -10, 0.33, 0.56, 0.11, 0, -10],
  dream: [1.1, 0.05, 0.05, 0, 10, 0.05, 1.05, 0.1, 0, 10, 0.1, 0.05, 1.12, 0, 14],
  noir: [0.45, 0.75, 0.15, 0, -45, 0.45, 0.75, 0.15, 0, -45, 0.45, 0.75, 0.15, 0, -45],
};
function applyMatrix(ctx, id) {
  const m = MATRIX[id]; if (!m) return;
  const img = ctx.getImageData(0, 0, OUT_W, OUT_H), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2];
    d[i] = m[0] * r + m[1] * g + m[2] * b + m[4];
    d[i + 1] = m[5] * r + m[6] * g + m[7] * b + m[9];
    d[i + 2] = m[10] * r + m[11] * g + m[12] * b + m[14];
  }
  ctx.putImageData(img, 0, 0);
}
function contrast(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#1d1020' : '#ffffff';
}
function roundRect(ctx, x, y, w, hgt, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + hgt, r); ctx.arcTo(x + w, y + hgt, x, y + hgt, r);
  ctx.arcTo(x, y + hgt, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
