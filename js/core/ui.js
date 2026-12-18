// Small UI toolkit: element builder, icons, toasts, sheets, dialogs, states.
// User text is always inserted with textContent (never innerHTML), so it is safe.
import { popIn, popOut, animate } from './anim.js';
import { logo as brandLogo } from './brand.js';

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
  camera: '<rect x="2.5" y="6.5" width="19" height="14" rx="4.5"/><path d="M8.2 6.5l1.2-2a1.6 1.6 0 0 1 1.4-.8h2.4a1.6 1.6 0 0 1 1.4.8l1.2 2"/><circle cx="12" cy="13.5" r="3.6"/><circle cx="17.7" cy="9.8" r=".95" fill="currentColor" stroke="none"/>',
  mic: '<rect x="9" y="2.8" width="6" height="11.4" rx="3"/><path d="M5.6 11.2a6.4 6.4 0 0 0 12.8 0M12 17.6v3.4"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="currentColor" stroke="none"/>',
  play: '<path d="M8 5.6v12.8a.8.8 0 0 0 1.2.7l10-6.4a.8.8 0 0 0 0-1.4l-10-6.4A.8.8 0 0 0 8 5.6z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6.5" y="5" width="3.8" height="14" rx="1.4" fill="currentColor" stroke="none"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.4" fill="currentColor" stroke="none"/>',
  flip: '<path d="M4 9a8 8 0 0 1 14.5-3.5L20 7"/><path d="M20 3v4h-4"/><path d="M20 15a8 8 0 0 1-14.5 3.5L4 17"/><path d="M4 21v-4h4"/>',
  text: '<path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6"/>',
  sticker: '<path d="M14 3H7a4 4 0 0 0-4 4v10a4 4 0 0 0 4 4h7l7-7V7a4 4 0 0 0-4-4z"/><path d="M14 21v-3a4 4 0 0 1 4-4h3"/><path d="M8.5 10h.01M14.5 10h.01"/><path d="M9 14s1 1.2 3 1.2"/>',
  smilePlus: '<path d="M20.8 12.6A9 9 0 1 1 11.4 3"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/><path d="M19 2v6M16 5h6"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  hide: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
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
  // ---- Orbi set (same 1.8 line, round ends; leaf & flower touches) ----
  heartFill: '<path d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8 3.6 4.5 7.1 4.5c2 0 3.6 1.1 4.9 2.9 1.3-1.8 2.9-2.9 4.9-2.9 3.5 0 5.6 3.5 4.4 6.8-1.8 4.6-9.3 9.2-9.3 9.2z" fill="currentColor"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  explore: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  reels: '<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M3 8.5h18M8 3l3 5.5M14 3l3 5.5"/><path d="M10.2 12.2v4.6a.5.5 0 0 0 .75.43l3.9-2.3a.5.5 0 0 0 0-.86l-3.9-2.3a.5.5 0 0 0-.75.43z" fill="currentColor" stroke="none"/>',
  video: '<rect x="2.5" y="6" width="13" height="12" rx="3"/><path d="m15.5 10.5 5-3v9l-5-3"/>',
  bookmark: '<path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.5-6.5 4.5v-16a1 1 0 0 1 1-1z"/>',
  bookmarkFill: '<path d="M6.5 3.5h11a1 1 0 0 1 1 1v16l-6.5-4.5-6.5 4.5v-16a1 1 0 0 1 1-1z" fill="currentColor"/>',
  tag: '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.4-7.4a1 1 0 0 1-.3-.7z"/><circle cx="8.2" cy="8.2" r="1.4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  userPlus: '<circle cx="10" cy="8" r="4"/><path d="M2.5 21a7.5 7.5 0 0 1 13.4-4.6M19 14v6M16 17h6"/>',
  userCheck: '<circle cx="10" cy="8" r="4"/><path d="M2.5 21a7.5 7.5 0 0 1 13.4-4.6M15.5 18l2 2 4-4"/>',
  lock: '<rect x="4.5" y="10.5" width="15" height="10.5" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><path d="M12 14.5v2.5"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
  star: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"/>',
  starFill: '<path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z" fill="currentColor"/>',
  album: '<rect x="6" y="6" width="15" height="15" rx="3"/><path d="M3 16V6a3 3 0 0 1 3-3h10"/><path d="m6 17 4.5-4.5 3 3 2-2L21 18.5"/><circle cx="16.5" cy="10.5" r="1.3"/>',
  gift: '<rect x="3.5" y="8.5" width="17" height="4" rx="1"/><path d="M5 12.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8.5V21"/><path d="M12 8.5S10.5 4 8 4a2.2 2.2 0 0 0 0 4.5h4zM12 8.5S13.5 4 16 4a2.2 2.2 0 0 1 0 4.5h-4z"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6M12 17h.01"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
  bellOff: '<path d="M8.5 4.3A6 6 0 0 1 18 8c0 3.2.6 5.1 1.3 6.3M18 17H3s3-1 3-9"/><path d="M10 21a2 2 0 0 0 4 0M3 3l18 18"/>',
  restrict: '<circle cx="9.5" cy="8" r="4"/><path d="M2.5 21a7 7 0 0 1 10.4-6.1"/><circle cx="18" cy="17.5" r="3.6"/><path d="m15.5 20 5-5"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  pin: '<path d="M9 3h6l-1 6 3.5 3.5v1.5h-11V12.5L10 9z"/><path d="M12 14v7"/>',
  once: '<circle cx="12" cy="12" r="9" stroke-dasharray="3.2 2.4"/><path d="M10.5 9.2 12.6 8v8.5"/>',
  note: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4h.5A2.5 2.5 0 0 1 4 13.5z"/><path d="M8 8h8M8 11.5h5"/>',
  leaf: '<path d="M5 19c0-8 5.5-14 15-14 0 9.5-6 15-14 15"/><path d="M5 19 13 11"/>',
  flower: '<circle cx="12" cy="9" r="2.2"/><path d="M12 6.8c-1-2.6.3-4.3 0-4.3s1 1.7 0 4.3M14.1 8.3c2.4-1.3 4.3-.5 4.2-.8-.1-.4-1.8.6-4.2.8M13.4 10.9c1.7 2.1 1.3 4.2 1.6 4 .3-.2-.4-2.1-1.6-4M10.6 10.9c-1.2 1.9-1.9 3.8-1.6 4 .3.2-.1-1.9 1.6-4M9.9 8.3C7.5 8.1 5.8 7.1 5.7 7.5c-.1.3 1.8-.5 4.2.8"/><path d="M12 11.2V21M12 17c-2.8 0-4.2-1.6-4.2-1.6S9.6 14 12 15.6"/>',
  sprout: '<path d="M12 21v-8"/><path d="M12 13c0-4.4-3.2-7-7.5-7 0 4.4 3.2 7 7.5 7zM12 11c0-3.6 2.6-6 6.5-6 0 3.6-2.6 6-6.5 6z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>',
  monitor: '<rect x="2.5" y="4" width="19" height="13" rx="2.5"/><path d="M8.5 21h7M12 17v4"/>',
  repost: '<path d="M17 3.5 20.5 7 17 10.5"/><path d="M3.5 12V10a3 3 0 0 1 3-3h14M7 20.5 3.5 17 7 13.5"/><path d="M20.5 12v2a3 3 0 0 1-3 3h-14"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>',
  activity: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  refresh: '<path d="M20 11.5A8 8 0 1 0 17.7 17"/><path d="M20.5 5v6.5H14"/>',
  memories: '<rect x="3.5" y="5.5" width="17" height="14" rx="3"/><path d="m3.5 16 5-4.5 4 3.5 2.5-2 5.5 4.5"/><circle cx="15.5" cy="9.5" r="1.5"/>',
  swap: '<path d="M16 3.5 19.5 7 16 10.5M19.5 7H7M8 13.5 4.5 17 8 20.5M4.5 17H17"/>',
  at: '<circle cx="12" cy="12" r="3.6"/><path d="M15.6 12v1.4a2.6 2.6 0 0 0 5.2 0V12a8.8 8.8 0 1 0-3.5 7"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  type: '<path d="M4 18 9 6l5 12M5.8 14h6.4"/><path d="M16 11.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5zM18.5 11v6"/>',
  palette: '<path d="M12 3a9 9 0 0 0 0 18c1.2 0 1.6-.8 1.6-1.6 0-1.4-1.1-1.7-1.1-2.9 0-.9.7-1.5 1.6-1.5H16a5 5 0 0 0 5-5C21 6.3 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.1" fill="currentColor"/><circle cx="10" cy="7" r="1.1" fill="currentColor"/><circle cx="15" cy="7.5" r="1.1" fill="currentColor"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6l-2.5 2.5"/><path d="M3.5 4v4.5H8M12 8v4l3 2"/>',
  message: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.6A8 8 0 1 1 21 12z"/><path d="M8.5 12h.01M12 12h.01M15.5 12h.01"/>',
  inbox: '<path d="M3.5 13.5 6 5.5a1.5 1.5 0 0 1 1.4-1h9.2a1.5 1.5 0 0 1 1.4 1l2.5 8"/><path d="M3.5 13.5V18a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-4.5H16a4 4 0 0 1-8 0z"/>',
  minimize: '<path d="M5 12h14"/>',
  expand: '<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>',
  speed: '<path d="M4.5 17a8.5 8.5 0 1 1 15 0"/><path d="m12 13 4-4.5"/>',
  link: '<path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1"/><path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l2.5 2.5M14.5 8.5 16.5 10.5"/>',
  hash: '<path d="M5 9h15M4 15h15M10 3 8 21M16 3l-2 18"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  volumeOff: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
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
  while (root.children.length >= 3) root.firstElementChild.remove();
  root.append(el);
  popIn(el, { from: 'translateY(10px)', duration: 200 });
  setTimeout(async () => { await popOut(el, { to: 'translateY(6px)' }); el.remove(); }, action ? ms + 3000 : ms);
}
export const toastError = (err) => toast(err?.message || String(err), { type: 'err', ms: 4500 });

