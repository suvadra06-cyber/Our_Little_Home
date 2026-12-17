// Shared app state, a tiny event bus and a profile cache.
import { q, sb } from './supa.js';

export const state = {
  me: null,             // result of rpc('me')
  online: new Set(),    // user ids currently online (presence)
  unread: { chats: 0, notifications: 0 },
};

const listeners = new Map();
/** Subscribe to an app event. Returns an unsubscribe function. */
export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}
export function emit(event, data) {
  listeners.get(event)?.forEach(fn => { try { fn(data); } catch (e) { console.error(e); } });
}

export const isOwner = () => state.me?.role === 'owner';
export const isUsMember = () => state.me?.role === 'owner' || state.me?.role === 'partner';

// ---- Profile cache --------------------------------------------------------
const profiles = new Map();   // id -> { id, display_name, avatar_path, bio, role }
export function rememberProfile(p) {
  if (p?.id) profiles.set(p.id, { ...profiles.get(p.id), ...p });
  return profiles.get(p?.id);
}
export const cachedProfile = (id) => profiles.get(id);

/** Loads several profiles at once, using the cache where possible. */
export async function getProfiles(ids) {
  const missing = [...new Set(ids)].filter(id => id && !profiles.has(id));
  if (missing.length) {
    const rows = await q(() => sb.from('profiles').select('id,display_name,avatar_path,bio,role').in('id', missing), { retry: true });
    rows.forEach(rememberProfile);
  }
  return ids.map(id => profiles.get(id)).filter(Boolean);
}
