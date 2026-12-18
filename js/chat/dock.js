// Desktop chat pop-up: a small "Messages" button at the bottom right. It opens a window with your chats,
// and a chat opens inside it — so you can keep scrolling the feed. Phones use the Messages tab instead.
import { h, icon, iconBtn, spinner, errorBox, timeAgo } from '../core/ui.js';
import { state, on } from '../core/store.js';
import { animate } from '../core/anim.js';
import { loadConversations, convTitle, convAvatar, previewText } from './conversations.js';

const wide = matchMedia('(min-width: 1000px)');
let root = null, offs = [], threadCleanup = null, mode = 'closed';   // closed | list | chat

export function startDock() {
  stopDock();
  root = document.getElementById('chat-dock-root');
  if (!root) return;
  offs = [
    on('unread', drawPill),
    on('notification', (n) => { if (n?.type === 'message' && mode === 'list') drawList(); }),
  ];
  addEventListener('hashchange', sync);
  wide.addEventListener?.('change', sync);
  sync();
}

export function stopDock() {
  offs.forEach(f => f()); offs = [];
  removeEventListener('hashchange', sync);
  wide.removeEventListener?.('change', sync);
  closeThread();
  root?.replaceChildren();
  mode = 'closed';
}

/** Hidden on phones and on the Messages pages themselves. */
function allowed() { return wide.matches && state.me && !/^#\/(chat|chats)(\/|$)/.test(location.hash); }

function sync() {
  if (!root) return;
  if (!allowed()) { closeThread(); root.replaceChildren(); mode = 'closed'; return; }
  if (mode === 'closed') drawPill();
}

function drawPill() {
  if (!root || !allowed() || mode !== 'closed') return;
  const n = state.unread?.chats || 0;
  const pill = h('button', { type: 'button', class: 'dock-pill', 'aria-label': n ? `Messages, ${n} unread` : 'Messages' },
    icon('message'), h('span', null, 'Messages'), n ? h('span', { class: 'dock-badge' }, n > 9 ? '9+' : n) : null);
  pill.onclick = () => openList();
  root.replaceChildren(pill);
}

function panel(...children) {
  const box = h('section', { class: 'dock-panel', role: 'dialog', 'aria-label': 'Messages' }, ...children);
  root.replaceChildren(box);
  return box;
}

async function openList() {
  closeThread();
  mode = 'list';
  const box = panel(
    h('header', { class: 'dock-head' }, h('b', { class: 'grow' }, 'Messages'),
      h('a', { class: 'icon-btn', href: '#/chats', 'aria-label': 'Open Messages page' }, icon('expand')),
      iconBtn('minimize', 'Close', close)),
    h('div', { class: 'dock-body' }, spinner()));
  animate(box, [{ opacity: 0, transform: 'translateY(12px) scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 180 });
  drawList();
  box.querySelector('.icon-btn:last-child')?.focus();
  addEventListener('keydown', onKey);
}

async function drawList() {
  const body = root?.querySelector('.dock-body');
  if (!body || mode !== 'list') return;
  try {
    const convs = (await loadConversations({ force: true })).filter(c => c.state !== 'request');
    if (mode !== 'list') return;
    if (!convs.length) { body.replaceChildren(h('p', { class: 'muted center', style: { padding: '24px' } }, 'No chats yet.')); return; }
    body.replaceChildren(...convs.slice(0, 30).map(c => h('button', { type: 'button', class: `list-item chat-item ${c.unread ? 'unread' : ''}`, onclick: () => openChat(c.id) },
      convAvatar(c, 40),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', { class: 'row between' }, h('span', { class: 'name ellipsis' }, convTitle(c)), h('span', { class: 'sub' }, timeAgo(c.last_message?.created_at || c.sort_at))),
        h('div', { class: 'preview ellipsis' }, previewText(c))),
      c.unread ? h('span', { class: 'unread-count' }, c.unread) : null)));
  } catch (e) { body.replaceChildren(errorBox(e, drawList)); }
}

async function openChat(id) {
  closeThread();
  mode = 'chat';
  const host = h('div', { class: 'dock-thread' });
  panel(host);
  try {
    const mod = await import('./thread.js');
    threadCleanup = await mod.default(host, { id, embedded: true, onClose: () => openList() });
  } catch (e) { host.replaceChildren(errorBox(e)); }
}

function closeThread() { try { threadCleanup?.(); } catch {} threadCleanup = null; }

function close() {
  closeThread();
  removeEventListener('keydown', onKey);
  mode = 'closed';
  drawPill();
}
function onKey(e) { if (e.key === 'Escape' && !document.querySelector('.popover, .sheet-backdrop')) close(); }

