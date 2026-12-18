// Home feed: stories at the top, posts newest first, more load as you scroll.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, on, isUsMember } from '../core/store.js';
import { h, icon, topbar, spinner, empty, errorBox, menu, busy, toast } from '../core/ui.js';
import { avatar, mediaImg } from '../storage/media.js';
import { footer, brand } from '../core/brand.js';
import { confetti } from '../core/fx.js';
import { takePhoto } from '../storage/camera.js';
import { go } from '../core/router.js';
import { setPendingFiles } from './compose.js';
import { postCard } from './post-card.js';
import { storiesTray, storyFromFile } from '../stories/stories.js';
import { pullToRefresh } from '../core/pull.js';

const PAGE = 8;
// Kept between visits so going "back" to the feed is instant.
const cache = { posts: [], done: false, loadedAt: 0 };
export function invalidateFeed() { cache.posts = []; cache.done = false; cache.loadedAt = 0; }
// Keep the cached list in step with edits made on other screens.
on('post-deleted', (p) => { cache.posts = cache.posts.filter(x => x.id !== p.id); });
on('post-changed', (p) => { const i = cache.posts.findIndex(x => x.id === p.id); if (i >= 0) cache.posts[i] = { ...cache.posts[i], ...p }; });
// A new post shows at the top straight away (it was read back from the database after saving).
let fresh = null;
on('post-created', (p) => { invalidateFeed(); fresh = p && !p.archived_at ? p : null; });

