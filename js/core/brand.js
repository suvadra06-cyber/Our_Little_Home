// Two names, one app.
//   • "Orbi"            — the login screen and everyone else.
//   • "Our Little Home" — only the owner and their partner (decided by the database: me().brand).
// Also: appearance (Light / Dark / Same as device) and the footer line.
import { h } from './ui.js';

// ---- Logos (inline SVG, follow the theme colours) -------------------------
// Orbi: a small planet with a tilted orbit and a leaf riding on it.
const ORBI_MARK = `<svg viewBox="0 0 48 48" aria-hidden="true" class="brand-mark">
  <defs><clipPath id="orbi-front"><path d="M0 24 L48 24 L48 48 L0 48 Z" transform="rotate(-24 24 24)"/></clipPath></defs>
  <ellipse cx="24" cy="24" rx="20" ry="7.4" transform="rotate(-24 24 24)" fill="none" stroke="var(--leaf, #5f8f6e)" stroke-width="2.6" opacity=".55"/>
  <circle cx="24" cy="24" r="10.5" fill="var(--accent, #c8366c)"/>
  <circle cx="20.5" cy="20.5" r="3.2" fill="#fff" opacity=".28"/>
  <ellipse cx="24" cy="24" rx="20" ry="7.4" transform="rotate(-24 24 24)" fill="none" stroke="var(--leaf, #5f8f6e)" stroke-width="2.6" clip-path="url(#orbi-front)"/>
  <path d="M41.2 17.4c-1-4.2 1.1-7.4 5.6-8 .8 4.3-1.4 7.3-5.6 8z" fill="var(--leaf, #5f8f6e)"/>
  <path d="M41.9 16.4 45.4 11.2" stroke="var(--surface, #fff)" stroke-width=".9" stroke-linecap="round"/>
</svg>`;
// Our Little Home: a little house with a heart inside and a sprout on the roof.
const OLH_MARK = `<svg viewBox="0 0 48 48" aria-hidden="true" class="brand-mark">
  <path d="M8 22.5 24 9.5l16 13V38a3 3 0 0 1-3 3H11a3 3 0 0 1-3-3z" fill="none" stroke="var(--accent, #c8366c)" stroke-width="3" stroke-linejoin="round"/>
  <path d="M24 34.5s-7-4.2-7-8.6c0-2.3 1.7-3.9 3.7-3.9 1.4 0 2.6.8 3.3 2 .7-1.2 1.9-2 3.3-2 2 0 3.7 1.6 3.7 3.9 0 4.4-7 8.6-7 8.6z" fill="var(--accent, #c8366c)"/>
  <path d="M33 13.6V8.4" stroke="var(--leaf, #5f8f6e)" stroke-width="2.2" stroke-linecap="round"/>
  <path d="M33 9.6c0-2.6 1.9-4.3 4.6-4.3 0 2.6-1.9 4.3-4.6 4.3zM33 10.6c0-2.2-1.6-3.6-3.9-3.6 0 2.2 1.6 3.6 3.9 3.6z" fill="var(--leaf, #5f8f6e)"/>
</svg>`;

export const BRANDS = {
  orbi: {
    name: 'Orbi', short: 'Orbi', mark: ORBI_MARK, word: 'orbi',
    manifest: 'manifest.webmanifest',
    favicon: 'assets/icons/orbi/favicon.svg', favicon32: 'assets/icons/orbi/icon-32.png',
    apple: 'assets/icons/orbi/apple-touch-icon.png',
  },
  olh: {
    name: 'Our Little Home', short: 'Little Home', mark: OLH_MARK, word: 'Our Little Home',
    manifest: 'manifest-olh.webmanifest',
    favicon: 'assets/icons/favicon.svg', favicon32: 'assets/icons/icon-32.png',
    apple: 'assets/icons/apple-touch-icon.png',
  },
};

let current = 'orbi';
export const brand = () => BRANDS[current];
export const brandKey = () => current;

function setLink(rel, href, extra = {}) {
  let el = document.querySelector(`link[rel="${rel}"]${extra.sizes ? `[sizes="${extra.sizes}"]` : extra.type ? `[type="${extra.type}"]` : ''}`);
  if (!el) { el = document.createElement('link'); el.rel = rel; Object.assign(el, extra); document.head.append(el); }
  if (el.getAttribute('href') !== href) el.setAttribute('href', href);
}

/** Switches the name, tab title, icons and manifest. key: 'orbi' | 'olh'. */
export function applyBrand(key) {
  current = BRANDS[key] ? key : 'orbi';
  const b = BRANDS[current];
  document.documentElement.dataset.brand = current;
  document.title = b.name;
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', b.short);
  setLink('icon', b.favicon, { type: 'image/svg+xml' });
  setLink('icon', b.favicon32, { sizes: '32x32' });
  setLink('apple-touch-icon', b.apple);
  setLink('manifest', b.manifest);
  document.querySelectorAll('[data-brand-slot]').forEach((el) => fillBrandSlot(el));
  try {
    if (current === 'olh') localStorage.setItem('olh-brand', 'olh'); else localStorage.removeItem('olh-brand');
  } catch {}
}

/** The brand that was shown last time on this device (only used while a saved session is opening). */
export function rememberedBrand() {
  try { return localStorage.getItem('olh-auth') && localStorage.getItem('olh-brand') === 'olh' ? 'olh' : 'orbi'; } catch { return 'orbi'; }
}

/** Logo element: mark + name. size: 'sm' | 'md' | 'lg'. */
export function logo({ size = 'md', forceBrand, markOnly = false } = {}) {
  const el = h('span', { class: `brand-logo ${size}`, 'data-brand-slot': forceBrand ? null : '1', dataset: { size, markOnly: markOnly ? '1' : '' } });
  fillBrandSlot(el, forceBrand);
  return el;
}
function fillBrandSlot(el, forceBrand) {
  const b = BRANDS[forceBrand || current];
  el.innerHTML = b.mark;                               // trusted, static SVG
  el.classList.toggle('olh', (forceBrand || current) === 'olh');
  el.setAttribute('aria-label', b.name);
  el.setAttribute('role', 'img');
  if (el.dataset.markOnly !== '1') el.append(h('span', { class: 'brand-word' }, b.word));
}

/** "© 2026 Orbi, by Suvadra" (or Our Little Home for the owner and partner). */
export function footer() {
  const el = h('p', { class: 'app-footer', 'data-brand-slot-footer': '1' });
  el.textContent = `© 2026 ${brand().name}, by Suvadra`;
  return el;
}
export function refreshFooters() {
  document.querySelectorAll('[data-brand-slot-footer]').forEach(el => { el.textContent = `© 2026 ${brand().name}, by Suvadra`; });
}

// ---- Appearance ---------------------------------------------------------------
// Saved per device: 'system' (default, follows the device), 'light' or 'dark'.
const THEME_KEY = 'olh-theme';
const mq = matchMedia('(prefers-color-scheme: dark)');
export function appearance() { try { return localStorage.getItem(THEME_KEY) || 'system'; } catch { return 'system'; } }
export function setAppearance(v) {
  try { if (v === 'system') localStorage.removeItem(THEME_KEY); else localStorage.setItem(THEME_KEY, v); } catch {}
  applyAppearance();
}
export function applyAppearance() {
  const v = appearance();
  const dark = v === 'dark' || (v === 'system' && mq.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.remove());
  document.head.append(h('meta', { name: 'theme-color', content: dark ? '#111113' : '#faf9f7' }));
}
mq.addEventListener?.('change', () => appearance() === 'system' && applyAppearance());
