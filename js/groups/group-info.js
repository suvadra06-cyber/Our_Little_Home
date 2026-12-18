// Group details: photo, name, members (add/remove for admins), leave.
import { rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, errorBox, empty, menu, confirmDialog, promptDialog, toast, toastError, busy } from '../core/ui.js';
import { avatar, pickFiles } from '../storage/media.js';
import { go } from '../core/router.js';
import { loadConversations, convAvatar, forgetConversations } from '../chat/conversations.js';
import { memberPicker } from './member-picker.js';
import { uploadGroupPhoto } from './new-group.js';

export default async function render(root, { id }) {
  root.append(topbar({ title: 'Group info', back: `#/chat/${id}` }));
  const body = h('div', null, spinner());
  root.append(body);

  async function draw() {
    let c;
    try { c = (await loadConversations({ force: true })).find(x => x.id === id); }
    catch (e) { body.replaceChildren(errorBox(e, draw)); return; }
    if (!c || !c.is_group) { body.replaceChildren(empty('users', 'Group not found', "You may have left it.", h('a', { class: 'btn', href: '#/chats' }, 'Back to chats'))); return; }
    const admin = c.my_role === 'admin';

    const photoBtn = h('button', { type: 'button', class: 'btn small', hidden: !admin }, icon('camera'), 'Change photo');
    photoBtn.onclick = async () => {
      const [f] = await pickFiles(); if (!f) return;
      await busy(photoBtn, async () => { await uploadGroupPhoto(id, f); toast('Group photo updated'); forgetConversations(); });
      draw();
    };
    const renameBtn = h('button', { type: 'button', class: 'btn small', hidden: !admin }, icon('edit'), 'Rename');
    renameBtn.onclick = async () => {
      const n = await promptDialog('Group name', { value: c.name, maxLength: 50 });
      if (n == null || !n.trim() || n.trim() === c.name) return;
      try { await rpc('group_update', { p_conv: id, p_name: n.trim(), p_avatar_path: null }); toast('Renamed'); draw(); }
      catch (e) { toastError(e); }
    };
    const addBtn = h('button', { type: 'button', class: 'btn primary small', hidden: !admin }, icon('plus'), 'Add people');
    addBtn.onclick = () => sheet((close) => {
      const picker = memberPicker({ exclude: c.members.map(m => m.id) });
      const ok = h('button', { type: 'button', class: 'btn primary block' }, 'Add');
      ok.onclick = () => busy(ok, async () => {
        const sel = picker.selected();
        if (!sel.length) return close();
        await rpc('group_add_members', { p_conv: id, p_members: sel.map(m => m.id) });
        close(); toast(`Added ${sel.length}`); draw();
      });
      return h('div', null, picker, h('div', { class: 'sheet-body', style: { paddingTop: '10px' } }, ok));
    }, { title: 'Add people' });

    const leave = h('button', { type: 'button', class: 'btn danger block' }, icon('logout'), 'Leave group');
    leave.onclick = async () => {
      if (!(await confirmDialog('Leave this group?', { ok: 'Leave', danger: true }))) return;
      busy(leave, async () => { await rpc('group_remove_member', { p_conv: id, p_user: state.me.id }); forgetConversations(); toast('You left the group'); go('/chats'); });
    };

    body.replaceChildren(
      h('div', { class: 'center', style: { padding: '20px 16px 8px', display: 'grid', justifyItems: 'center', gap: '8px' } },
        convAvatar(c, 96), h('h2', { style: { margin: '4px 0 0' } }, c.name), h('p', { class: 'muted', style: { margin: 0 } }, `${c.members.length} members`),
        h('div', { class: 'row', style: { flexWrap: 'wrap', justifyContent: 'center' } }, photoBtn, renameBtn, addBtn)),
      h('h2', { class: 'section-title' }, 'Members'),
      h('div', { role: 'list' }, c.members.map(m => h('div', { class: 'list-item', role: 'listitem' },
        h('a', { href: `#/profile/${m.id}`, 'aria-label': m.display_name }, avatar(m, 44)),
        h('a', { href: `#/profile/${m.id}`, class: 'grow', style: { textDecoration: 'none' } },
          h('div', { class: 'name' }, m.display_name, m.id === state.me.id ? h('span', { class: 'muted' }, ' (you)') : null),
          h('div', { class: 'sub' }, m.role === 'admin' ? 'Group admin' : (state.online.has(m.id) ? 'Online' : ''))),
        admin && m.id !== state.me.id ? h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Options for ${m.display_name}`, onclick: (ev) => menu([
          { label: `Remove ${m.display_name}`, icon: 'trash', danger: true, onClick: async () => {
            if (!(await confirmDialog(`Remove ${m.display_name} from the group?`, { ok: 'Remove', danger: true }))) return;
            try { await rpc('group_remove_member', { p_conv: id, p_user: m.id }); toast('Removed'); draw(); } catch (e) { toastError(e); }
          } },
        ], { anchor: ev.currentTarget }) }, icon('more')) : null))),
      h('div', { class: 'section' }, leave));
  }
  await draw();
}
