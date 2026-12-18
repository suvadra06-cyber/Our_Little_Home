// Chat themes: one theme per chat, the same for everyone in it.
// Long-press (or right-click) the empty chat background → this picker.
// Presets are Orbi's own designs; "Custom" lets you pick two colours or your own photo.
import { rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, icon, popover, toast, toastError, busy } from '../core/ui.js';
import { pickFiles, uploadPhotos, signedUrl } from '../storage/media.js';

// bg: chat background · mine / mineInk: my bubbles · them / themInk: their bubbles
export const THEMES = [
  { id: 'default', name: 'Orbi', swatch: 'var(--accent)' },
  { id: 'dusk', name: 'Dusk', bg: 'linear-gradient(165deg,#2b1b47 0%,#5b2a5e 55%,#a34a62 100%)', mine: 'linear-gradient(135deg,#ff8a7a,#ff5c8a)', mineInk: '#fff', them: 'rgba(255,255,255,.14)', themInk: '#fff', dark: true },
  { id: 'lagoon', name: 'Lagoon', bg: 'linear-gradient(170deg,#dff7f3 0%,#c4ecf2 60%,#b7dcf5 100%)', mine: 'linear-gradient(135deg,#0f9e9a,#1677c9)', mineInk: '#fff', them: '#ffffff', themInk: '#0d2c3a' },
  { id: 'meadow', name: 'Meadow', bg: 'radial-gradient(circle at 20% 15%,#f3fbe6 0,transparent 40%),radial-gradient(circle at 85% 80%,#e3f4d3 0,transparent 45%),#eef7e4', mine: '#3f8f4a', mineInk: '#fff', them: '#ffffff', themInk: '#1f3320' },
  { id: 'citrus', name: 'Citrus', bg: 'linear-gradient(160deg,#fff6d8 0%,#ffe3b8 100%)', mine: 'linear-gradient(135deg,#ff9f1c,#f25c05)', mineInk: '#fff', them: '#ffffff', themInk: '#3a2408' },
  { id: 'midnight', name: 'Midnight', bg: 'radial-gradient(1.5px 1.5px at 20% 30%,#fff8 50%,transparent 51%),radial-gradient(1px 1px at 70% 60%,#fff6 50%,transparent 51%),radial-gradient(1.2px 1.2px at 40% 80%,#fff5 50%,transparent 51%),linear-gradient(180deg,#0b1430,#142a55)', mine: 'linear-gradient(135deg,#6a7dff,#9b5cff)', mineInk: '#fff', them: 'rgba(255,255,255,.12)', themInk: '#eef1ff', dark: true },
  { id: 'paper', name: 'Paper', bg: 'radial-gradient(#d9cdb8 1px,transparent 1px) 0 0/18px 18px,#f7f1e6', mine: '#7a5c3e', mineInk: '#fff', them: '#fffdf8', themInk: '#3b2d20' },
  { id: 'bloom', name: 'Bloom', bg: 'radial-gradient(circle at 15% 20%,#ffd6e7 0,transparent 30%),radial-gradient(circle at 80% 30%,#ffe4d1 0,transparent 30%),radial-gradient(circle at 50% 90%,#f2dcff 0,transparent 35%),#fff5f9', mine: 'linear-gradient(135deg,#ff6fa7,#c86bff)', mineInk: '#fff', them: '#ffffff', themInk: '#3d1830' },
  { id: 'slate', name: 'Slate', bg: '#20242b', mine: '#e8eaee', mineInk: '#14171c', them: '#323843', themInk: '#e8eaee', dark: true },
];

const isHex = (v) => /^#[0-9a-f]{6}$/i.test(v || '');
/** Readable text on a colour. */
function inkFor(hex) {
  const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150 ? '#15171b' : '#ffffff';
}

