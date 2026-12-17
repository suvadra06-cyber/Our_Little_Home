// One post: header, swipeable photo carousel, like/comment/share row, caption.
import { sb, q } from '../core/supa.js';
import { state, isOwner, rememberProfile, emit } from '../core/store.js';
import { h, icon, iconBtn, menu, confirmDialog, promptDialog, toast, toastError, timeAgo, plural } from '../core/ui.js';
import { heartBurst, floatHearts } from '../core/fx.js';
import { mediaImg, avatar, removeFiles } from '../storage/media.js';

export function postUrl(id) { return `${location.origin}${location.pathname}#/post/${id}`; }

/**
 * @param post  row from rpc('feed')
 * @param opts  { onDeleted(post), eagerFirst, hideCommentLink, fullCaption }
 * Emits 'post-changed' / 'post-deleted' on the app event bus.
 */
export function postCard(post, opts = {}) {
  rememberProfile(post.author);
  const mine = post.author_id === state.me.id;
  const el = h('article', { class: 'post', 'aria-label': `Post by ${post.author.display_name}` });

  // --- header ---
  const head = h('div', { class: 'post-head' },
    h('a', { href: `#/profile/${post.author_id}`, 'aria-label': post.author.display_name }, avatar(post.author, 36)),
    h('div', { class: 'grow' },
      h('a', { href: `#/profile/${post.author_id}`, class: 'name' }, post.author.display_name),
      post.edited_at ? h('span', { class: 'edited' }, ' · edited') : null),
    (mine || isOwner()) ? iconBtn('more', 'Post options', () => openMenu()) : null);

  // --- photos ---
  const carousel = buildCarousel(post, () => like(true), opts.eagerFirst);

  // --- actions ---
  const likeBtn = h('button', { type: 'button', class: 'icon-btn like', 'aria-pressed': String(!!post.liked), 'aria-label': 'Like' }, icon('heart'));
  likeBtn.onclick = () => like(!post.liked);
  const likesEl = h('div', { class: 'likes', 'aria-live': 'polite' });
  const renderLikes = () => { likesEl.textContent = post.like_count ? plural(post.like_count, 'like') : 'Be the first to like this 💕'; };
  renderLikes();

  const captionEl = h('p', { class: 'caption' });
  const renderCaption = () => {
    captionEl.replaceChildren();
    if (!post.caption) { captionEl.hidden = true; return; }
    captionEl.hidden = false;
    const long = post.caption.length > 200 && !opts.fullCaption;
    captionEl.append(h('b', null, post.author.display_name), long ? post.caption.slice(0, 180).trimEnd() + '… ' : post.caption);
    if (long) captionEl.append(h('button', { type: 'button', class: 'linklike', onclick: () => { opts.fullCaption = true; renderCaption(); } }, 'more'));
  };
  renderCaption();

  el.append(head, carousel,
    h('div', { class: 'post-actions' },
      likeBtn,
      h('a', { class: 'icon-btn', href: `#/post/${post.id}`, 'aria-label': 'Comments' }, icon('comment')),
      iconBtn('share', 'Share', share)),
    h('div', { class: 'post-body' },
      likesEl, captionEl,
      post.comment_count && !opts.hideCommentLink
        ? h('a', { class: 'more-comments', href: `#/post/${post.id}`, style: { textDecoration: 'none', display: 'block' } },
            post.comment_count === 1 ? 'View 1 comment' : `View all ${post.comment_count} comments`)
        : null,
      h('time', { dateTime: post.created_at, title: new Date(post.created_at).toLocaleString() }, timeAgo(post.created_at))));

  // --- behaviour ---
  let liking = false;
  async function like(value) {
    if (value === post.liked) { if (value) heartBurst(carousel); return; }
    if (liking) return; liking = true;
    post.liked = value; post.like_count += value ? 1 : -1;
    likeBtn.setAttribute('aria-pressed', String(value)); renderLikes();
    if (value) { heartBurst(carousel); floatHearts(likeBtn); }
    try {
      if (value) await q(() => sb.from('likes').insert({ post_id: post.id, user_id: state.me.id }));
      else await q(() => sb.from('likes').delete().eq('post_id', post.id).eq('user_id', state.me.id));
      emit('post-changed', post);
    } catch (e) {
      if (!/already exists/.test(e.message)) {
        post.liked = !value; post.like_count += value ? -1 : 1;
        likeBtn.setAttribute('aria-pressed', String(!value)); renderLikes(); toastError(e);
      }
    } finally { liking = false; }
  }

  async function share() {
    const url = postUrl(post.id);
    try {
      if (navigator.share) await navigator.share({ title: 'Our Little Home', text: post.caption?.slice(0, 80) || 'A little moment 💖', url });
      else { await navigator.clipboard.writeText(url); toast('Link copied 💌 (only members can open it)'); }
    } catch (e) { if (e?.name !== 'AbortError') toast('Could not share this post.'); }
  }

  function openMenu() {
    menu([
      mine && { label: 'Edit caption', icon: 'edit', onClick: editCaption },
      { label: 'Copy link', icon: 'copy', onClick: () => navigator.clipboard?.writeText(postUrl(post.id)).then(() => toast('Link copied')) },
      { label: 'Delete post', icon: 'trash', danger: true, onClick: del },
    ]);
  }

  async function editCaption() {
    const text = await promptDialog('Edit caption', { value: post.caption, multiline: true, maxLength: 2200 });
    if (text == null || text === post.caption) return;
    try {
      await q(() => sb.from('posts').update({ caption: text.trim() }).eq('id', post.id));
      post.caption = text.trim(); post.edited_at = new Date().toISOString();
      renderCaption();
      if (!head.querySelector('.edited')) head.children[1].append(h('span', { class: 'edited' }, ' · edited'));
      emit('post-changed', post);
      toast('Caption updated ✨');
    } catch (e) { toastError(e); }
  }

  async function del() {
    if (!(await confirmDialog('Delete this post?', { ok: 'Delete', danger: true, detail: 'Its photos, likes and comments will be gone for good.' }))) return;
    try {
      await q(() => sb.from('posts').delete().eq('id', post.id));
      removeFiles(post.images.flatMap(i => [i.path, i.thumb_path]));
      el.remove();
      emit('post-deleted', post);
      opts.onDeleted?.(post);
      toast('Post deleted');
    } catch (e) { toastError(e); }
  }

  return el;
}

