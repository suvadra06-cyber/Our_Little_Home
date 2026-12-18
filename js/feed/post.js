// One post with its comments. Comments can be replied to, edited and deleted.
import { sb, q, read, rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, topbar, spinner, empty, errorBox, menu, confirmDialog, promptDialog, toastError, timeAgo, autoGrow, icon } from '../core/ui.js';
import { avatar } from '../storage/media.js';
import { postCard } from './post-card.js';
import { getSettings, hasHiddenWord } from '../core/settings-store.js';

export default async function render(root, { id }) {
  root.append(topbar({ title: 'Post', back: true }));
  const body = h('div', null, spinner());
  root.append(body);

  let post;
  try {
    [post] = await read('feed', { p_post: id, p_limit: 1 });
  } catch (e) { body.replaceChildren(errorBox(e, () => location.reload())); return; }
  if (!post) { body.replaceChildren(empty('image', 'Post not found', 'It may have been deleted.', h('a', { class: 'btn', href: '#/' }, 'Back to feed'))); return; }

  const list = h('div', { class: 'comments', 'aria-label': 'Comments', 'aria-live': 'polite' });
  body.replaceChildren(
    postCard(post, { eagerFirst: true, hideCommentLink: true, fullCaption: true, onDeleted: () => history.back() }),
    list);

  // ---- composer ----
  let replyTo = null;
  const replying = h('div', { class: 'replying', hidden: true });
  const ta = h('textarea', { rows: 1, maxLength: 1000, placeholder: 'Add a comment…', 'aria-label': 'Write a comment' });
  const send = h('button', { type: 'submit', class: 'send-btn', 'aria-label': 'Post comment', disabled: true }, icon('send'));
  ta.addEventListener('input', () => { send.disabled = !ta.value.trim(); });
  const fit = autoGrow(ta);
  const form = h('form', { onsubmit: submit }, avatar(state.me, 34), ta, send);
  root.append(h('div', { class: 'composer-bar' }, replying, form));

  function setReply(c) {
    replyTo = c;
    replying.hidden = !c;
    replying.replaceChildren(...(c ? [h('span', null, 'Replying to ', h('b', null, c.author.display_name)),
      h('button', { type: 'button', class: 'linklike', onclick: () => setReply(null) }, 'Cancel')] : []));
    if (c) ta.focus();
  }

  async function submit(e) {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      await q(() => sb.from('comments').insert({ post_id: post.id, body: text, parent_id: replyTo?.id ?? null }));
      ta.value = ''; fit(); setReply(null);
      await load();
      list.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (err) { toastError(err); }
    finally { send.disabled = !ta.value.trim(); }
  }

  // ---- list ----
  let showHidden = false;
  async function load() {
    try {
      const all = await read('post_comments', { p_post: post.id });
      allRows = all;
      // Hidden words (Settings → Hidden words): such comments from others are tucked away.
      const { hidden_words: words } = await getSettings();
      const hidden = all.filter(r => r.author_id !== state.me.id && hasHiddenWord(r.body, words));
      const rows = showHidden ? all : all.filter(r => !hidden.includes(r));
      post.comment_count = rows.length;
      if (!rows.length && !hidden.length) { list.replaceChildren(h('p', { class: 'center muted', style: { padding: '20px' } }, 'No comments yet. Start the conversation.')); return; }
      const top = rows.filter(r => !r.parent_id);
      const replies = rows.filter(r => r.parent_id);
      list.replaceChildren(...[...top.flatMap(c => [comment(c, false), ...replies.filter(r => r.parent_id === c.id).map(r => comment(r, true))]),
        hidden.length ? h('button', { type: 'button', class: 'linklike hidden-toggle', onclick: () => { showHidden = !showHidden; load(); } },
          showHidden ? 'Hide comments with your hidden words' : `Show ${hidden.length} hidden comment${hidden.length === 1 ? '' : 's'}`) : null].filter(Boolean));
    } catch (e2) { list.replaceChildren(errorBox(e2, load)); }
  }

  function comment(c, isReply) {
    const mine = c.author_id === state.me.id;
    const staff = (state.me.staff_level || 0) >= 2;
    const canDeleteAsOwner = mine || post.author_id === state.me.id;
    const canDelete = canDeleteAsOwner || staff;
    const text = h('p', null, h('b', null, h('a', { href: `#/profile/${c.author_id}`, style: { textDecoration: 'none' } }, c.author.display_name)), ' ', c.body);
    const likeBtn = h('button', { type: 'button', class: 'c-like', 'aria-pressed': String(!!c.liked), 'aria-label': c.liked ? 'Unlike comment' : 'Like comment' }, icon(c.liked ? 'heartFill' : 'heart'));
    const likeCount = h('span', { class: 'c-likes' }, c.like_count ? (c.like_count === 1 ? '1 like' : `${c.like_count} likes`) : '');
    likeBtn.onclick = async () => {
      const v = !c.liked;
      c.liked = v; c.like_count = (c.like_count || 0) + (v ? 1 : -1);
      likeBtn.setAttribute('aria-pressed', String(v)); likeBtn.replaceChildren(icon(v ? 'heartFill' : 'heart'));
      likeCount.textContent = c.like_count ? (c.like_count === 1 ? '1 like' : `${c.like_count} likes`) : '';
      try {
        if (v) await q(() => sb.from('comment_likes').insert({ comment_id: c.id }));
        else await q(() => sb.from('comment_likes').delete().eq('comment_id', c.id).eq('user_id', state.me.id));
      } catch (e) { if (!/already exists/.test(e.message)) { toastError(e); load(); } }
    };
    let lastTap = 0;
    const el = h('div', { class: `comment ${isReply ? 'reply' : ''} ${c.restricted ? 'restricted' : ''}` },
      h('a', { href: `#/profile/${c.author_id}`, 'aria-label': c.author.display_name }, avatar(c.author, isReply ? 28 : 34)),
      h('div', { class: 'bubble' }, text,
        h('div', { class: 'meta' },
          h('time', { dateTime: c.created_at }, timeAgo(c.created_at)),
          c.edited_at ? h('span', null, 'edited') : null,
          likeCount,
          h('button', { type: 'button', onclick: () => setReply(c.parent_id ? replyParent(c) : c) }, 'Reply'),
          c.restricted ? h('span', { class: 'restricted-note' }, 'Only you and they can see this') : null,
          h('button', { type: 'button', 'aria-label': 'Comment options', onclick: (e) => menu([
            mine && { label: 'Edit', icon: 'edit', onClick: () => edit(c) },
            !mine && { label: 'Report', icon: 'flag', onClick: async () => { const { reportDialog } = await import('../profile/help.js'); reportDialog({ kind: 'comment', target_user: c.author_id, target_comment: c.id }); } },
            !mine && staff && !canDeleteAsOwner && { label: 'Hide (moderation)', icon: 'eyeOff', onClick: async () => { try { await rpc('mod_hide', { p_kind: 'comment', p_id: c.id, p_hidden: true }); load(); } catch (er) { toastError(er); } } },
            canDelete && { label: 'Delete', icon: 'trash', danger: true, onClick: () => del(c) },
          ], { anchor: e.currentTarget, title: 'Comment options' }) }, icon('more')))),
      likeBtn);
    // Double-tap a comment to like it.
    el.addEventListener('pointerup', (e) => { if (e.target.closest('button, a')) return; const t = Date.now(); if (t - lastTap < 320 && !c.liked) likeBtn.click(); lastTap = t; });
    return el;
  }
  // Replies stay one level deep: replying to a reply answers its parent thread.
  let allRows = [];
  const replyParent = (c) => allRows.find(r => r.id === c.parent_id) || c;

  async function edit(c) {
    const t = await promptDialog('Edit comment', { value: c.body, multiline: true, maxLength: 1000 });
    if (t == null || !t.trim() || t.trim() === c.body) return;
    try { await q(() => sb.from('comments').update({ body: t.trim() }).eq('id', c.id)); load(); }
    catch (e) { toastError(e); }
  }
  async function del(c) {
    if (!(await confirmDialog('Delete this comment?', { ok: 'Delete', danger: true, detail: c.parent_id ? null : 'Replies to it will be deleted too.' }))) return;
    try { await q(() => sb.from('comments').delete().eq('id', c.id)); load(); }
    catch (e) { toastError(e); }
  }

  await load();
}
