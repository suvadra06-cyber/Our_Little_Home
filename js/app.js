// Orbi / Our Little Home — app start-up.
// Flow: session? → me() → approved ? main app : waiting screens.
import { sb, read, rpc } from './core/supa.js';
import { state, on, rememberProfile } from './core/store.js';
import { route, unroute, startRouter, stopRouter } from './core/router.js';
import { startRealtime, stopRealtime } from './core/realtime.js';
import { toast, mount } from './core/ui.js';
import { confetti } from './core/fx.js';
import { avatar, removeFiles } from './storage/media.js';
import { renderAuth } from './auth/auth.js';
import { renderGate } from './auth/gate.js';
import { applyBrand, rememberedBrand, applyAppearance, logo, refreshFooters } from './core/brand.js';
import { buildSidenav, clearSidenav } from './core/layout.js';
import { rememberAccount, markLoggedOut } from './auth/accounts.js';

applyAppearance();
applyBrand(rememberedBrand());
document.getElementById('boot-logo')?.append(logo({ size: 'lg' }));

// ---- Routes (screens are loaded on demand, so the first load stays small) ----
route('/', () => import('./feed/feed.js'), { tab: 'home', keepScroll: true, wide: true });
route('/post/:id', () => import('./feed/post.js'), { tab: 'home' });
route('/new', () => import('./feed/compose.js'), { tab: 'new' });
route('/new/:mode', () => import('./feed/compose.js'), { tab: 'new' });
route('/search', () => import('./search/search.js'), { tab: 'search', wide: true });
route('/explore', () => import('./search/search.js'), { tab: 'search', wide: true });
route('/reels', () => import('./feed/reels.js'), { tab: 'reels', full: true, hideTabbar: false });
route('/reels/:id', () => import('./feed/reels.js'), { tab: 'reels', full: true });
route('/memories', () => import('./feed/memories.js'), { tab: 'home' });
route('/chats', () => import('./chat/chats.js'), { tab: 'chats' });
route('/chats/requests', () => import('./chat/chats.js'), { tab: 'chats' });
route('/chat/:id', () => import('./chat/thread.js'), { tab: 'chats', hideTabbar: true, noFocus: true });
route('/group/:id', () => import('./groups/group-info.js'), { tab: 'chats' });
route('/profile', () => import('./profile/profile.js'), { tab: 'profile', wide: true });
route('/profile/:id', () => import('./profile/profile.js'), { tab: 'profile', wide: true });
route('/people/:id/:list', () => import('./profile/follow-list.js'), { tab: 'profile' });
route('/settings', () => import('./profile/settings.js'), { tab: 'profile' });
route('/settings/:section', () => import('./profile/settings.js'), { tab: 'profile' });
route('/activity', () => import('./profile/activity.js'), { tab: 'profile' });
route('/notifications', () => import('./notifications/notifications.js'), { tab: 'home' });
route('/albums', () => import('./albums/albums.js'), { tab: 'profile', wide: true });
route('/album/:id', () => import('./albums/albums.js'), { tab: 'profile', wide: true });
route('/us', () => import('./us/us.js'), { tab: 'home' });
// '/admin' is added only for admins (see startApp).
// Future modules (for example voice/video calls) register their routes here.

const $ = (id) => document.getElementById(id);
let gateCleanup = null;
let appStarted = false;
let recovering = false;

function showOnly(which) {
  $('boot').hidden = true;
  $('auth-root').hidden = which !== 'auth';
  $('app').hidden = which !== 'app';
}

function showAuth(mode = 'login', extra) {
  teardownApp();
  showOnly('auth');
  renderAuth($('auth-root'), mode, extra);
}

function teardownApp() {
  import('./core/settings-store.js').then(m => m.forgetSettings()).catch(() => {});
  gateCleanup?.(); gateCleanup = null;
  unroute('/admin'); unroute('/admin/:section');
  clearSidenav();
  import('./chat/dock.js').then(m => m.stopDock()).catch(() => {});
  if (appStarted) { stopRealtime(); stopRouter(); appStarted = false; }
  state.me = null;
}

