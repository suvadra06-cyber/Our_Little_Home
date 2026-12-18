// In-app notifications: likes, comments, replies, new members, requests.
// (Unread chats are counted on the Chats tab instead.)
import { sb, q } from '../core/supa.js';
import { on, getProfiles, cachedProfile } from '../core/store.js';
import { h, icon, topbar, spinner, empty, errorBox, timeAgo, personLink, busy, dayLabel } from '../core/ui.js';
import { rpc } from '../core/supa.js';
import { avatar } from '../storage/media.js';
import { refreshBadges } from '../core/realtime.js';

const TEXT = {
  like: () => 'liked your post.',
  comment: (n) => `commented: “${n.body}”`,
  reply: (n) => `replied to your comment: “${n.body}”`,
  comment_like: () => 'liked your comment.',
  new_member: () => 'just joined. Say hi!',
  request: () => 'wants to join. Tap to review.',
  approved: () => 'Welcome! Your account was approved.',
  story_view: (n) => (n.count > 1 ? `and ${n.count - 1} other${n.count > 2 ? 's' : ''} viewed your story.` : 'viewed your story.'),
  story_reaction: (n) => `reacted ${n.body || ''} to your story.`,
  follow: () => 'started following you.',
  follow_request: () => 'wants to follow you.',
  tag: () => 'tagged you in a post.',
  report: (n) => `sent a report: “${n.body || ''}”`,
};
// Chat messages are NOT listed here: they are counted on the Messages tab only.

function linkFor(n) {
  if (n.type === 'message') return `#/chat/${n.conversation_id}`;
  if (n.post_id) return `#/post/${n.post_id}`;
  if (n.type === 'request' || n.type === 'report') return '#/admin';
  if ((n.type === 'new_member' || n.type === 'follow') && n.actor_id) return `#/profile/${n.actor_id}`;
  if (n.type === 'follow_request') return `#/people/${n.user_id}/followers`;
  return '#/';
}

export default async function render(root) {
  const actions = [h('a', { class: 'icon-btn', href: '#/settings/notifications', 'aria-label': 'Notification settings' }, icon('settings'))];
  root.append(topbar({ title: 'Notifications', back: true, actions }));
  const list = h('div', { role: 'list', 'aria-label': 'Notifications' }, spinner());
  root.append(list);

  async function load() {
    try {
      const rows = await q(() => sb.from('notifications').select('*').neq('type', 'message').order('created_at', { ascending: false }).limit(60), { retry: true });
      await getProfiles(rows.map(r => r.actor_id).filter(Boolean)).catch(() => {});
      if (!rows.length) { list.replaceChildren(empty('bell', 'All quiet', 'Likes, comments, follows and tags will show up here.')); return; }
      let lastDay = '';
      list.replaceChildren(...rows.flatMap(n => {
        const actor = n.actor_id ? cachedProfile(n.actor_id) : null;
        const day = dayLabel(n.created_at);
        const sep = day !== lastDay ? h('h3', { class: 'section-title' }, day) : null;
        lastDay = day;
        const extra = n.type === 'follow_request' ? followButtons(n) : null;
        // The photo opens the person's profile; the rest of the row opens what it is about.
        return [sep, h('div', { class: `list-item notif ${n.read_at ? '' : 'new'}`, role: 'listitem' },
          actor ? personLink(actor.id, avatar(actor, 44), { label: `${actor.display_name}'s profile` }) : h('span', { class: 'soft-ic big', 'aria-hidden': 'true' }, icon('bell')),
          h('a', { class: 'grow', href: linkFor(n), style: { textDecoration: 'none', color: 'inherit' } },
            h('div', null, actor ? h('b', null, actor.display_name, ' ') : null, (TEXT[n.type] || (() => n.body || ''))(n)),
            h('div', { class: 'sub' }, timeAgo(n.created_at))),
          extra)];
      }).filter(Boolean));
      // Mark everything except chat messages as read (chats are read inside the chat).
      if (rows.some(r => !r.read_at && r.type !== 'message')) {
        await sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null).neq('type', 'message');
        refreshBadges();
      }
    } catch (e) { list.replaceChildren(errorBox(e, load)); }
  }
  function followButtons(n) {
    const box = h('div', { class: 'row', style: { gap: '6px' } });
    const ok = h('button', { type: 'button', class: 'btn small primary' }, 'Confirm');
    const no = h('button', { type: 'button', class: 'btn small soft' }, 'Delete');
    ok.onclick = async () => { if (await busy(ok, () => rpc('respond_follow', { p_follower: n.actor_id, p_accept: true }).then(() => true))) box.replaceChildren(h('span', { class: 'muted small' }, 'Accepted')); };
    no.onclick = async () => { if (await busy(no, () => rpc('respond_follow', { p_follower: n.actor_id, p_accept: false }).then(() => true))) box.closest('.list-item')?.remove(); };
    box.append(ok, no);
    return box;
  }
  const off = on('notification', (n) => { if (n?.type !== 'message') load(); });
  await load();
  return off;
}

