// New post: choose up to 10 photos, write a caption, upload with progress.
import { sb, q } from '../core/supa.js';
import { state, emit } from '../core/store.js';
import { h, topbar, toast, toastError } from '../core/ui.js';
import { pickFiles, uploadPhotos, removeFiles } from '../storage/media.js';
import { PHOTO } from '../config.js';
import { go } from '../core/router.js';

export default async function render(root) {
  let files = [];       // [{ file, url }]
  let uploading = false;

  const shareBtn = h('button', { type: 'button', class: 'btn primary small', disabled: true }, 'Share');
  root.append(topbar({ title: 'New post', back: true, actions: [shareBtn] }));

  const grid = h('div', { class: 'compose-grid', role: 'list', 'aria-label': 'Chosen photos' });
  const hero = h('button', { type: 'button', class: 'picker-hero', style: { width: 'calc(100% - 32px)' }, onclick: add },
    h('div', { style: { fontSize: '44px' }, 'aria-hidden': 'true' }, '📸'),
    h('b', null, 'Choose photos'),
    h('p', { class: 'muted small', style: { margin: '4px 0 0' } }, `Up to ${PHOTO.maxPostPhotos} at once. They're made smaller before upload so everything stays fast.`));
  const caption = h('textarea', { class: 'input', id: 'caption', maxLength: 2200, placeholder: 'Write a caption… 💭', rows: 3 });
  const counter = h('span', { class: 'hint' }, '0 / 2200');
  caption.addEventListener('input', () => { counter.textContent = `${caption.value.length} / 2200`; });
  const bar = h('i');
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Upload progress', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar);
  const progressText = h('p', { class: 'hint', 'aria-live': 'polite' });
  const progressBox = h('div', { class: 'section', hidden: true }, progress, progressText);

  root.append(hero, grid,
    h('div', { class: 'section' }, h('div', { class: 'field' }, h('label', { for: 'caption' }, 'Caption'), caption, counter)),
    progressBox);

  function draw() {
    hero.hidden = files.length > 0;
    grid.hidden = files.length === 0;
    shareBtn.disabled = !files.length || uploading;
    grid.replaceChildren(...files.map((f, i) => h('div', { class: 'thumb', role: 'listitem' },
      h('img', { src: f.url, alt: `Photo ${i + 1}` }),
      h('span', { class: 'order', 'aria-hidden': 'true' }, i + 1),
      uploading ? null : h('button', { type: 'button', 'aria-label': `Remove photo ${i + 1}`, onclick: () => { URL.revokeObjectURL(f.url); files.splice(i, 1); draw(); } }, '✕'))),
      files.length < PHOTO.maxPostPhotos && !uploading ? h('button', { type: 'button', class: 'add-tile', onclick: add }, '+ Add') : '');
  }

  async function add() {
    const picked = await pickFiles({ multiple: true });
    const room = PHOTO.maxPostPhotos - files.length;
    if (picked.length > room) toast(`Only ${PHOTO.maxPostPhotos} photos per post — kept the first ${room}.`);
    picked.slice(0, room).forEach(file => files.push({ file, url: URL.createObjectURL(file) }));
    draw();
  }

  shareBtn.onclick = async () => {
    if (!files.length || uploading) return;
    uploading = true; draw(); progressBox.hidden = false;
    let uploaded = [];
    try {
      uploaded = await uploadPhotos(files.map(f => f.file), `posts/${state.me.id}`, (f, text) => {
        const pct = Math.round(f * 100);
        bar.style.width = `${pct}%`; progress.setAttribute('aria-valuenow', pct); progressText.textContent = text;
      });
      progressText.textContent = 'Saving…';
      const post = await q(() => sb.from('posts').insert({ caption: caption.value.trim() }).select('id').single());
      try {
        await q(() => sb.from('post_images').insert(uploaded.map((u, i) => ({ post_id: post.id, position: i, ...u }))));
      } catch (e) {
        await sb.from('posts').delete().eq('id', post.id);
        throw e;
      }
      files.forEach(f => URL.revokeObjectURL(f.url)); files = [];
      emit('post-created', post);
      toast('Posted 💖', { type: 'ok' });
      go('/');
    } catch (e) {
      removeFiles(uploaded.flatMap(u => [u.path, u.thumb_path]));
      toastError(e);
      uploading = false; progressBox.hidden = true; draw();
    }
  };

  draw();

  // Warn before leaving with unsaved photos.
  const beforeUnload = (e) => { if (files.length) { e.preventDefault(); e.returnValue = ''; } };
  addEventListener('beforeunload', beforeUnload);
  return () => { removeEventListener('beforeunload', beforeUnload); files.forEach(f => URL.revokeObjectURL(f.url)); };
}

