// Shared albums: a few people add photos to one place (e.g. a trip). Only members can see an album.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, getProfiles } from '../core/store.js';
import { h, icon, iconBtn, topbar, spinner, empty, errorBox, sheet, menu, toast, toastError, busy, confirmDialog, promptDialog, timeAgo } from '../core/ui.js';
import { avatar, mediaImg, pickFiles, uploadPhotos, removeFiles, lightbox } from '../storage/media.js';
import { memberPicker } from '../groups/member-picker.js';
import { go } from '../core/router.js';

export default async function render(root, params) {
  return params.id ? albumPage(root, params.id) : albumList(root);
}

async function albumList(root) {
  const newBtn = h('button', { type: 'button', class: 'btn small primary' }, icon('plus'), 'New album');
  newBtn.onclick = () => createAlbum();
  root.append(topbar({ title: 'Shared albums', back: true, actions: [newBtn] }));
  const body = h('div', { class: 'album-list' }, spinner());
  root.append(body);
  try {
    const albums = await read('my_albums');
    if (!albums.length) {
      body.replaceChildren(empty('album', 'No shared albums yet', 'Make an album for a trip or a day out, add friends, and everyone can add their photos.',
        h('button', { type: 'button', class: 'btn primary', onclick: () => createAlbum() }, 'Create an album')));
      return;
    }
    body.replaceChildren(...albums.map(a => h('a', { class: 'album-card', href: `#/album/${a.id}` },
      h('div', { class: 'album-cover' }, a.cover ? mediaImg({ path: a.cover.path, thumb: a.cover.thumb_path, blur: a.cover.blur, preferThumb: true, alt: '' }) : h('div', { class: 'media tile-blank' }, icon('album'))),
      h('div', { class: 'album-meta' }, h('b', { class: 'ellipsis' }, a.title),
        h('span', { class: 'muted small' }, `${a.count} photo${a.count === 1 ? '' : 's'} · ${a.members?.length || 1} member${(a.members?.length || 1) === 1 ? '' : 's'}`),
        h('div', { class: 'album-faces', 'aria-hidden': 'true' }, (a.members || []).slice(0, 4).map(m => avatar(m, 22)))))));
  } catch (e) { body.replaceChildren(errorBox(e, () => { root.replaceChildren(); albumList(root); })); }
}

function createAlbum() {
  sheet((close) => {
    const title = h('input', { class: 'input', maxLength: 60, placeholder: 'Album name, e.g. Sylhet trip', 'aria-label': 'Album name', autofocus: true });
    let members = [];
    const picker = memberPicker({ onChange: (sel) => { members = sel; } });
    const save = h('button', { type: 'button', class: 'btn primary block' }, 'Create album');
    save.onclick = async () => {
      if (!title.value.trim()) { title.focus(); return toast('Give the album a name.'); }
      const id = await busy(save, () => rpc('create_album', { p_title: title.value.trim(), p_members: members.map(m => m.id) }));
      if (id) { close(); go(`/album/${id}`); }
    };
    return h('div', null, h('div', { class: 'sheet-body' }, title, h('p', { class: 'hint' }, 'Who can add and see photos:')), picker, h('div', { class: 'sheet-body', style: { marginTop: '10px' } }, save));
  }, { title: 'New shared album', wide: true });
}

