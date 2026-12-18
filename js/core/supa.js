// Supabase client and small helpers around it.
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from '../config.js';

if (!window.supabase?.createClient) {
  throw new Error('The Supabase library did not load. Check your internet connection.');
}

export const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,   // handles email-confirmation and password-reset links
    flowType: 'implicit',       // links work even when opened on another device
    storageKey: 'olh-auth',
  },
  realtime: { params: { eventsPerSecond: 20 } },
  global: { headers: { 'x-client-info': 'our-little-home/1.0' } },
});

/** Turns Supabase/Postgres/network errors into short, friendly messages. */
export function friendlyError(err) {
  if (!err) return 'Something went wrong.';
  const raw = String(err.message || err.error_description || err.msg || err);
  if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed|network/i.test(raw)) {
    return "You seem to be offline. Please check your connection and try again.";
  }
  const map = [
    [/Invalid login credentials/i, 'That email and password do not match.'],
    [/Sign-ups are closed|Database error saving new user/i, 'New sign-ups are closed right now. Please try again later.'],
    [/Email not confirmed/i, 'Please confirm your email first (check your inbox).'],
    [/User already registered/i, 'There is already an account with this email. Try logging in.'],
    [/Password should be at least/i, 'Your password needs at least 8 characters.'],
    [/rate limit|too many requests/i, 'Too many tries. Please wait a minute and try again.'],
    [/row-level security|permission denied|42501/i, "You don't have permission to do that."],
    [/JWT expired|invalid JWT/i, 'Your session expired. Please log in again.'],
    [/duplicate key/i, 'That already exists.'],
    [/Payload too large|maximum allowed size/i, 'That photo is too large.'],
    [/mime type|invalid_mime_type/i, 'That file type is not allowed.'],
  ];
  for (const [re, msg] of map) if (re.test(raw)) return msg;
  // Messages raised by our own SQL functions are already friendly.
  if (raw.length < 160 && !/^(TypeError|ReferenceError)/.test(raw)) return raw;
  return 'Something went wrong. Please try again.';
}

export class AppError extends Error {
  constructor(message, cause) { super(message); this.cause = cause; }
}

/**
 * Runs a query and throws a friendly AppError on failure.
 * Pass { retry: true } for reads: they are retried once after a network error.
 * (Writes are never retried automatically, so nothing is saved twice.)
 */
export async function q(promiseFactory, { retry = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await promiseFactory();
      if (res?.error) throw res.error;
      return res?.data ?? res;
    } catch (err) {
      const isNet = /Failed to fetch|NetworkError|Load failed/i.test(String(err?.message || err));
      if (retry && isNet && attempt < 1) { await new Promise(r => setTimeout(r, 800)); continue; }
      console.warn('[supabase]', err);
      throw new AppError(friendlyError(err), err);
    }
  }
}

/** Calls an SQL function (RPC) that changes data. */
export const rpc = (fn, args = {}) => q(() => sb.rpc(fn, args));
/** Calls an SQL function that only reads data (safe to retry). */
export const read = (fn, args = {}) => q(() => sb.rpc(fn, args), { retry: true });

/** Current access token (for direct uploads with progress). */
export async function accessToken() {
  const { data } = await sb.auth.getSession();
  return data.session?.access_token;
}
