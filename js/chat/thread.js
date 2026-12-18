// One chat. Live through Supabase Realtime:
//   • postgres_changes on messages / reactions / members (filtered to this chat)
//   • broadcast "typing" on the private channel conv:<id>
// Messages show instantly when you press send (optimistic), then get a ✓.
//
// Gestures on a message:
//   • swipe right (touch)            → reply (an arrow follows your finger)
//   • long-press (touch) / right-click / Enter → small menu next to the message
//   • double-tap                     → ❤️
import { sb, q, rpc, read } from '../core/supa.js';
import { state, on, cachedProfile, getProfiles } from '../core/store.js';
import { privateChannel, refreshBadges } from '../core/realtime.js';
import { h, icon, iconBtn, popover, spinner, errorBox, empty, confirmDialog, toast, toastError, shortTime, dayLabel, debounce, autoGrow, personLink, sheet, menu, busy } from '../core/ui.js';
import { animate, popIn, popOut, removeAnimated } from '../core/anim.js';
import { avatar, mediaImg, lightbox, pickFiles, uploadPhotos, uploadBlob, newPath, removeFiles, signedUrl } from '../storage/media.js';
import { takePhoto } from '../storage/camera.js';
import { openEmojiPicker } from '../core/emoji-picker.js';
import { ensureMic, Recorder, voicePlayer, fmt, MAX_SECONDS } from './voice.js';
import { loadConversations, convTitle, convAvatar, others, forgetConversations } from './conversations.js';
import { applyTheme, themePicker } from './themes.js';

const PAGE = 40;
const QUICK = ['❤️', '😂', '😮', '😢', '👍'];
const SWIPE_TRIGGER = 56;   // px to the right that triggers a reply

/**
 * Extension point: other modules (for example a future calls module) can add
 * buttons to the chat header: chatHeaderActions.push((conv) => buttonNode).
 */
export const chatHeaderActions = [];