/** Loads my profile and shows the right part of the app. */
async function enter() {
  if (recovering) return;
  let me;
  try { me = await read('me'); }
  catch (e) {
    showAuth('login', { error: e.message });
    return;
  }
  if (!me) {   // auth user without a profile (should not happen) → sign out cleanly
    await sb.auth.signOut();
    return showAuth('login', { error: 'Your account is not set up yet. Please try signing up again.' });
  }
  state.me = me;
  rememberProfile(me);
  applyBrand(me.status === 'approved' ? me.brand : 'orbi');
  refreshFooters();
  rememberAccount(me);

  if (me.status === 'approved' && (me.banned || me.suspended_until)) {
    // Suspended or banned: no access, only an explanation and Log out.
    teardownGateOnly();
    showOnly('auth');
    const { h, icon } = await import('./core/ui.js');
    const until = me.suspended_until && new Date(me.suspended_until);
    const forever = until && until.getFullYear() > new Date().getFullYear() + 50;
    $('auth-root').replaceChildren(h('main', { class: 'auth-card gate-card', role: 'main' },
      h('div', { class: 'gate-ic danger' }, icon(me.banned ? 'ban' : 'clock')),
      h('h1', null, me.banned ? 'This account is banned' : 'Your account is suspended'),
      h('p', { class: 'muted' }, me.banned ? 'An admin turned off this account.'
        : forever ? 'An admin paused this account until further notice.'
        : `You can use ${'Orbi'} again on ${until.toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}.`),
      me.suspend_reason ? h('p', { class: 'gate-reason' }, `Reason: ${me.suspend_reason}`) : null,
      h('div', { class: 'row', style: { justifyContent: 'center', gap: '8px' } },
        h('button', { type: 'button', class: 'btn soft', onclick: () => enter() }, 'Check again'),
        h('button', { type: 'button', class: 'btn', onclick: signOut }, icon('logout'), 'Log out'))));
    return;
  }

  if (me.status !== 'approved') {
    teardownGateOnly();
    showOnly('auth');
    gateCleanup = await renderGate($('auth-root'), me, {
      onApproved: () => { gateCleanup = null; enter(); },
      onSignOut: signOut,
    });
    return;
  }
  startApp(me);
}

function teardownGateOnly() { gateCleanup?.(); gateCleanup = null; }

async function startApp(me) {
  teardownGateOnly();
  unroute('/admin'); unroute('/admin/:section');
  if (me.is_admin || me.is_moderator) {
    route('/admin', () => import('./admin/admin.js'), { tab: 'profile', wide: true });
    route('/admin/:section', () => import('./admin/admin.js'), { tab: 'profile', wide: true });
  }
  showOnly('app');
  mount($('tab-avatar'), avatar(me, 28));
  buildSidenav();
  import('./notifications/push.js').then(m => m.resyncPush()).catch(() => {});
  import('./chat/dock.js').then(m => m.startDock()).catch((e) => console.warn(e));
  // Content preferences saved on another device.
  Promise.all([import('./core/settings-store.js'), import('./profile/settings.js')])
    .then(async ([st, se]) => se.applyContentPrefs((await st.getSettings()).content || {})).catch(() => {});
  if (!appStarted) {
    appStarted = true;
    if (/access_token|error_description|type=/.test(location.hash)) history.replaceState(null, '', location.pathname + '#/');
    await startRealtime();
    startRouter($('main'));
  }
  // Confetti the first time someone gets in after approval.
  if (!me.welcomed_at) {
    setTimeout(() => { confetti(); toast(`Welcome, ${me.display_name}!`, { type: 'ok', ms: 4500 }); }, 300);
    rpc('mark_welcomed').catch(() => {});
    me.welcomed_at = new Date().toISOString();
  }
  // Tidy up my own expired stories (frees storage).
  setTimeout(async () => {
    try { const paths = await rpc('take_my_expired_stories'); if (paths?.length) removeFiles(paths); } catch {}
  }, 4000);
}