/** Swipeable photos with dots, counter, arrows (desktop) and double-tap to like. */
function buildCarousel(post, onDoubleTap, eagerFirst) {
  const imgs = post.images.length ? post.images : [{ path: null }];
  const ratio = clampRatio(imgs[0]);
  const track = h('div', { class: 'carousel-track', tabindex: '0', 'aria-roledescription': 'carousel', 'aria-label': `${imgs.length} photo${imgs.length > 1 ? 's' : ''}` });
  imgs.forEach((im, i) => track.append(mediaImg({
    path: im.path, thumb: im.thumb_path, blur: im.blur, ratio,
    alt: `Photo ${i + 1} of ${imgs.length} by ${post.author.display_name}${post.caption ? ': ' + post.caption.slice(0, 80) : ''}`,
    eager: eagerFirst && i === 0,
  })));
  const box = h('div', { class: 'carousel' }, track);
  if (imgs.length > 1) {
    const count = h('div', { class: 'carousel-count', 'aria-hidden': 'true' }, `1/${imgs.length}`);
    const dots = h('div', { class: 'carousel-dots', 'aria-hidden': 'true' }, imgs.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
    const goTo = (i) => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
    const idx = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const prev = h('button', { type: 'button', class: 'carousel-nav prev', 'aria-label': 'Previous photo', onclick: () => goTo(idx() - 1) }, '‹');
    const next = h('button', { type: 'button', class: 'carousel-nav next', 'aria-label': 'Next photo', onclick: () => goTo(idx() + 1) }, '›');
    track.addEventListener('scroll', () => {
      const i = idx();
      count.textContent = `${i + 1}/${imgs.length}`;
      [...dots.children].forEach((d, j) => d.classList.toggle('on', j === i));
    }, { passive: true });
    track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') { e.preventDefault(); goTo(idx() + 1); }
      if (e.key === 'ArrowLeft') { e.preventDefault(); goTo(idx() - 1); }
    });
    box.append(count, prev, next);
    box._dots = dots;
    queueMicrotask(() => box.after(dots));
  }
  // Double-tap / double-click to like
  let last = 0, lx = 0, ly = 0;
  track.addEventListener('pointerup', (e) => {
    const now = Date.now();
    if (now - last < 320 && Math.abs(e.clientX - lx) < 30 && Math.abs(e.clientY - ly) < 30) { onDoubleTap(); last = 0; }
    else { last = now; lx = e.clientX; ly = e.clientY; }
  });
  track.addEventListener('dblclick', (e) => e.preventDefault());
  return box;
}

/** Keeps tall photos from taking the whole screen (Instagram uses 4:5 max). */
function clampRatio(im) {
  if (!im?.width || !im?.height) return 1;
  return Math.min(1.91, Math.max(0.8, im.width / im.height)).toFixed(3);
}
