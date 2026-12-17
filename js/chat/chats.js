// Chats list: one-to-one and group chats, newest first, with unread counts.
import { rpc } from '../core/supa.js';
import { on } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, empty, errorBox, timeAgo, toastError } from '../core/ui.js';
import { refreshBadges } from '../core/realtime.js';
import { go } from '../core/router.js';
import { loadConversations, convTitle, convAvatar, previewText } from './conversations.js';
import { memberPicker } from '../groups/member-picker.js';
import { newGroupSheet } from '../groups/new-group.js';

export default async function render(root) {
  root.append(topbar({ title: 'Chats', actions: [h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'New chat', title: 'New chat', onclick: newChat }, icon('edit'))] }));
  const list = h('div', { role: 'list', 'aria-label': 'Chats' }, spinner());
  root.append(list);

  async function load(force = true) {
    try {
      const convs = await loadConversations({ force });
      if (!convs.length) {
        list.replaceChildren(empty('💌', 'No chats yet', 'Start a little conversation with someone you love.',
          h('button', { type: 'button', class: 'btn primary', onclick: newChat }, 'Start a chat')));
        return;
      }
      list.replaceChildren(...convs.map(c => h('a', {
        class: `list-item chat-item ${c.unread ? 'unread' : ''}`, href: `#/chat/${c.id}`, role: 'listitem',
        'aria-label': `${convTitle(c)}${c.unread ? `, ${c.unread} unread` : ''}`,
      },
        convAvatar(c, 52),
        h('div', { class: 'grow' },
          h('div', { class: 'row between' }, h('span', { class: 'name ellipsis' }, convTitle(c)),
            h('span', { class: 'sub', style: { flex: 'none' } }, timeAgo(c.last_message?.created_at || c.sort_at))),
          h('div', { class: 'row between' }, h('span', { class: 'preview ellipsis grow' }, previewText(c)),
            c.unread ? h('span', { class: 'unread-count', 'aria-hidden': 'true' }, c.unread > 99 ? '99+' : c.unread) : null)))));
      refreshBadges();
    } catch (e) { list.replaceChildren(errorBox(e, () => load())); }
  }

  function newChat() {
    sheet((close) => h('div', null,
      h('div', { class: 'menu' }, h('button', { type: 'button', onclick: () => { close(); newGroupSheet((id) => go(`/chat/${id}`)); } },
        icon('users'), 'New group')),
      h('p', { class: 'section-title' }, 'Message someone'),
      memberPicker({
        single: true,
        onPick: async ([p]) => {
          close();
          try { const id = await rpc('get_or_create_dm', { p_other: p.id }); go(`/chat/${id}`); }
          catch (e) { toastError(e); }
        },
      })), { title: 'New chat' });
  }

  const offs = [
    on('notification', (n) => n?.type === 'message' && load()),
    on('presence', () => load(false)),
  ];
  await load(false);
  return () => offs.forEach(f => f());
}

