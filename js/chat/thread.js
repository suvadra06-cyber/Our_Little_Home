// One chat. Live through Supabase Realtime:
//   • postgres_changes on messages / reactions / members (filtered to this chat)
//   • broadcast "typing" on the private channel conv:<id>
// Messages show instantly when you press send (optimistic), then get a ✓.
import { sb, q, rpc, read } from '../core/supa.js';
import { state, on, cachedProfile, getProfiles } from '../core/store.js';
import { privateChannel, refreshBadges } from '../core/realtime.js';
import { h, icon, iconBtn, sheet, spinner, errorBox, empty, confirmDialog, toast, toastError, shortTime, dayLabel, debounce, autoGrow } from '../core/ui.js';
import { avatar, mediaImg, lightbox, pickFiles, uploadPhotos, removeFiles } from '../storage/media.js';
import { loadConversations, convTitle, convAvatar, others } from './conversations.js';

const PAGE = 40;
const REACTIONS = ['❤️', '😂', '😮', '😢', '😍', '👍'];
const EMOJIS = '😀😂🥰😍😘😊😇🙂😉😋😜🤪🤗🤭😴🥺😢😭😤😳😱🤔🙄😌💖💕💗💓💞💘💝❤️🧡💛💚💙💜🤍🌸🌷🌹🌺🌻✨⭐🌙☀️🌈🔥🎉🎂🎁🍰🍓🍫☕🧋👍👏🙌🙏🤞✌️👋💪🫶💯'.match(/\p{Extended_Pictographic}(️)?/gu);

/**
 * Extension point: other modules (for example a future calls module) can add
 * buttons to the chat header: chatHeaderActions.push((conv) => buttonNode).
 */
export const chatHeaderActions = [];