// ---- Pop-ups: small cards, never full-window -------------------------------
// Every open pop-up is tracked so a new one, a page change or Escape closes it.
const overlays = new Set();
/** Closes every open pop-up / dialog (used on navigation). */
export function closeAllOverlays() { [...overlays].forEach(o => o.close(true)); }

function trapFocus(container, e) {
  const f = [...container.querySelectorAll('button, a[href], input, textarea, select, [tabindex]:not([tabindex="-1"])')]
    .filter(x => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}

/**
 * Small dialog card (centred; near the bottom on phones). content: Node or (close) => Node.
 * Returns { close, el }. Esc / tapping outside close it; focus is trapped and restored.
 */
const closingSheets = new Set();         // dialogs playing their exit animation
export function sheet(content, { title, label, onClose, wide = false } = {}) {
  closingSheets.forEach(b => b.remove()); closingSheets.clear();     // never two dialogs at once
  const prevFocus = document.activeElement;
  const box = h('div', { class: `sheet ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': label || title || 'Dialog', tabindex: '-1' });
  const backdrop = h('div', { class: 'sheet-backdrop' }, box);
  let closed = false;
  const entry = {
    close: async (instant) => {
      if (closed) return; closed = true;
      overlays.delete(entry);
      document.removeEventListener('keydown', onKey, true);
      onClose?.();
      // Give focus back only if it is still in this sheet (another dialog may have opened from it).
      const a = document.activeElement;
      if (prevFocus?.isConnected && (!a || a === document.body || box.contains(a))) prevFocus.focus({ preventScroll: true });
      if (instant) { backdrop.remove(); return; }
      backdrop.style.pointerEvents = 'none';
      backdrop.setAttribute('aria-hidden', 'true');
      closingSheets.add(backdrop);
      animate(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 150, fill: 'forwards' });
      await popOut(box, { to: 'translateY(8px) scale(.98)' });
      backdrop.remove(); closingSheets.delete(backdrop);
    },
  };
  const close = () => entry.close();
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    if (e.key === 'Tab') trapFocus(box, e);
  };
  if (title) box.append(h('h2', null, title));
  box.append(typeof content === 'function' ? content(close) : content);
  backdrop.addEventListener('pointerdown', (e) => { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey, true);
  document.getElementById('sheet-root').append(backdrop);
  overlays.add(entry);
  animate(backdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
  popIn(box, { from: 'translateY(10px) scale(.98)', duration: 200 });
  requestAnimationFrame(() => { if (!box.contains(document.activeElement)) (box.querySelector('[autofocus]') || box).focus({ preventScroll: true }); });
  return { close, el: box };
}

/**
 * Small floating card next to an element (or a point {x, y}).
 * Closes on outside tap, Escape, scroll of the page, or opening another pop-up.
 */
const closingCards = new Set();          // pop-ups playing their exit animation
let lastClosed = { anchor: null, at: 0 };
export function popover(anchor, content, { label = 'Menu', onClose, align = 'auto', className = '', autoFocus = true } = {}) {
  // Tapping the same button that just closed its menu should not reopen it.
  if (anchor instanceof Element && lastClosed.anchor === anchor && Date.now() - lastClosed.at < 350) return { close() {}, el: null };
  [...overlays].filter(o => o.kind === 'popover').forEach(o => o.close(true));   // only one at a time
  closingCards.forEach(c => c.remove()); closingCards.clear();                     // finish any exit animation now
  const prevFocus = document.activeElement;
  const card = h('div', { class: `popover ${className}`, role: 'dialog', 'aria-label': label, tabindex: '-1' });
  let closed = false;
  const entry = {
    kind: 'popover',
    close: async (instant) => {
      if (closed) return; closed = true;
      overlays.delete(entry);
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
      onClose?.();
      if (prevFocus?.isConnected && card.contains(document.activeElement)) prevFocus.focus({ preventScroll: true });
      if (instant) { card.remove(); return; }
      card.style.pointerEvents = 'none';          // a closing pop-up never catches taps
      card.setAttribute('aria-hidden', 'true');
      closingCards.add(card);
      await popOut(card, { to: 'scale(.96)', duration: 130 });
      card.remove(); closingCards.delete(card);
    },
  };
  const close = () => entry.close();
  const onOutside = (e) => {
    if (card.contains(e.target)) return;
    if (anchor instanceof Element && anchor.contains(e.target)) lastClosed = { anchor, at: Date.now() };
    close();
  };
  const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } if (e.key === 'Tab') trapFocus(card, e); };
  const onResize = () => close();
  card.append(typeof content === 'function' ? content(close) : content);
  document.body.append(card);

  // Position next to the anchor, inside the screen.
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y, width: 0, height: 0 };
  const cw = card.offsetWidth, ch = card.offsetHeight, m = 8, vw = innerWidth, vh = innerHeight;
  let top = r.bottom + 6;
  if (top + ch > vh - m) top = r.top - ch - 6;                 // flip above
  if (top < m) top = Math.max(m, Math.min(vh - ch - m, r.top + r.height / 2 - ch / 2));
  let left = align === 'end' || (align === 'auto' && r.left + r.width / 2 > vw / 2) ? r.right - cw : r.left;
  left = Math.max(m, Math.min(vw - cw - m, left));
  card.style.left = `${left}px`; card.style.top = `${top}px`;
  card.style.transformOrigin = `${r.left + r.width / 2 - left}px ${top > r.top ? 0 : ch}px`;
  popIn(card, { from: 'scale(.94)', duration: 160 });

  // Pop-ups open on click / long-press, so the opening pointerdown is already over: listen right away.
  document.addEventListener('pointerdown', onOutside, true);
  window.addEventListener('resize', onResize);
  document.addEventListener('keydown', onKey, true);
  overlays.add(entry);
  requestAnimationFrame(() => { if (!card.contains(document.activeElement)) (autoFocus ? (card.querySelector('[autofocus]') || card.querySelector('button, input') || card) : card).focus({ preventScroll: true }); });
  return { close, el: card };
}

/**
 * Action menu. items: [{ label, icon, danger, onClick }].
 * With { anchor } it opens as a small pop-up next to that element.
 */
export function menu(items, { title, anchor, onClose } = {}) {
  const build = (close) => h('div', { class: 'menu', role: 'menu' },
    items.filter(Boolean).map(it => h('button', {
      type: 'button', role: 'menuitem', class: it.danger ? 'danger' : '',
      onclick: () => { close(); it.onClick(); },
    }, it.icon ? icon(it.icon) : null, h('span', null, it.label))));
  if (anchor) return popover(anchor, build, { label: title || 'Options', onClose });
  return sheet((close) => h('div', null, build(close), h('div', { class: 'menu' }, h('button', { type: 'button', class: 'muted', onclick: close }, 'Cancel'))), { title, onClose });
}

/** Yes/no question. Resolves true/false. */
export function confirmDialog(message, { ok = 'OK', danger = false, detail } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    sheet((close) => h('div', { class: 'sheet-body center' },
      detail ? h('p', { class: 'muted small', style: { marginTop: 0 } }, detail) : null,
      h('div', { class: 'row', style: { marginTop: '6px' } },
        h('button', { type: 'button', class: 'btn small grow', onclick: () => { answered = true; close(); resolve(false); } }, 'Cancel'),
        h('button', { type: 'button', class: `btn small grow ${danger ? 'danger' : 'primary'}`, autofocus: true,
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
      if (multiline) autoGrow(input, 200);
      return h('form', { class: 'sheet-body', onsubmit: (e) => { e.preventDefault(); done = true; close(); resolve(input.value); } },
        input,
        h('div', { class: 'row', style: { marginTop: '10px' } },
          h('button', { type: 'button', class: 'btn small grow', onclick: () => { done = true; close(); resolve(null); } }, 'Cancel'),
          h('button', { type: 'submit', class: 'btn small primary grow' }, ok)));
    }, { title, onClose: () => { if (!done) resolve(null); } });
  });
}

/** Link to a member's profile around any content (name, photo…). */
export function personLink(id, content, extra = {}) {
  if (!id) return content;
  return h('a', { href: `#/profile/${id}`, class: `person-link ${extra.class || ''}`, 'aria-label': extra.label, onclick: extra.onclick }, content);
}

// ---- States ---------------------------------------------------------------
export const spinner = () => h('div', { class: 'loading', role: 'status', 'aria-label': 'Loading' }, h('div', { class: 'spinner' }));
/** Soft gradient badge with one of the app's line icons (used in empty states). */
export const emptyIcon = (name) => h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, icon(name));
/** Empty state. `art` is an icon name from the app's icon set, or an emoji. */
export const empty = (art, title, text, action) =>
  h('div', { class: 'empty' }, ICONS[art] ? emptyIcon(art) : h('div', { class: 'em', 'aria-hidden': 'true' }, art), h('h2', null, title), text ? h('p', null, text) : null, action || null);
export const errorBox = (err, retry) =>
  h('div', { class: 'error-box', role: 'alert' }, icon('help', 'err-ic'), h('p', null, err?.message || String(err)),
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
    logo ? h('h1', { class: 'grow', style: { margin: 0, display: 'flex' } }, brandLogo({ size: 'md' })) : (typeof title === 'string' ? h('h1', null, title) : title),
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
