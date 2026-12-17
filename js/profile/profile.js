// Profile: avatar, name, bio, number of posts and a grid of their posts.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, on, rememberProfile } from '../core/store.js';
import { h, icon, topbar, spinner, empty, errorBox, busy } from '../core/ui.js';
import { avatar, mediaImg } from '../storage/media.js';
import { go } from '../core/router.js';

const PAGE = 24;
const ROLE_LABEL = { owner: 'Home owner 🏡', partner: 'Partner 💞' };

export default async function render(root, params) {
  const id = params.id || state.me.id;
  const mine = id === state.me.id;

  const actions = mine ? [h('a', { class: 'icon-btn', href: '#/settings', 'aria-label': 'Settings' }, icon('settings'))] : [];
  const titleEl = h('h1', null, mine ? 'Your profile' : 'Profile');
  root.append(topbar({ title: titleEl, back: !mine, actions }));
  const body = h('div', null, spinner());
  root.append(body);

  let profile, count;
  try {
    [profile, count] = await Promise.all([
      q(() => sb.from('profiles').select('id,display_name,avatar_path,bio,role,created_at').eq('id', id).maybeSingle(), { retry: true }),
      sb.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', id).then((r) => r.count ?? 0, () => 0),
    ]);
  } catch (e) { body.replaceChildren(errorBox(e, () => { root.replaceChildren(); render(root, params); })); return; }
  if (!profile) { body.replaceChildren(empty('🫥', 'Member not found', 'They may not be a member any more.')); return; }
  rememberProfile(profile);
  titleEl.textContent = profile.display_name;

  const head = h('section', { class: 'profile-head' },
    avatar(profile, 88),
    h('div', null,
      h('h2', null, profile.display_name),
      ROLE_LABEL[profile.role] ? h('span', { class: 'pill', style: { margin: '4px 0' } }, ROLE_LABEL[profile.role]) : null,
      h('div', { class: 'profile-stats' }, h('span', null, h('b', null, count.toLocaleString()), count === 1 ? ' post' : ' posts'),
        h('span', null, 'since ', new Date(profile.created_at).toLocaleDateString(undefined, { month: 'short', year: 'numeric' })))));
  const bio = profile.bio ? h('p', { class: 'profile-bio' }, profile.bio) : null;

  const msgBtn = h('button', { type: 'button', class: 'btn primary' }, icon('comment'), 'Message');
  msgBtn.onclick = () => busy(msgBtn, async () => { const conv = await rpc('get_or_create_dm', { p_other: id }); go(`/chat/${conv}`); });
  const actionsRow = h('div', { class: 'profile-actions' },
    mine ? h('a', { class: 'btn', href: '#/settings' }, 'Edit profile') : msgBtn,
    mine ? h('a', { class: 'btn', href: '#/new' }, '+ New post') : null);

  const grid = h('div', { class: 'grid', 'aria-label': `Posts by ${profile.display_name}` });
  const status = h('div');
  const sentinel = h('div', { class: 'sentinel' });
  body.replaceChildren(head, bio || '', actionsRow, grid, status, sentinel);

  let posts = [], done = false, loading = false;
  async function more() {
    if (done || loading) return;
    loading = true; status.replaceChildren(spinner());
    try {
      const last = posts[posts.length - 1];
      const page = await read('feed', { p_author: id, p_limit: PAGE, p_before: last?.created_at ?? null, p_before_id: last?.id ?? null });
      posts.push(...page);
      if (page.length < PAGE) done = true;
      page.forEach(p => grid.append(h('a', { href: `#/post/${p.id}`, 'aria-label': p.caption ? `Post: ${p.caption.slice(0, 60)}` : 'Post' },
        mediaImg({ path: p.images[0]?.path, thumb: p.images[0]?.thumb_path, blur: p.images[0]?.blur, preferThumb: true, alt: '' }),
        p.images.length > 1 ? icon('multi', 'multi') : null)));
      status.replaceChildren();
      if (!posts.length) status.replaceChildren(empty('📷', mine ? 'Share your first photo' : 'No posts yet', mine ? 'Your posts will show up here.' : null,
        mine ? h('a', { class: 'btn primary', href: '#/new' }, 'Add a post') : null));
    } catch (e) { status.replaceChildren(errorBox(e, () => { loading = false; more(); })); }
    finally { loading = false; }
  }
  const io = new IntersectionObserver((es) => es[0].isIntersecting && more(), { rootMargin: '800px' });
  io.observe(sentinel);
  const off = on('post-deleted', (p) => { const a = grid.querySelector(`a[href="#/post/${p.id}"]`); a?.remove(); });
  return () => { io.disconnect(); off(); };
}

