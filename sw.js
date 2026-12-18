// Orbi / Our Little Home — service worker
//  • App shell (HTML/CSS/JS/icons) is cached so the app opens instantly and offline.
//  • Photos (signed storage URLs) are cached by file path, so each photo is
//    downloaded only once even though its signed link changes.
//  • Everything else (database, auth, realtime) always goes to the network.
const VERSION = 'orbi-v3.0.1';
const SHELL_CACHE = `shell-${VERSION}`;
const PHOTO_CACHE = 'photos-v1';
const CDN_CACHE = 'cdn-v1';
const MAX_PHOTOS = 500;

// (The two 512 px icons are only needed when installing, so they aren't pre-downloaded.)
const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'manifest-olh.webmanifest',
  'css/app.css',
  'assets/icons/orbi/favicon.svg',
  'assets/icons/orbi/icon-32.png',
  'assets/icons/orbi/icon-192.png',
  'assets/icons/orbi/apple-touch-icon.png',
  'assets/icons/orbi/badge-72.png',
  'assets/icons/favicon.svg',
  'assets/icons/icon-32.png',
  'assets/icons/icon-192.png',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/badge-72.png',
  'js/admin/admin.js',
  'js/albums/albums.js',
  'js/app.js',
  'js/auth/accounts.js',
  'js/auth/auth.js',
  'js/auth/gate.js',
  'js/chat/chats.js',
  'js/chat/conversations.js',
  'js/chat/dock.js',
  'js/chat/share-sheet.js',
  'js/chat/themes.js',
  'js/chat/thread.js',
  'js/chat/voice.js',
  'js/config.js',
  'js/core/anim.js',
  'js/core/brand.js',
  'js/core/emoji-data.js',
  'js/core/emoji-picker.js',
  'js/core/fx.js',
  'js/core/layout.js',
  'js/core/pull.js',
  'js/core/realtime.js',
  'js/core/router.js',
  'js/core/settings-store.js',
  'js/core/store.js',
  'js/core/supa.js',
  'js/core/ui.js',
  'js/feed/compose.js',
  'js/feed/create-menu.js',
  'js/feed/cropper.js',
  'js/feed/feed.js',
  'js/feed/memories.js',
  'js/feed/post-card.js',
  'js/feed/post.js',
  'js/feed/reels.js',
  'js/groups/group-info.js',
  'js/groups/member-picker.js',
  'js/groups/new-group.js',
  'js/notifications/notifications.js',
  'js/notifications/push.js',
  'js/profile/activity.js',
  'js/profile/follow-list.js',
  'js/profile/help.js',
  'js/profile/profile.js',
  'js/profile/settings.js',
  'js/search/search.js',
  'js/storage/camera.js',
  'js/storage/media.js',
  'js/stories/stories.js',
  'js/stories/story-editor.js',
  'js/stories/story-stickers.js',
  'js/us/us.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = [SHELL_CACHE, PHOTO_CACHE, CDN_CACHE];
    for (const key of await caches.keys()) if (!keep.includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The app asks the waiting worker to take over when the user taps "Refresh".
self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Photos from Supabase Storage (signed URLs): cache by path, ignore the token.
  if (url.pathname.includes('/storage/v1/object/sign/')) {
    event.respondWith(photo(req, url));
    return;
  }
  // Supabase API, auth and realtime: always live.
  if (url.hostname.endsWith('.supabase.co')) return;

  // Supabase JS library and fonts: cache-first.
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com')) {
    event.respondWith(cacheFirst(req, CDN_CACHE));
    return;
  }
  if (url.origin !== self.location.origin) return;

  // Page loads: network first (fresh), cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch(req, { signal: ctrl.signal });
        clearTimeout(t);
        return res;
      } catch {
        return (await caches.match('index.html', { ignoreSearch: true })) || Response.error();
      }
    })());
    return;
  }
  // App files: from this version's cache, else network.
  event.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});

async function cacheFirst(req, name) {
  const cache = await caches.open(name);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
  return res;
}

async function photo(req, url) {
  const key = url.origin + url.pathname;          // same photo, any token
  const cache = await caches.open(PHOTO_CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) {
    await cache.put(key, res.clone());
    trim(cache);
  }
  return res;
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_PHOTOS; i++) await cache.delete(keys[i]);
}

// Web push from the "send-push" Edge Function.
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data?.text() }; }
  const dir = d.brand === 'olh' ? 'assets/icons/' : 'assets/icons/orbi/';
  event.waitUntil((async () => {
    // Skip the alert if that chat is open and visible right now.
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (d.url?.startsWith('#/chat/') && all.some(c => c.visibilityState === 'visible' && new URL(c.url).hash === d.url)) return;
    await self.registration.showNotification(d.title || 'Orbi', {
      body: d.body || '', tag: d.tag, renotify: !!d.tag, data: { url: d.url || '#/' },
      icon: dir + 'icon-192.png', badge: dir + 'badge-72.png',
    });
  })());
});

// Tapping a browser notification opens (or focuses) the app at the right place.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const hash = event.notification.data?.url || '#/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        c.navigate?.(new URL(hash, self.registration.scope).href).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(new URL(hash, self.registration.scope).href);
  })());
});
