// Followers / following lists. On my own followers list: pending requests (Accept / Decline) and Remove.
import { read, rpc } from '../core/supa.js';
import { state, getProfiles } from '../core/store.js';
import { h, topbar, spinner, empty, errorBox, busy, toast, debounce, personLink } from '../core/ui.js';
import { avatar } from '../storage/media.js';

export default async function render(root, { id, list }) {
  const kind = list === 'following' ? 'following' : 'followers';
  const mine = id === state.me.id;
  const [person] = await getProfiles([id]).catch(() => []);
  const tabs = h('div', { class: 'seg', role: 'tablist' },
    ['followers', 'following'].map(k => h('a', { role: 'tab', href: `#/people/${id}/${k}`, 'aria-selected': String(k === kind) }, k === 'followers' ? 'Followers' : 'Following')));
  root.append(topbar({ title: person?.display_name || (kind === 'followers' ? 'Followers' : 'Following'), back: true }),
    h('div', { class: 'section', style: { paddingBottom: 0 } }, tabs));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search', 'aria-label': 'Search this list' });
  const box = h('div', { role: 'list' }, spinner());
  root.append(h('div', { class: 'section', style: { paddingBottom: '4px' } }, search), box);

  let rows = [];
  try { rows = await read('follow_list', { p_user: id, p_kind: kind }); }
  catch (e) { box.replaceChildren(errorBox(e)); return; }

  const draw = () => {
    const t = search.value.trim().toLowerCase();
    const shown = rows.filter(r => !t || r.display_name.toLowerCase().includes(t));
    const pending = mine && kind === 'followers' ? shown.filter(r => r.status === 'pending') : [];
    const rest = shown.filter(r => !pending.includes(r));
    if (!shown.length) { box.replaceChildren(empty('users', t ? 'No match' : kind === 'followers' ? 'No followers yet' : 'Not following anyone yet')); return; }
    box.replaceChildren(...[
      pending.length ? h('h3', { class: 'section-title' }, 'Follow requests') : null,
      ...pending.map(r => row(r, [
        btn('Accept', 'primary', async () => { await rpc('respond_follow', { p_follower: r.id, p_accept: true }); r.status = 'accepted'; toast(`${r.display_name} can now see your posts`); draw(); }),
        btn('Decline', 'soft', async () => { await rpc('respond_follow', { p_follower: r.id, p_accept: false }); rows = rows.filter(x => x !== r); draw(); }),
      ])),
      pending.length && rest.length ? h('h3', { class: 'section-title' }, 'Followers') : null,
      ...rest.map(r => row(r, actionsFor(r)))].filter(Boolean));
  };
  const btn = (label, cls, fn) => { const b = h('button', { type: 'button', class: `btn small ${cls}` }, label); b.onclick = () => busy(b, fn); return b; };
  const row = (r, actions) => h('div', { class: 'list-item', role: 'listitem' },
    personLink(r.id, avatar(r, 44), { label: r.display_name }),
    h('div', { class: 'grow' }, personLink(r.id, h('div', { class: 'name' }, r.display_name)), r.bio ? h('div', { class: 'sub ellipsis' }, r.bio) : null),
    ...actions);
  function actionsFor(r) {
    if (r.id === state.me.id) return [];
    if (mine && kind === 'followers') return [btn('Remove', 'soft', async () => { await rpc('remove_follower', { p_follower: r.id }); rows = rows.filter(x => x !== r); toast('Removed'); draw(); })];
    if (r.i_follow) return [btn('Following', 'soft', async () => { await rpc('unfollow_user', { p_user: r.id }); r.i_follow = false; draw(); })];
    return [btn('Follow', 'primary', async () => { const st = await rpc('follow_user', { p_user: r.id }); r.i_follow = st === 'accepted'; if (st === 'pending') toast('Request sent'); draw(); })];
  }
  search.addEventListener('input', debounce(draw, 120));
  draw();
}
