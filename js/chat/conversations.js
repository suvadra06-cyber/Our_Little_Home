// Shared helpers for chats: loading the list, titles and avatars.
import { read } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h } from '../core/ui.js';
import { avatar } from '../storage/media.js';

let cache = null;          // last my_conversations() result
let loadedAt = 0;

/** All my chats (cached for a few seconds so screens can share it). */
export async function loadConversations({ force = false } = {}) {
  if (!force && cache && Date.now() - loadedAt < 5000) return cache;
  cache = await read('my_conversations');
  loadedAt = Date.now();
  cache.forEach(c => c.members.forEach(rememberProfile));
  return cache;
}
export const getCachedConversation = (id) => cache?.find(c => c.id === id);
export function forgetConversations() { cache = null; }

export const others = (c) => c.members.filter(m => m.id !== state.me.id);

export function convTitle(c) {
  if (c.is_group) return c.name || 'Group';
  const o = others(c)[0];
  return o?.display_name || 'Former member';
}

/** Avatar for a chat: group photo, stacked member avatars, or the other person. */
export function convAvatar(c, size = 52) {
  if (c.is_group) {
    if (c.avatar_path) return avatar({ display_name: c.name, avatar_path: c.avatar_path }, size);
    const o = others(c);
    const box = h('div', { class: 'group-avatar', style: { '--s': `${size}px` }, 'aria-hidden': 'true' });
    box.style.setProperty('--s', `${size}px`);
    box.append(avatar(o[0] || { display_name: c.name }, Math.round(size * 0.7)), avatar(o[1] || state.me, Math.round(size * 0.7)));
    return box;
  }
  const o = others(c)[0];
  return h('div', { class: 'avatar-wrap' }, avatar(o || { display_name: '?' }, size),
    o && state.online.has(o.id) ? h('span', { class: 'online-dot', title: 'Online' }) : null);
}

export function previewText(c) {
  const m = c.last_message;
  if (!m) return c.is_group ? 'Group created — say hi!' : 'Say hi!';
  const who = m.sender_id === state.me.id ? 'You: ' : (c.is_group ? `${c.members.find(x => x.id === m.sender_id)?.display_name?.split(' ')[0] || 'Someone'}: ` : '');
  if (m.deleted_at) return c.is_group ? 'Group chat' : 'Say hi!';     // unsent messages leave no trace
  if (m.kind === 'poll') return `${who}Poll: ${m.body}`;
  return who + (m.body || (m.view_once ? 'View-once photo' : m.audio_path ? 'Voice message' : m.shared_post_id ? 'Shared a post' : m.story_id ? 'Replied to a story' : m.image_path ? 'Photo' : ''));
}
