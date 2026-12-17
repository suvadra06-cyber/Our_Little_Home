// In-app notifications: likes, comments, replies, new members, requests.
// (Unread chats are counted on the Chats tab instead.)
import { sb, q } from '../core/supa.js';
import { on, getProfiles, cachedProfile } from '../core/store.js';
import { h, topbar, spinner, empty, errorBox, timeAgo } from '../core/ui.js';
import { avatar } from '../storage/media.js';
import { refreshBadges } from '../core/realtime.js';

const TEXT = {
  like: () => 'liked your post 💖',
  comment: (n) => `commented: “${n.body}”`,
  reply: (n) => `replied to your comment: “${n.body}”`,
  new_member: () => 'just joined Our Little Home 🎉 Say hi!',
  request: () => 'wants to join. Tap to review.',
  approved: () => 'Welcome home! 💖 Your account was approved.',
  message: (n) => `sent you a message${n.count > 1 ? ` (+${n.count - 1} more)` : ''}: “${n.body}”`,
};

function linkFor(n) {
  if (n.type === 'message') return `#/chat/${n.conversation_id}`;
  if (n.post_id) return `#/post/${n.post_id}`;
  if (n.type === 'request') return '#/admin';
  if (n.type === 'new_member' && n.actor_id) return `#/profile/${n.actor_id}`;
  return '#/';
}

export default async function render(root) {
  const actions = [];
  if ('Notification' in window && Notification.permission === 'default') {
    actions.push(h('button', { type: 'button', class: 'btn small', onclick: async (e) => {
      const p = await Notification.requestPermission();
      localStorage.setItem('olh-browser-notify', p === 'granted' ? 'on' : 'off');
      e.target.remove();
    } }, '🔔 Turn on'));
  }
  root.append(topbar({ title: 'Notifications', back: true, actions }));
  const list = h('div', { role: 'list', 'aria-label': 'Notifications' }, spinner());
  root.append(list);

  async function load() {
    try {
      const rows = await q(() => sb.from('notifications').select('*').order('created_at', { ascending: false }).limit(60), { retry: true });
      await getProfiles(rows.map(r => r.actor_id).filter(Boolean)).catch(() => {});
      if (!rows.length) { list.replaceChildren(empty('🔔', 'All quiet', 'Likes, comments and new members will show up here.')); return; }
      list.replaceChildren(...rows.map(n => {
        const actor = n.actor_id ? cachedProfile(n.actor_id) : null;
        return h('a', { class: 'list-item', href: linkFor(n), role: 'listitem', style: n.read_at ? null : { background: 'var(--surface-2)' } },
          actor ? avatar(actor, 44) : h('span', { class: 'avatar', style: { '--s': '44px' }, 'aria-hidden': 'true' }, '💖'),
          h('div', { class: 'grow' },
            h('div', null, actor ? h('b', null, actor.display_name, ' ') : null, (TEXT[n.type] || (() => n.body || ''))(n)),
            h('div', { class: 'sub' }, timeAgo(n.created_at))));
      }));
      // Mark everything except chat messages as read (chats are read inside the chat).
      if (rows.some(r => !r.read_at && r.type !== 'message')) {
        await sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null).neq('type', 'message');
        refreshBadges();
      }
    } catch (e) { list.replaceChildren(errorBox(e, load)); }
  }
  const off = on('notification', () => load());
  await load();
  return off;
}

