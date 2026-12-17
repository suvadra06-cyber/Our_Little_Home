// Small UI toolkit: element builder, icons, toasts, sheets, dialogs, states.
// User text is always inserted with textContent (never innerHTML), so it is safe.

/**
 * h('div', { class: 'x', onclick: fn, 'aria-label': '…' }, child, 'text', [more])
 * Props starting with "on" become event listeners. `style` may be an object.
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'text') el.textContent = v;
      else if (k in el && !k.includes('-') && k !== 'list' && k !== 'form') { try { el[k] = v; } catch { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

/** Replaces all children of el. */
export function mount(el, ...children) { el.replaceChildren(); append(el, children); return el; }

// ---- Icons (static, trusted SVG) ------------------------------------------
const ICONS = {
  heart: '<path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8 3.6 4.5 7.1 4.5c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.5 0 5.6 3.5 4.4 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"/>',
  comment: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/>',
  share: '<path d="M21 3 10 14"/><path d="m21 3-7 18-4-7-7-4z"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 21a2 2 0 0 0 4 0"/>',
  camera: '<path d="M3 8a2 2 0 0 1 2-2h2l2-2h6l2 2h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="4"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><path d="M9 9h.01M15 9h.01"/>',
  send: '<path d="M3 11.5 21 3l-8.5 18-2-7.5z" fill="currentColor" stroke="none"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M16 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3"/>',
  reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v5"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>',
  moon: '<path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10z"/>',
  multi: '<rect x="7" y="3" width="14" height="14" rx="2"/><path d="M3 7v12a2 2 0 0 0 2 2h12" fill="none" stroke="currentColor" stroke-width="2"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  infinity: '<path d="M18.2 8.5C21 8.5 22 10.5 22 12s-1 3.5-3.8 3.5S13 12 12 12s-3.4-3.5-6.2-3.5S2 10.5 2 12s1 3.5 3.8 3.5S11 12 12 12s3.4-3.5 6.2-3.5z"/>',
};
export function icon(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  if (cls) s.setAttribute('class', cls);
  s.innerHTML = ICONS[name] || '';
  return s;
}

/** Icon button with an accessible label. */
export function iconBtn(name, label, onclick, extra = {}) {
  return h('button', { type: 'button', class: 'icon-btn', 'aria-label': label, title: label, onclick, ...extra }, icon(name));
}

// ---- Toasts ---------------------------------------------------------------
export function toast(message, { type = '', action, onAction, ms = 3200 } = {}) {
  const root = document.getElementById('toast-root');
  const el = h('div', { class: `toast ${type}`, role: type === 'err' ? 'alert' : 'status' }, h('span', null, message));
  if (action) el.append(h('button', { type: 'button', onclick: () => { onAction?.(); el.remove(); } }, action));
  root.append(el);
  setTimeout(() => el.remove(), action ? ms + 3000 : ms);
}
export const toastError = (err) => toast(err?.message || String(err), { type: 'err', ms: 4500 });

// ---- Bottom sheets & dialogs ---------------------------------------------
/**
 * Opens a bottom sheet. content: Node or (close) => Node.
 * Returns { close, el }. Esc / backdrop click close it; focus is trapped and restored.
 */
export function sheet(content, { title, label, onClose } = {}) {
  const prevFocus = document.activeElement;
  const box = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': label || title || 'Dialog', tabindex: '-1' });
  const backdrop = h('div', { class: 'sheet-backdrop' }, box);
  let closed = false;
  const close = () => {
    if (closed) return; closed = true;
    backdrop.remove(); document.removeEventListener('keydown', onKey, true);
    onClose?.();
    if (prevFocus?.isConnected) prevFocus.focus({ preventScroll: true });
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') trapFocus(box, e);
  };
  box.append(h('div', { class: 'grab', 'aria-hidden': 'true' }));
  if (title) box.append(h('h2', null, title));
  box.append(typeof content === 'function' ? content(close) : content);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  document.getElementById('sheet-root').append(backdrop);
  requestAnimationFrame(() => (box.querySelector('[autofocus]') || box).focus({ preventScroll: true }));
  return { close, el: box };
}

