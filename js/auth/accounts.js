// Switch account: accounts used on this device are kept here (like Instagram).
// Each entry keeps that account's own session, so switching needs no password.
// Sessions are already kept in this browser's storage by Supabase; this list just keeps one per account.
// Switching or adding an account signs out *locally* only, so the other sessions stay valid.
import { sb } from '../core/supa.js';

const KEY = 'orbi-accounts';
const MAX = 5;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } }
function save(list) { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch {} }

export const savedAccounts = () => load().map(({ refresh_token, access_token, ...rest }) => ({ ...rest, signedIn: !!refresh_token }));

/** Stores (or refreshes) the current account and its session. */
export async function rememberAccount(me) {
  if (!me?.id) return;
  const { data } = await sb.auth.getSession();
  const s = data.session;
  const list = load().filter(a => a.id !== me.id);
  list.unshift({
    id: me.id, display_name: me.display_name, avatar_path: me.avatar_path, email: s?.user?.email || '',
    access_token: s?.access_token || null, refresh_token: s?.refresh_token || null, at: Date.now(),
  });
  save(list);
}

// Keep the saved copy up to date when Supabase refreshes the session.
sb.auth.onAuthStateChange((event, session) => {
  if (!session || (event !== 'TOKEN_REFRESHED' && event !== 'SIGNED_IN')) return;
  const list = load();
  const a = list.find(x => x.id === session.user.id);
  if (a) { a.access_token = session.access_token; a.refresh_token = session.refresh_token; save(list); }
});

async function keepCurrent() {
  const { data } = await sb.auth.getSession();
  const s = data.session;
  if (!s) return;
  const list = load();
  const a = list.find(x => x.id === s.user.id);
  if (a) { a.access_token = s.access_token; a.refresh_token = s.refresh_token; save(list); }
}

/** Switches to a saved account. Returns false if that account must log in again. */
export async function switchTo(id) {
  await keepCurrent();
  const list = load();
  const a = list.find(x => x.id === id);
  if (!a?.refresh_token) return false;
  await sb.auth.signOut({ scope: 'local' });
  const { error } = await sb.auth.setSession({ access_token: a.access_token, refresh_token: a.refresh_token });
  if (error) {
    a.access_token = a.refresh_token = null; save(list);
    try { sessionStorage.setItem('orbi-login-email', a.email || ''); } catch {}
    return false;
  }
  try { sessionStorage.clear(); } catch {}
  location.hash = '#/';
  location.reload();
  return true;
}

/** Opens the login screen to add another account (this one stays saved). */
export async function addAccount() {
  await keepCurrent();
  await sb.auth.signOut({ scope: 'local' });
  try { sessionStorage.clear(); sessionStorage.setItem('orbi-adding-account', '1'); } catch {}
  location.hash = '#/';
  location.reload();
}

/** Forgets an account on this device. */
export function forgetAccount(id) { save(load().filter(a => a.id !== id)); }
/** When logging out for real: the account stays listed but needs its password next time. */
export async function markLoggedOut() {
  const { data } = await sb.auth.getSession();
  const id = data.session?.user?.id;
  const list = load(); const a = list.find(x => x.id === id);
  if (a) { a.access_token = a.refresh_token = null; save(list); }
}
