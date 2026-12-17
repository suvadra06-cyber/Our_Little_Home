// Home feed: stories at the top, posts newest first, more load as you scroll.
import { read } from '../core/supa.js';
import { state, on, isUsMember } from '../core/store.js';
import { h, icon, topbar, spinner, empty, errorBox } from '../core/ui.js';
import { postCard } from './post-card.js';
import { storiesTray } from '../stories/stories.js';

const PAGE = 8;
// Kept between visits so going "back" to the feed is instant.
const cache = { posts: [], done: false, loadedAt: 0 };
export function invalidateFeed() { cache.posts = []; cache.done = false; cache.loadedAt = 0; }
// Keep the cached list in step with edits made on other screens.
on('post-deleted', (p) => { cache.posts = cache.posts.filter(x => x.id !== p.id); });
on('post-changed', (p) => { const i = cache.posts.findIndex(x => x.id === p.id); if (i >= 0) cache.posts[i] = { ...cache.posts[i], ...p }; });
on('post-created', () => invalidateFeed());

export default async function render(root) {
  const bell = h('a', { class: 'icon-btn', href: '#/notifications', 'aria-label': 'Notifications' }, icon('bell'));
  const setBell = (u) => {
    bell.querySelector('.dot-badge')?.remove();
    if (u?.notifications) bell.append(h('span', { class: 'dot-badge', 'aria-hidden': 'true' }, u.notifications > 9 ? '9+' : u.notifications));
    bell.setAttribute('aria-label', u?.notifications ? `Notifications, ${u.notifications} new` : 'Notifications');
  };
  setBell(state.unread);

  const actions = [];
  if (isUsMember()) actions.push(h('a', { class: 'icon-btn', href: '#/us', 'aria-label': 'Us space', title: 'Us 💞' }, h('span', { style: { fontSize: '22px' }, 'aria-hidden': 'true' }, '💞')));
  actions.push(bell);

  const list = h('div', { class: 'feed', 'aria-label': 'Posts', role: 'feed', 'aria-busy': 'false' });
  const sentinel = h('div', { class: 'sentinel', 'aria-hidden': 'true' });
  const status = h('div');
  const tray = storiesTray();
  root.append(topbar({ logo: true, actions }), tray.el, list, status, sentinel);

  let loading = false;
  const add = (posts, eager) => posts.forEach((p, i) => list.append(postCard(p, {
    eagerFirst: eager && i < 2,
    onDeleted: () => { if (!cache.posts.length) showEmpty(); },
  })));

  function showEmpty() {
    status.replaceChildren(empty('🌸', 'Nothing here yet', 'Share the first little moment of our home.',
      h('a', { class: 'btn primary', href: '#/new' }, 'Add a post')));
  }

  async function loadMore() {
    if (loading || cache.done) return;
    loading = true; list.setAttribute('aria-busy', 'true');
    status.replaceChildren(spinner());
    try {
      const last = cache.posts[cache.posts.length - 1];
      const page = await read('feed', { p_limit: PAGE, p_before: last?.created_at ?? null, p_before_id: last?.id ?? null });
      cache.posts.push(...page); cache.loadedAt = Date.now();
      if (page.length < PAGE) cache.done = true;
      add(page, !last);
      status.replaceChildren();
      if (!cache.posts.length) showEmpty();
      else if (cache.done) status.replaceChildren(h('p', { class: 'end-note' }, "You're all caught up 💕"));
    } catch (e) {
      status.replaceChildren(errorBox(e, () => { loading = false; loadMore(); }));
    } finally { loading = false; list.setAttribute('aria-busy', 'false'); }
  }

  // Newer posts since this list was loaded → show a pill.
  async function checkNew() {
    if (!cache.posts.length) return;
    try {
      const top = await read('feed', { p_limit: 1 });
      if (top[0] && top[0].id !== cache.posts[0].id && !root.querySelector('.new-posts-pill')) {
        const pill = h('button', { type: 'button', class: 'btn primary small new-posts-pill', onclick: () => { pill.remove(); reload(); } }, '↑ New posts');
        list.before(pill);
      }
    } catch {}
  }

  function reload() {
    invalidateFeed(); list.replaceChildren(); window.scrollTo({ top: 0, behavior: 'smooth' });
    tray.reload(); loadMore();
  }

  // Tapping Home while on Home scrolls up and refreshes.
  const homeTab = document.querySelector('.tabbar a[data-tab="home"]');
  const onHomeTap = (e) => { if (location.hash === '#/' || location.hash === '') { e.preventDefault(); reload(); } };
  homeTab?.addEventListener('click', onHomeTap);

  const io = new IntersectionObserver((es) => es[0].isIntersecting && loadMore(), { rootMargin: '1200px 0px' });
  io.observe(sentinel);

  if (cache.posts.length) {
    add(cache.posts, true);
    if (cache.done) status.replaceChildren(h('p', { class: 'end-note' }, "You're all caught up 💕"));
    if (Date.now() - cache.loadedAt > 15_000) checkNew();
  } else { invalidateFeed(); loadMore(); }   // nothing cached (or it was empty) → load fresh

  const offUnread = on('unread', setBell);
  const poll = setInterval(() => document.visibilityState === 'visible' && checkNew(), 120_000);

  return () => { io.disconnect(); offUnread(); clearInterval(poll); tray.destroy(); homeTab?.removeEventListener('click', onHomeTap); };
}