/** Applies a chat's theme to the chat element (CSS variables only; no layout work). */
export async function applyTheme(el, theme) {
  const t = theme?.id === 'custom' ? custom(theme) : THEMES.find(x => x.id === theme?.id);
  for (const k of ['--chat-bg', '--chat-mine', '--chat-mine-ink', '--chat-them', '--chat-them-ink']) el.style.removeProperty(k);
  el.classList.remove('themed', 'theme-dark');
  if (!t || t.id === 'default') return;
  el.classList.add('themed');
  if (t.dark) el.classList.add('theme-dark');
  el.style.setProperty('--chat-bg', t.bg);
  el.style.setProperty('--chat-mine', t.mine); el.style.setProperty('--chat-mine-ink', t.mineInk);
  el.style.setProperty('--chat-them', t.them); el.style.setProperty('--chat-them-ink', t.themInk);
  if (theme.bg_path) {
    try {
      const url = await signedUrl(theme.bg_path);
      el.style.setProperty('--chat-bg', `linear-gradient(rgba(0,0,0,.18),rgba(0,0,0,.18)),url("${url}") center/cover fixed`);
    } catch {}
  }
}

function custom(theme) {
  const bg = isHex(theme.bg) ? theme.bg : '#f3f0ff', mine = isHex(theme.bubble) ? theme.bubble : '#7b61ff';
  const dark = inkFor(bg) === '#ffffff' || !!theme.bg_path;
  return { id: 'custom', bg, mine, mineInk: inkFor(mine), them: dark ? 'rgba(255,255,255,.16)' : '#ffffff', themInk: dark ? '#fff' : '#15171b', dark };
}

/** The picker pop-up. onPicked(theme) is called after it is saved for everyone. */
export function themePicker(point, conv, onPicked) {
  const current = conv.theme?.id || 'default';
  popover(point, (close) => {
    const save = (theme, btn) => busy(btn, async () => {
      try { await rpc('set_chat_theme', { p_conv: conv.id, p_theme: theme }); }
      catch (e) { toastError(e); return; }
      conv.theme = theme?.id === 'default' ? null : theme;
      close(); onPicked?.(conv.theme);
      toast('Theme changed for everyone in this chat');
    });
    const grid = h('div', { class: 'theme-grid', role: 'radiogroup', 'aria-label': 'Chat theme' },
      THEMES.map(t => {
        const b = h('button', { type: 'button', role: 'radio', class: 'theme-sw', 'aria-checked': String(t.id === current), 'aria-label': t.name },
          h('span', { class: 'sw', style: { background: t.bg || 'var(--surface-2)' } },
            h('i', { class: 'b1', style: { background: t.them || 'var(--bubble-them)' } }),
            h('i', { class: 'b2', style: { background: t.mine || t.swatch } })),
          h('span', { class: 'nm' }, t.name));
        b.onclick = () => save(t.id === 'default' ? { id: 'default' } : { id: t.id, name: t.name }, b);
        return b;
      }));
    // Custom: background + bubble colour, or a photo
    const bgIn = h('input', { type: 'color', value: conv.theme?.id === 'custom' && isHex(conv.theme.bg) ? conv.theme.bg : '#f3f0ff', 'aria-label': 'Background colour' });
    const buIn = h('input', { type: 'color', value: conv.theme?.id === 'custom' && isHex(conv.theme.bubble) ? conv.theme.bubble : '#7b61ff', 'aria-label': 'Bubble colour' });
    const apply = h('button', { type: 'button', class: 'btn small primary' }, 'Use colours');
    apply.onclick = () => save({ id: 'custom', name: 'custom colours', bg: bgIn.value, bubble: buIn.value }, apply);
    const photo = h('button', { type: 'button', class: 'btn small soft' }, icon('image'), 'Photo');
    photo.onclick = async () => {
      const [f] = await pickFiles();
      if (!f) return;
      let up;
      try { [up] = await uploadPhotos([f], `chat/${conv.id}/${state.me.id}`); } catch (e) { toastError(e); return; }
      await save({ id: 'custom', name: 'a photo', bg: '#222222', bubble: buIn.value, bg_path: up.path }, photo);
    };
    return h('div', { class: 'theme-picker' },
      h('div', { class: 'tp-head' }, icon('palette'), h('b', null, 'Chat theme'), h('span', { class: 'muted small' }, 'Everyone in this chat sees it')),
      grid,
      h('div', { class: 'tp-custom' },
        h('span', { class: 'muted small grow' }, 'Custom'),
        h('label', { class: 'color-dot' }, bgIn, h('span', null, 'Back')),
        h('label', { class: 'color-dot' }, buIn, h('span', null, 'Bubble')),
        apply, photo));
  }, { label: 'Chat theme', className: 'theme-pop' });
}
