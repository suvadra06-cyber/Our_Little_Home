// "Send in a message": share a post into one or more chats (recent chats + people).
import { sb, q, rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, sheet, spinner, toast, toastError, busy, debounce } from '../core/ui.js';
import { avatar } from '../storage/media.js';
import { loadConversations, convTitle, convAvatar, forgetConversations } from './conversations.js';

export function sharePostSheet(postId) {
  sheet((close) => {
    const chosen = new Map();         // key → { conv?, person? , label }
    const search = h('input', { class: 'input', type: 'search', placeholder: 'Search people', 'aria-label': 'Search people' });
    const list = h('div', { class: 'share-list', role: 'group', 'aria-label': 'Send to' }, spinner());
    const note = h('input', { class: 'input', maxLength: 500, placeholder: 'Write a message (optional)', 'aria-label': 'Message' });
    const sendBtn = h('button', { type: 'button', class: 'btn primary block', disabled: true }, 'Send');
    let convs = [], people = [];

    const row = (key, pic, title, sub, payload) => {
      const id = `sh-${key}`;
      const cb = h('input', { type: 'checkbox', id, class: 'check', checked: chosen.has(key) });
      cb.onchange = () => { cb.checked ? chosen.set(key, payload) : chosen.delete(key); sendBtn.disabled = !chosen.size; sendBtn.textContent = chosen.size > 1 ? `Send separately (${chosen.size})` : 'Send'; };
      return h('label', { class: 'list-item', for: id }, pic, h('div', { class: 'grow' }, h('div', { class: 'name' }, title), sub ? h('div', { class: 'sub' }, sub) : null), cb);
    };
    const draw = () => {
      const t = search.value.trim().toLowerCase();
      const cRows = convs.filter(c => !t || convTitle(c).toLowerCase().includes(t)).slice(0, 12)
        .map(c => row(`c:${c.id}`, convAvatar(c, 40), convTitle(c), c.is_group ? 'Group' : null, { conv: c.id }));
      const inDm = new Set(convs.filter(c => !c.is_group).flatMap(c => c.members.map(m => m.id)));
      const pRows = people.filter(p => !inDm.has(p.id) && (!t || p.display_name.toLowerCase().includes(t))).slice(0, 12)
        .map(p => row(`p:${p.id}`, avatar(p, 40), p.display_name, null, { person: p.id }));
      list.replaceChildren(...cRows, ...pRows);
      if (!cRows.length && !pRows.length) list.append(h('p', { class: 'center muted', style: { padding: '14px' } }, 'No one found.'));
    };
    search.addEventListener('input', debounce(draw, 120));

    (async () => {
      try {
        [convs, people] = await Promise.all([
          loadConversations().then(r => r.filter(c => c.state !== 'request')),
          q(() => sb.from('profiles').select('id,display_name,avatar_path').eq('status', 'approved').neq('id', state.me.id).order('display_name').limit(200), { retry: true }),
        ]);
        draw();
      } catch (e) { list.replaceChildren(h('p', { class: 'center muted' }, e.message)); }
    })();

    sendBtn.onclick = () => busy(sendBtn, async () => {
      let sent = 0;
      for (const target of chosen.values()) {
        try {
          const conv = target.conv || await rpc('get_or_create_dm', { p_other: target.person });
          await q(() => sb.from('messages').insert({ conversation_id: conv, body: note.value.trim(), shared_post_id: postId }));
          sent++;
        } catch (e) { toastError(e); }
      }
      forgetConversations();
      if (sent) { close(); toast(sent === 1 ? 'Sent' : `Sent to ${sent} chats`, { type: 'ok' }); }
    });

    return h('div', { class: 'sheet-body share-sheet' }, search, list, note, sendBtn);
  }, { title: 'Send to', wide: true });
}

