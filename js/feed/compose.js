// Create: photos and videos (up to 10) or one video as a Reel, caption, tag people.
//
// Saving is done in clear steps so it can never fail silently:
//   1. upload (photos are made smaller first; videos go as they are, up to 50 MB)
//   2. save the post and its media in ONE database call (create_post) — nothing half-saved
//   3. read the post back and check that its photos can be opened
// If a step fails, a box says which one, with Retry. Uploaded files are kept for the retry.
import { sb, q, rpc, read, AppError } from '../core/supa.js';
import { state, emit } from '../core/store.js';
import { h, icon, topbar, toast, sheet } from '../core/ui.js';
import { pickFiles, uploadPhotos, uploadVideo, removeFiles, signedUrl, ACCEPT_MEDIA, isVideoFile } from '../storage/media.js';
import { takePhoto } from '../storage/camera.js';
import { memberPicker } from '../groups/member-picker.js';
import { PHOTO } from '../config.js';
import { go } from '../core/router.js';

// A photo taken with the quick camera can be handed to this screen.
let pending = [];
export function setPendingFiles(list) { pending = list; }

const MAX = PHOTO.maxPostPhotos;

export default async function render(root) {
  // items: { file, url, video, tags: [{ user_id, name, x, y }] }
  let items = pending.map(file => ({ file, url: URL.createObjectURL(file), video: isVideoFile(file), tags: [] }));
  pending = [];
  let kind = 'post';
  let busyNow = false;
  let uploaded = null;            // media already uploaded (kept for Retry)

  const shareBtn = h('button', { type: 'button', class: 'btn primary small', disabled: true }, 'Share');
  root.append(topbar({ title: 'New post', back: true, actions: [shareBtn] }));

  const kindSwitch = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Post type' },
    ['post', 'reel'].map(k => h('button', { type: 'button', role: 'radio', 'aria-checked': String(k === kind), dataset: { k },
      onclick: () => { kind = k; draw(); } }, icon(k === 'post' ? 'image' : 'reels'), k === 'post' ? 'Post' : 'Reel')));

  const hero = h('button', { type: 'button', class: 'picker-hero', onclick: add },
    h('div', { class: 'hero-ic', 'aria-hidden': 'true' }, icon('image')),
    h('b', null, 'Choose photos or videos'),
    h('p', { class: 'muted small', style: { margin: '4px 0 0' } }, `Up to ${MAX} at once. Photos are made smaller before upload; videos can be up to 50 MB.`));
  const grid = h('div', { class: 'compose-grid', role: 'list', 'aria-label': 'Chosen photos and videos' });
  const caption = h('textarea', { class: 'input', id: 'caption', maxLength: 2200, placeholder: 'Write a caption…', rows: 3 });
  const counter = h('span', { class: 'hint' }, '0 / 2200');
  caption.addEventListener('input', () => { counter.textContent = `${caption.value.length} / 2200`; });
  const bar = h('i');
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Upload progress', 'aria-valuemin': '0', 'aria-valuemax': '100' }, bar);
  const progressText = h('p', { class: 'hint', 'aria-live': 'polite' });
  const progressBox = h('div', { class: 'section', hidden: true }, progress, progressText);
  const errorSlot = h('div');
  const tagsLine = h('div', { class: 'tag-line' });
  const reelNote = h('p', { class: 'hint', style: { padding: '0 16px' } });

  const camBtn = h('button', { type: 'button', class: 'btn small soft', onclick: shoot }, icon('camera'), 'Take a photo');
  async function shoot() {
    if (items.length >= MAX) return toast(`Up to ${MAX} per post.`);
    const f = await takePhoto();
    if (f) { items.push({ file: f, url: URL.createObjectURL(f), video: false, tags: [] }); changed(); }
  }

  root.append(h('div', { class: 'section', style: { paddingBottom: 0 } }, kindSwitch), reelNote, hero,
    h('div', { class: 'row', style: { justifyContent: 'center', padding: '0 12px' } }, camBtn), grid, tagsLine,
    h('div', { class: 'section' }, h('div', { class: 'field' }, h('label', { for: 'caption' }, 'Caption'), caption, counter)),
    progressBox, errorSlot);

  function changed() { uploaded && removeFiles(uploaded.flatMap(u => [u.path, u.thumb_path])); uploaded = null; errorSlot.replaceChildren(); draw(); }

  function problem() {
    if (!items.length) return 'Add a photo or video.';
    if (kind === 'reel' && (items.length !== 1 || !items[0].video)) return 'A reel is one video.';
    return '';
  }

  function draw() {
    [...kindSwitch.children].forEach(b => b.setAttribute('aria-checked', String(b.dataset.k === kind)));
    reelNote.textContent = kind === 'reel' ? 'A reel is one video. It shows in Reels and on your profile.' : '';
    hero.hidden = items.length > 0;
    grid.hidden = items.length === 0;
    const p = problem();
    shareBtn.disabled = !!p || busyNow;
    shareBtn.title = p;
    camBtn.hidden = busyNow || kind === 'reel';
    grid.replaceChildren(...items.map((it, i) => h('div', { class: 'thumb', role: 'listitem' },
      it.video ? h('video', { src: it.url, muted: true, playsInline: true, preload: 'metadata', 'aria-label': `Video ${i + 1}` }) : h('img', { src: it.url, alt: `Photo ${i + 1}` }),
      it.video ? h('span', { class: 'kind-badge', 'aria-hidden': 'true' }, icon('video')) : null,
      h('span', { class: 'order', 'aria-hidden': 'true' }, i + 1),
      busyNow ? null : h('button', { type: 'button', class: 'rm', 'aria-label': `Remove ${it.video ? 'video' : 'photo'} ${i + 1}`,
        onclick: () => { URL.revokeObjectURL(it.url); items.splice(i, 1); changed(); } }, icon('close')),
      busyNow ? null : h('button', { type: 'button', class: 'tag-btn', 'aria-label': `Tag people in ${it.video ? 'video' : 'photo'} ${i + 1}`,
        onclick: () => tagger(it) }, icon('tag'), it.tags.length ? String(it.tags.length) : null))),
      items.length < MAX && !busyNow && kind === 'post' ? h('button', { type: 'button', class: 'add-tile', onclick: add, 'aria-label': 'Add more' }, icon('plus')) : '');
    const all = items.flatMap(it => it.tags);
    tagsLine.replaceChildren(...(all.length ? [icon('tag'), h('span', null, 'Tagged: ', [...new Set(all.map(t => t.name))].join(', '))] : []));
  }

  async function add() {
    const picked = await pickFiles({ multiple: kind === 'post', accept: ACCEPT_MEDIA });
    const room = (kind === 'reel' ? 1 : MAX) - items.length;
    if (picked.length > room) toast(`Up to ${MAX} per post — kept the first ${Math.max(room, 0)}.`);
    picked.slice(0, Math.max(room, 0)).forEach(file => items.push({ file, url: URL.createObjectURL(file), video: isVideoFile(file), tags: [] }));
    if (picked.length === 1 && isVideoFile(picked[0]) && items.length === 1 && kind === 'post') toast('Tip: choose "Reel" to show this video in Reels.');
    changed();
  }

  /** Tap the photo where someone is, then pick them. */
  function tagger(it) {
    sheet((close) => {
      const stage = h('div', { class: 'tag-stage' });
      const media = it.video ? h('video', { src: it.url, muted: true, playsInline: true }) : h('img', { src: it.url, alt: 'Photo to tag' });
      stage.append(media);
      const list = h('div', { class: 'tag-chips' });
      const drawTags = () => {
        stage.querySelectorAll('.tag-dot').forEach(d => d.remove());
        it.tags.forEach(t => stage.append(h('span', { class: 'tag-dot', style: { left: `${t.x * 100}%`, top: `${t.y * 100}%` } }, t.name)));
        list.replaceChildren(...it.tags.map((t, i) => h('span', { class: 'chip' }, t.name,
          h('button', { type: 'button', 'aria-label': `Remove tag ${t.name}`, onclick: () => { it.tags.splice(i, 1); drawTags(); draw(); } }, icon('close')))));
      };
      const pickAt = (x, y) => {
        const picker = sheet((close2) => memberPicker({ single: true, exclude: it.tags.map(t => t.user_id), onPick: ([p]) => {
          close2();
          if (it.tags.length >= 20) return toast('Up to 20 people per photo.');
          it.tags.push({ user_id: p.id, name: p.display_name, x, y }); drawTags(); draw();
        } }), { title: 'Tag someone' });
        return picker;
      };
      stage.addEventListener('click', (e) => {
        const r = stage.getBoundingClientRect();
        pickAt(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)));
      });
      drawTags();
      return h('div', { class: 'sheet-body' }, h('p', { class: 'hint', style: { marginTop: 0 } }, 'Tap on the photo where the person is.'), stage, list,
        h('button', { type: 'button', class: 'btn primary block', style: { marginTop: '10px' }, onclick: close }, 'Done'));
    }, { title: 'Tag people', wide: true });
  }

  function setProgress(f, text) {
    const pct = Math.round(f * 100);
    bar.style.transform = `scaleX(${f})`; progress.setAttribute('aria-valuenow', pct); progressText.textContent = text;
  }

  function showError(step, err) {
    const detail = err?.message || String(err);
    errorSlot.replaceChildren(h('div', { class: 'save-error', role: 'alert' },
      h('b', null, step === 'upload' ? "Your photos didn't upload." : step === 'save' ? "Your post couldn't be saved." : "Your post was saved, but it couldn't be shown."),
      h('span', { class: 'muted small' }, detail),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn small primary', onclick: share }, 'Retry'),
        step === 'check' ? h('a', { class: 'btn small', href: '#/' }, 'Go to feed') : null)));
    errorSlot.querySelector('.btn.primary')?.focus();
  }

  async function uploadAll() {
    const folder = `posts/${state.me.id}`;
    const out = [];
    const n = items.length;
    for (let i = 0; i < n; i++) {
      const it = items[i];
      const part = (f, t) => setProgress((i + f) / n, n > 1 ? `${t} (${i + 1} of ${n})` : t);
      try {
        if (it.video) out.push(await uploadVideo(it.file, folder, part));
        else out.push(...await uploadPhotos([it.file], folder, (f, t) => part(f, t)));
      } catch (e) { removeFiles(out.flatMap(u => [u.path, u.thumb_path])); throw e; }
    }
    return out;
  }

  async function saveOnce(media) {
    const tags = items.flatMap((it, i) => it.tags.map(t => ({ user_id: t.user_id, x: t.x, y: t.y, media_index: i })));
    try {
      return await rpc('create_post', { p_caption: caption.value.trim(), p_media: media, p_kind: kind, p_tags: tags });
    } catch (e) {
      // The database update (update-2.sql) isn't installed yet → save the old way, photos only.
      if (!/create_post|function .* does not exist|Could not find the function/i.test(e.cause?.message || e.message)) throw e;
      if (media.some(m => m.media_type === 'video')) throw new AppError('Videos need the latest database update (update-2.sql).');
      const post = await q(() => sb.from('posts').insert({ caption: caption.value.trim() }).select('id').single());
      try {
        await q(() => sb.from('post_images').insert(media.map((u, i) => ({ post_id: post.id, position: i, path: u.path, thumb_path: u.thumb_path, blur: u.blur, width: u.width, height: u.height }))));
      } catch (e2) { await sb.from('posts').delete().eq('id', post.id); throw e2; }
      return post.id;
    }
  }

  /** Reads the new post back like the feed does, and opens its first photo. */
  async function verify(id, count) {
    const rows = await read('feed', { p_limit: 1, p_post: id });
    const post = rows?.[0];
    if (!post) throw new AppError("The post was saved but can't be read back. Your account may need approval again, or the database update is missing.");
    if ((post.images || []).length !== count) throw new AppError(`Only ${(post.images || []).length} of ${count} photos were saved.`);
    const first = post.images[0];
    try { await signedUrl(first.thumb_path || first.path); }
    catch (e) { throw new AppError(`The photo file can't be opened (${e?.message || 'storage refused it'}). Check the storage rules in update-2.sql.`); }
    return post;
  }

  async function share() {
    if (problem() || busyNow) return;
    busyNow = true; errorSlot.replaceChildren(); draw(); progressBox.hidden = false;
    let step = 'upload';
    try {
      if (!uploaded) uploaded = await uploadAll();
      step = 'save';
      setProgress(1, 'Saving…');
      const id = await saveOnce(uploaded);
      const savedMedia = uploaded; uploaded = null;            // belongs to the post now
      step = 'check';
      setProgress(1, 'Checking…');
      const post = await verify(id, savedMedia.length);
      items.forEach(it => URL.revokeObjectURL(it.url)); items = [];
      emit('post-created', post);
      toast(kind === 'reel' ? 'Reel shared' : 'Posted', { type: 'ok' });
      go(kind === 'reel' ? `/reels/${id}` : '/');
    } catch (e) {
      console.warn('[create post]', step, e);
      busyNow = false; progressBox.hidden = true; draw();
      showError(step, e);
    }
  }
  shareBtn.onclick = share;

  draw();

  // Warn before leaving with unsaved photos; tidy up uploads that never became a post.
  const beforeUnload = (e) => { if (items.length) { e.preventDefault(); e.returnValue = ''; } };
  addEventListener('beforeunload', beforeUnload);
  return () => {
    removeEventListener('beforeunload', beforeUnload);
    items.forEach(it => URL.revokeObjectURL(it.url));
    if (uploaded) removeFiles(uploaded.flatMap(u => [u.path, u.thumb_path]));
  };
}

