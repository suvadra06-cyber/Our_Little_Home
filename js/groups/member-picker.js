// Pick one or more approved members (used by new chat, new group, add people).
import { sb, q } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h, spinner, errorBox, debounce } from '../core/ui.js';
import { avatar } from '../storage/media.js';

/**
 * single: tap a person → onPick([person])
 * multi:  checkboxes; read the selection with picker.selected()
 * exclude: ids to hide (yourself is always hidden)
 */
export function memberPicker({ single = false, exclude = [], onPick, onChange } = {}) {
  const chosen = new Map();
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search…', 'aria-label': 'Search members', style: { margin: '0 16px 8px', width: 'calc(100% - 32px)' } });
  const list = h('div', { role: single ? 'list' : 'group', 'aria-label': 'Members' }, spinner());
  const el = h('div', null, search, list);
  let all = [];

  function draw() {
    const t = search.value.trim().toLowerCase();
    const rows = all.filter(p => !t || p.display_name.toLowerCase().includes(t));
    if (!rows.length) { list.replaceChildren(h('p', { class: 'center muted', style: { padding: '16px' } }, all.length ? 'No match.' : 'No other members yet.')); return; }
    list.replaceChildren(...rows.map(p => {
      const sub = h('div', { class: 'sub' }, state.online.has(p.id) ? 'Online' : '');
      if (single) {
        return h('button', { type: 'button', class: 'list-item', role: 'listitem', onclick: () => onPick?.([p]) },
          avatar(p, 44), h('div', { class: 'grow' }, h('div', { class: 'name' }, p.display_name), sub));
      }
      const id = `mp-${p.id}`;
      const cb = h('input', { type: 'checkbox', id, checked: chosen.has(p.id), class: 'switch' });
      cb.onchange = () => { cb.checked ? chosen.set(p.id, p) : chosen.delete(p.id); onChange?.([...chosen.values()]); };
      return h('label', { class: 'list-item', for: id }, avatar(p, 44), h('div', { class: 'grow' }, h('div', { class: 'name' }, p.display_name), sub), cb);
    }));
  }

  (async () => {
    try {
      const rows = await q(() => sb.from('profiles').select('id,display_name,avatar_path,role').eq('status', 'approved').order('display_name').limit(200), { retry: true });
      rows.forEach(rememberProfile);
      all = rows.filter(p => p.id !== state.me.id && !exclude.includes(p.id));
      draw();
    } catch (e) { list.replaceChildren(errorBox(e)); }
  })();
  search.addEventListener('input', debounce(draw, 120));

  el.selected = () => [...chosen.values()];
  return el;
}
