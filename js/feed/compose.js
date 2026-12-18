// Posting pages: #/new/photos · #/new/videos · #/new/reel (opened from the Create pop-up).
//
// Step 1 "Select": choose files. Photos get a crop (1:1 · 4:5 · 4:3 · 16:9 · Free) — one shape
//                  for the whole post, like Instagram; each photo can be moved/zoomed on its own.
// Step 2 "Details": caption and people tags, then Share.
//
// Saving is done in clear steps so it can never fail silently:
//   1. upload (photos are cropped and made smaller first; videos go as they are, up to 50 MB)
//   2. save the post and its media in ONE database call (create_post) — nothing half-saved
//   3. read the post back and check that its photos can be opened
// If a step fails, a box says which one, with Retry. Uploaded files are kept for the retry.
import { rpc, read, AppError } from '../core/supa.js';
import { state, emit } from '../core/store.js';
import { h, icon, iconBtn, toast, sheet, confirmDialog } from '../core/ui.js';
import { pickFiles, uploadPhotos, uploadVideo, removeFiles, signedUrl, isVideoFile } from '../storage/media.js';
import { takePhoto } from '../storage/camera.js';
import { memberPicker } from '../groups/member-picker.js';
import { PHOTO } from '../config.js';
import { go } from '../core/router.js';
import { RATIOS, cropEditor, applyCrop } from './cropper.js';

// A photo taken with the quick camera can be handed to this screen.
let pending = [];
export function setPendingFiles(list) { pending = list; }

const MAX = PHOTO.maxPostPhotos;
const MODES = {
  photos: { title: 'New photo post', accept: 'image/*', multiple: true, max: MAX, kind: 'post', pick: 'Choose photos', hint: `Up to ${MAX} photos. You can crop them next.`, icon: 'image' },
  videos: { title: 'New video post', accept: 'video/mp4,video/webm,video/quicktime', multiple: true, max: MAX, kind: 'post', pick: 'Choose videos', hint: `Up to ${MAX} clips, 50 MB each.`, icon: 'video' },
  reel: { title: 'New reel', accept: 'video/mp4,video/webm,video/quicktime', multiple: false, max: 1, kind: 'reel', pick: 'Choose a video', hint: 'One video, best filmed upright (9:16). Shows in Reels and on your profile.', icon: 'reels' },
};

