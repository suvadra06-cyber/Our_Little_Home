// My own settings row (privacy, messages, tags, hidden words, push choices, content preferences).
// Loaded once and cached; saved with upsert.
import { sb, q } from './supa.js';
import { state } from './store.js';

export const DEFAULTS = {
  who_can_message: 'everyone', story_replies: 'everyone', who_can_tag: 'everyone',
  allow_reshare: true, allow_story_share: true, hidden_words: [],
  push: { messages: true, likes: true, comments: true, follows: true, tags: true },
  content: {},
};
let cache = null, pending = null;

export async function getSettings() {
  if (cache) return cache;
  pending ||= q(() => sb.from('user_settings').select('*').eq('user_id', state.me.id).maybeSingle(), { retry: true })
    .then((row) => { cache = { ...DEFAULTS, ...(row || {}) }; return cache; })
    .catch(() => ({ ...DEFAULTS }))
    .finally(() => { pending = null; });
  return pending;
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await q(() => sb.from('user_settings').upsert({ user_id: state.me.id, ...patch, updated_at: new Date().toISOString() }));
  cache = next;
  return next;
}

export function forgetSettings() { cache = null; }

/** True if the text contains one of my hidden words (whole word, any case). */
export function hasHiddenWord(text, words) {
  if (!text || !words?.length) return false;
  const t = text.toLowerCase();
  return words.some(w => w && new RegExp(`(^|[^\\p{L}\\p{N}])${w.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(t));
}