export default async function render(root, { id, embedded = false, onClose } = {}) {
  const me = state.me.id;
  const wrap = h('div', { class: `thread ${embedded ? 'embedded' : ''}` });
  root.append(wrap);
  const goBack = () => (embedded ? onClose?.() : (location.hash = '#/chats'));
  wrap.append(h('header', { class: 'topbar' }, iconBtn('back', 'Back to chats', goBack), h('div', { class: 'grow' }, 'Loading…')), spinner());

  // ---------- load chat ----------
  let conv;
  try {
    conv = (await loadConversations()).find(c => c.id === id) || (await loadConversations({ force: true })).find(c => c.id === id);
  } catch (e) { wrap.replaceChildren(errorBox(e, () => location.reload())); return; }
  if (!conv) {
    wrap.replaceChildren(h('header', { class: 'topbar' }, iconBtn('back', 'Back', goBack), h('h1', null, 'Chat')),
      empty('comment', 'Chat not found', "You're not in this chat (any more).", h('a', { class: 'btn', href: '#/chats' }, 'Back to chats')));
    return;
  }
  const readAt = new Map(conv.members.map(m => [m.id, m.last_read_at]));   // seen ticks
  const nameOf = (uid) => (uid === me ? 'You' : (conv.members.find(m => m.id === uid) || cachedProfile(uid))?.display_name || 'Someone');

  // ---------- header ----------
  const status = h('div', { class: 'status-line', 'aria-live': 'polite' });
  const other = others(conv)[0];
  const headLink = conv.is_group ? `#/group/${conv.id}` : `#/profile/${other?.id || ''}`;
  const header = h('header', { class: 'topbar' },
    iconBtn(embedded ? 'close' : 'back', embedded ? 'Close chat' : 'Back to chats', goBack),
    h('a', { href: headLink, class: 'row grow', style: { textDecoration: 'none', minWidth: 0 }, 'aria-label': conv.is_group ? `${convTitle(conv)} group info` : `${convTitle(conv)}'s profile` },
      convAvatar(conv, 38),
      h('div', { style: { minWidth: 0 } }, h('div', { class: 'title ellipsis', style: { fontWeight: 700 } }, convTitle(conv)), status)),
    ...chatHeaderActions.map(fn => fn(conv)).filter(Boolean),
    conv.is_group ? h('a', { class: 'icon-btn', href: `#/group/${conv.id}`, 'aria-label': 'Group info', onclick: () => embedded && onClose?.() }, icon('users')) : null,
    embedded ? h('a', { class: 'icon-btn', href: `#/chat/${conv.id}`, 'aria-label': 'Open full chat', onclick: () => onClose?.() }, icon('expand')) : null,
    iconBtn('more', 'Chat options', (e) => headerMenu(e.currentTarget)));
  function headerMenu(anchor) {
    const pins = order.map(x => msgs.get(x)).filter(m => m?.pinned);
    menu([
      !conv.is_group && other ? { label: 'View profile', icon: 'user', onClick: () => { location.hash = `#/profile/${other.id}`; } } : null,
      pins.length ? { label: `Pinned messages (${pins.length})`, icon: 'pin', onClick: () => showPins() } : null,
      conv.is_group ? { label: 'Create a poll', icon: 'chart', onClick: pollSheet } : null,
      { label: 'Chat theme', icon: 'palette', onClick: () => openThemes(anchor) },
      !conv.is_group && other ? { label: 'Report', icon: 'flag', onClick: async () => { const { reportDialog } = await import('../profile/help.js'); reportDialog({ kind: 'person', target_user: other.id }); } } : null,
      { label: 'Delete chat', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog('Delete this chat?', { ok: 'Delete', danger: true, detail: "It's deleted only for you. If someone writes again, the chat comes back without the old messages." }))) return;
        try { await rpc('clear_conversation', { p_conv: id }); forgetConversations(); toast('Chat deleted'); goBack(); if (!embedded) location.hash = '#/chats'; }
        catch (e) { toastError(e); }
      } },
    ].filter(Boolean), { anchor, title: convTitle(conv) });
  }

  const list = h('div', { class: 'messages', role: 'log', 'aria-label': 'Messages', 'aria-live': 'polite', tabindex: '0' });
  const topSentinel = h('div', { class: 'sentinel', 'aria-hidden': 'true' });
  const typingEl = h('div', { class: 'typing-dots', hidden: true, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

  // ---------- composer ----------
  let replyTo = null;
  const replyBar = h('div', { class: 'reply-bar', hidden: true, role: 'status' });
  const ta = h('textarea', { rows: 1, placeholder: 'Message…', 'aria-label': 'Write a message', enterKeyHint: 'send' });
  const fit = autoGrow(ta, 124);       // grows to ~5 lines, then scrolls
  const sendBtn = h('button', { type: 'submit', class: 'send-btn', 'aria-label': 'Send', hidden: true }, icon('send'));
  const micBtn = h('button', { type: 'button', class: 'mic-btn', 'aria-label': matchMedia('(pointer: fine)').matches ? 'Record a voice message' : 'Hold to record a voice message' }, icon('mic'));
  const emojiBtn = iconBtn('smile', 'Emoji', () => openEmojiPicker(emojiBtn, insertText, { keepOpen: true }));
  // Camera: after taking the photo you choose View once, View twice or Keep in chat.
  const fromCamera = async () => { const f = await takePhoto({ viewChoice: true }); if (!f) return; if (f.views) sendViewOnce(f, f.views); else sendFiles([f]); };
  const fromGallery = async () => sendFiles((await pickFiles({ multiple: true })).slice(0, 10));
  const cameraBtn = iconBtn('camera', 'Take a photo', fromCamera);
  const photoBtn = iconBtn('image', 'Send photos', fromGallery);
  const plusBtn = iconBtn('plus', 'More', (e) => menu([
    { label: 'Photos from gallery', icon: 'image', onClick: fromGallery },
    { label: 'Camera', icon: 'camera', onClick: fromCamera },
    { label: 'Share my location', icon: 'globe', onClick: sendLocation },
    conv.is_group ? { label: 'Poll', icon: 'chart', onClick: pollSheet } : null,
    { label: 'Chat theme', icon: 'palette', onClick: () => openThemes(plusBtn) },
    { label: 'Search in chat', icon: 'search', onClick: searchInChat },
  ].filter(Boolean), { anchor: e.currentTarget, title: 'Send' }));
  const recBar = h('div', { class: 'rec-bar', hidden: true, 'aria-live': 'polite' });
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); sendText(); } }, plusBtn, emojiBtn, cameraBtn, photoBtn, ta, recBar, sendBtn, micBtn);
  const composer = h('div', { class: 'composer-bar' }, replyBar, form);
  const pinBar = h('button', { type: 'button', class: 'pin-bar', hidden: true });
  let pinIdx = 0;
  function drawPins() {
    const pins = order.map(x => msgs.get(x)).filter(m => m?.pinned);
    pinBar.hidden = !pins.length;
    if (!pins.length) return;
    pinIdx %= pins.length;
    const m = pins[pins.length - 1 - pinIdx];
    pinBar.replaceChildren(icon('pin'), h('span', { class: 'grow ellipsis' }, h('b', null, pins.length > 1 ? `Pinned ${pinIdx + 1}/${pins.length}: ` : 'Pinned: '), previewOf(m)));
    pinBar.onclick = () => { m._el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); m._el?.classList.add('flash'); setTimeout(() => m._el?.classList.remove('flash'), 900); pinIdx++; drawPins(); };
  }
  function showPins() {
    const pins = order.map(x => msgs.get(x)).filter(m => m?.pinned);
    sheet((close) => h('div', { class: 'menu' }, pins.map(m => h('button', { type: 'button', onclick: () => { close(); m._el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); } },
      icon('pin'), h('span', { class: 'grow ellipsis' }, `${nameOf(m.sender_id)}: ${previewOf(m)}`)))), { title: 'Pinned messages' });
  }
  const previewOf = (m) => m.kind === 'poll' ? `Poll: ${m.body}` : m.body?.trim() || (m.view_once ? 'View-once photo' : m.audio_path ? 'Voice message' : m.shared_post_id ? 'Shared post' : m.image_path ? 'Photo' : '');

  // Message request: read first, then Accept / Decline (nothing is sent until you accept).
  const requestBar = conv.state === 'request' ? h('div', { class: 'request-bar' },
    h('p', null, h('b', null, convTitle(conv)), conv.is_group ? ' added you to a group.' : ' wants to send you a message.'),
    h('p', { class: 'hint' }, "They won't know you've seen it until you accept."),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'btn small soft grow', onclick: async (e) => { await busy(e.currentTarget, () => rpc('decline_request', { p_conv: id })); forgetConversations(); toast('Declined'); goBack(); if (!embedded) location.hash = '#/chats'; } }, 'Decline'),
      !conv.is_group && other ? h('button', { type: 'button', class: 'btn small soft grow danger', onclick: async () => {
        if (!(await confirmDialog(`Block ${convTitle(conv)}?`, { ok: 'Block', danger: true }))) return;
        try { await q(() => sb.from('user_relations').insert({ target_id: other.id, kind: 'block' })); await rpc('decline_request', { p_conv: id }); forgetConversations(); toast('Blocked'); goBack(); if (!embedded) location.hash = '#/chats'; } catch (e) { toastError(e); }
      } }, 'Block') : null,
      h('button', { type: 'button', class: 'btn small primary grow', onclick: async (e) => {
        await busy(e.currentTarget, () => rpc('accept_request', { p_conv: id }));
        conv.state = 'active'; forgetConversations(); requestBar.remove(); composer.hidden = false; markRead(); ta.focus();
      } }, 'Accept'))) : null;
  if (requestBar) composer.hidden = true;

  wrap.replaceChildren(header, pinBar, list, requestBar || '', composer);
  list.append(topSentinel);

  // ---------- theme (same for everyone in the chat) ----------
  const loadTheme = async () => {
    try {
      const row = await q(() => sb.from('conversations').select('theme').eq('id', id).maybeSingle());
      conv.theme = row?.theme || null; applyTheme(wrap, conv.theme);
    } catch {}
  };
  loadTheme();
  function openThemes(at) { themePicker(at, conv, (t) => applyTheme(wrap, t)); }
  // Long-press (touch) or right-click on the empty chat background opens the theme picker.
  {
    let t = null, sx = 0, sy = 0;
    const onBackground = (e) => e.target === list || e.target.classList?.contains('day-sep') || e.target.classList?.contains('empty');
    list.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !onBackground(e)) return;
      sx = e.clientX; sy = e.clientY;
      t = setTimeout(() => { t = null; navigator.vibrate?.(8); openThemes({ x: sx, y: sy }); }, 520);
    });
    const cancel = (e) => { if (t && (!e || e.type !== 'pointermove' || Math.hypot(e.clientX - sx, e.clientY - sy) > 10)) { clearTimeout(t); t = null; } };
    list.addEventListener('pointermove', cancel); list.addEventListener('pointerup', () => cancel()); list.addEventListener('pointercancel', () => cancel());
    list.addEventListener('scroll', () => cancel(), { passive: true });
    list.addEventListener('contextmenu', (e) => { if (!onBackground(e)) return; e.preventDefault(); openThemes({ x: e.clientX, y: e.clientY }); });
  }

  async function sendLocation() {
    if (!navigator.geolocation) return toast("Location isn't available on this device.");
    toast('Finding your location…');
    navigator.geolocation.getCurrentPosition((pos) => {
      const { latitude: la, longitude: lo } = pos.coords;
      ta.value = `📍 My location: https://maps.google.com/?q=${la.toFixed(5)},${lo.toFixed(5)}`;
      sendText();
    }, (err) => toast(err.code === 1 ? 'Location permission was not given.' : "Couldn't find your location."), { enableHighAccuracy: true, timeout: 12000 });
  }

  function searchInChat() {
    sheet((close) => {
      const inp = h('input', { class: 'input', type: 'search', placeholder: 'Search messages', autofocus: true, 'aria-label': 'Search messages' });
      const res = h('div', { class: 'menu', role: 'list' });
      inp.addEventListener('input', debounce(() => {
        const t = inp.value.trim().toLowerCase();
        const hits = t.length < 2 ? [] : order.map(x => msgs.get(x)).filter(m => m?.body?.toLowerCase().includes(t)).slice(-30).reverse();
        res.replaceChildren(...hits.map(m => h('button', { type: 'button', onclick: () => { close(); m._el?.scrollIntoView({ block: 'center', behavior: 'smooth' }); m._el?.classList.add('flash'); setTimeout(() => m._el?.classList.remove('flash'), 900); } },
          h('span', { class: 'grow ellipsis' }, `${nameOf(m.sender_id)}: ${m.body}`), h('span', { class: 'muted small' }, shortTime(m.created_at)))));
        if (t.length >= 2 && !hits.length) res.append(h('p', { class: 'muted small', style: { padding: '8px 12px' } }, 'No messages found (only loaded messages are searched).'));
      }, 150));
      return h('div', { class: 'sheet-body' }, inp, res);
    }, { title: 'Search in chat' });
  }

  const syncButtons = () => { const has = !!ta.value.trim(); sendBtn.hidden = !has; micBtn.hidden = has || !!rec; };
  ta.addEventListener('input', () => { syncButtons(); sendTyping(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); sendText(); }
  });
  function insertText(t) {
    const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + t + ta.value.slice(en);
    ta.selectionStart = ta.selectionEnd = s + t.length;
    ta.dispatchEvent(new Event('input'));
    if (matchMedia('(pointer: fine)').matches) ta.focus();
  }

  // ---------- message store ----------
  const msgs = new Map();         // id -> message
  let order = [];                 // ids, oldest → newest
  let oldestDone = false, loadingOlder = false;

  const sortOrder = () => { order.sort((a, b) => new Date(msgs.get(a).created_at) - new Date(msgs.get(b).created_at)); };
  const nearBottom = () => list.scrollHeight - list.scrollTop - list.clientHeight < 140;
  const toBottom = (smooth) => list.scrollTo({ top: list.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });

  function upsert(m, { local = false } = {}) {
    const old = msgs.get(m.id);
    const merged = { reactions: {}, ...old, ...m };
    if (!local && old?._status) merged._status = 'sent';
    // Views only go up: a slower, older reload must not bring back a view that was already used.
    if (old?.once && m.once && (old.once.my_views || 0) > (m.once.my_views || 0)) merged.once = { ...m.once, my_views: old.once.my_views, opened_by_me: old.once.opened_by_me };
    msgs.set(m.id, merged);
    if (!old) { order.push(m.id); sortOrder(); }
    return merged;
  }

  /** Removes a message silently (unsent by its sender, or deleted for me). */
  function removeMessage(mid) {
    const m = msgs.get(mid);
    if (!m) return;
    msgs.delete(mid);
    order = order.filter(x => x !== mid);
    const el = m._el;
    m._el?.querySelector('.voice')?._dispose?.();
    if (!el?.isConnected) return;
    removeAnimated(el, { to: 'scale(.92)', duration: 160 }).then(() => {
      // Drop a day label that no longer has messages under it.
      list.querySelectorAll('.day-sep').forEach(sep => { if (!sep.nextElementSibling?.classList.contains('msg')) sep.remove(); });
      updateTicks();
      if (!order.length) renderAll();
    });
  }

  // ---------- rendering ----------
  function renderAll() {
    const keepBottom = !list.dataset.ready || nearBottom();
    list.querySelectorAll('.voice').forEach(v => v._dispose?.());
    list.replaceChildren(topSentinel);
    if (!oldestDone && order.length) list.append(h('div', { class: 'load-older' }, h('div', { class: 'spinner', style: { width: '18px', height: '18px' } })));
    if (!order.length) list.append(empty('message', 'Say hi!', 'Your messages appear here.'));
    let prevDay = '', prevSender = null;
    for (const mid of order) {
      const m = msgs.get(mid);
      const day = new Date(m.created_at).toDateString();
      if (day !== prevDay) { list.append(h('div', { class: 'day-sep' }, dayLabel(m.created_at))); prevDay = day; prevSender = null; }
      const el = msgEl(m, prevSender !== m.sender_id);
      m._el = el; list.append(el);
      prevSender = m.sender_id;
    }
    list.append(typingEl);
    updateTicks();
    drawPins();
    list.dataset.ready = '1';
    if (keepBottom) toBottom();
  }

  function appendOne(m) {
    const atBottom = nearBottom();
    const prev = msgs.get(order[order.indexOf(m.id) - 1]);
    if (order[order.length - 1] !== m.id) return renderAll();   // arrived out of order
    list.querySelector('.empty')?.remove();
    if (!prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()) {
      typingEl.before(h('div', { class: 'day-sep' }, dayLabel(m.created_at)));
    }
    m._el = msgEl(m, prev?.sender_id !== m.sender_id);
    typingEl.before(m._el);
    popIn(m._el, { from: 'translateY(8px)', duration: 180 });
    updateTicks();
    if (atBottom || m.sender_id === me) toBottom(true);
  }

  function refreshOne(m) {
    if (!m._el?.isConnected) return renderAll();
    const idx = order.indexOf(m.id);
    const oldVoice = m._el.querySelector('.voice');
    const fresh = msgEl(m, msgs.get(order[idx - 1])?.sender_id !== m.sender_id, oldVoice);
    m._el.replaceWith(fresh); m._el = fresh;
    updateTicks();
  }

  function quoteFor(m) {
    if (!m.reply_to) return null;
    const r = msgs.get(m.reply_to);
    const p = r ? { sender_id: r.sender_id, body: r.body, image: !!(r.image_path || r._localUrl), audio: !!(r.audio_path || r._localAudio) } : m.reply_preview;
    if (!p) return null;       // the original was unsent or deleted: show nothing
    const txt = p.body?.trim() ? p.body : p.audio ? 'Voice message' : p.image ? 'Photo' : '';
    return h('button', { type: 'button', class: 'quote', onclick: () => msgs.get(m.reply_to)?._el?.scrollIntoView({ block: 'center', behavior: 'smooth' }) },
      icon('reply'), `${nameOf(p.sender_id)}: ${txt}`);
  }

  function msgEl(m, showSender, reuseVoice) {
    const mine = m.sender_id === me;
    if (m.kind === 'event') {
      const ev = h('div', { class: 'msg-event', dataset: { id: m.id } }, icon('palette'), h('span', null, `${nameOf(m.sender_id)} ${m.body}`));
      return ev;
    }
    const el = h('div', {
      class: `msg ${mine ? 'mine' : ''} ${m._status === 'pending' ? 'pending' : ''}`, tabindex: '0', dataset: { id: m.id },
      'aria-label': `${nameOf(m.sender_id)} at ${shortTime(m.created_at)}: ${m.body || (m.audio_path || m._localAudio ? 'voice message' : 'photo')}. Press Enter for options.`,
    });
    if (conv.is_group && !mine && showSender) el.append(h('div', { class: 'sender' }, personLink(m.sender_id, nameOf(m.sender_id))));
    const body = h('div', { class: 'swipe-body', style: { position: 'relative', display: 'flex', flexDirection: 'column', alignItems: mine ? 'flex-end' : 'flex-start', maxWidth: '100%' } });
    const arrow = h('span', { class: 'swipe-arrow', 'aria-hidden': 'true', style: { left: '-36px' } }, icon('reply'));
    body.append(arrow);
    const quote = quoteFor(m);
    if (quote) body.append(quote);

    if (m.story) body.append(storyRef(m, mine));
    let bubble;
    if (m.kind === 'poll' && m.poll) {
      bubble = pollEl(m);
    } else if (m.view_once) {
      bubble = onceEl(m, mine);
    } else if (m.shared_post) {
      bubble = h('div', { class: 'bubble shared' }, sharedPostEl(m.shared_post), m.body ? h('div', { class: 'cap' }, linkify(m.body)) : null);
    } else if (m.audio_path || m._localAudio) {
      const player = reuseVoice && !m._localAudio ? reuseVoice : voicePlayer({ path: m.audio_path, localUrl: m._localAudio, duration: m.audio_duration, peaks: m.audio_peaks });
      bubble = h('div', { class: 'bubble' }, player);
    } else if (m.image_path || m._localUrl) {
      const ratio = m.image_w && m.image_h ? Math.min(1.6, Math.max(0.6, m.image_w / m.image_h)).toFixed(3) : 1;
      const img = m._localUrl
        ? h('div', { class: 'media' }, h('img', { class: 'real loaded', src: m._localUrl, alt: 'Photo being sent' }))
        : mediaImg({ path: m.image_path, thumb: m.image_thumb, blur: m.image_blur, ratio, alt: `Photo from ${nameOf(m.sender_id)}` });
      img.style.setProperty('--ar', ratio);
      img.addEventListener('click', () => !m._localUrl && lightbox({ path: m.image_path, thumb: m.image_thumb, blur: m.image_blur }, 'Photo'));
      bubble = h('div', { class: 'bubble photo' }, img, m.body ? h('div', { class: 'cap' }, linkify(m.body)) : null);
    } else bubble = h('div', { class: 'bubble' }, linkify(m.body));
    if (m.hidden) { bubble.classList.add('hidden-mod'); bubble.append(h('div', { class: 'hidden-note' }, icon('eyeOff'), 'Hidden by a moderator')); }
    if (m._progress != null && m._status === 'pending') bubble.append(h('div', { class: 'progress upload-bar' }, h('i', { style: { transform: `scaleX(${m._progress})` } })));
    body.append(bubble);

    const reacts = Object.values(m.reactions || {}).filter(Boolean);
    if (reacts.length) {
      const counts = {}; reacts.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
      body.append(h('button', { type: 'button', class: 'reacts', 'aria-label': `Reactions: ${reacts.join(' ')}`, onclick: () => whoReacted(m) },
        Object.entries(counts).map(([e, n]) => (n > 1 ? `${e}${n}` : e)).join(' ')));
    }
    if (m.pinned) body.append(h('span', { class: 'pinned-mark', 'aria-label': 'Pinned' }, icon('pin')));
    el.append(body);
    if (m._status === 'pending') el.append(h('div', { class: 'tick' }, icon('clock'), ' Sending…'));
    if (m._status === 'failed') el.append(h('div', { class: 'tick failed' }, 'Not sent · ', h('button', { type: 'button', onclick: () => retry(m) }, 'Retry')));
    attachGestures(el, body, arrow, bubble, m);
    return el;
  }

  /** "Sent ✓" / "Seen ✓✓" under my latest delivered message. */
  function updateTicks() {
    list.querySelectorAll('.tick.status').forEach(t => t.remove());
    const lastMine = [...order].reverse().map(x => msgs.get(x)).find(m => m && m.sender_id === me && m.kind !== 'event' && !/pending|failed/.test(m._status || ''));
    if (!lastMine?._el) return;
    const othersIds = conv.members.map(x => x.id).filter(x => x !== me);
    const seenBy = othersIds.filter(uid => readAt.get(uid) && new Date(readAt.get(uid)) >= new Date(lastMine.created_at));
    const allSeen = othersIds.length && seenBy.length === othersIds.length;
    const text = allSeen ? (conv.is_group ? 'Seen by everyone' : 'Seen') : seenBy.length && conv.is_group ? `Seen by ${seenBy.length}` : 'Sent';
    lastMine._el.append(h('div', { class: `tick status ${seenBy.length ? 'seen' : ''}` }, icon('check', seenBy.length ? 'double' : ''), text));
  }

  function linkify(text) {
    const parts = String(text || '').split(/(https?:\/\/[^\s<]+)/g);
    return parts.map((p, i) => (i % 2 ? h('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p) : p));
  }

  // ---------- gestures ----------
  function attachGestures(el, body, arrow, bubble, m) {
    if (m._status === 'pending') return;
    let pressTimer = null, lastTap = 0;
    // Touch: swipe right to reply (vertical moves are left to the page scroll).
    let sx = 0, sy = 0, dx = 0, mode = null, buzzed = false;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY; dx = 0; mode = null; buzzed = false;
      pressTimer = setTimeout(() => { pressTimer = null; if (!mode) { mode = 'press'; navigator.vibrate?.(12); openMenu(m, bubble); } }, 450);
    }, { passive: true });
    el.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      const mx = t.clientX - sx, my = t.clientY - sy;
      if (!mode && (Math.abs(mx) > 8 || Math.abs(my) > 8)) {
        clearTimeout(pressTimer); pressTimer = null;
        mode = mx > 0 && Math.abs(mx) > Math.abs(my) * 1.2 ? 'swipe' : 'scroll';
      }
      if (mode !== 'swipe') return;
      if (e.cancelable) e.preventDefault();              // keep the page still while swiping sideways
      dx = Math.max(0, mx);
      const x = dx < 70 ? dx : 70 + (dx - 70) * 0.2;      // gentle resistance past the trigger
      const p = Math.min(1, x / SWIPE_TRIGGER);
      body.style.transform = `translateX(${x}px)`;
      arrow.style.opacity = String(p);
      arrow.style.transform = `scale(${0.5 + p * 0.5}) rotate(${(1 - p) * -40}deg)`;
      if (p >= 1 && !buzzed) { buzzed = true; navigator.vibrate?.(10); }
    }, { passive: false });
    const endTouch = () => {
      clearTimeout(pressTimer); pressTimer = null;
      if (mode === 'swipe') {
        const fired = dx >= SWIPE_TRIGGER;
        const from = body.style.transform || 'none';
        body.style.transform = ''; arrow.style.opacity = '0'; arrow.style.transform = '';
        animate(body, [{ transform: from }, { transform: 'none' }], { duration: 180 });
        if (fired) setReply(m);
      }
      mode = null;
    };
    el.addEventListener('touchend', endTouch);
    el.addEventListener('touchcancel', endTouch);
    // Mouse/keyboard
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (mode !== 'press') openMenu(m, bubble); });
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); openMenu(m, bubble); } });
    // Double-tap / double-click → ❤️
    el.addEventListener('click', (e) => {
      if (e.target.closest('a,button,.media,.voice')) return;
      const now = Date.now();
      if (now - lastTap < 300) { react(m, '❤️'); lastTap = 0; } else lastTap = now;
    });
  }

  /** Small menu right next to the message: quick reactions + actions. */
  function openMenu(m, anchor) {
    if (!msgs.has(m.id)) return;
    const mine = m.sender_id === me;
    const myReact = m.reactions?.[me];
    popover(anchor, (close) => h('div', { class: 'msg-menu' },
      h('div', { class: 'quick-reacts', role: 'group', 'aria-label': 'React' },
        QUICK.map(r => h('button', { type: 'button', 'aria-label': `React ${r}`, 'aria-pressed': String(myReact === r), onclick: () => { close(); react(m, r); } }, r)),
        h('button', { type: 'button', class: 'more', 'aria-label': 'More reactions', onclick: () => { close(); openEmojiPicker(anchor, (e) => react(m, e)); } }, icon('plus'))),
      h('div', { class: 'menu', role: 'menu' },
        h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); setReply(m); } }, icon('reply'), 'Reply'),
        h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); pin(m, !m.pinned); } }, icon('pin'), m.pinned ? 'Unpin' : 'Pin'),
        m.body ? h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); copy(m.body); } }, icon('copy'), 'Copy') : null,
        h('button', { type: 'button', role: 'menuitem', onclick: () => { close(); hideForMe(m); } }, icon('trash'), 'Delete for me'),
        !mine ? h('button', { type: 'button', role: 'menuitem', onclick: async () => { close(); const { reportDialog } = await import('../profile/help.js'); reportDialog({ kind: 'message', target_user: m.sender_id, target_message: m.id }); } }, icon('flag'), 'Report') : null,
        mine ? h('button', { type: 'button', role: 'menuitem', class: 'danger', onclick: () => { close(); unsend(m); } }, icon('undo'), 'Unsend for everyone') : null)),
    { label: 'Message options', align: mine ? 'end' : 'start' });
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); toast('Copied'); } catch { toast("Couldn't copy on this browser."); }
  }

  function whoReacted(m) {
    const entries = Object.entries(m.reactions || {}).filter(([, e]) => e);
    sheet(h('div', null, entries.map(([uid, e]) => h('div', { class: 'list-item' },
      personLink(uid, avatar(cachedProfile(uid) || { display_name: nameOf(uid) }, 36), { label: nameOf(uid) }),
      h('span', { class: 'grow name' }, personLink(uid, nameOf(uid))), h('span', { style: { fontSize: '22px' } }, e)))), { title: 'Reactions' });
  }

  async function react(m, emoji) {
    const prev = m.reactions?.[me] || null;
    const next = prev === emoji ? null : emoji;
    m.reactions = { ...m.reactions, [me]: next };
    refreshOne(m);
    const chip = m._el?.querySelector('.reacts');
    if (chip && next) popIn(chip, { from: 'scale(.6)', duration: 180 });
    try { await rpc('react_to_message', { p_message: m.id, p_emoji: next }); }
    catch (e) { m.reactions = { ...m.reactions, [me]: prev }; refreshOne(m); toastError(e); }
  }

  async function hideForMe(m) {
    removeMessage(m.id);
    try { await rpc('hide_message', { p_message: m.id }); }
    catch (e) { upsert(m); renderAll(); toastError(e); }
  }

  async function unsend(m) {
    if (!(await confirmDialog('Unsend this message?', { ok: 'Unsend', danger: true, detail: 'It will be removed for everyone in the chat.' }))) return;
    removeMessage(m.id);
    try { const paths = await rpc('delete_message', { p_message: m.id }); removeFiles(paths); }
    catch (e) { upsert(m); renderAll(); toastError(e); }
  }

  // Slim reply bar: one-line preview + small ×
  function setReply(m) {
    replyTo = m;
    if (!m) {
      if (!replyBar.hidden) popOut(replyBar, { to: 'translateY(6px)', duration: 140 }).then(() => { if (!replyTo) replyBar.hidden = true; });
      return;
    }
    const txt = previewOf(m) || (m._localAudio ? 'Voice message' : 'Photo');
    replyBar.replaceChildren(
      h('span', { class: 'txt' }, 'Replying to ', h('b', null, nameOf(m.sender_id)), `: ${txt}`),
      h('button', { type: 'button', class: 'x', 'aria-label': 'Cancel reply', onclick: () => setReply(null) }, icon('close')));
    const wasHidden = replyBar.hidden;
    replyBar.hidden = false;
    if (wasHidden) popIn(replyBar, { from: 'translateY(6px)', duration: 160 });
    if (!rec) ta.focus();
  }

  // ---------- sending ----------
  async function sendText() {
    const body = ta.value.trim();
    if (!body) return;
    ta.value = ''; fit(); syncButtons();
    const m = upsert({ id: crypto.randomUUID(), conversation_id: id, sender_id: me, body, reply_to: replyTo?.id ?? null, created_at: new Date().toISOString(), _status: 'pending' }, { local: true });
    setReply(null);
    appendOne(m);
    await deliver(m);
  }

  async function deliver(m) {
    try {
      const row = { id: m.id, conversation_id: id, body: m.body || '', reply_to: m.reply_to };
      // Only send the fields this message uses (photo / voice).
      for (const k of ['image_path', 'image_thumb', 'image_blur', 'image_w', 'image_h', 'audio_path', 'audio_duration', 'audio_peaks']) if (m[k] != null) row[k] = m[k];
      const saved = await q(() => sb.from('messages').insert(row).select('id,created_at').single());
      Object.assign(m, { created_at: saved.created_at, _status: 'sent' });
    } catch (e) {
      if (/already exists/.test(e.message)) m._status = 'sent';       // it did arrive
      else { m._status = 'failed'; if (!navigator.onLine) toast("You're offline — tap Retry when you're back."); else toastError(e); }
    }
    if (msgs.has(m.id)) refreshOne(m);
  }

  function retry(m) {
    m._status = 'pending'; refreshOne(m);
    if (m._file && !m.image_path) uploadAndSend(m);
    else if (m._voice && !m.audio_path) uploadVoice(m);
    else deliver(m);
  }

  function sendFiles(files) {
    for (const file of files) {
      const m = upsert({ id: crypto.randomUUID(), conversation_id: id, sender_id: me, body: '', reply_to: replyTo?.id ?? null,
        created_at: new Date().toISOString(), _status: 'pending', _localUrl: URL.createObjectURL(file), _file: file, _progress: 0 }, { local: true });
      setReply(null);
      appendOne(m);
      uploadAndSend(m);
    }
  }

  async function uploadAndSend(m) {
    try {
      const [u] = await uploadPhotos([m._file], `chat/${id}/${me}`, (f) => {
        m._progress = f; const bar = m._el?.querySelector('.upload-bar i'); if (bar) bar.style.transform = `scaleX(${f})`;
      });
      Object.assign(m, { image_path: u.path, image_thumb: u.thumb_path, image_blur: u.blur, image_w: u.width, image_h: u.height });
      delete m._progress;
      await deliver(m);
    } catch (e) { m._status = 'failed'; refreshOne(m); toastError(e); }
  }

  // ---------- rich messages ----------
  function storyRef(m, mine) {
    const st = m.story;
    const label = mine ? 'You replied to their story' : (st.author_id === me ? 'Replied to your story' : 'Replied to a story');
    const box = h('div', { class: 'story-ref' }, h('span', { class: 'muted small' }, label));
    if (!st.unavailable && st.thumb_path) box.append(mediaImg({ path: st.thumb_path, blur: st.blur, preferThumb: true, alt: 'Story', cls: 'story-ref-img' }));
    else box.append(h('span', { class: 'muted small' }, 'Story no longer available'));
    return box;
  }

  function sharedPostEl(p) {
    if (p.unavailable) return h('div', { class: 'shared-post gone' }, icon('image'), h('span', null, 'This post is no longer available'));
    const src = p.original || p;
    const im = src.images?.[0];
    return h('a', { class: 'shared-post', href: `#/post/${p.id}`, onclick: () => embedded && onClose?.() },
      h('div', { class: 'sp-head' }, avatar(p.author, 24), h('b', { class: 'ellipsis' }, p.author.display_name)),
      im ? mediaImg({ path: im.media_type === 'video' ? (im.poster_path || im.thumb_path) : im.path, thumb: im.thumb_path, blur: im.blur, preferThumb: true, alt: p.caption || 'Shared post', ratio: 1 }) : null,
      p.caption ? h('div', { class: 'sp-cap ellipsis' }, p.caption) : null);
  }

  function pollEl(m) {
    const poll = m.poll;
    const votes = poll.votes || [];
    const voters = new Set(votes.map(v => v.user_id));
    const mine = new Set(votes.filter(v => v.user_id === me).map(v => v.option));
    const total = voters.size;
    const box = h('div', { class: 'bubble poll', role: 'group', 'aria-label': `Poll: ${poll.question}` },
      h('b', { class: 'poll-q' }, poll.question),
      h('div', { class: 'muted small' }, poll.multiple ? 'Choose one or more' : 'Choose one'),
      ...poll.options.map((o, i) => {
        const n = votes.filter(v => v.option === i).length;
        const pct = total ? Math.round(n / total * 100) : 0;
        const b = h('button', { type: 'button', class: 'poll-opt', 'aria-pressed': String(mine.has(i)), 'aria-label': `${o}, ${n} vote${n === 1 ? '' : 's'}` },
          h('span', { class: 'poll-fill', style: { transform: `scaleX(${pct / 100})` } }),
          h('span', { class: 'poll-label' }, mine.has(i) ? icon('check') : null, o), h('span', { class: 'poll-n' }, total ? `${pct}%` : ''));
        b.onclick = async (e) => {
          e.stopPropagation();
          const next = poll.multiple ? (mine.has(i) ? [...mine].filter(x => x !== i) : [...mine, i]) : (mine.has(i) ? [] : [i]);
          poll.votes = [...votes.filter(v => v.user_id !== me), ...next.map(x => ({ user_id: me, option: x }))];
          refreshOne(m);
          try { await rpc('vote_poll', { p_poll: poll.id, p_options: next }); } catch (err) { toastError(err); resync(); }
        };
        return b;
      }),
      h('button', { type: 'button', class: 'linklike small', onclick: (e) => { e.stopPropagation(); pollVoters(poll); } }, `${total} vote${total === 1 ? '' : 's'}`));
    return box;
  }
  function pollVoters(poll) {
    sheet(h('div', null, poll.options.map((o, i) => {
      const who = (poll.votes || []).filter(v => v.option === i).map(v => v.user_id);
      return h('div', { class: 'section', style: { paddingTop: '4px', paddingBottom: '4px' } }, h('b', null, o, ` · ${who.length}`),
        h('div', { class: 'muted small' }, who.length ? who.map(nameOf).join(', ') : 'No votes'));
    })), { title: poll.question });
  }
  function pollSheet() {
    sheet((close) => {
      const qIn = h('input', { class: 'input', maxLength: 200, placeholder: 'Ask a question', 'aria-label': 'Question', autofocus: true });
      const opts = h('div', { class: 'poll-inputs' });
      const addOpt = (v = '') => { if (opts.children.length >= 10) return; opts.append(h('input', { class: 'input', maxLength: 80, value: v, placeholder: `Option ${opts.children.length + 1}`, 'aria-label': `Option ${opts.children.length + 1}` })); };
      addOpt(); addOpt();
      const multi = h('input', { type: 'checkbox', class: 'switch', id: 'poll-multi' });
      const send = h('button', { type: 'button', class: 'btn primary block' }, 'Send poll');
      send.onclick = async () => {
        const options = [...opts.children].map(i => i.value.trim()).filter(Boolean);
        if (!qIn.value.trim()) return toast('Write a question.');
        if (options.length < 2) return toast('Add at least two options.');
        const ok = await busy(send, () => rpc('create_poll', { p_conv: id, p_question: qIn.value.trim(), p_options: options, p_multiple: multi.checked }));
        if (ok) { close(); resync(); }
      };
      return h('div', { class: 'sheet-body' }, qIn, opts,
        h('button', { type: 'button', class: 'linklike', onclick: () => addOpt() }, '+ Add option'),
        h('label', { class: 'toggle-row', for: 'poll-multi' }, h('span', { class: 'grow' }, 'Allow more than one answer'), multi), send);
    }, { title: 'New poll' });
  }

  function onceEl(m, mine) {
    const once = m.once || {};
    const max = once.max_views || m._views || 1;
    const kindLabel = max === 2 ? 'View-twice photo' : 'View-once photo';
    const ic = () => (max === 2 ? h('span', { class: 'once-two', 'aria-hidden': 'true' }, '2') : icon('once'));
    if (m._localUrl) return h('div', { class: 'bubble once' }, ic(), h('span', null, `Sending ${kindLabel.toLowerCase()}…`));
    if (mine) return h('div', { class: 'bubble once' }, ic(), h('span', null, once.open_count ? `${kindLabel} · opened` : kindLabel));
    if (once.opened_by_me) return h('div', { class: 'bubble once opened' }, ic(), h('span', null, 'Opened'));
    const left = max - (once.my_views || 0);
    const b = h('button', { type: 'button', class: 'bubble once tap' }, ic(), h('span', null, max === 2 ? `Tap to view · ${left} ${left === 1 ? 'view' : 'views'} left` : 'Tap to view photo'));
    b.onclick = async (e) => {
      e.stopPropagation();
      if (!(await confirmDialog('Open this photo?', { ok: 'Open', detail: left > 1 ? 'You can open it twice. After the second time, it’s gone.' : 'After you close it, it’s gone.' }))) return;
      try {
        const ph = await rpc('open_view_once', { p_message: m.id });
        const cur = msgs.get(m.id) || m;
        const nowViews = Math.max(max - (ph.views_left ?? 0), (cur.once?.my_views || 0) + 1);   // the server's count wins
        cur.once = { ...(cur.once || once), max_views: max, my_views: nowViews, opened_by_me: nowViews >= max };
        m = cur;
        refreshOne(m);
        const url = await signedUrl(ph.path);
        const view = h('div', { class: 'lightbox once-view', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'View-once photo' },
          h('img', { src: url, alt: 'View-once photo', draggable: false }),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Close photo', onclick: () => view.remove() }, icon('close')),
          h('p', { class: 'once-note' }, ph.views_left ? 'You can open it one more time' : 'Last view · close to finish'));
        view.addEventListener('contextmenu', (ev) => ev.preventDefault());
        window.addEventListener('olh:navigate', () => view.remove(), { once: true });
        document.body.append(view);
        view.querySelector('button').focus();
      } catch (err) { toastError(err); resync(); }
    };
    return b;
  }

  /** A photo from the camera that can be opened once (1) or twice (2). */
  async function sendViewOnce(file, views = 1) {
    if (!file) return;
    const mid = crypto.randomUUID();
    const m = upsert({ id: mid, conversation_id: id, sender_id: me, body: '', view_once: true, reply_to: replyTo?.id ?? null, _views: views,
      created_at: new Date().toISOString(), _status: 'pending', _localUrl: URL.createObjectURL(file) }, { local: true });
    setReply(null);
    appendOne(m);
    let up;
    try {
      [up] = await uploadPhotos([file], `chat/${id}/${me}`);
      const at = await rpc('send_view_once', { p_conv: id, p_id: mid, p_path: up.path, p_thumb: up.thumb_path, p_blur: up.blur, p_w: up.width, p_h: up.height, p_reply_to: m.reply_to, p_max_views: views });
      URL.revokeObjectURL(m._localUrl); delete m._localUrl;
      Object.assign(m, { created_at: at, _status: 'sent', once: { open_count: 0, max_views: views } });
      refreshOne(m);
    } catch (e) {
      if (up) removeFiles([up.path, up.thumb_path]);
      removeMessage(mid); toastError(e);
    }
  }

  async function pin(m, value) {
    m.pinned = value; refreshOne(m); drawPins();
    try { await rpc('pin_message', { p_message: m.id, p_pin: value }); toast(value ? 'Pinned' : 'Unpinned'); }
    catch (e) { m.pinned = !value; refreshOne(m); drawPins(); toastError(e); }
  }

  // ---------- voice messages ----------
  let rec = null, recTimer = null, recMode = null, cancelling = false, holding = false;
  const slideLabel = h('span', { class: 'slide' });
  const recTime = h('span', null, '0:00');

  function showRecBar(mode) {
    [emojiBtn, cameraBtn, photoBtn, ta].forEach(x => { x.hidden = true; });
    sendBtn.hidden = true;
    recBar.hidden = false;
    if (mode === 'hold') {
      slideLabel.textContent = '‹ Slide to cancel'; slideLabel.className = 'slide';
      recBar.replaceChildren(h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), recTime, slideLabel);
      micBtn.classList.add('rec'); micBtn.hidden = false;
    } else {
      const del = iconBtn('trash', 'Cancel recording', () => stopRecording(false));
      const send = h('button', { type: 'button', class: 'send-btn', 'aria-label': 'Send voice message', onclick: () => stopRecording(true) }, icon('send'));
      recBar.replaceChildren(h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), recTime, h('span', { class: 'slide' }, 'Recording…'), del, send);
      micBtn.hidden = true;
      send.focus();
    }
    popIn(recBar, { from: 'translateX(12px)', duration: 160 });
  }
  function hideRecBar() {
    recBar.hidden = true; recBar.replaceChildren();
    micBtn.classList.remove('rec');
    [emojiBtn, cameraBtn, photoBtn, ta].forEach(x => { x.hidden = false; });
    syncButtons();
  }

  async function startRecording(e) {
    if (rec) return;
    const touch = e.pointerType !== 'mouse' && !matchMedia('(pointer: fine)').matches;
    const stream = await ensureMic(micBtn);
    if (!stream) return;
    if (touch && !holding) {      // the permission prompt interrupted the press
      stream.getTracks().forEach(t => t.stop());
      toast('All set! Hold the mic to record.');
      return;
    }
    rec = new Recorder(stream);
    recMode = touch ? 'hold' : 'tap';
    cancelling = false;
    try { rec.start(); } catch { rec.cancel(); rec = null; toast("Couldn't start recording.", { type: 'err' }); return; }
    navigator.vibrate?.(15);
    showRecBar(recMode);
    recTime.textContent = '0:00';
    recTimer = setInterval(() => {
      recTime.textContent = fmt(rec.seconds);
      if (rec.seconds >= MAX_SECONDS) stopRecording(true);
    }, 200);
  }

  async function stopRecording(send) {
    if (!rec) return;
    const r = rec; rec = null;
    clearInterval(recTimer);
    hideRecBar();
    if (!send) { r.cancel(); return; }
    const out = await r.stop();
    if (out.duration < 0.6 || !out.blob.size) { toast(recMode === 'hold' ? 'Too short — hold the mic while you talk.' : 'Too short'); return; }
    const m = upsert({ id: crypto.randomUUID(), conversation_id: id, sender_id: me, body: '', reply_to: replyTo?.id ?? null,
      created_at: new Date().toISOString(), _status: 'pending', _localAudio: URL.createObjectURL(out.blob), _voice: out,
      audio_duration: out.duration, audio_peaks: out.peaks }, { local: true });
    setReply(null);
    appendOne(m);
    uploadVoice(m);
  }

  async function uploadVoice(m) {
    const v = m._voice;
    const path = newPath(`chat/${id}/${me}`, v.blob.type ? v.blob : new Blob([v.blob], { type: `audio/${v.ext === 'm4a' ? 'mp4' : v.ext}` }));
    try {
      await uploadBlob(path, v.blob);
      m.audio_path = path;
      await deliver(m);
    } catch (e) { m._status = 'failed'; refreshOne(m); toastError(e); }
  }

  micBtn.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    holding = true;
    const sx = e.clientX;
    try { micBtn.setPointerCapture(e.pointerId); } catch {}
    const onMove = (ev) => {
      if (!rec || recMode !== 'hold') return;
      cancelling = ev.clientX - sx < -80;
      slideLabel.textContent = cancelling ? 'Release to cancel' : '‹ Slide to cancel';
      slideLabel.className = `slide ${cancelling ? 'cancelling' : ''}`;
    };
    const onUp = () => {
      holding = false;
      micBtn.removeEventListener('pointermove', onMove);
      micBtn.removeEventListener('pointerup', onUp);
      micBtn.removeEventListener('pointercancel', onUp);
      if (rec && recMode === 'hold') stopRecording(!cancelling);
    };
    micBtn.addEventListener('pointermove', onMove);
    micBtn.addEventListener('pointerup', onUp);
    micBtn.addEventListener('pointercancel', onUp);
    if (rec && recMode === 'tap') return;        // tap mode is stopped with its own buttons
    startRecording(e);
  });
  micBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  micBtn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); holding = false; startRecording({ pointerType: 'mouse' }); } });

  // ---------- typing ----------
  let channel = null, lastTypingSent = 0, typingTimer = null;
  const typers = new Map();
  function sendTyping() {
    if (!channel || Date.now() - lastTypingSent < 2500 || !ta.value) return;
    lastTypingSent = Date.now();
    channel.send({ type: 'broadcast', event: 'typing', payload: { user_id: me } }).catch?.(() => {});
  }
  function showTyping(uid) {
    typers.set(uid, Date.now());
    clearTimeout(typingTimer);
    typingTimer = setTimeout(sweepTyping, 4000);
    drawStatus();
  }
  function sweepTyping() { for (const [uid, t] of typers) if (Date.now() - t > 3800) typers.delete(uid); drawStatus(); if (typers.size) typingTimer = setTimeout(sweepTyping, 1000); }

  function drawStatus() {
    const atBottom = nearBottom();
    const wasHidden = typingEl.hidden;
    typingEl.hidden = !typers.size;
    if (typers.size) {
      if (wasHidden) popIn(typingEl, { from: 'translateY(6px)', duration: 160 });
      status.className = 'status-line typing';
      status.textContent = conv.is_group ? `${[...typers.keys()].map(nameOf).join(', ')} typing…` : 'typing…';
      if (atBottom) toBottom(true);
      return;
    }
    status.className = 'status-line';
    if (conv.is_group) {
      const onlineCount = conv.members.filter(x => x.id !== me && state.online.has(x.id)).length;
      status.textContent = `${conv.members.length} members${onlineCount ? ` · ${onlineCount} online` : ''}`;
    } else status.textContent = other && state.online.has(other.id) ? 'Online' : '';
  }

  // ---------- data ----------
  const visible = (m) => !m.deleted_at;     // unsent messages never show
  async function loadLatest() {
    const page = await read('chat_messages', { p_conv: id, p_limit: PAGE });
    page.filter(visible).forEach(m => upsert(m));
    if (page.length < PAGE) oldestDone = true;
    renderAll();
  }

  async function loadOlder() {
    if (oldestDone || loadingOlder || !order.length) return;
    loadingOlder = true;
    try {
      const oldest = msgs.get(order[0]);
      const page = await read('chat_messages', { p_conv: id, p_before: oldest.created_at, p_limit: PAGE });
      if (page.length < PAGE) oldestDone = true;
      const prevH = list.scrollHeight, prevTop = list.scrollTop;
      page.filter(visible).forEach(m => upsert(m));
      renderAll();
      list.scrollTop = prevTop + (list.scrollHeight - prevH);
    } catch (e) { toastError(e); }
    finally { loadingOlder = false; }
  }

  const markRead = debounce(async () => {
    if (document.visibilityState !== 'visible' || conv.state === 'request') return;   // a request stays unread until accepted
    try { await rpc('mark_read', { p_conv: id }); refreshBadges(); } catch {}
  }, 400);

  async function connect() {
    channel = await privateChannel(`conv:${id}`, { broadcast: { self: false } });
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => payload?.user_id && payload.user_id !== me && showTyping(payload.user_id))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        if (row.deleted_at) return;
        // Polls, view-once photos, shared posts and story replies need their extra details.
        if (row.kind === 'event') loadTheme();
        if (row.kind === 'poll' || row.view_once || row.shared_post_id || row.story_id) { resync(); if (row.sender_id !== me) markRead(); return; }
        const existed = msgs.has(row.id);
        const keep = msgs.get(row.id);
        const m = upsert({ ...row, reactions: keep?.reactions || {}, _localAudio: keep?._localAudio, _localUrl: keep?._localUrl });
        if (row.sender_id !== me) { typers.delete(row.sender_id); drawStatus(); markRead(); }
        existed ? refreshOne(m) : appendOne(m);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        if (row.deleted_at) { removeMessage(row.id); return; }      // unsent: disappears silently
        const m = msgs.get(row.id); if (!m) return;
        Object.assign(m, { body: row.body });
        refreshOne(m);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        const m = row && msgs.get(row.message_id); if (!m) return;
        m.reactions = { ...m.reactions, [row.user_id]: row.emoji };
        refreshOne(m);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'poll_votes', filter: `conversation_id=eq.${id}` }, () => resync())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_pins', filter: `conversation_id=eq.${id}` }, () => resync())
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'message_views' }, () => resync())
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        readAt.set(row.user_id, row.last_read_at); updateTicks();
      })
      .subscribe((s) => { if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') console.warn('chat realtime:', s); });
  }

  // Catch up after being offline or in the background.
  const resync = debounce(async () => {
    try {
      const page = await read('chat_messages', { p_conv: id, p_limit: PAGE });
      const ids = new Set(page.map(m => m.id));
      // Messages that were unsent/hidden while away disappear too.
      const newest = page[page.length - 1]?.created_at;
      for (const mid of [...order]) { const m = msgs.get(mid); if (!m._status && newest && m.created_at >= newest && !ids.has(mid)) { msgs.delete(mid); order = order.filter(x => x !== mid); } }
      page.filter(visible).forEach(m => { const old = msgs.get(m.id); upsert({ ...m, pinned: !!m.pinned, poll: m.poll ?? null, once: m.once ?? null }); if (old && !old._status) delete msgs.get(m.id)._status; });
      const fresh = await loadConversations({ force: true });
      fresh.find(c => c.id === id)?.members.forEach(mm => readAt.set(mm.id, mm.last_read_at));
      renderAll(); markRead();
    } catch {}
  }, 300);
  const onVisible = () => document.visibilityState === 'visible' && (resync(), markRead());

  try { await loadLatest(); } catch (e) { list.replaceChildren(errorBox(e, () => location.reload())); }
  await connect();
  markRead();
  drawStatus();
  syncButtons();
  getProfiles(conv.members.map(m => m.id)).catch(() => {});

  const io = new IntersectionObserver((es) => es[0].isIntersecting && list.dataset.ready && loadOlder(), { root: list, rootMargin: '300px 0px 0px 0px' });
  io.observe(topSentinel);
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('online', resync);
  const offPresence = on('presence', drawStatus);
  if (matchMedia('(pointer: fine)').matches && !requestBar) ta.focus();

  // Cleanup when leaving the chat: one channel, one observer, listeners, recorder.
  return () => {
    if (channel) sb.removeChannel(channel);
    if (rec) { rec.cancel(); rec = null; }
    clearInterval(recTimer);
    io.disconnect(); clearTimeout(typingTimer);
    document.removeEventListener('visibilitychange', onVisible);
    removeEventListener('online', resync);
    offPresence();
    list.querySelectorAll('.voice').forEach(v => v._dispose?.());
    for (const m of msgs.values()) { if (m._localUrl) URL.revokeObjectURL(m._localUrl); if (m._localAudio) URL.revokeObjectURL(m._localAudio); }
  };
}
