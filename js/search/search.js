// Search members by name (shows everyone when the box is empty).
import { sb, q } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h, topbar, spinner, empty, errorBox, debounce } from '../core/ui.js';
import { avatar } from '../storage/media.js';

const ROLE = { owner: 'Home owner 🏡', partner: 'Partner 💞' };

export default async function render(root) {
  const input = h('input', { class: 'input', type: 'search', id: 'search-input', placeholder: 'Search members…', autocomplete: 'off', maxLength: 40, 'aria-label': 'Search members by name', enterKeyHint: 'search' });
  root.append(topbar({ title: input }));
  const results = h('div', { role: 'list', 'aria-live': 'polite', 'aria-label': 'Members' });
  root.append(results);

  let seq = 0;
  async function search() {
    const term = input.value.trim();
    const mySeq = ++seq;
    results.replaceChildren(spinner());
    try {
      let query = sb.from('profiles').select('id,display_name,avatar_path,bio,role').eq('status', 'approved').order('display_name').limit(50);
      if (term) query = query.ilike('display_name', `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
      const rows = await q(() => query, { retry: true });
      if (mySeq !== seq) return;
      rows.forEach(rememberProfile);
      if (!rows.length) { results.replaceChildren(empty('🔍', 'No one found', `Nobody called “${term}” lives here yet.`)); return; }
      results.replaceChildren(...rows.map(p => h('a', { class: 'list-item', href: `#/profile/${p.id}`, role: 'listitem' },
        h('div', { class: 'avatar-wrap' }, avatar(p, 48), state.online.has(p.id) ? h('span', { class: 'online-dot', title: 'Online' }) : null),
        h('div', { class: 'grow' },
          h('div', { class: 'name' }, p.display_name, p.id === state.me.id ? h('span', { class: 'muted' }, ' (you)') : null),
          h('div', { class: 'sub ellipsis' }, ROLE[p.role] || p.bio || 'Member')))));
    } catch (e) { if (mySeq === seq) results.replaceChildren(errorBox(e, search)); }
  }
  input.addEventListener('input', debounce(search, 250));
  search();
  input.focus();
}
