// Search + Explore. Empty box → Explore (popular posts and reels from others, people to follow).
// Typing → people by name.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h, icon, topbar, spinner, empty, errorBox, debounce, busy, toast } from '../core/ui.js';
import { avatar } from '../storage/media.js';
import { tile } from '../profile/profile.js';

const ROLE = { owner: 'Owner', partner: 'Partner' };
const PAGE = 30;

export default async function render(root) {
  const input = h('input', { class: 'input search-box', type: 'search', id: 'search-input', placeholder: 'Search people', autocomplete: 'off', maxLength: 40, 'aria-label': 'Search people by name', enterKeyHint: 'search' });
  root.append(topbar({ title: h('div', { class: 'search-wrap grow' }, icon('search', 'search-ic'), input) }));
  const results = h('div', { role: 'list', 'aria-live': 'polite', 'aria-label': 'People', hidden: true });
  const explore = h('div', { class: 'explore' });
  root.append(results, explore);

  let seq = 0;
  async function search() {
    const term = input.value.trim();
    results.hidden = !term; explore.hidden = !!term;
    if (!term) return;
    const mySeq = ++seq;
    results.replaceChildren(spinner());
    try {
      const query = sb.from('profiles').select('id,display_name,avatar_path,bio,role').eq('status', 'approved').order('display_name').limit(50)
        .ilike('display_name', `%${term.replace(/[\\%_]/g, (c) => '\\' + c)}%`);
      const rows = await q(() => query, { retry: true });
      if (mySeq !== seq) return;
      rows.forEach(rememberProfile);
      if (!rows.length) { results.replaceChildren(empty('search', 'No one found', `Nobody called “${term}” here yet.`)); return; }
      results.replaceChildren(...rows.map(personRow));
    } catch (e) { if (mySeq === seq) results.replaceChildren(errorBox(e, search)); }
  }
  input.addEventListener('input', debounce(search, 250));

  // ---- Explore ----
  const people = h('div', { class: 'suggest-row', role: 'list', 'aria-label': 'People you may know' });
  const grid = h('div', { class: 'grid explore-grid', 'aria-label': 'Explore' });
  const status = h('div');
  const sentinel = h('div', { class: 'sentinel' });
  explore.append(
    h('div', { class: 'explore-links' },
      h('a', { class: 'chip-link', href: '#/reels' }, icon('reels'), 'Reels'),
      h('a', { class: 'chip-link', href: '#/albums' }, icon('album'), 'Shared albums'),
      h('a', { class: 'chip-link', href: '#/memories' }, icon('history'), 'On this day')),
    h('h3', { class: 'section-title' }, 'People to follow'), people,
    h('h3', { class: 'section-title' }, 'Explore'), grid, status, sentinel);

  loadPeople();
  async function loadPeople() {
    try {
      const rows = await q(() => sb.from('profiles').select('id,display_name,avatar_path,bio,role').eq('status', 'approved').neq('id', state.me.id).order('created_at', { ascending: false }).limit(30), { retry: true });
      const followed = new Set((await q(() => sb.from('follows').select('followee_id').eq('follower_id', state.me.id), { retry: true }).catch(() => [])).map(r => r.followee_id));
      const list = rows.filter(r => !followed.has(r.id)).slice(0, 12);
      list.forEach(rememberProfile);
      people.replaceChildren(...(list.length ? list.map(suggestCard) : [h('p', { class: 'muted small', style: { padding: '0 16px' } }, "You're following everyone here.")]));
    } catch { people.hidden = true; }
  }

  let offset = 0, done = false, loading = false;
  async function more() {
    if (done || loading || !explore.isConnected) return;
    loading = true; status.replaceChildren(spinner());
    try {
      const rows = await read('explore', { p_limit: PAGE, p_offset: offset });
      offset += rows.length;
      if (rows.length < PAGE) done = true;
      rows.forEach((p, i) => { const t = tile(p); if ((grid.children.length + i) % 10 === 2) t.classList.add('tall'); grid.append(t); });
      status.replaceChildren();
      if (!grid.children.length) status.replaceChildren(empty('explore', 'Nothing to explore yet', 'Posts from other people will show up here.'));
    } catch (e) { status.replaceChildren(errorBox(e, () => { loading = false; more(); })); }
    finally { loading = false; }
  }
  const io = new IntersectionObserver((es) => es[0].isIntersecting && !explore.hidden && more(), { rootMargin: '900px' });
  io.observe(sentinel);
  if (location.hash.startsWith('#/search')) input.focus({ preventScroll: true });
  return () => io.disconnect();
}

function personRow(p) {
  return h('a', { class: 'list-item', href: `#/profile/${p.id}`, role: 'listitem' },
    h('div', { class: 'avatar-wrap' }, avatar(p, 48), state.online.has(p.id) ? h('span', { class: 'online-dot', title: 'Online' }) : null),
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, p.display_name, p.id === state.me.id ? h('span', { class: 'muted' }, ' (you)') : null),
      h('div', { class: 'sub ellipsis' }, ROLE[p.role] || p.bio || 'Member')));
}

function suggestCard(p) {
  const btn = h('button', { type: 'button', class: 'btn small primary' }, 'Follow');
  btn.onclick = async (e) => {
    e.preventDefault();
    const st = await busy(btn, () => rpc('follow_user', { p_user: p.id }));
    if (!st) return;
    btn.textContent = st === 'pending' ? 'Requested' : 'Following'; btn.className = 'btn small soft'; btn.disabled = true;
    if (st === 'pending') toast('Request sent');
  };
  return h('a', { class: 'suggest-card', href: `#/profile/${p.id}`, role: 'listitem' },
    avatar(p, 64), h('b', { class: 'ellipsis' }, p.display_name), h('span', { class: 'muted small ellipsis' }, ROLE[p.role] || 'Member'), btn);
}