export default async function render(root) {
  const bell = h('a', { class: 'icon-btn', href: '#/notifications', 'aria-label': 'Notifications' }, icon('bell'));
  const setBell = (u) => {
    bell.querySelector('.dot-badge')?.remove();
    if (u?.notifications) bell.append(h('span', { class: 'dot-badge', 'aria-hidden': 'true' }, u.notifications > 9 ? '9+' : u.notifications));
    bell.setAttribute('aria-label', u?.notifications ? `Notifications, ${u.notifications} new` : 'Notifications');
  };
  setBell(state.unread);

  // Quick camera: take a photo, then share it as a post or a story.
  const camBtn = h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Camera', title: 'Camera' }, icon('camera'));
  camBtn.onclick = async () => {
    const file = await takePhoto();
    if (!file) return;
    menu([
      { label: 'Share as a post', icon: 'plus', onClick: () => { setPendingFiles([file]); go('/new/photos'); } },
      { label: 'Add to your story', icon: 'sticker', onClick: () => storyFromFile(file, () => tray.reload()) },
    ], { anchor: camBtn, title: 'Share photo' });
  };
  const actions = [camBtn];
  if (isUsMember()) actions.push(h('a', { class: 'icon-btn', href: '#/us', 'aria-label': 'Us space', title: 'Us' }, icon('flower')));
  actions.push(bell);

  const list = h('div', { class: 'feed', 'aria-label': 'Posts', role: 'feed', 'aria-busy': 'false' });
  const sentinel = h('div', { class: 'sentinel', 'aria-hidden': 'true' });
  const status = h('div');
  const tray = storiesTray();
  const banners = h('div', { class: 'home-banners' });
  const side = h('aside', { class: 'home-side', 'aria-label': 'Suggestions' });
  root.classList.add('home');
  root.append(topbar({ logo: true, actions }),
    h('div', { class: 'home-grid' }, h('div', { class: 'home-main' }, tray.el, banners, list, status, sentinel), side));
  drawExtras(banners, side);

  let loading = false;
  const add = (posts, eager) => posts.forEach((p, i) => list.append(postCard(p, {
    eagerFirst: eager && i < 2,
    onDeleted: () => { if (!cache.posts.length) showEmpty(); },
  })));

  function showEmpty() {
    status.replaceChildren(empty('image', 'Your feed is quiet', 'Share a photo, or find people to follow in Explore.',
      h('div', { class: 'row', style: { justifyContent: 'center' } },
        h('a', { class: 'btn primary', href: '#/new/photos' }, 'Add a post'),
        h('a', { class: 'btn soft', href: '#/explore' }, 'Explore'))));
  }

  async function loadMore() {
    if (loading || cache.done) return;
    loading = true; list.setAttribute('aria-busy', 'true');
    status.replaceChildren(spinner());
    try {
      const last = cache.posts[cache.posts.length - 1];
      const firstLoad = cache.posts.length <= 1 && !cache.loadedAt;
      const anchor = firstLoad ? null : last;
      const raw = await read('feed', { p_limit: PAGE, p_before: anchor?.created_at ?? null, p_before_id: anchor?.id ?? null });
      const seen = new Set(cache.posts.map(p => p.id));
      const hideReshares = (() => { try { return JSON.parse(localStorage.getItem('orbi-content') || '{}').hide_reshares; } catch { return false; } })();
      const page = raw.filter(p => !seen.has(p.id) && !(hideReshares && p.original));
      cache.posts.push(...page); cache.loadedAt = Date.now();
      if (raw.length < PAGE) cache.done = true;
      add(page, !last);
      status.replaceChildren();
      if (!cache.posts.length) showEmpty();
      else if (cache.done) status.replaceChildren(caughtUp());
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
        const pill = h('button', { type: 'button', class: 'btn primary small new-posts-pill', onclick: () => { pill.remove(); reload(); } }, icon('back', 'up-ic'), 'New posts');
        list.before(pill);
      }
    } catch {}
  }

  function reload() {
    invalidateFeed(); list.replaceChildren(); window.scrollTo({ top: 0, behavior: 'smooth' });
    root.querySelector('.new-posts-pill')?.remove();
    return Promise.all([tray.reload(), loadMore(), drawAnnouncement()]);
  }
  // Pull down at the top of the feed to refresh (phones).
  const offPull = pullToRefresh(root.querySelector('.home-main'), reload);

  // Announcement from the admins, until it ends or you close it.
  const annBox = h('div');
  banners.before(annBox);
  async function drawAnnouncement() {
    try {
      const rows = await q(() => sb.from('announcements').select('id,title,body,ends_at').order('created_at', { ascending: false }).limit(3));
      const a = rows?.find(r => !r.ends_at || new Date(r.ends_at) > Date.now());
      const closed = (() => { try { return localStorage.getItem('orbi-ann-closed'); } catch { return null; } })();
      if (!a || closed === a.id) { annBox.replaceChildren(); return; }
      annBox.replaceChildren(h('div', { class: 'announce', role: 'note' },
        h('span', { class: 'an-ic', 'aria-hidden': 'true' }, icon('bell')),
        h('div', { class: 'grow' }, h('b', null, a.title), a.body ? h('p', null, a.body) : null),
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close announcement', onclick: () => { try { localStorage.setItem('orbi-ann-closed', a.id); } catch {} annBox.replaceChildren(); } }, icon('close'))));
    } catch { /* not important */ }
  }
  drawAnnouncement();

  // Tapping Home while on Home scrolls up and refreshes.
  const homeTab = document.querySelector('.tabbar a[data-tab="home"]');
  const onHomeTap = (e) => { if (location.hash === '#/' || location.hash === '') { e.preventDefault(); reload(); } };
  homeTab?.addEventListener('click', onHomeTap);

  const io = new IntersectionObserver((es) => es[0].isIntersecting && loadMore(), { rootMargin: '1200px 0px' });
  io.observe(sentinel);

  if (cache.posts.length) {
    add(cache.posts, true);
    if (cache.done) status.replaceChildren(caughtUp());
    if (Date.now() - cache.loadedAt > 15_000) checkNew();
  } else {
    invalidateFeed();
    if (fresh) { cache.posts.push(fresh); add([fresh], true); fresh = null; }   // shows instantly, the rest loads below
    loadMore();
  }

  const offUnread = on('unread', setBell);
  const poll = setInterval(() => document.visibilityState === 'visible' && checkNew(), 120_000);

  return () => { io.disconnect(); offUnread(); clearInterval(poll); tray.destroy(); offPull(); homeTab?.removeEventListener('click', onHomeTap); };
}

function caughtUp() {
  return h('div', { class: 'end-note' }, icon('sprout', 'end-ic'), h('p', null, "You're all caught up"));
}

// ---- Right column (computers) and banners (all sizes) -------------------------------------
async function drawExtras(banners, side) {
  const today = new Date();
  const [birthdays, memories] = await Promise.all([
    read('todays_birthdays', { p_month: today.getMonth() + 1, p_day: today.getDate() }).catch(() => []),
    read('on_this_day', { p_month: today.getMonth() + 1, p_day: today.getDate() }).catch(() => []),
  ]);

  // Birthdays: a banner with confetti, once a day.
  if (birthdays.length) {
    const mineToday = birthdays.some(b => b.id === state.me.id);
    const others = birthdays.filter(b => b.id !== state.me.id);
    const text = mineToday ? `Happy birthday, ${state.me.display_name.split(' ')[0]}!` + (others.length ? ` You share it with ${others.map(o => o.display_name).join(', ')}.` : '')
      : `It's ${others.map(o => o.display_name).join(' and ')}'s birthday today`;
    banners.append(h('div', { class: 'banner birthday', role: 'status' },
      h('span', { class: 'banner-ic' }, icon('gift')),
      h('div', { class: 'grow' }, h('b', null, text), !mineToday ? h('div', { class: 'muted small' }, 'Send a message to say happy birthday.') : null),
      !mineToday && others[0] ? h('button', { type: 'button', class: 'btn small primary', onclick: async (e) => {
        const conv = await busy(e.currentTarget, () => rpc('get_or_create_dm', { p_other: others[0].id }));
        if (conv) location.hash = `#/chat/${conv}`;
      } }, 'Message') : null));
    const key = `orbi-bday-${today.toDateString()}`;
    try { if (!localStorage.getItem(key)) { localStorage.setItem(key, '1'); setTimeout(confetti, 400); } } catch {}
  }

  // On this day: one card linking to the memories page.
  if (memories.length) {
    const first = memories[0], img = first.images?.[0];
    const years = today.getFullYear() - new Date(first.created_at).getFullYear();
    banners.append(h('a', { class: 'banner memory', href: '#/memories' },
      img ? h('span', { class: 'memory-thumb' }, mediaImg({ path: img.media_type === 'video' ? (img.poster_path || img.thumb_path) : img.path, thumb: img.thumb_path, blur: img.blur, preferThumb: true, alt: '' })) : h('span', { class: 'banner-ic' }, icon('history')),
      h('div', { class: 'grow' }, h('b', null, 'On this day'), h('div', { class: 'muted small' }, `${years} year${years === 1 ? '' : 's'} ago · ${memories.length} memor${memories.length === 1 ? 'y' : 'ies'}`)),
      icon('chevron', 'chev')));
  }

  // Right column
  const me = state.me;
  side.append(
    h('div', { class: 'side-me' },
      h('a', { href: '#/profile', 'aria-label': 'Your profile' }, avatar(me, 48)),
      h('div', { class: 'who' }, h('a', { href: '#/profile', style: { textDecoration: 'none' } }, h('b', null, me.display_name)), h('span', { class: 'muted small' }, brand().name)),
      h('button', { type: 'button', class: 'linklike small', onclick: async () => (await import('../profile/settings.js')).switchAccountSheet() }, 'Switch')));
  if (birthdays.filter(b => b.id !== me.id).length) side.append(h('section', { class: 'side-card' }, h('h3', null, icon('gift'), 'Birthdays today'),
    ...birthdays.filter(b => b.id !== me.id).map(b => h('a', { class: 'list-item', href: `#/profile/${b.id}` }, avatar(b, 36), h('div', { class: 'grow name' }, b.display_name)))));
  if (memories.length) side.append(h('section', { class: 'side-card' }, h('h3', null, icon('history'), 'On this day'),
    h('a', { class: 'list-item', href: '#/memories' }, h('span', { class: 'grow' }, `${memories.length} memor${memories.length === 1 ? 'y' : 'ies'} from earlier years`), icon('chevron', 'chev'))));
  const suggest = h('section', { class: 'side-card' }, h('h3', null, icon('sprout'), 'People to follow'), spinner());
  side.append(suggest,
    h('nav', { class: 'side-links', 'aria-label': 'More' },
      h('a', { href: '#/explore' }, 'Explore'), h('a', { href: '#/albums' }, 'Albums'), h('a', { href: '#/settings' }, 'Settings'),
      h('a', { href: '#/settings/help' }, 'Help')),
    footer());
  try {
    const { sb, q } = await import('../core/supa.js');
    const [rows, follows] = await Promise.all([
      q(() => sb.from('profiles').select('id,display_name,avatar_path,role').eq('status', 'approved').neq('id', me.id).order('created_at', { ascending: false }).limit(20)),
      q(() => sb.from('follows').select('followee_id').eq('follower_id', me.id)),
    ]);
    const f = new Set(follows.map(r => r.followee_id));
    const list = rows.filter(r => !f.has(r.id)).slice(0, 5);
    suggest.lastChild.remove();
    if (!list.length) suggest.append(h('p', { class: 'muted small', style: { margin: 0 } }, "You're following everyone here."));
    list.forEach(p => {
      const b = h('button', { type: 'button', class: 'linklike small' }, 'Follow');
      b.onclick = async () => {
        const st = await busy(b, () => rpc('follow_user', { p_user: p.id }));
        if (st) { b.textContent = st === 'pending' ? 'Requested' : 'Following'; b.disabled = true; b.classList.add('muted'); if (st === 'pending') toast('Request sent'); }
      };
      suggest.append(h('div', { class: 'list-item' }, h('a', { href: `#/profile/${p.id}`, 'aria-label': p.display_name }, avatar(p, 36)),
        h('a', { class: 'grow name', href: `#/profile/${p.id}`, style: { textDecoration: 'none' } }, p.display_name), b));
    });
  } catch { suggest.remove(); }
}
