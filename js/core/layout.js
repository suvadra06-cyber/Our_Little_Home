// Side menu for tablets and computers (the bottom tab bar is for phones).
// The admin entry is only created for admins — for everyone else it does not exist.
import { h, icon } from './ui.js';
import { state, on } from './store.js';
import { logo } from './brand.js';
import { avatar } from '../storage/media.js';

let offUnread = null;

const item = (href, tab, ic, label, extra) =>
  h('a', { href, dataset: { tab }, 'aria-label': label, title: label }, extra?.custom || icon(ic), h('span', { class: 'side-label' }, label), extra?.badge || null);

export function buildSidenav() {
  const nav = document.getElementById('sidenav');
  if (!nav) return;
  const me = state.me;
  const chatsBadge = h('span', { class: 'side-badge', hidden: true, id: 'side-chats-badge' });
  const notifBadge = h('span', { class: 'side-badge', hidden: true });
  nav.replaceChildren(...[
    h('a', { href: '#/', class: 'side-logo', 'aria-label': 'Home' }, logo({ size: 'md' })),
    item('#/', 'home', 'home', 'Home'),
    item('#/search', 'search', 'search', 'Search'),
    item('#/explore', 'explore', 'explore', 'Explore'),
    item('#/reels', 'reels', 'reels', 'Reels'),
    item('#/chats', 'chats', 'message', 'Messages', { badge: chatsBadge }),
    item('#/notifications', 'notifications', 'heart', 'Notifications', { badge: notifBadge }),
    item('#/new', 'new', 'plus', 'Create'),
    item('#/albums', 'albums', 'album', 'Albums'),
    me?.is_moderator || me?.is_admin ? item('#/admin', 'admin', 'shield', 'Admin') : null,
    item('#/profile', 'profile', null, 'Profile', { custom: h('span', { class: 'side-avatar' }, avatar(me, 26)) }),
    h('div', { class: 'side-spacer' }),
    item('#/settings', 'settings', 'settings', 'Settings'),
  ].filter(Boolean));
  const setBadges = (u) => {
    for (const [el, n] of [[chatsBadge, u?.chats], [notifBadge, u?.notifications]]) {
      el.hidden = !n; el.textContent = n > 9 ? '9+' : (n || '');
    }
  };
  setBadges(state.unread);
  offUnread?.(); offUnread = on('unread', setBadges);
  // "Create" opens a small pop-up first (Photos · Videos · Reel · Story).
  import('../feed/create-menu.js').then(m => m.bindCreateButtons()).catch(() => {});
}

/** Marks the current page in the tab bar and side menu. */
export function markCurrent(tab, path) {
  const sideTab = path === '/explore' ? 'explore' : path === '/notifications' ? 'notifications' : path === '/settings' ? 'settings'
    : path.startsWith('/album') ? 'albums' : path.startsWith('/admin') ? 'admin' : tab;
  document.querySelectorAll('.tabbar a').forEach(a =>
    a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  document.querySelectorAll('.sidenav a[data-tab]').forEach(a =>
    a.dataset.tab === sideTab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
}

export function clearSidenav() { offUnread?.(); offUnread = null; document.getElementById('sidenav')?.replaceChildren(); }