function trapFocus(container, e) {
  const f = [...container.querySelectorAll('button, a[href], input, textarea, select, [tabindex]:not([tabindex="-1"])')]
    .filter(x => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/** Action menu. items: [{ label, icon, danger, onClick }] */
export function menu(items, { title } = {}) {
  return sheet((close) => h('div', { class: 'menu' },
    items.filter(Boolean).map(it => h('button', {
      type: 'button', class: it.danger ? 'danger' : '',
      onclick: () => { close(); it.onClick(); },
    }, it.icon ? icon(it.icon) : null, it.label)),
    h('button', { type: 'button', onclick: close }, 'Cancel')), { title });
}

/** Yes/no question. Resolves true/false. */
export function confirmDialog(message, { ok = 'OK', danger = false, detail } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    sheet((close) => h('div', { class: 'sheet-body center' },
      detail ? h('p', { class: 'muted' }, detail) : null,
      h('div', { class: 'row', style: { marginTop: '10px' } },
        h('button', { type: 'button', class: 'btn grow', onclick: () => { answered = true; close(); resolve(false); } }, 'Cancel'),
        h('button', { type: 'button', class: `btn grow ${danger ? 'danger' : 'primary'}`, autofocus: true,
          onclick: () => { answered = true; close(); resolve(true); } }, ok))),
    { title: message, onClose: () => { if (!answered) resolve(false); } });
  });
}

/** Small text-input dialog. Resolves the text or null. */
export function promptDialog(title, { value = '', placeholder = '', maxLength = 200, multiline = false, ok = 'Save', type = 'text' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    sheet((close) => {
      const input = h(multiline ? 'textarea' : 'input', { class: 'input', value, placeholder, maxLength, type: multiline ? undefined : type, autofocus: true, 'aria-label': title });
      const form = h('form', { class: 'sheet-body', onsubmit: (e) => { e.preventDefault(); done = true; close(); resolve(input.value); } },
        input,
        h('div', { class: 'row', style: { marginTop: '12px' } },
          h('button', { type: 'button', class: 'btn grow', onclick: () => { done = true; close(); resolve(null); } }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn primary grow' }, ok)));
      return form;
    }, { title, onClose: () => { if (!done) resolve(null); } });
  });
}

// ---- States ---------------------------------------------------------------
export const spinner = () => h('div', { class: 'loading', role: 'status', 'aria-label': 'Loading' }, h('div', { class: 'spinner' }));
export const empty = (emoji, title, text, action) =>
  h('div', { class: 'empty' }, h('div', { class: 'em', 'aria-hidden': 'true' }, emoji), h('h2', null, title), text ? h('p', null, text) : null, action || null);
export const errorBox = (err, retry) =>
  h('div', { class: 'error-box', role: 'alert' }, h('p', null, '😿 ', err?.message || String(err)),
    retry ? h('button', { type: 'button', class: 'btn small', onclick: retry }, 'Try again') : null);

/** Wraps an async button action: disables it, shows a spinner, reports errors. */
export async function busy(btn, fn) {
  if (btn.disabled) return;
  const old = [...btn.childNodes];
  btn.disabled = true; btn.setAttribute('aria-busy', 'true');
  btn.replaceChildren(h('span', { class: 'spinner', 'aria-hidden': 'true' }));
  try { return await fn(); }
  catch (e) { toastError(e); }
  finally { if (btn.isConnected) { btn.replaceChildren(...old); btn.disabled = false; btn.removeAttribute('aria-busy'); } }
}

// ---- Topbar ---------------------------------------------------------------
export function topbar({ title, back, actions = [], logo = false }) {
  return h('header', { class: 'topbar' },
    back ? iconBtn('back', 'Back', () => (history.length > 1 ? history.back() : (location.hash = back === true ? '#/' : back))) : null,
    logo ? h('div', { class: 'logo grow', role: 'heading', 'aria-level': '1' }, 'Our Little Home') : (typeof title === 'string' ? h('h1', null, title) : title),
    ...actions);
}

// ---- Formatting -----------------------------------------------------------
const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function timeAgo(date) {
  const d = new Date(date), s = (Date.now() - d) / 1000;
  if (s < 45) return 'just now';
  if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
  if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
  if (s < 604800) return rtf.format(-Math.round(s / 86400), 'day');
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
export const shortTime = (d) => new Date(d).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
export function dayLabel(d) {
  const x = new Date(d), today = new Date(); const y = new Date(); y.setDate(today.getDate() - 1);
  if (x.toDateString() === today.toDateString()) return 'Today';
  if (x.toDateString() === y.toDateString()) return 'Yesterday';
  return x.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}
export const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Debounce helper. */
export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

/** Grows a textarea with its content. */
export function autoGrow(ta, max = 140) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, max) + 'px'; };
  ta.addEventListener('input', fit); requestAnimationFrame(fit); return fit;
}