async function albumPage(root, id) {
  const titleEl = h('h1', null, 'Album');
  const addBtn = h('button', { type: 'button', class: 'btn small primary' }, icon('plus'), 'Add photos');
  root.append(topbar({ title: titleEl, back: '#/albums', actions: [addBtn, iconBtn('more', 'Album options', (e) => albumMenu(e.currentTarget))] }));
  const head = h('div', { class: 'album-head' });
  const progress = h('div', { class: 'section', hidden: true }, h('div', { class: 'progress' }, h('i')), h('p', { class: 'hint' }));
  const grid = h('div', { class: 'grid' });
  const status = h('div');
  root.append(head, progress, grid, status);

  let album, photos = [];
  async function load() {
    try {
      const [a] = await q(() => sb.from('albums').select('id,title,created_at').eq('id', id), { retry: true });
      if (!a) { root.replaceChildren(topbar({ title: 'Album', back: '#/albums' }), empty('album', 'Album not found', "You may have left it, or it was removed.")); return false; }
      album = a;
      const [members, rows] = await Promise.all([
        q(() => sb.from('album_members').select('user_id,role').eq('album_id', id), { retry: true }),
        q(() => sb.from('album_photos').select('id,path,thumb_path,blur,width,height,caption,added_by,created_at').eq('album_id', id).order('created_at', { ascending: false }).limit(500), { retry: true }),
      ]);
      const people = await getProfiles(members.map(m => m.user_id));
      album.members = members.map(m => ({ ...(people.find(p => p.id === m.user_id) || { id: m.user_id, display_name: 'Member' }), role: m.role }));
      photos = rows;
      titleEl.textContent = album.title;
      head.replaceChildren(h('div', { class: 'album-faces big' }, album.members.slice(0, 8).map(m => avatar(m, 30))),
        h('span', { class: 'muted small' }, `${album.members.length} member${album.members.length === 1 ? '' : 's'} · ${photos.length} photo${photos.length === 1 ? '' : 's'}`),
        h('button', { type: 'button', class: 'linklike small', onclick: membersSheet }, 'Members'));
      drawGrid();
      return true;
    } catch (e) { status.replaceChildren(errorBox(e, load)); return false; }
  }
  function drawGrid() {
    grid.replaceChildren(...photos.map(p => {
      const b = h('button', { type: 'button', class: 'grid-btn', 'aria-label': `Photo added ${timeAgo(p.created_at)}` },
        mediaImg({ path: p.path, thumb: p.thumb_path, blur: p.blur, preferThumb: true, alt: '' }));
      b.onclick = () => lightbox({ path: p.path, thumb: p.thumb_path, blur: p.blur }, p.caption || 'Album photo');
      b.oncontextmenu = (e) => { e.preventDefault(); photoMenu(p, b); };
      return h('div', { class: 'grid-cell' }, b,
        (p.added_by === state.me.id || myRole() === 'owner') ? h('button', { type: 'button', class: 'cell-more', 'aria-label': 'Photo options', onclick: (e) => photoMenu(p, e.currentTarget) }, icon('more')) : null);
    }));
    status.replaceChildren(photos.length ? '' : empty('image', 'No photos yet', 'Add the first ones — everyone in the album will see them.'));
  }
  const myRole = () => album?.members.find(m => m.id === state.me.id)?.role;

  addBtn.onclick = async () => {
    const files = await pickFiles({ multiple: true });
    if (!files.length) return;
    progress.hidden = false;
    const bar = progress.querySelector('i'), text = progress.querySelector('p');
    let up = [];
    try {
      up = await uploadPhotos(files.slice(0, 30), `albums/${id}/${state.me.id}`, (f, t) => { bar.style.transform = `scaleX(${f})`; text.textContent = t; });
      await q(() => sb.from('album_photos').insert(up.map(u => ({ album_id: id, ...u }))));
      toast(`Added ${up.length} photo${up.length === 1 ? '' : 's'}`, { type: 'ok' });
      load();
    } catch (e) { removeFiles(up.flatMap(u => [u.path, u.thumb_path])); toastError(e); }
    finally { progress.hidden = true; }
  };

  function photoMenu(p, anchor) {
    menu([{ label: 'Delete photo', icon: 'trash', danger: true, onClick: async () => {
      if (!(await confirmDialog('Delete this photo from the album?', { ok: 'Delete', danger: true }))) return;
      try { await q(() => sb.from('album_photos').delete().eq('id', p.id)); removeFiles([p.path, p.thumb_path]); photos = photos.filter(x => x !== p); drawGrid(); }
      catch (e) { toastError(e); }
    } }], { anchor, title: 'Photo' });
  }

  function membersSheet() {
    sheet((close) => h('div', null,
      album.members.map(m => h('a', { class: 'list-item', href: `#/profile/${m.id}`, onclick: close }, avatar(m, 40), h('div', { class: 'grow name' }, m.display_name, m.id === state.me.id ? ' (you)' : ''), m.role === 'owner' ? h('span', { class: 'pill gray' }, 'Owner') : null)),
      h('div', { class: 'sheet-body', style: { marginTop: '8px' } }, h('button', { type: 'button', class: 'btn block soft', onclick: () => { close(); addMembers(); } }, icon('userPlus'), 'Add people'))),
    { title: 'Members' });
  }
  function addMembers() {
    sheet((close) => {
      let sel = [];
      const picker = memberPicker({ exclude: album.members.map(m => m.id), onChange: (s) => { sel = s; } });
      const save = h('button', { type: 'button', class: 'btn primary block' }, 'Add');
      save.onclick = async () => { const n = await busy(save, () => rpc('album_add_members', { p_album: id, p_members: sel.map(s => s.id) })); if (n != null) { close(); toast(`Added ${n}`); load(); } };
      return h('div', null, picker, h('div', { class: 'sheet-body', style: { marginTop: '10px' } }, save));
    }, { title: 'Add people', wide: true });
  }
  function albumMenu(anchor) {
    menu([
      { label: 'Rename', icon: 'edit', onClick: async () => {
        const t = (await promptDialog('Rename album', { value: album.title, maxLength: 60 }))?.trim();
        if (!t) return;
        try { await q(() => sb.from('albums').update({ title: t }).eq('id', id)); load(); } catch (e) { toastError(e); }
      } },
      { label: 'Members', icon: 'users', onClick: membersSheet },
      { label: 'Leave album', icon: 'logout', danger: true, onClick: async () => {
        if (!(await confirmDialog('Leave this album?', { ok: 'Leave', danger: true, detail: "Photos you added stay in the album. If you're the last member, the album is deleted." }))) return;
        try { await rpc('album_leave', { p_album: id }); toast('You left the album'); go('/albums'); } catch (e) { toastError(e); }
      } },
    ], { anchor, title: album?.title || 'Album' });
  }
  await load();
}
