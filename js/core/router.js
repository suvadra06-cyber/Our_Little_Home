// Hash router (works on GitHub Pages without server rewrites).
// Each screen module exports `default async function render(root, params)`
// and may return a cleanup function, which runs when the screen is left
// (used to unsubscribe Realtime channels, observers and timers).
import { h, errorBox } from './ui.js';

const routes = [];   // { re, keys, load, tab, hideTabbar }
let current = { cleanup: null, token: 0 };
const scrollMemory = new Map();
let host;

/** route('/chat/:id', () => import('../chat/thread.js'), { tab: 'chats', hideTabbar: true }) */
export function route(pattern, load, opts = {}) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/\/:(\w+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
  routes.push({ re, keys, load, ...opts });
}

export const go = (path) => { location.hash = '#' + path; };
export const currentPath = () => decodeURI(location.hash.replace(/^#/, '').split('?')[0]) || '/';

function match(path) {
  for (const r of routes) {
    const m = path.match(r.re);
    if (m) return { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

async function render() {
  const path = currentPath();
  const token = ++current.token;
  const found = match(path) || match('/');

  // leave the old screen
  scrollMemory.set(current.path, window.scrollY);
  try { current.cleanup?.(); } catch (e) { console.error(e); }
  current.cleanup = null; current.path = path;

  document.body.classList.toggle('hide-tabbar', !!found.r.hideTabbar);
  document.querySelectorAll('.tabbar a').forEach(a =>
    a.dataset.tab === found.r.tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));

  const root = h('div', { class: `screen ${found.r.hideTabbar ? 'full' : ''}` });
  host.replaceChildren(root);
  try {
    const mod = await found.r.load();
    if (token !== current.token) return;
    const cleanup = await mod.default(root, found.params);
    if (token !== current.token) { cleanup?.(); return; }
    current.cleanup = cleanup || null;
    const y = found.r.keepScroll ? scrollMemory.get(path) : 0;
    window.scrollTo(0, y || 0);
  } catch (err) {
    console.error(err);
    if (token === current.token) root.replaceChildren(errorBox(err, () => render()));
  }
  // Move focus to the new screen for keyboard and screen-reader users.
  if (!found.r.noFocus) host.focus({ preventScroll: true });
}

export function startRouter(mainEl) {
  host = mainEl;
  window.addEventListener('hashchange', render);
  return render();
}

/** Re-renders the current screen (e.g. after a big change). */
export const refresh = () => render();
export function stopRouter() {
  window.removeEventListener('hashchange', render);
  try { current.cleanup?.(); } catch {}
  current = { cleanup: null, token: current.token + 1 };
}
