// Full emoji picker: search, all categories, recently used.
// Opens as a small pop-up next to the button that opened it.
import { h, icon, popover } from './ui.js';

const GROUPS = [
  { id: 'recent', icon: 'history', label: 'Recently used' },
  { id: 0, icon: 'smile', label: 'Smileys & emotion' },
  { id: 1, icon: 'user', label: 'People & body' },
  { id: 3, icon: 'leaf', label: 'Animals & nature' },
  { id: 4, icon: 'gift', label: 'Food & drink' },
  { id: 5, icon: 'globe', label: 'Travel & places' },
  { id: 6, icon: 'star', label: 'Activities' },
  { id: 7, icon: 'sun', label: 'Objects' },
  { id: 8, icon: 'heart', label: 'Symbols' },
  { id: 9, icon: 'flag', label: 'Flags' },
];
const RECENT_KEY = 'olh-recent-emoji';
const DEFAULT_RECENT = ['❤️', '😂', '🥰', '😍', '😭', '🥺', '💕', '✨', '🔥', '👍', '🙏', '😘'];

export function recentEmoji() {
  try { const r = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]'); return r.length ? r : DEFAULT_RECENT; } catch { return DEFAULT_RECENT; }
}
export function rememberEmoji(e) {
  try {
    const r = recentEmoji().filter(x => x !== e);
    r.unshift(e);
    localStorage.setItem(RECENT_KEY, JSON.stringify(r.slice(0, 32)));
  } catch {}
}

let dataPromise = null;
const loadData = () => (dataPromise ||= import('./emoji-data.js').then(m => m.EMOJI));

/**
 * Opens the picker next to `anchor`. onPick(emoji) is called for each pick.
 * keepOpen: stay open after a pick (good for typing several emojis).
 */
export function openEmojiPicker(anchor, onPick, { keepOpen = false } = {}) {
  let tab = 'recent';
  const search = h('input', { class: 'ep-search', type: 'search', placeholder: 'Search emoji', 'aria-label': 'Search emoji', autocomplete: 'off' });
  const grid = h('div', { class: 'ep-grid', role: 'grid', 'aria-label': 'Emoji' }, h('div', { class: 'ep-empty' }, 'Loading…'));
  const tabs = h('div', { class: 'ep-tabs', role: 'tablist', 'aria-label': 'Emoji categories' },
    GROUPS.map(g => h('button', { type: 'button', role: 'tab', title: g.label, 'aria-label': g.label, 'aria-selected': String(g.id === tab), dataset: { g: String(g.id) },
      onclick: () => { tab = g.id; search.value = ''; draw(); } }, icon(g.icon))));

  let close;
  const pick = (e) => {
    rememberEmoji(e);
    onPick(e);
    if (!keepOpen) close();
  };

  async function draw() {
    const all = await loadData();
    const term = search.value.trim().toLowerCase();
    tabs.querySelectorAll('button').forEach(b => b.setAttribute('aria-selected', String(!term && b.dataset.g === String(tab))));
    let list;
    if (term) {
      const words = term.split(/\s+/);
      list = all.filter(([, name]) => words.every(w => name.includes(w))).slice(0, 160).map(x => x[0]);
    } else if (tab === 'recent') list = recentEmoji();
    else list = all.filter(x => x[2] === tab).map(x => x[0]);
    const label = term ? `Results for “${search.value.trim()}”` : GROUPS.find(g => g.id === tab).label;
    grid.replaceChildren(h('div', { class: 'ep-label' }, label),
      ...(list.length ? list.map(e => h('button', { type: 'button', 'aria-label': e, onclick: () => pick(e) }, e))
        : [h('div', { class: 'ep-empty' }, 'No emoji found')]));
    grid.scrollTop = 0;
  }
  search.addEventListener('input', () => draw());
  // Arrow keys move between emojis.
  grid.addEventListener('keydown', (e) => {
    const btns = [...grid.querySelectorAll('button')];
    const i = btns.indexOf(document.activeElement);
    if (i < 0) return;
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 8, ArrowUp: -8 }[e.key];
    if (step) { e.preventDefault(); btns[Math.max(0, Math.min(btns.length - 1, i + step))].focus(); }
  });

  const pop = popover(anchor, (c) => { close = c; return h('div', { class: 'emoji-picker' }, search, tabs, grid); },
    { label: 'Emoji picker', className: 'emoji-pop', autoFocus: matchMedia('(pointer: fine)').matches });
  close = pop.close;
  draw();
  return pop;
}
