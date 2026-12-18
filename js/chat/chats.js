// Messages: Notes row, chats (newest first, unread counts, blue online dot), Requests folder.
// #/chats/requests shows message requests (Accept / Decline).
import { rpc, read } from '../core/supa.js';
import { state, on } from '../core/store.js';
import { h, icon, iconBtn, topbar, sheet, spinner, empty, errorBox, timeAgo, toast, toastError, menu, confirmDialog, promptDialog, busy } from '../core/ui.js';
import { refreshBadges } from '../core/realtime.js';
import { go } from '../core/router.js';
import { avatar } from '../storage/media.js';
import { loadConversations, convTitle, convAvatar, previewText, forgetConversations } from './conversations.js';
import { memberPicker } from '../groups/member-picker.js';
import { newGroupSheet } from '../groups/new-group.js';
import { getSettings, hasHiddenWord } from '../core/settings-store.js';

export default async function render(root) {
  const requestsView = location.hash.startsWith('#/chats/requests');
  root.append(topbar(requestsView
    ? { title: 'Message requests', back: '#/chats' }
    : { title: state.me.display_name, actions: [iconBtn('edit', 'New message', (e) => menu([
      { label: 'New message', icon: 'message', onClick: newChat },
      { label: 'New group', icon: 'users', onClick: () => newGroupSheet((id) => go(`/chat/${id}`)) },
      { label: 'Message requests', icon: 'inbox', onClick: () => go('/chats/requests') },
    ], { anchor: e.currentTarget, title: 'New' }))] }));
  const notes = h('div', { class: 'notes-row', role: 'list', 'aria-label': 'Notes' });
  const reqLink = h('a', { class: 'req-link', href: '#/chats/requests', hidden: true });
  const head = h('div', { class: 'chats-head' }, h('h2', null, 'Messages'), reqLink);
  const list = h('div', { role: 'list', 'aria-label': requestsView ? 'Message requests' : 'Chats' }, spinner());
  if (!requestsView) root.append(notes, head);
  else root.append(h('p', { class: 'hint section' }, "These people aren't in your chats yet. They won't know you've seen their message until you accept."));
  root.append(list);
  let showHidden = false;

  async function load(force = true) {
    try {
      const all = await loadConversations({ force });
      const reqs = all.filter(c => c.state === 'request' && c.last_message);
      if (requestsView) return drawRequests(reqs);
      reqLink.hidden = !reqs.length;
      reqLink.replaceChildren(icon('inbox'), `Requests (${reqs.length})`);
      const convs = all.filter(c => c.state !== 'request');
      if (!convs.length) {
        list.replaceChildren(empty('message', 'No messages yet', 'Send a message, a photo or a voice note to someone.',
          h('button', { type: 'button', class: 'btn primary', onclick: newChat }, 'Send a message')));
        return;
      }
      list.replaceChildren(...convs.map(chatRow));
      refreshBadges();
    } catch (e) { list.replaceChildren(errorBox(e, () => load())); }
  }

  function chatRow(c) {
    const row = h('div', { class: `chat-row ${c.unread ? 'unread' : ''}`, role: 'listitem' },
      h('a', { class: 'list-item chat-item', href: `#/chat/${c.id}`, 'aria-label': `${convTitle(c)}${c.unread ? `, ${c.unread} unread` : ''}` },
        convAvatar(c, 52),
        h('div', { class: 'grow' },
          h('div', { class: 'row between' }, h('span', { class: 'name ellipsis' }, convTitle(c)),
            h('span', { class: 'sub', style: { flex: 'none' } }, timeAgo(c.last_message?.created_at || c.sort_at))),
          h('div', { class: 'row between' }, h('span', { class: 'preview ellipsis grow' }, previewText(c)),
            c.unread ? h('span', { class: 'unread-count', 'aria-hidden': 'true' }, c.unread > 99 ? '99+' : c.unread) : null))),
      iconBtn('more', `Options for ${convTitle(c)}`, (e) => rowMenu(c, e.currentTarget), { class: 'icon-btn row-more' }));
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); rowMenu(c, { x: e.clientX, y: e.clientY }); });
    return row;
  }

  function rowMenu(c, anchor) {
    menu([
      { label: 'Delete chat', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog('Delete this chat?', { ok: 'Delete', danger: true, detail: "It's deleted only for you. The other people keep their copy. If someone writes again, the chat comes back without the old messages." }))) return;
        try { await rpc('clear_conversation', { p_conv: c.id }); forgetConversations(); toast('Chat deleted'); load(); } catch (e) { toastError(e); }
      } },
    ], { anchor, title: convTitle(c) });
  }

  async function drawRequests(reqs) {
    const { hidden_words: words } = await getSettings();
    const hidden = reqs.filter(c => hasHiddenWord(c.last_message?.body, words));
    const shown = showHidden ? reqs : reqs.filter(c => !hidden.includes(c));
    if (!reqs.length) { list.replaceChildren(empty('inbox', 'No message requests', 'Messages from people you don’t follow show up here first.')); return; }
    list.replaceChildren(...[...shown.map(c => {
      const acc = h('button', { type: 'button', class: 'btn small primary' }, 'Accept');
      const dec = h('button', { type: 'button', class: 'btn small soft' }, 'Decline');
      acc.onclick = () => busy(acc, async () => { await rpc('accept_request', { p_conv: c.id }); forgetConversations(); go(`/chat/${c.id}`); });
      dec.onclick = () => busy(dec, async () => { await rpc('decline_request', { p_conv: c.id }); forgetConversations(); toast('Declined'); load(); });
      return h('div', { class: 'list-item req-row', role: 'listitem' },
        h('a', { href: `#/chat/${c.id}`, 'aria-label': `Read message from ${convTitle(c)}` }, convAvatar(c, 48)),
        h('a', { class: 'grow', href: `#/chat/${c.id}`, style: { textDecoration: 'none', minWidth: 0 } },
          h('div', { class: 'name' }, convTitle(c)), h('div', { class: 'preview ellipsis' }, previewText(c))),
        acc, dec);
    }), hidden.length ? h('button', { type: 'button', class: 'linklike hidden-toggle', onclick: () => { showHidden = !showHidden; load(false); } },
      showHidden ? 'Hide requests with hidden words' : `Show ${hidden.length} hidden request${hidden.length === 1 ? '' : 's'}`) : null].filter(Boolean));
  }

  // ---- Notes (60 characters, 24 hours) ----
  async function loadNotes() {
    if (requestsView) return;
    let list2 = [];
    try { list2 = await read('live_notes'); } catch { notes.hidden = true; return; }
    const mine = list2.find(n => n.is_me);
    const others = list2.filter(n => !n.is_me);
    notes.replaceChildren(
      h('div', { role: 'listitem' }, h('button', { type: 'button', class: 'note-chip', onclick: () => editNote(mine) },
        h('span', { class: 'note-bubble mine' }, mine ? mine.body : 'Add note'), avatar(state.me, 56), h('span', { class: 'label' }, 'Your note'))),
      ...others.map(n => h('div', { role: 'listitem' }, h('a', { class: 'note-chip', href: `#/profile/${n.user_id}`, onclick: (e) => { e.preventDefault(); openNote(n); } },
        h('span', { class: 'note-bubble' }, n.body), h('span', { class: 'avatar-wrap' }, avatar(n, 56), state.online.has(n.user_id) ? h('span', { class: 'online-dot' }) : null),
        h('span', { class: 'label' }, n.display_name.split(' ')[0])))));
  }
  async function editNote(mine) {
    const text = await promptDialog(mine ? 'Your note' : 'Share a note', { value: mine?.body || '', maxLength: 60, placeholder: 'What’s on your mind? (60 characters)', ok: 'Share' });
    if (text == null) return;
    try { await rpc('set_note', { p_body: text }); toast(text.trim() ? 'Note shared for 24 hours' : 'Note removed'); loadNotes(); }
    catch (e) { toastError(e); }
  }
  function openNote(n) {
    sheet((close) => {
      const input = h('input', { class: 'input', maxLength: 1000, placeholder: `Reply to ${n.display_name.split(' ')[0]}…`, autofocus: true, 'aria-label': 'Reply' });
      const form = h('form', { class: 'row', onsubmit: async (e) => {
        e.preventDefault(); if (!input.value.trim()) return;
        try {
          const conv = await rpc('get_or_create_dm', { p_other: n.user_id });
          const { sb, q } = await import('../core/supa.js');
          await q(() => sb.from('messages').insert({ conversation_id: conv, body: `Replying to your note “${n.body}”: ${input.value.trim()}` }));
          close(); toast('Sent');
        } catch (err) { toastError(err); }
      } }, input, h('button', { type: 'submit', class: 'btn primary' }, 'Send'));
      return h('div', { class: 'sheet-body center' }, avatar(n, 64), h('p', { class: 'note-big' }, n.body), h('p', { class: 'muted small' }, timeAgo(n.created_at)), form);
    }, { title: n.display_name });
  }

  function newChat() {
    sheet((close) => h('div', null,
      memberPicker({
        single: true,
        onPick: async ([p]) => {
          close();
          try { const id = await rpc('get_or_create_dm', { p_other: p.id }); go(`/chat/${id}`); }
          catch (e) { toastError(e); }
        },
      })), { title: 'New message' });
  }

  const offs = [
    on('notification', (n) => n?.type === 'message' && load()),
    on('presence', () => load(false)),
  ];
  loadNotes();
  await load(false);
  return () => offs.forEach(f => f());
}
