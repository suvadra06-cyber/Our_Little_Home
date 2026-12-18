// Create a group: name, optional photo, members.
import { rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, icon, sheet, toast, toastError } from '../core/ui.js';
import { pickFiles, compressPhoto, uploadBlob, newPath } from '../storage/media.js';
import { memberPicker } from './member-picker.js';
import { forgetConversations } from '../chat/conversations.js';

/** Uploads a group photo for an existing group (admins only). Returns the path. */
export async function uploadGroupPhoto(convId, file) {
  const { full } = await compressPhoto(file, { maxSide: 512, targetBytes: 80_000 });
  const path = newPath(`chat/${convId}/${state.me.id}`, full, '_group');
  await uploadBlob(path, full);
  await rpc('group_update', { p_conv: convId, p_name: null, p_avatar_path: path });
  return path;
}

export function newGroupSheet(onCreated) {
  let photo = null, previewUrl = null;
  sheet((close) => {
    const name = h('input', { class: 'input', id: 'ng-name', maxLength: 50, required: true, placeholder: 'e.g. Besties' });
    const photoBtn = h('button', { type: 'button', class: 'avatar', style: { '--s': '64px', border: '0', cursor: 'pointer' }, 'aria-label': 'Choose a group photo' }, icon('camera'));
    photoBtn.style.setProperty('--s', '64px');
    photoBtn.onclick = async () => {
      const [f] = await pickFiles();
      if (!f) return;
      photo = f;
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = URL.createObjectURL(f);
      photoBtn.replaceChildren(h('img', { src: previewUrl, alt: 'Group photo preview' }));
    };
    const count = h('span', { class: 'hint' }, '0 selected');
    const picker = memberPicker({ onChange: (sel) => { count.textContent = `${sel.length} selected`; } });
    const create = h('button', { type: 'submit', class: 'btn primary block' }, 'Create group');
    const form = h('form', {
      noValidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        const n = name.value.trim();
        if (!n) { toast('Please give the group a name.', { type: 'err' }); name.focus(); return; }
        const members = picker.selected();
        if (!members.length) { toast('Pick at least one person.', { type: 'err' }); return; }
        create.disabled = true; create.textContent = 'Creating…';
        try {
          const id = await rpc('create_group', { p_name: n, p_members: members.map(m => m.id) });
          if (photo) { try { await uploadGroupPhoto(id, photo); } catch (err) { toastError(err); } }
          forgetConversations();
          close(); toast('Group created', { type: 'ok' });
          onCreated?.(id);
        } catch (err) { toastError(err); create.disabled = false; create.textContent = 'Create group'; }
      },
    },
      h('div', { class: 'sheet-body' },
        h('div', { class: 'row', style: { marginBottom: '12px' } }, photoBtn,
          h('div', { class: 'field grow', style: { margin: 0 } }, h('label', { for: 'ng-name' }, 'Group name'), name))),
      h('div', { class: 'row between', style: { padding: '0 16px 6px' } }, h('span', { class: 'label' }, 'Members'), count),
      picker,
      h('div', { class: 'sheet-body', style: { position: 'sticky', bottom: '0', background: 'var(--surface)', paddingTop: '10px' } }, create));
    return form;
  }, { title: 'New group', onClose: () => previewUrl && URL.revokeObjectURL(previewUrl) });
}
