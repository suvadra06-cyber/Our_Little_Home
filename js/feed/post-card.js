// One post: header, swipeable photos/videos (with tags), like · comment · send · reshare · save, caption.
import { sb, q, rpc } from '../core/supa.js';
import { state, rememberProfile, emit } from '../core/store.js';
import { h, icon, iconBtn, menu, confirmDialog, promptDialog, toast, toastError, timeAgo, plural, personLink } from '../core/ui.js';
import { heartBurst } from '../core/fx.js';
import { mediaImg, mediaVideo, avatar, removeFiles } from '../storage/media.js';

export function postUrl(id) { return `${location.origin}${location.pathname}#/post/${id}`; }
const canModerate = () => (state.me?.staff_level || 0) >= 2;
/** Small verified tick next to a name. */
export const verifiedBadge = (p) => (p?.verified ? h('span', { class: 'verified', title: 'Verified', 'aria-label': 'Verified' }, icon('check')) : null);

/**
 * @param post  row from rpc('feed') (or any function that returns post_json)
 * @param opts  { onDeleted(post), eagerFirst, hideCommentLink, fullCaption, onArchived }
 * Emits 'post-changed' / 'post-deleted' on the app event bus.
 */
export function postCard(post, opts = {}) {
  rememberProfile(post.author);
  const mine = post.author_id === state.me.id;
  const shown = post.original || post;                 // a reshare shows the original's photos
  const el = h('article', { class: 'post', 'aria-label': `Post by ${post.author.display_name}` });

  // --- header ---
  const head = h('div', { class: 'post-head' },
    personLink(post.author_id, avatar(post.author, 36), { label: post.author.display_name }),
    h('div', { class: 'grow' },
      h('div', { class: 'post-who' },
        personLink(post.author_id, h('b', { class: 'name' }, post.author.display_name)), verifiedBadge(post.author),
        h('span', { class: 'dot-sep', 'aria-hidden': 'true' }, '·'),
        h('time', { class: 'muted', dateTime: post.created_at, title: new Date(post.created_at).toLocaleString() }, timeAgo(post.created_at)),
        post.edited_at ? h('span', { class: 'edited' }, ' · edited') : null),
      post.original ? h('div', { class: 'reshare-line' }, icon('repost'), 'Reshared from ',
        personLink(post.original.author_id, h('b', null, post.original.author.display_name))) : null,
      post.kind === 'reel' ? h('div', { class: 'reshare-line' }, icon('reels'), 'Reel') : null,
      post.hidden ? h('div', { class: 'reshare-line hidden-line' }, icon('eyeOff'), mine ? 'Hidden by a moderator — only you can see it' : 'Hidden by a moderator') : null),
    iconBtn('more', 'Post options', (e) => openMenu(e.currentTarget)));

  // --- media ---
  const carousel = shown.images?.length ? buildCarousel(shown, () => like(true), opts.eagerFirst)
    : h('div', { class: 'media-missing' }, icon('image'), h('span', null, post.original === null && post.reshare_of ? 'The original post was removed.' : 'No photos in this post.'));

  // --- actions ---
  const likeBtn = h('button', { type: 'button', class: 'icon-btn like', 'aria-pressed': String(!!post.liked), 'aria-label': 'Like' }, icon(post.liked ? 'heartFill' : 'heart'));
  likeBtn.onclick = () => like(!post.liked);
  const saveBtn = h('button', { type: 'button', class: 'icon-btn save-btn', 'aria-pressed': String(!!post.saved), 'aria-label': post.saved ? 'Remove from saved' : 'Save' }, icon('bookmark'));
  saveBtn.onclick = () => save(!post.saved);
  const likesEl = h('div', { class: 'likes', 'aria-live': 'polite' });
  const renderLikes = () => { likesEl.textContent = post.like_count ? plural(post.like_count, 'like') : 'Be the first to like this'; };
  renderLikes();

  const captionEl = h('p', { class: 'caption' });
  const renderCaption = () => {
    captionEl.replaceChildren();
    if (!post.caption) { captionEl.hidden = true; return; }
    captionEl.hidden = false;
    const long = post.caption.length > 200 && !opts.fullCaption;
    captionEl.append(personLink(post.author_id, h('b', null, post.author.display_name)), long ? post.caption.slice(0, 180).trimEnd() + '… ' : post.caption);
    if (long) captionEl.append(h('button', { type: 'button', class: 'linklike', onclick: () => { opts.fullCaption = true; renderCaption(); } }, 'more'));
  };
  renderCaption();
  const origCaption = post.original?.caption
    ? h('p', { class: 'caption orig' }, personLink(post.original.author_id, h('b', null, post.original.author.display_name)), post.original.caption.slice(0, 300))
    : null;

  el.append(head, carousel,
    h('div', { class: 'post-actions' },
      likeBtn,
      h('a', { class: 'icon-btn', href: `#/post/${post.id}`, 'aria-label': 'Comments' }, icon('comment')),
      iconBtn('share', 'Send in a message', sendToChat),
      (!mine && shown.author_id !== state.me.id && post.allow_reshare !== false) ? iconBtn('repost', 'Reshare', reshare) : null,
      saveBtn),
    h('div', { class: 'post-body' },
      likesEl, captionEl, origCaption,
      post.comment_count && !opts.hideCommentLink
        ? h('a', { class: 'more-comments', href: `#/post/${post.id}`, style: { textDecoration: 'none', display: 'block' } },
            post.comment_count === 1 ? 'View 1 comment' : `View all ${post.comment_count} comments`)
        : null));

  // --- behaviour ---
  let liking = false;
  async function like(value) {
    if (value === post.liked) { if (value) heartBurst(carousel); return; }
    if (liking) return; liking = true;
    post.liked = value; post.like_count += value ? 1 : -1;
    likeBtn.setAttribute('aria-pressed', String(value)); likeBtn.replaceChildren(icon(value ? 'heartFill' : 'heart')); renderLikes();
    if (value) heartBurst(carousel);
    try {
      if (value) await q(() => sb.from('likes').insert({ post_id: post.id, user_id: state.me.id }));
      else await q(() => sb.from('likes').delete().eq('post_id', post.id).eq('user_id', state.me.id));
      emit('post-changed', post);
    } catch (e) {
      if (!/already exists/.test(e.message)) {
        post.liked = !value; post.like_count += value ? -1 : 1;
        likeBtn.setAttribute('aria-pressed', String(!value)); likeBtn.replaceChildren(icon(!value ? 'heartFill' : 'heart')); renderLikes(); toastError(e);
      }
    } finally { liking = false; }
  }

  async function save(value) {
    post.saved = value;
    saveBtn.setAttribute('aria-pressed', String(value)); saveBtn.setAttribute('aria-label', value ? 'Remove from saved' : 'Save');
    try {
      if (value) await q(() => sb.from('saves').insert({ post_id: post.id }));
      else await q(() => sb.from('saves').delete().eq('post_id', post.id).eq('user_id', state.me.id));
      toast(value ? 'Saved — only you can see your saved posts.' : 'Removed from saved');
      emit('post-changed', post);
    } catch (e) {
      if (/already exists/.test(e.message)) return;
      post.saved = !value; saveBtn.setAttribute('aria-pressed', String(!value)); toastError(e);
    }
  }

  async function sendToChat() {
    const { sharePostSheet } = await import('../chat/share-sheet.js');
    sharePostSheet(post.original?.id || post.id);
  }

  async function reshare() {
    const text = await promptDialog('Reshare to your profile', { placeholder: 'Add a few words (optional)', multiline: true, maxLength: 2200, ok: 'Reshare' });
    if (text == null) return;
    try {
      await rpc('reshare_post', { p_post: post.original?.id || post.id, p_caption: text.trim() });
      emit('post-created', null);
      toast('Reshared to your profile', { type: 'ok' });
    } catch (e) { toastError(e); }
  }

  function openMenu(anchor) {
    menu([
      mine && !post.original && { label: 'Edit caption', icon: 'edit', onClick: editCaption },
      mine && { label: post.archived_at ? 'Show on profile again' : 'Archive (hide from others)', icon: 'archive', onClick: archive },
      { label: post.saved ? 'Remove from saved' : 'Save', icon: 'bookmark', onClick: () => save(!post.saved) },
      { label: 'Send in a message', icon: 'share', onClick: sendToChat },
      { label: 'Copy link', icon: 'link', onClick: () => navigator.clipboard?.writeText(postUrl(post.id)).then(() => toast('Link copied — only members can open it')) },
      !mine && { label: `Mute ${post.author.display_name}`, icon: 'bellOff', onClick: mute },
      !mine && { label: 'Report post', icon: 'flag', onClick: report },
      !mine && canModerate() && { label: post.hidden ? 'Show again (moderation)' : 'Hide (moderation)', icon: 'eyeOff', onClick: modHide },
      (mine || canModerate()) && { label: mine ? 'Delete post' : 'Remove post (moderation)', icon: 'trash', danger: true, onClick: del },
    ], { anchor, title: 'Post options' });
  }

  async function editCaption() {
    const text = await promptDialog('Edit caption', { value: post.caption, multiline: true, maxLength: 2200 });
    if (text == null || text === post.caption) return;
    try {
      await q(() => sb.from('posts').update({ caption: text.trim() }).eq('id', post.id));
      post.caption = text.trim(); post.edited_at = new Date().toISOString();
      renderCaption();
      if (!head.querySelector('.edited')) head.querySelector('.post-who').append(h('span', { class: 'edited' }, ' · edited'));
      emit('post-changed', post);
      toast('Caption updated');
    } catch (e) { toastError(e); }
  }

  async function archive() {
    const value = !post.archived_at;
    try {
      await rpc('set_post_archived', { p_post: post.id, p_archived: value });
      post.archived_at = value ? new Date().toISOString() : null;
      toast(value ? 'Archived. Only you can see it — find it in Archive on your profile.' : 'Back on your profile', { type: 'ok' });
      if (value) { el.remove(); emit('post-deleted', post); }
      opts.onArchived?.(post, value);
    } catch (e) { toastError(e); }
  }

  async function mute() {
    try {
      await q(() => sb.from('user_relations').insert({ target_id: post.author_id, kind: 'mute' }));
      toast(`Muted. You won't see ${post.author.display_name}'s posts in your feed.`);
      el.remove(); emit('post-deleted', post);
    } catch (e) { if (!/already exists/.test(e.message)) toastError(e); }
  }

  async function modHide() {
    try {
      await rpc('mod_hide', { p_kind: 'post', p_id: post.id, p_hidden: !post.hidden });
      post.hidden = !post.hidden;
      toast(post.hidden ? 'Hidden. Only the author and moderators can see it.' : 'Shown again');
      if (post.hidden) { el.remove(); emit('post-deleted', post); }
    } catch (e) { toastError(e); }
  }

  async function report() {
    const { reportDialog } = await import('../profile/help.js');
    reportDialog({ kind: 'post', post_id: post.id, target_user: post.author_id });
  }

  async function del() {
    if (!(await confirmDialog(mine ? 'Delete this post?' : 'Remove this post?', { ok: mine ? 'Delete' : 'Remove', danger: true, detail: 'Its photos, likes and comments will be gone for good. To just hide it, use Archive.' }))) return;
    try {
      if (mine) {
        await q(() => sb.from('posts').delete().eq('id', post.id));
        if (!post.original) removeFiles(post.images.flatMap(i => [i.path, i.thumb_path, i.poster_path]));
      } else {
        removeFiles(await rpc('mod_delete', { p_kind: 'post', p_id: post.id }));   // logged, and the author is told
      }
      el.remove();
      emit('post-deleted', post);
      opts.onDeleted?.(post);
      toast(mine ? 'Post deleted' : 'Post removed');
    } catch (e) { toastError(e); }
  }

  return el;
}