export async function signOut() {
  teardownApp();
  try { await markLoggedOut(); } catch {}
  try { await sb.auth.signOut({ scope: 'local' }); } catch {}
  try { sessionStorage.clear(); } catch {}
  applyBrand('orbi');
  showAuth('login', { notice: 'You are logged out. See you soon.' });
}

// If my status or role changes while I'm inside (e.g. removed, or made partner).
on('me-changed', (row) => {
  if (!state.me) return;
  if (row.status !== 'approved') { enter(); return; }
  const roleChanged = row.role !== state.me.role;
  Object.assign(state.me, { role: row.role, display_name: row.display_name, avatar_path: row.avatar_path, bio: row.bio, is_private: row.is_private });
  rememberProfile(state.me);
  mount($('tab-avatar'), avatar(state.me, 28));
  if (roleChanged) read('me').then((fresh) => { if (fresh) { state.me = fresh; applyBrand(fresh.brand); refreshFooters(); buildSidenav(); } }).catch(() => {});
  else buildSidenav();
});

// ---- Connectivity banner ---------------------------------------------------
function updateOnline() { $('offline-banner').hidden = navigator.onLine; }
addEventListener('online', () => { updateOnline(); toast('Back online'); });
addEventListener('offline', updateOnline);
updateOnline();

// ---- Service worker (offline app shell + photo cache) ------------------------
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker?.register('sw.js').then((reg) => {
    // "Update ready" bar with a Refresh button, shown until you tap it (or close it).
    const offer = (worker) => {
      if (!worker || !navigator.serviceWorker.controller || document.getElementById('update-bar')) return;
      import('./core/ui.js').then(({ h, icon }) => {
        const bar = h('div', { id: 'update-bar', class: 'update-bar', role: 'status' },
          h('span', { class: 'ub-ic', 'aria-hidden': 'true' }, icon('sprout')),
          h('span', { class: 'grow' }, h('b', null, 'Update ready'), h('small', null, 'A new version of the app is ready.')),
          h('button', { type: 'button', class: 'btn small primary', onclick: () => { bar.querySelector('.btn').disabled = true; worker.postMessage({ type: 'SKIP_WAITING' }); } }, 'Refresh'),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Later', onclick: () => bar.remove() }, icon('close')));
        document.body.append(bar);
      });
    };
    if (reg.waiting) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => { if (nw.state === 'installed') offer(nw); });
    });
    // Look for a new version when you come back to the app, and every 30 minutes.
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60 * 1000);
  }).catch((e) => console.warn('SW registration failed', e));
  // When the new version takes over, reload once so all files match.
  // (Not on the very first visit, when there was no old version.)
  let reloaded = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded) { reloaded = true; location.reload(); } });
}

// ---- Auth events -------------------------------------------------------------
// Supabase warns against awaiting other Supabase calls inside this callback,
// so the real work is scheduled with setTimeout.
const hashError = new URLSearchParams(location.hash.replace(/^#\/?/, '')).get('error_description');

sb.auth.onAuthStateChange((event, session) => {
  setTimeout(() => {
    if (event === 'PASSWORD_RECOVERY') {
      recovering = true;
      teardownApp(); showOnly('auth');
      renderAuth($('auth-root'), 'reset', {
        onDone: () => { recovering = false; history.replaceState(null, '', location.pathname + '#/'); toast('Password changed', { type: 'ok' }); enter(); },
      });
      return;
    }
    if (event === 'INITIAL_SESSION') {
      if (session) enter();
      else showAuth('login', hashError ? { error: hashError.replace(/\+/g, ' ') } : undefined);
      if (hashError) history.replaceState(null, '', location.pathname + '#/');
      return;
    }
    if (event === 'SIGNED_IN' && !state.me && !recovering) enter();
    if (event === 'SIGNED_OUT' && state.me) showAuth('login');
  }, 0);
});