export default async function render(root, { id }) {
  const me = state.me.id;
  const wrap = h('div', { class: 'thread' });
  root.append(wrap);
  wrap.append(h('header', { class: 'topbar' }, iconBtn('back', 'Back to chats', () => (location.hash = '#/chats')), h('div', { class: 'grow' }, 'Loading…')), spinner());

  // ---------- load chat ----------
  let conv;
  try {
    conv = (await loadConversations()).find(c => c.id === id) || (await loadConversations({ force: true })).find(c => c.id === id);
  } catch (e) { wrap.replaceChildren(errorBox(e, () => location.reload())); return; }
  if (!conv) {
    wrap.replaceChildren(h('header', { class: 'topbar' }, iconBtn('back', 'Back', () => (location.hash = '#/chats')), h('h1', null, 'Chat')),
      empty('🫧', 'Chat not found', "You're not in this chat (any more).", h('a', { class: 'btn', href: '#/chats' }, 'Back to chats')));
    return;
  }
  const readAt = new Map(conv.members.map(m => [m.id, m.last_read_at]));   // seen ticks
  const nameOf = (uid) => (uid === me ? 'You' : (conv.members.find(m => m.id === uid) || cachedProfile(uid))?.display_name || 'Someone');

  // ---------- header ----------
  const status = h('div', { class: 'status-line', 'aria-live': 'polite' });
  const headLink = conv.is_group ? `#/group/${conv.id}` : `#/profile/${others(conv)[0]?.id || ''}`;
  const header = h('header', { class: 'topbar' },
    iconBtn('back', 'Back to chats', () => (location.hash = '#/chats')),
    h('a', { href: headLink, class: 'row grow', style: { textDecoration: 'none', minWidth: 0 }, 'aria-label': `${convTitle(conv)} details` },
      convAvatar(conv, 38),
      h('div', { style: { minWidth: 0 } }, h('div', { class: 'title ellipsis', style: { fontWeight: 700 } }, convTitle(conv)), status)),
    ...chatHeaderActions.map(fn => fn(conv)).filter(Boolean),
    conv.is_group ? h('a', { class: 'icon-btn', href: `#/group/${conv.id}`, 'aria-label': 'Group info' }, icon('users')) : null);

  const list = h('div', { class: 'messages', role: 'log', 'aria-label': 'Messages', 'aria-live': 'polite', tabindex: '0' });
  const topSentinel = h('div', { class: 'sentinel', 'aria-hidden': 'true' });
  const typingEl = h('div', { class: 'typing-dots', hidden: true, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

  // ---------- composer ----------
  let replyTo = null;
  const replyBar = h('div', { class: 'replying', hidden: true });
  const ta = h('textarea', { rows: 1, maxLength: 4000, placeholder: 'Message…', 'aria-label': 'Write a message', enterKeyHint: 'send' });
  const fit = autoGrow(ta);
  const sendBtn = h('button', { type: 'submit', class: 'send-btn', 'aria-label': 'Send', disabled: true }, icon('send'));
  const emojiPanel = h('div', { class: 'emoji-grid', hidden: true, role: 'group', 'aria-label': 'Emoji' },
    EMOJIS.map(e => h('button', { type: 'button', 'aria-label': e, onclick: () => insertText(e) }, e)));
  const emojiBtn = iconBtn('smile', 'Emoji', () => { emojiPanel.hidden = !emojiPanel.hidden; emojiBtn.setAttribute('aria-expanded', String(!emojiPanel.hidden)); });
  emojiBtn.setAttribute('aria-expanded', 'false');
  const photoBtn = iconBtn('image', 'Send photos', sendPhotos);
  const form = h('form', { onsubmit: (e) => { e.preventDefault(); sendText(); } }, emojiBtn, photoBtn, ta, sendBtn);
  const composer = h('div', { class: 'composer-bar' }, replyBar, emojiPanel, form);

  wrap.replaceChildren(header, list, composer);
  list.append(topSentinel);

  ta.addEventListener('input', () => { sendBtn.disabled = !ta.value.trim(); sendTyping(); });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); sendText(); }
  });
  function insertText(t) {
    const s = ta.selectionStart ?? ta.value.length, en = ta.selectionEnd ?? ta.value.length;
    ta.value = ta.value.slice(0, s) + t + ta.value.slice(en);
    ta.selectionStart = ta.selectionEnd = s + t.length;
    ta.dispatchEvent(new Event('input')); ta.focus();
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
    msgs.set(m.id, merged);
    if (!old) { order.push(m.id); sortOrder(); }
    return merged;
  }

  // ---------- rendering ----------
  function renderAll() {
    const keepBottom = !list.dataset.ready || nearBottom();
    list.replaceChildren(topSentinel);
    if (!oldestDone && order.length) list.append(h('div', { class: 'load-older' }, h('div', { class: 'spinner', style: { width: '18px', height: '18px' } })));
    if (!order.length) list.append(h('div', { class: 'empty', style: { padding: '40px 20px' } }, h('div', { class: 'em' }, '👋'), h('p', null, 'Say hi! Your messages appear here.')));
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
    updateTicks();
    if (atBottom || m.sender_id === me) toBottom(true);
  }

  function refreshOne(m) {
    if (!m._el?.isConnected) return renderAll();
    const idx = order.indexOf(m.id);
    const fresh = msgEl(m, msgs.get(order[idx - 1])?.sender_id !== m.sender_id);
    m._el.replaceWith(fresh); m._el = fresh;
    updateTicks();
  }

  function msgEl(m, showSender) {
    const mine = m.sender_id === me;
    const el = h('div', {
      class: `msg ${mine ? 'mine' : ''} ${m._status === 'pending' ? 'pending' : ''}`, tabindex: '0', dataset: { id: m.id },
      'aria-label': `${nameOf(m.sender_id)} at ${shortTime(m.created_at)}: ${m.deleted_at ? 'message deleted' : (m.body || 'photo')}`,
    });
    if (conv.is_group && !mine && showSender) el.append(h('div', { class: 'sender' }, nameOf(m.sender_id)));
    if (m.reply_to && !m.deleted_at) {
      const r = msgs.get(m.reply_to);
      el.append(h('button', { type: 'button', class: 'quote', onclick: () => msgs.get(m.reply_to)?._el?.scrollIntoView({ block: 'center', behavior: 'smooth' }) },
        `↪ ${r ? nameOf(r.sender_id) + ': ' + (r.deleted_at ? 'deleted message' : (r.body || '📷 Photo')) : 'an earlier message'}`));
    }
    let bubble;
    if (m.deleted_at) bubble = h('div', { class: 'bubble deleted' }, mine ? 'You deleted a message' : 'This message was deleted');
    else if (m.image_path || m._localUrl) {
      const ratio = m.image_w && m.image_h ? Math.min(1.6, Math.max(0.6, m.image_w / m.image_h)).toFixed(3) : 1;
      const img = m._localUrl
        ? h('div', { class: 'media', style: { '--ar': ratio } }, h('img', { class: 'real loaded', src: m._localUrl, alt: 'Photo being sent' }))
        : mediaImg({ path: m.image_path, thumb: m.image_thumb, blur: m.image_blur, ratio, alt: `Photo from ${nameOf(m.sender_id)}` });
      img.style.setProperty('--ar', ratio);
      img.addEventListener('click', () => !m._localUrl && lightbox({ path: m.image_path, thumb: m.image_thumb, blur: m.image_blur }, 'Photo'));
      bubble = h('div', { class: 'bubble photo' }, img, m.body ? h('div', { class: 'cap' }, linkify(m.body)) : null);
      if (m._progress != null && m._status === 'pending') bubble.append(h('div', { class: 'progress upload-bar' }, h('i', { style: { width: `${Math.round(m._progress * 100)}%` } })));
    } else bubble = h('div', { class: 'bubble' }, linkify(m.body));
    el.append(bubble);

    const reacts = Object.values(m.reactions || {}).filter(Boolean);
    if (reacts.length) {
      const counts = {}; reacts.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
      el.append(h('button', { type: 'button', class: 'reacts', 'aria-label': `Reactions: ${reacts.join(' ')}`, onclick: () => whoReacted(m) },
        Object.entries(counts).map(([e, n]) => (n > 1 ? `${e}${n}` : e)).join(' ')));
    }
    if (m._status === 'pending') el.append(h('div', { class: 'tick' }, icon('clock'), ' Sending…'));
    if (m._status === 'failed') el.append(h('div', { class: 'tick failed' }, 'Not sent · ', h('button', { type: 'button', onclick: () => retry(m) }, 'Retry')));
    attachGestures(el, m);
    return el;
  }

  /** "Sent ✓" / "Seen ✓✓" under my latest delivered message. */
  function updateTicks() {
    list.querySelectorAll('.tick.status').forEach(t => t.remove());
    const lastMine = [...order].reverse().map(x => msgs.get(x)).find(m => m.sender_id === me && !m._status?.match(/pending|failed/) && !m.deleted_at);
    if (!lastMine?._el) return;
    const othersIds = conv.members.map(x => x.id).filter(x => x !== me);
    const seenBy = othersIds.filter(uid => readAt.get(uid) && new Date(readAt.get(uid)) >= new Date(lastMine.created_at));
    const allSeen = othersIds.length && seenBy.length === othersIds.length;
    const text = allSeen ? (conv.is_group ? 'Seen by everyone' : 'Seen') : seenBy.length && conv.is_group ? `Seen by ${seenBy.length}` : 'Sent';
    lastMine._el.append(h('div', { class: `tick status ${seenBy.length ? 'seen' : ''}` }, seenBy.length ? '✓✓ ' : '✓ ', text));
  }

  function linkify(text) {
    const parts = String(text || '').split(/(https?:\/\/[^\s<]+)/g);
    return parts.map((p, i) => (i % 2 ? h('a', { href: p, target: '_blank', rel: 'noopener noreferrer' }, p) : p));
  }

  // ---------- gestures: long-press / right-click / Enter → actions; double-tap → ❤️ ----------
  function attachGestures(el, m) {
    if (m._status === 'pending' || m.deleted_at) return;
    let timer = null, lastTap = 0;
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); actions(m); });
    el.addEventListener('pointerdown', (e) => { if (e.pointerType !== 'mouse') timer = setTimeout(() => { timer = null; navigator.vibrate?.(15); actions(m); }, 480); });
    const cancel = () => { clearTimeout(timer); timer = null; };
    el.addEventListener('pointermove', cancel); el.addEventListener('pointercancel', cancel);
    el.addEventListener('pointerup', (e) => {
      cancel();
      if (e.target.closest('a,button,.media')) return;
      const now = Date.now();
      if (now - lastTap < 300) { react(m, '❤️'); lastTap = 0; } else lastTap = now;
    });
    el.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === el) { e.preventDefault(); actions(m); } });
  }

  function actions(m) {
    const mine = m.sender_id === me;
    const myReact = m.reactions?.[me];
    sheet((close) => h('div', null,
      h('div', { class: 'react-row', role: 'group', 'aria-label': 'React' }, REACTIONS.map(r => h('button', {
        type: 'button', 'aria-label': `React ${r}`, 'aria-pressed': String(myReact === r), onclick: () => { close(); react(m, r); },
      }, r))),
      h('div', { class: 'menu' },
        h('button', { type: 'button', onclick: () => { close(); setReply(m); } }, icon('reply'), 'Reply'),
        m.body ? h('button', { type: 'button', onclick: () => { close(); navigator.clipboard?.writeText(m.body).then(() => toast('Copied')); } }, icon('copy'), 'Copy text') : null,
        mine ? h('button', { type: 'button', class: 'danger', onclick: () => { close(); del(m); } }, icon('trash'), 'Delete for everyone') : null,
        h('button', { type: 'button', onclick: close }, 'Cancel'))), { label: 'Message actions' });
  }

  async function whoReacted(m) {
    const entries = Object.entries(m.reactions || {}).filter(([, e]) => e);
    sheet(h('div', null, entries.map(([uid, e]) => h('div', { class: 'list-item' }, avatar(cachedProfile(uid) || { display_name: nameOf(uid) }, 36),
      h('span', { class: 'grow name' }, nameOf(uid)), h('span', { style: { fontSize: '22px' } }, e)))), { title: 'Reactions' });
  }

  async function react(m, emoji) {
    const prev = m.reactions?.[me] || null;
    const next = prev === emoji ? null : emoji;
    m.reactions = { ...m.reactions, [me]: next };
    refreshOne(m);
    try { await rpc('react_to_message', { p_message: m.id, p_emoji: next }); }
    catch (e) { m.reactions = { ...m.reactions, [me]: prev }; refreshOne(m); toastError(e); }
  }

  async function del(m) {
    if (!(await confirmDialog('Delete this message for everyone?', { ok: 'Delete', danger: true }))) return;
    const before = { ...m };
    Object.assign(m, { deleted_at: new Date().toISOString(), body: '', image_path: null, reactions: {} });
    refreshOne(m);
    try { const paths = await rpc('delete_message', { p_message: m.id }); removeFiles(paths); }
    catch (e) { Object.assign(m, before); refreshOne(m); toastError(e); }
  }

  function setReply(m) {
    replyTo = m;
    replyBar.hidden = !m;
    replyBar.replaceChildren(...(m ? [
      h('span', { class: 'ellipsis' }, '↪ Replying to ', h('b', null, nameOf(m.sender_id)), ': ', m.body || '📷 Photo'),
      h('button', { type: 'button', class: 'linklike', onclick: () => setReply(null) }, 'Cancel')] : []));
    if (m) ta.focus();
  }

  // ---------- sending ----------
  async function sendText() {
    const body = ta.value.trim();
    if (!body) return;
    ta.value = ''; fit(); sendBtn.disabled = true; emojiPanel.hidden = true;
    const m = upsert({ id: crypto.randomUUID(), conversation_id: id, sender_id: me, body, reply_to: replyTo?.id ?? null, created_at: new Date().toISOString(), _status: 'pending' }, { local: true });
    setReply(null);
    appendOne(m);
    await deliver(m);
  }

  async function deliver(m) {
    try {
      const row = await q(() => sb.from('messages').insert({
        id: m.id, conversation_id: id, body: m.body || '', reply_to: m.reply_to,
        image_path: m.image_path ?? null, image_thumb: m.image_thumb ?? null, image_blur: m.image_blur ?? null,
        image_w: m.image_w ?? null, image_h: m.image_h ?? null,
      }).select('id,created_at').single());
      Object.assign(m, { created_at: row.created_at, _status: 'sent' });
    } catch (e) {
      if (/already exists/.test(e.message)) m._status = 'sent';       // it did arrive
      else { m._status = 'failed'; if (!navigator.onLine) toast("You're offline — tap Retry when you're back."); else toastError(e); }
    }
    // (the local preview stays until you leave the chat, so the photo never flickers)
    refreshOne(m);
  }

  function retry(m) { m._status = 'pending'; refreshOne(m); m.image_path || !m._file ? deliver(m) : uploadAndSend(m); }

  async function sendPhotos() {
    const files = (await pickFiles({ multiple: true })).slice(0, 10);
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
      const [u] = await uploadPhotos([m._file], `chat/${id}/${me}`, debounce((f) => { m._progress = f; const bar = m._el?.querySelector('.upload-bar i'); if (bar) bar.style.width = `${Math.round(f * 100)}%`; }, 30));
      Object.assign(m, { image_path: u.path, image_thumb: u.thumb_path, image_blur: u.blur, image_w: u.width, image_h: u.height });
      delete m._progress;
      await deliver(m);
    } catch (e) { m._status = 'failed'; refreshOne(m); toastError(e); }
  }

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
    typingEl.hidden = !typers.size;
    if (typers.size) {
      status.className = 'status-line typing';
      status.textContent = conv.is_group ? `${[...typers.keys()].map(nameOf).join(', ')} typing…` : 'typing…';
      if (atBottom) toBottom(true);
      return;
    }
    status.className = 'status-line';
    if (conv.is_group) {
      const onlineCount = conv.members.filter(x => x.id !== me && state.online.has(x.id)).length;
      status.textContent = `${conv.members.length} members${onlineCount ? ` · ${onlineCount} online` : ''}`;
    } else {
      const o = others(conv)[0];
      status.textContent = o && state.online.has(o.id) ? 'Online' : '';
    }
  }

  // ---------- data ----------
  async function loadLatest() {
    const page = await read('chat_messages', { p_conv: id, p_limit: PAGE });
    page.forEach(m => upsert(m));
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
      page.forEach(m => upsert(m));
      renderAll();
      list.scrollTop = prevTop + (list.scrollHeight - prevH);
    } catch (e) { toastError(e); }
    finally { loadingOlder = false; }
  }

  const markRead = debounce(async () => {
    if (document.visibilityState !== 'visible') return;
    try { await rpc('mark_read', { p_conv: id }); refreshBadges(); } catch {}
  }, 400);

  async function connect() {
    channel = await privateChannel(`conv:${id}`, { broadcast: { self: false } });
    channel
      .on('broadcast', { event: 'typing' }, ({ payload }) => payload?.user_id && payload.user_id !== me && showTyping(payload.user_id))
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        const existed = msgs.has(row.id);
        const m = upsert({ ...row, reactions: msgs.get(row.id)?.reactions || {} });
        if (row.sender_id !== me) { typers.delete(row.sender_id); drawStatus(); markRead(); }
        if (!m.reactions) m.reactions = {};
        existed ? refreshOne(m) : appendOne(m);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        const m = msgs.get(row.id); if (!m) return;
        Object.assign(m, { body: row.body, image_path: row.image_path, image_thumb: row.image_thumb, deleted_at: row.deleted_at });
        if (row.deleted_at) m.reactions = {};
        refreshOne(m);
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        const m = row && msgs.get(row.message_id); if (!m) return;
        m.reactions = { ...m.reactions, [row.user_id]: row.emoji };
        refreshOne(m);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${id}` }, ({ new: row }) => {
        readAt.set(row.user_id, row.last_read_at); updateTicks();
      })
      .subscribe((s) => { if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') console.warn('chat realtime:', s); });
  }

  // Catch up after being offline or in the background.
  const resync = debounce(async () => {
    try {
      const page = await read('chat_messages', { p_conv: id, p_limit: PAGE });
      page.forEach(m => upsert(m));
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
  getProfiles(conv.members.map(m => m.id)).catch(() => {});

  const io = new IntersectionObserver((es) => es[0].isIntersecting && list.dataset.ready && loadOlder(), { root: list, rootMargin: '300px 0px 0px 0px' });
  io.observe(topSentinel);
  document.addEventListener('visibilitychange', onVisible);
  addEventListener('online', resync);
  const offPresence = on('presence', drawStatus);
  if (matchMedia('(pointer: fine)').matches) ta.focus();

  // Cleanup when leaving the chat: one channel, one observer, listeners.
  return () => {
    if (channel) sb.removeChannel(channel);
    io.disconnect(); clearTimeout(typingTimer);
    document.removeEventListener('visibilitychange', onVisible);
    removeEventListener('online', resync);
    offPresence();
    for (const m of msgs.values()) if (m._localUrl) URL.revokeObjectURL(m._localUrl);
  };
}