/** Swipeable photos/videos with dots, counter, arrows (computers), tags and double-tap to like. */
function buildCarousel(post, onDoubleTap, eagerFirst) {
  const imgs = post.images;
  const ratio = clampRatio(imgs[0]);
  const track = h('div', { class: 'carousel-track', tabindex: '0', 'aria-roledescription': 'carousel', 'aria-label': `${imgs.length} item${imgs.length > 1 ? 's' : ''}` });
  const tags = post.tags || [];
  imgs.forEach((im, i) => {
    const alt = `${im.media_type === 'video' ? 'Video' : 'Photo'} ${i + 1} of ${imgs.length} by ${post.author.display_name}${post.caption ? ': ' + post.caption.slice(0, 80) : ''}`;
    const item = im.media_type === 'video'
      ? mediaVideo({ path: im.path, poster: im.poster_path || im.thumb_path, blur: im.blur, ratio, alt })
      : mediaImg({ path: im.path, thumb: im.thumb_path, blur: im.blur, ratio, alt, eager: eagerFirst && i === 0 });
    const here = tags.filter(t => (t.media_index || 0) === i);
    if (here.length) {
      const layer = h('div', { class: 'tag-layer', hidden: true },
        here.map(t => h('a', { class: 'tag-dot', href: `#/profile/${t.user_id}`, style: { left: `${t.x * 100}%`, top: `${t.y * 100}%` } }, t.display_name)));
      const tb = h('button', { type: 'button', class: 'tag-toggle', 'aria-label': `Show ${here.length} tagged ${here.length === 1 ? 'person' : 'people'}`, 'aria-pressed': 'false' }, icon('user'));
      tb.onclick = (e) => { e.stopPropagation(); layer.hidden = !layer.hidden; tb.setAttribute('aria-pressed', String(!layer.hidden)); };
      item.append(layer, tb);
    }
    track.append(item);
  });
  const box = h('div', { class: 'carousel' }, track);
  if (imgs.length > 1) {
    const count = h('div', { class: 'carousel-count', 'aria-hidden': 'true' }, `1/${imgs.length}`);
    const dots = h('div', { class: 'carousel-dots', 'aria-hidden': 'true' }, imgs.map((_, i) => h('i', { class: i === 0 ? 'on' : '' })));
    const goTo = (i) => track.scrollTo({ left: i * track.clientWidth, behavior: 'smooth' });
    const idx = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const prev = h('button', { type: 'button', class: 'carousel-nav prev', 'aria-label': 'Previous', onclick: () => goTo(idx() - 1) }, icon('chevron'));
    const next = h('button', { type: 'button', class: 'carousel-nav next', 'aria-label': 'Next', onclick: () => goTo(idx() + 1) }, icon('chevron'));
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
    queueMicrotask(() => box.after(dots));
  }
  // Double-tap / double-click to like
  let last = 0, lx = 0, ly = 0;
  track.addEventListener('pointerup', (e) => {
    if (e.target.closest('button, a')) return;
    const now = Date.now();
    if (now - last < 320 && Math.abs(e.clientX - lx) < 30 && Math.abs(e.clientY - ly) < 30) { onDoubleTap(); last = 0; }
    else { last = now; lx = e.clientX; ly = e.clientY; }
  });
  track.addEventListener('dblclick', (e) => e.preventDefault());
  return box;
}

/** Keeps tall photos from taking the whole screen (4:5 at most, like Instagram). */
export function clampRatio(im) {
  if (!im?.width || !im?.height) return 1;
  return Math.min(1.91, Math.max(0.8, im.width / im.height)).toFixed(3);
}
