// App-wide Realtime: kept deliberately lean.
//   1. "user:<id>"  → my notification rows (drives badges + browser notifications)
//   2. "online"     → presence (who is online)
// Each open chat adds its own channel (see chat/thread.js) and removes it on leave.
import { sb, read } from './supa.js';
import { state, emit } from './store.js';
import { debounce } from './ui.js';

let channels = [];

/** Joins a private channel (RLS-checked broadcast/presence). */
export async function privateChannel(topic, opts = {}) {
  try { await sb.realtime.setAuth(); } catch {}
  return sb.channel(topic, { config: { private: true, ...opts } });
}

export async function startRealtime() {
  stopRealtime();
  const me = state.me.id;

  // 1. Notifications for me
  const notif = sb.channel(`user:${me}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${me}` },
      (payload) => {
        refreshBadges();
        // New notifications, and grouped chat notifications that got another message.
        if (payload.eventType === 'INSERT' || (payload.eventType === 'UPDATE' && payload.new?.type === 'message' && !payload.new.read_at)) emit('notification', payload.new);
        if (payload.eventType === 'INSERT' || (payload.eventType === 'UPDATE' && payload.new?.type === 'message' && !payload.new.read_at)) {
          maybeBrowserNotify(payload.new);
        }
      })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'profiles', filter: `id=eq.${me}` },
      (payload) => emit('me-changed', payload.new))
    .subscribe();
  channels.push(notif);

  // 2. Presence
  const online = await privateChannel('online', { presence: { key: me } });
  online
    .on('presence', { event: 'sync' }, () => {
      state.online = new Set(Object.keys(online.presenceState()));
      emit('presence', state.online);
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') { try { await online.track({ at: Date.now() }); } catch {} }
    });
  channels.push(online);

  // Re-sync badges when the tab comes back to the foreground.
  document.addEventListener('visibilitychange', onVisible);
  refreshBadges();
}

function onVisible() { if (document.visibilityState === 'visible') refreshBadges(); }

export function stopRealtime() {
  channels.forEach(c => { try { sb.removeChannel(c); } catch {} });
  channels = [];
  document.removeEventListener('visibilitychange', onVisible);
}

/** Updates the tab-bar badges (debounced). */
export const refreshBadges = debounce(async () => {
  if (!state.me) return;
  try {
    state.unread = await read('unread_summary');
    const b = document.getElementById('chats-badge');
    if (b) { b.hidden = !state.unread.chats; b.textContent = state.unread.chats > 9 ? '9+' : state.unread.chats; b.setAttribute('aria-label', `${state.unread.chats} unread chats`); }
    emit('unread', state.unread);
    if ('setAppBadge' in navigator) {
      const n = state.unread.chats + state.unread.notifications;
      n ? navigator.setAppBadge(n).catch(() => {}) : navigator.clearAppBadge?.().catch(() => {});
    }
  } catch { /* badges are best effort */ }
}, 350);

// ---- Browser notifications (only while the app is open) --------------------
const TEXT = {
  like: 'liked your post.', comment: 'commented on your post.', reply: 'replied to your comment.',
  new_member: 'just joined.', request: 'wants to join — tap to review.', approved: 'Your account was approved. Welcome!',
  story_view: 'viewed your story.', story_reaction: 'reacted to your story.', follow: 'started following you.',
  follow_request: 'wants to follow you.', tag: 'tagged you in a post.', comment_like: 'liked your comment.', report: 'sent a report.',
};

async function maybeBrowserNotify(n) {
  if (!n || !('Notification' in window) || Notification.permission !== 'granted') return;
  if (localStorage.getItem('olh-browser-notify') === 'off') return;
  if (localStorage.getItem('orbi-push') === 'on' && document.visibilityState !== 'visible') return;   // web push already shows it
  // Don't notify about the chat that is open and visible.
  if (n.type === 'message' && document.visibilityState === 'visible' && location.hash === `#/chat/${n.conversation_id}`) return;
  if (document.visibilityState === 'visible' && n.type !== 'message') return;  // in-app badge is enough

  let actor = '';
  if (n.actor_id) {
    const { data } = await sb.from('profiles').select('display_name').eq('id', n.actor_id).maybeSingle();
    actor = data?.display_name || 'Someone';
  }
  const { brand } = await import('./brand.js');
  const title = n.type === 'message' ? actor : brand().name;
  const body = n.type === 'message' ? (n.body || 'New message')
    : n.type === 'approved' ? TEXT.approved
    : `${actor} ${TEXT[n.type] || ''}`.trim();
  const url = n.type === 'message' ? `#/chat/${n.conversation_id}`
    : n.post_id ? `#/post/${n.post_id}` : (n.type === 'request' || n.type === 'report') ? '#/admin' : '#/notifications';
  const dir = document.documentElement.dataset.brand === 'olh' ? 'assets/icons/' : 'assets/icons/orbi/';
  const opts = { body, icon: dir + 'icon-192.png', badge: dir + 'badge-72.png', tag: n.conversation_id || n.id, renotify: true, data: { url } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, opts);
    else new Notification(title, opts).onclick = () => { window.focus(); location.hash = url; };
  } catch (e) { console.warn('notification failed', e); }
}