export default async function render(root, params = {}) {
  const mode = MODES[params.mode] ? params.mode : 'photos';
  const M = MODES[mode];
  // items: { file, url, video, tags: [{ user_id, name, x, y }], crop, ratio }
  let items = pending.filter(f => (mode === 'photos' ? !isVideoFile(f) : isVideoFile(f))).map(file => ({ file, url: URL.createObjectURL(file), video: isVideoFile(file), tags: [] }));
  pending = [];
  let step = 1, current = 0, ratio = '4:5', busyNow = false;
  let uploaded = null;            // media already uploaded (kept for Retry)
  let editor = null;

  root.classList.add('compose-page');
  const nextBtn = h('button', { type: 'button', class: 'btn primary small' });
  const backBtn = iconBtn('close', 'Close', () => leave());
  const titleEl = h('h1', null, M.title);
  const bar = h('header', { class: 'topbar compose-top' }, backBtn, titleEl, h('span', { class: 'grow' }), nextBtn);
  const steps = h('div', { class: 'compose-steps', 'aria-hidden': 'true' }, h('i', { class: 'on' }), h('i'));
  const body = h('div', { class: 'compose-body' });
  root.append(bar, steps, body);

  async function leave() {
    if (items.length && !busyNow && !(await confirmDialog('Discard this post?', { ok: 'Discard', danger: true, detail: 'The photos and videos you picked won’t be shared.' }))) return;
    if (history.length > 1) history.back(); else go('/');
  }

  // ---------------- step 1: select (+ crop) ----------------
  function drawSelect() {
    step = 1; editor?.destroy(); editor = null;
    steps.children[0].className = 'on'; steps.children[1].className = '';
    backBtn.replaceChildren(icon('close')); backBtn.setAttribute('aria-label', 'Close'); backBtn.onclick = leave;
    nextBtn.textContent = 'Next'; nextBtn.disabled = !items.length; nextBtn.onclick = () => drawDetails();
    if (!items.length) {
      body.replaceChildren(h('div', { class: 'compose-empty' },
        h('button', { type: 'button', class: 'picker-hero big', onclick: add },
          h('div', { class: `hero-ic m-${mode}`, 'aria-hidden': 'true' }, icon(M.icon)),
          h('b', null, M.pick), h('p', { class: 'muted small', style: { margin: '4px 0 0' } }, M.hint)),
        mode === 'photos' ? h('button', { type: 'button', class: 'btn soft', onclick: shoot }, icon('camera'), 'Take a photo') : null));
      return;
    }
    current = Math.min(current, items.length - 1);
    const it = items[current];
    const preview = h('div', { class: 'compose-preview' });
    if (it.video) {
      const v = h('video', { src: it.url, controls: true, playsInline: true, preload: 'metadata', class: mode === 'reel' ? 'reel-preview' : '' });
      preview.append(v);
    } else {
      editor = cropEditor(it, ratio);
      preview.append(editor.el);
    }
    const ratioRow = mode === 'photos' ? h('div', { class: 'ratio-row', role: 'radiogroup', 'aria-label': 'Crop shape' },
      RATIOS.map(r => h('button', { type: 'button', role: 'radio', class: 'ratio-chip', 'aria-checked': String(r.id === ratio), dataset: { r: r.id },
        onclick: () => {
          ratio = r.id; items.forEach(x => { x.crop = null; });         // one shape for the whole post
          ratioRow.querySelectorAll('.ratio-chip').forEach(b => b.setAttribute('aria-checked', String(b.dataset.r === ratio)));
          editor?.setRatio(ratio);
        } }, h('span', { class: `rshape r-${r.id.replace(':', 'x')}`, 'aria-hidden': 'true' }), r.label))) : null;
    const strip = h('div', { class: 'compose-strip', role: 'list', 'aria-label': 'Chosen items' },
      items.map((x, i) => h('div', { role: 'listitem', class: `strip-item ${i === current ? 'on' : ''}` },
        h('button', { type: 'button', class: 'strip-thumb', 'aria-label': `${x.video ? 'Video' : 'Photo'} ${i + 1}`, 'aria-current': String(i === current), onclick: () => { current = i; drawSelect(); } },
          x.video ? h('video', { src: x.url, muted: true, preload: 'metadata' }) : h('img', { src: x.url, alt: '' }),
          h('span', { class: 'order' }, i + 1)),
        h('button', { type: 'button', class: 'rm', 'aria-label': `Remove ${x.video ? 'video' : 'photo'} ${i + 1}`, onclick: () => remove(i) }, icon('close')))),
      items.length < M.max ? h('button', { type: 'button', class: 'strip-add', onclick: add, 'aria-label': 'Add more' }, icon('plus')) : null);
    body.replaceChildren(preview, ratioRow || '', mode !== 'reel' ? strip : h('div', { class: 'row', style: { justifyContent: 'center', padding: '12px' } },
      h('button', { type: 'button', class: 'btn soft small', onclick: () => remove(0) }, icon('swap'), 'Choose another video')));
  }

  function remove(i) {
    URL.revokeObjectURL(items[i].url); items.splice(i, 1);
    current = Math.max(0, Math.min(current, items.length - 1));
    resetUpload(); drawSelect();
  }

  async function add() {
    const picked = await pickFiles({ multiple: M.multiple, accept: M.accept });
    const ok = picked.filter(f => (mode === 'photos' ? !isVideoFile(f) : isVideoFile(f)));
    if (picked.length && !ok.length) return toast(mode === 'photos' ? 'Choose photos here. For videos, use Create → Videos.' : 'Choose a video file.');
    const room = M.max - items.length;
    if (ok.length > room) toast(`Up to ${M.max} — kept the first ${Math.max(room, 0)}.`);
    ok.slice(0, Math.max(room, 0)).forEach(file => items.push({ file, url: URL.createObjectURL(file), video: isVideoFile(file), tags: [] }));
    current = Math.max(0, items.length - 1);
    resetUpload(); drawSelect();
  }

  async function shoot() {
    const f = await takePhoto();
    if (f) { items.push({ file: f, url: URL.createObjectURL(f), video: false, tags: [] }); current = items.length - 1; resetUpload(); drawSelect(); }
  }

  // ---------------- step 2: details ----------------
  const caption = h('textarea', { class: 'input caption-in', id: 'caption', maxLength: 2200, placeholder: mode === 'reel' ? 'Describe your reel…' : 'Write a caption…', rows: 4 });
  const counter = h('span', { class: 'hint' }, '0 / 2200');
  caption.addEventListener('input', () => { counter.textContent = `${caption.value.length} / 2200`; });
  const pbar = h('i');
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-label': 'Upload progress', 'aria-valuemin': '0', 'aria-valuemax': '100' }, pbar);
  const progressText = h('p', { class: 'hint', 'aria-live': 'polite' });
  const progressBox = h('div', { class: 'compose-progress', hidden: true }, progress, progressText);
  const errorSlot = h('div');

  function drawDetails() {
    if (!items.length) return;
    step = 2; editor?.destroy(); editor = null;
    steps.children[0].className = 'done'; steps.children[1].className = 'on';
    backBtn.replaceChildren(icon('back')); backBtn.setAttribute('aria-label', 'Back'); backBtn.onclick = () => !busyNow && drawSelect();
    nextBtn.textContent = 'Share'; nextBtn.disabled = busyNow; nextBtn.onclick = share;
    const first = items[0];
    const thumbBox = h('div', { class: `details-thumb r-${ratio.replace(':', 'x')}` }, first.video ? h('video', { src: first.url, muted: true, preload: 'metadata' }) : croppedThumb(first),
      items.length > 1 ? h('span', { class: 'kind-badge' }, icon('multi')) : null);
    const allTags = items.flatMap(x => x.tags);
    const tagRow = h('button', { type: 'button', class: 'details-row', onclick: () => tagger(), disabled: busyNow },
      icon('tag'), h('span', { class: 'grow' }, 'Tag people'),
      h('span', { class: 'muted small ellipsis' }, allTags.length ? [...new Set(allTags.map(t => t.name))].join(', ') : ''), icon('chevron', 'chev'));
    body.replaceChildren(
      h('div', { class: 'details-card' }, thumbBox, h('div', { class: 'grow' }, h('label', { for: 'caption', class: 'sr-only' }, 'Caption'), caption, counter)),
      h('div', { class: 'details-list' }, tagRow,
        h('div', { class: 'details-row static' }, icon(mode === 'reel' ? 'reels' : 'globe'), h('span', { class: 'grow' }, mode === 'reel' ? 'Shows in Reels and on your profile' : 'Shows on your profile and in your followers’ feeds'),
          h('span', { class: 'muted small' }, state.me.is_private ? 'Followers only' : 'Everyone'))),
      progressBox, errorSlot);
    caption.focus({ preventScroll: true });
  }

  function croppedThumb(it) {
    const c = it.crop;
    const img = h('img', { src: it.url, alt: '' });
    if (c && c.w && c.h) {
      // show only the cropped part (pure CSS, no re-encoding)
      img.style.cssText = `position:absolute;width:${100 / c.w}%;height:${100 / c.h}%;left:${-c.x / c.w * 100}%;top:${-c.y / c.h * 100}%;max-width:none;object-fit:fill`;
    }
    return img;
  }

  /** Tap a photo where someone is, then pick them. */
  function tagger() {
    let idx = 0;
    sheet((close) => {
      const stage = h('div', { class: 'tag-stage' });
      const list = h('div', { class: 'tag-chips' });
      const pager = h('div', { class: 'row', style: { justifyContent: 'center', gap: '6px', margin: '8px 0' } });
      const show = () => {
        const it = items[idx];
        stage.replaceChildren(it.video ? h('video', { src: it.url, muted: true, playsInline: true }) : h('img', { src: it.url, alt: `Photo ${idx + 1} to tag` }));
        it.tags.forEach(t => stage.append(h('span', { class: 'tag-dot', style: { left: `${t.x * 100}%`, top: `${t.y * 100}%` } }, t.name)));
        list.replaceChildren(...it.tags.map((t, i) => h('span', { class: 'chip' }, t.name,
          h('button', { type: 'button', 'aria-label': `Remove tag ${t.name}`, onclick: () => { it.tags.splice(i, 1); show(); } }, icon('close')))));
        pager.replaceChildren(...(items.length > 1 ? items.map((_, i) => h('button', { type: 'button', class: `btn small ${i === idx ? 'primary' : 'soft'}`, onclick: () => { idx = i; show(); } }, String(i + 1))) : []));
      };
      stage.addEventListener('click', (e) => {
        const it = items[idx];
        const r = stage.getBoundingClientRect();
        const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height));
        sheet((close2) => memberPicker({ single: true, exclude: it.tags.map(t => t.user_id), onPick: ([p]) => {
          close2();
          if (it.tags.length >= 20) return toast('Up to 20 people per photo.');
          it.tags.push({ user_id: p.id, name: p.display_name, x, y }); show();
        } }), { title: 'Tag someone' });
      });
      show();
      return h('div', { class: 'sheet-body' }, h('p', { class: 'hint', style: { marginTop: 0 } }, 'Tap where the person is. They’ll be asked to approve before it shows on their profile.'), pager, stage, list,
        h('button', { type: 'button', class: 'btn primary block', style: { marginTop: '10px' }, onclick: close }, 'Done'));
    }, { title: 'Tag people', wide: true, onClose: () => step === 2 && drawDetails() });
  }

  // ---------------- upload & save ----------------
  function resetUpload() { if (uploaded) removeFiles(uploaded.flatMap(u => [u.path, u.thumb_path])); uploaded = null; errorSlot.replaceChildren(); }

  function setProgress(f, text) {
    pbar.style.transform = `scaleX(${f})`; progress.setAttribute('aria-valuenow', Math.round(f * 100)); progressText.textContent = text;
  }

  function showError(stepName, err) {
    errorSlot.replaceChildren(h('div', { class: 'save-error', role: 'alert' },
      h('b', null, stepName === 'upload' ? "Your files didn't upload." : stepName === 'save' ? "Your post couldn't be saved." : "Your post was saved, but it couldn't be shown."),
      h('span', { class: 'muted small' }, err?.message || String(err)),
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'btn small primary', onclick: share }, 'Retry'),
        stepName === 'check' ? h('a', { class: 'btn small', href: '#/' }, 'Go to feed') : null)));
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
        else {
          part(0, 'Cropping…');
          const cropped = await applyCrop(it);
          out.push(...await uploadPhotos([cropped], folder, (f, t) => part(f, t)));
        }
      } catch (e) { removeFiles(out.flatMap(u => [u.path, u.thumb_path, u.poster_path])); throw e; }
    }
    return out;
  }

  async function verify(id, count) {
    const rows = await read('feed', { p_limit: 1, p_post: id });
    const post = rows?.[0];
    if (!post) throw new AppError("The post was saved but can't be read back.");
    if ((post.images || []).length !== count) throw new AppError(`Only ${(post.images || []).length} of ${count} items were saved.`);
    const f = post.images[0];
    try { await signedUrl(f.thumb_path || f.poster_path || f.path); }
    catch (e) { throw new AppError(`The file can't be opened (${e?.message || 'storage refused it'}).`); }
    return post;
  }

  async function share() {
    if (!items.length || busyNow) return;
    busyNow = true; nextBtn.disabled = true; errorSlot.replaceChildren(); progressBox.hidden = false;
    let stepName = 'upload';
    try {
      if (!uploaded) uploaded = await uploadAll();
      stepName = 'save';
      setProgress(1, 'Saving…');
      const tags = items.flatMap((it, i) => it.tags.map(t => ({ user_id: t.user_id, x: t.x, y: t.y, media_index: i })));
      const id = await rpc('create_post', { p_caption: caption.value.trim(), p_media: uploaded, p_kind: M.kind, p_tags: tags });
      const savedMedia = uploaded; uploaded = null;            // belongs to the post now
      stepName = 'check';
      setProgress(1, 'Checking…');
      const post = await verify(id, savedMedia.length);
      items.forEach(it => URL.revokeObjectURL(it.url)); items = [];
      emit('post-created', post);
      toast(mode === 'reel' ? 'Reel shared' : 'Posted', { type: 'ok' });
      go(mode === 'reel' ? `/reels/${id}` : '/');
    } catch (e) {
      console.warn('[create post]', stepName, e);
      busyNow = false; nextBtn.disabled = false; progressBox.hidden = true;
      showError(stepName, e);
    }
  }

  drawSelect();
  queueMicrotask(() => body.querySelector('.picker-hero')?.focus({ preventScroll: true }));

  const beforeUnload = (e) => { if (items.length) { e.preventDefault(); e.returnValue = ''; } };
  addEventListener('beforeunload', beforeUnload);
  return () => {
    removeEventListener('beforeunload', beforeUnload);
    editor?.destroy();
    items.forEach(it => URL.revokeObjectURL(it.url));
    if (uploaded) removeFiles(uploaded.flatMap(u => [u.path, u.thumb_path, u.poster_path]));
  };
}
