// Stories: circles at the top of the feed, a full-screen viewer, reactions,
// "Seen by", and adding a photo story (with stickers) that lasts 24 hours.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h, icon, iconBtn, sheet, menu, confirmDialog, toast, toastError, timeAgo, mount, personLink } from '../core/ui.js';
import { animate } from '../core/anim.js';
import { avatar, mediaImg, pickFiles, uploadPhotos, removeFiles, signedUrl } from '../storage/media.js';
import { takePhoto } from '../storage/camera.js';
import { openEmojiPicker } from '../core/emoji-picker.js';
import { editStory } from './story-editor.js';
import { stickerOverlay } from './story-stickers.js';

const STORY_MS = 5000;
const QUICK = ['❤️', '😂', '😮', '😢', '😍', '🔥'];
const ringClass = (g) => (g.all_seen ? '' : g.has_close_friends ? 'close' : 'unseen');

/** The tray. Returns { el, reload, destroy }. */
export function storiesTray() {
  const el = h('div', { class: 'stories', role: 'list', 'aria-label': 'Stories' });
  let groups = [];
  let alive = true;

  async function load() {
    if (!groups.length) el.replaceChildren(...Array.from({ length: 5 }, () => h('div', { class: 'story-skel skeleton', 'aria-hidden': 'true' })));
    try {
      const fresh = await read('story_tray');
      if (!alive) return;
      groups = fresh;
      groups.forEach(g => rememberProfile({ id: g.author_id, display_name: g.display_name, avatar_path: g.avatar_path }));
      draw();
    } catch { if (alive) draw(); }
  }

  function draw() {
    // My own story is always first.
    let mine = groups.find(g => g.is_me);
    groups = mine ? [mine, ...groups.filter(g => g !== mine)] : groups;
    mine = groups.find(g => g.is_me);
    const chips = [];

    const addBtn = h('button', { type: 'button', class: 'story-add-btn', 'aria-label': 'Add to your story', title: 'Add to your story', onclick: (e) => { e.stopPropagation(); addStory(addBtn, added); } }, icon('plus'));
    chips.push(h('div', { role: 'listitem', class: 'story-chip-wrap' },
      h('button', {
        type: 'button', class: 'story-chip', style: { width: '70px' },
        'aria-label': mine ? 'Your story' : 'Add to your story',
        onclick: (e) => (mine ? openViewer(groups, 0, load) : addStory(e.currentTarget, added)),
      }, h('div', { class: `story-ring ${mine ? 'mine' : ''}` }, avatar(state.me, 62)), h('span', { class: 'label' }, 'Your story')),
      addBtn));

    groups.filter(g => !g.is_me).forEach(g => {
      chips.push(h('div', { role: 'listitem' }, h('button', {
        type: 'button', class: 'story-chip', 'aria-label': `${g.display_name}'s story${g.all_seen ? '' : ', new'}`,
        onclick: () => openViewer(groups, groups.indexOf(g), load),
      }, h('div', { class: `story-ring ${ringClass(g)}` }, avatar(g, 62)), h('span', { class: 'label' }, g.display_name))));
    });
    el.replaceChildren(...chips);
  }

  // Show a new story right away, then refresh from the server.
  function added(story) {
    let mine = groups.find(g => g.is_me);
    if (!mine) {
      mine = { author_id: state.me.id, display_name: state.me.display_name, avatar_path: state.me.avatar_path, is_me: true, all_seen: false, stories: [] };
      groups.unshift(mine);
    }
    mine.stories.push({ ...story, seen: true, view_count: 0, reaction_count: 0 });
    draw();
    load();
  }

  load();
  return { el, reload: load, destroy: () => { alive = false; } };
}

/** Camera or gallery → sticker editor → upload. onDone(story row). */
export async function addStory(anchor, onDone) {
  const choice = await new Promise((resolve) => {
    let picked = null;
    menu([
      { label: 'Take a photo', icon: 'camera', onClick: () => { picked = 'camera'; } },
      { label: 'Choose from gallery', icon: 'image', onClick: () => { picked = 'gallery'; } },
    ], { anchor, title: 'New story', onClose: () => setTimeout(() => resolve(picked), 0) });
  });
  if (!choice) return;
  const file = choice === 'camera' ? await takePhoto() : (await pickFiles())[0];
  if (file) await storyFromFile(file, onDone);
}

/** Asks who should see the story: everyone who can see me, or only my close friends. */
function chooseAudience() {
  return new Promise((resolve) => {
    let picked = null;
    sheet((close) => h('div', { class: 'menu audience-pick' },
      h('button', { type: 'button', onclick: () => { picked = 'all'; close(); } }, h('span', { class: 'aud-ic' }, avatar(state.me, 34)),
        h('span', { class: 'grow' }, h('b', null, 'Your story'), h('small', null, 'Everyone who can see your profile'))),
      h('button', { type: 'button', onclick: () => { picked = 'close_friends'; close(); } }, h('span', { class: 'aud-ic cf' }, icon('starFill')),
        h('span', { class: 'grow' }, h('b', null, 'Close friends'), h('small', null, 'Only people on your close friends list'))),
      h('a', { href: '#/settings/close-friends', class: 'muted small', onclick: () => { picked = null; close(); } }, 'Edit close friends')),
    { title: 'Share to', onClose: () => setTimeout(() => resolve(picked), 0) });
  });
}

/** Opens the editor for a photo, then uploads it as a story. */
export async function storyFromFile(file, onDone) {
  const result = await editStory(file);
  if (!result) return;
  const audience = await chooseAudience();
  if (!audience) return;
  const t = progressToast(audience === 'close_friends' ? 'Sharing with close friends…' : 'Sharing your story…');
  let up;
  try {
    [up] = await uploadPhotos([result.file], `stories/${state.me.id}`, (f) => t.set(f));
    const row = await q(() => sb.from('stories').insert({ path: up.path, thumb_path: up.thumb_path, blur: up.blur, caption: result.caption, audience, stickers: result.stickers || [] }).select('*').single());
    t.done(audience === 'close_friends' ? 'Shared with close friends' : 'Story shared');
    onDone?.(row);
  } catch (e) {
    if (up) removeFiles([up.path, up.thumb_path]);
    t.fail(); toastError(e);
  }
}

/** A small toast with a progress bar. */
function progressToast(text) {
  const bar = h('i');
  const el = h('div', { class: 'toast ok', role: 'status', style: { display: 'grid', gap: '6px' } }, h('span', null, text), h('div', { class: 'progress', style: { background: 'rgba(255,255,255,.3)' } }, bar));
  document.getElementById('toast-root').append(el);
  animate(el, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 180 });
  return {
    set: (f) => { bar.style.transform = `scaleX(${f})`; },
    done: (msg) => { el.remove(); toast(msg, { type: 'ok' }); },
    fail: () => el.remove(),
  };
}

/** Opens a person's live stories (e.g. from their profile picture). Returns false if they have none. */
export async function openUserStories(userId) {
  const groups = await read('story_tray');
  const gi = groups.findIndex(g => g.author_id === userId);
  if (gi < 0) return false;
  openViewer([groups[gi]], 0);
  return true;
}

/** Plays a highlight (saved stories) of a person. */
export function openHighlight(person, hl, { onChanged } = {}) {
  const g = { author_id: person.id, display_name: person.display_name, avatar_path: person.avatar_path, is_me: false,
              highlight: hl, stories: hl.stories.map(s => ({ ...s, seen: true })) };
  if (!g.stories.length) return toast('This highlight is empty.');
  openViewer([g], 0, onChanged);
}

/** Full-screen viewer starting at groups[gi]. */
export function openViewer(groups, gi, onChange) {
  let si = 0, startedAt = 0, elapsed = 0, paused = false, raf, closed = false;
  const prevFocus = document.activeElement;
  const bars = h('div', { class: 'story-bars', 'aria-hidden': 'true' });
  const top = h('div', { class: 'story-top' });
  const stageMedia = h('div');
  const overlay = h('div', { class: 'story-overlay-host' });
  const caption = h('div', { class: 'story-caption', 'aria-live': 'polite' });
  const foot = h('div', { class: 'story-foot' });
  const stage = h('div', { class: 'story-stage' }, stageMedia, overlay, bars, top, caption, foot,
    h('button', { type: 'button', class: 'story-tap prev', 'aria-label': 'Previous', onclick: () => step(-1) }),
    h('button', { type: 'button', class: 'story-tap next', 'aria-label': 'Next', onclick: () => step(1) }));
  const viewer = h('div', { class: 'story-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Stories', tabindex: '-1' }, stage);

  const pause = () => { if (!paused) { paused = true; elapsed += performance.now() - startedAt; } };
  const resume = () => { if (paused) { paused = false; startedAt = performance.now(); } };
  // Hold to pause
  stage.addEventListener('pointerdown', (e) => { if (!e.target.closest('button, a, .isticker')) pause(); });
  stage.addEventListener('pointerup', (e) => { if (!e.target.closest('button, a, .isticker') && !document.querySelector('.popover, .sheet')) resume(); });
  stage.addEventListener('pointercancel', resume);
  // Swipe down to close
  let sy = null;
  stage.addEventListener('touchstart', (e) => { sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => { if (sy != null && e.changedTouches[0].clientY - sy > 90) close(); sy = null; });

  const onKey = (e) => {
    if (document.querySelector('.popover, .sheet-backdrop')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === ' ') { e.preventDefault(); paused ? resume() : pause(); }
  };
  document.addEventListener('keydown', onKey);
  window.addEventListener('olh:navigate', close);
  document.body.append(viewer);
  animate(viewer, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 200 });

  async function close() {
    if (closed) return; closed = true;
    cancelAnimationFrame(raf);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('olh:navigate', close);
    viewer.style.pointerEvents = 'none';
    await animate(viewer, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.97)' }], { duration: 160, fill: 'forwards' });
    viewer.remove(); prevFocus?.focus?.();
    onChange?.();
  }

  function step(d) {
    const g = groups[gi];
    si += d;
    if (si >= g.stories.length) { gi++; si = 0; }
    else if (si < 0) { gi--; si = gi >= 0 ? groups[gi].stories.length - 1 : 0; }
    if (gi < 0) { gi = 0; si = 0; }
    if (gi >= groups.length) return close();
    show();
  }

  function show() {
    const g = groups[gi], s = g.stories[si];
    const mine = g.is_me;
    bars.replaceChildren(...g.stories.map((_, i) => h('i', null, h('b', { style: { transform: `scaleX(${i < si ? 1 : 0})` } }))));
    const who = g.highlight ? `${g.highlight.title}` : mine ? 'Your story' : g.display_name;
    const hlMine = g.highlight && g.author_id === state.me.id;
    mount(top,
      personLink(g.author_id, avatar(g, 34), { label: `${g.display_name}'s profile`, onclick: close }),
      h('div', { class: 'grow' }, personLink(g.author_id, h('b', null, who), { onclick: close }), ' ', h('span', { class: 'small', style: { opacity: .85 } }, timeAgo(s.created_at)),
        s.audience === 'close_friends' ? h('span', { class: 'cf-badge' }, icon('starFill'), 'Close friends') : null),
      mine ? iconBtn('more', 'Story options', (e) => { pause(); menu([
        { label: 'Add to highlight', icon: 'starFill', onClick: () => addToHighlight(s) },
        { label: 'Delete this story', icon: 'trash', danger: true, onClick: () => del(s) }], { anchor: e.currentTarget, onClose: () => setTimeout(() => { if (!document.querySelector('.sheet-backdrop')) resume(); }, 0) }); }) : null,
      !mine && !g.highlight ? iconBtn('more', 'Story options', (e) => { pause(); menu([
        { label: 'Report story', icon: 'flag', onClick: async () => { const { reportDialog } = await import('../profile/help.js'); reportDialog({ kind: 'story', target_user: g.author_id, target_story: s.id }); } },
        (state.me.staff_level || 0) >= 2 ? { label: 'Hide (moderation)', icon: 'eyeOff', onClick: async () => { try { await rpc('mod_hide', { p_kind: 'story', p_id: s.id, p_hidden: true }); toast('Story hidden'); step(1); } catch (er) { toastError(er); } } } : null,
      ].filter(Boolean), { anchor: e.currentTarget, onClose: () => setTimeout(() => { if (!document.querySelector('.sheet-backdrop')) resume(); }, 0) }); }) : null,
      hlMine ? iconBtn('more', 'Highlight options', (e) => { pause(); menu([
        { label: 'Remove from highlight', icon: 'trash', danger: true, onClick: () => removeFromHighlight(s) }], { anchor: e.currentTarget, onClose: () => setTimeout(resume, 0) }); }) : null,
      iconBtn('close', 'Close stories', close));
    stageMedia.replaceChildren(mediaImg({ path: s.path, thumb: s.thumb_path, blur: s.blur, eager: true, contain: true, alt: s.caption || `Story by ${g.display_name}` }));
    caption.textContent = s.caption || '';
    overlay.replaceChildren(stickerOverlay(s, g.highlight ? 'static' : mine ? 'owner' : 'view', { pause, resume, close }) || '');
    foot.replaceChildren();
    if (g.highlight) {
      /* highlights: no views, reactions or replies */
    } else if (mine) {
      const n = s.view_count ?? 0;
      foot.append(h('button', { type: 'button', class: 'seen-pill', onclick: () => seenBy(s) }, icon('eye'), `Seen by ${n}`,
        s.reaction_count ? h('span', null, ` · ${s.reaction_count} reaction${s.reaction_count === 1 ? '' : 's'}`) : null));
    } else {
      if (!s.seen) {
        s.seen = true;
        // Recorded once per viewer (seeing it again, or on another device, adds nothing).
        rpc('mark_story_seen', { p_story: s.id }).catch(() => {});
        g.all_seen = g.stories.every(x => x.seen);
      }
      foot.append(h('div', { class: 'story-foot-stack' }, s.replies_allowed !== false ? replyBox(g, s) : null, reactBar(s)));
    }
    // Preload the next photo
    const nxt = g.stories[si + 1] || groups[gi + 1]?.stories[0];
    if (nxt) signedUrl(nxt.path).catch(() => {});
    // Timer with progress (transform only)
    elapsed = 0; startedAt = performance.now(); paused = false;
    cancelAnimationFrame(raf);
    const fill = bars.children[si]?.firstChild;
    const tick = () => {
      const t = paused ? elapsed : elapsed + performance.now() - startedAt;
      if (fill) fill.style.transform = `scaleX(${Math.min(1, t / STORY_MS)})`;
      if (t >= STORY_MS) return step(1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }

  function reactBar(s) {
    const bar = h('div', { class: 'story-react-bar', role: 'group', 'aria-label': 'React to this story' });
    const drawBar = () => bar.replaceChildren(
      ...QUICK.map(e => h('button', { type: 'button', 'aria-label': `React ${e}`, 'aria-pressed': String(s.my_reaction === e), onclick: () => send(e) }, e)),
      h('button', { type: 'button', class: 'more', 'aria-label': 'More reactions', onclick: (ev) => { pause(); openEmojiPicker(ev.currentTarget, (e) => { send(e); resume(); }); } }, icon('plus')));
    async function send(e) {
      const prev = s.my_reaction || null;
      const next = prev === e ? null : e;
      s.my_reaction = next; drawBar();
      if (next) fly(next);
      try { await rpc('react_to_story', { p_story: s.id, p_emoji: next }); }
      catch (err) { s.my_reaction = prev; drawBar(); toastError(err); }
    }
    drawBar();
    return bar;
  }

  function replyBox(g, s) {
    const input = h('input', { class: 'input story-reply', maxLength: 1000, placeholder: `Reply to ${g.display_name.split(' ')[0]}…`, 'aria-label': `Reply to ${g.display_name}` });
    input.addEventListener('focus', pause);
    input.addEventListener('blur', () => { if (!input.value) resume(); });
    const form = h('form', { class: 'story-reply-form', onsubmit: async (e) => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      input.disabled = true;
      try { await rpc('reply_to_story', { p_story: s.id, p_body: text }); input.value = ''; toast('Reply sent'); input.blur(); resume(); }
      catch (err) { toastError(err); }
      finally { input.disabled = false; }
    } }, input, h('button', { type: 'submit', class: 'icon-btn', 'aria-label': 'Send reply' }, icon('send')));
    return form;
  }

  async function addToHighlight(s) {
    pause();
    let list = [];
    try { list = await read('user_highlights', { p_user: state.me.id }); } catch (e) { toastError(e); }
    sheet((closeSheet) => h('div', { class: 'menu' },
      list.map(hl => h('button', { type: 'button', onclick: async () => {
        closeSheet();
        try { await q(() => sb.from('highlight_items').insert({ highlight_id: hl.id, story_id: s.id })); toast(`Added to ${hl.title}`); }
        catch (e) { toast(/already exists/.test(e.message) ? 'Already in that highlight' : e.message); }
      } }, icon('starFill'), h('span', null, hl.title))),
      h('button', { type: 'button', onclick: async () => {
        closeSheet();
        const { promptDialog } = await import('../core/ui.js');
        const title = (await promptDialog('New highlight', { placeholder: 'Name', maxLength: 30, ok: 'Create' }))?.trim();
        if (!title) return resume();
        try {
          const hl = await q(() => sb.from('highlights').insert({ title }).select('id').single());
          await q(() => sb.from('highlight_items').insert({ highlight_id: hl.id, story_id: s.id }));
          toast(`Saved to ${title} — it stays on your profile after 24 hours.`, { type: 'ok' });
        } catch (e) { toastError(e); }
        resume();
      } }, icon('plus'), h('span', null, 'New highlight'))),
    { title: 'Add to highlight', onClose: () => setTimeout(resume, 0) });
  }

  async function removeFromHighlight(s) {
    const g = groups[gi];
    try {
      await q(() => sb.from('highlight_items').delete().eq('highlight_id', g.highlight.id).eq('story_id', s.id));
      g.stories.splice(si, 1);
      toast('Removed from highlight');
      if (!g.stories.length) return close();
      if (si >= g.stories.length) si = g.stories.length - 1;
      show();
    } catch (e) { toastError(e); }
  }

  function fly(e) {
    const el = h('div', { class: 'react-fly', 'aria-hidden': 'true' }, e);
    stage.append(el);
    animate(el, [{ opacity: 0, transform: 'translate(-50%, 20px) scale(.6)' }, { opacity: 1, transform: 'translate(-50%, -40px) scale(1.15)', offset: 0.5 }, { opacity: 0, transform: 'translate(-50%, -90px) scale(1)' }], { duration: 250 })
      .then(() => el.remove());
  }

  async function seenBy(s) {
    pause();
    const body = h('div', null, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    sheet(body, { title: 'Seen by', onClose: () => { if (!closed) resume(); } });
    try {
      const viewers = await read('story_viewers', { p_story: s.id });
      s.view_count = viewers.length;
      body.replaceChildren(viewers.length
        ? h('div', null, viewers.map(v => h('div', { class: 'list-item viewer-row' },
            personLink(v.id, avatar(v, 40), { label: `${v.display_name}'s profile`, onclick: close }),
            h('div', { class: 'grow' }, personLink(v.id, h('div', { class: 'name' }, v.display_name), { onclick: close }), h('div', { class: 'sub' }, timeAgo(v.viewed_at))),
            v.reaction ? h('span', { class: 'react', 'aria-label': `Reacted ${v.reaction}` }, v.reaction) : null)))
        : h('p', { class: 'center muted', style: { padding: '16px' } }, 'No one yet.'));
    } catch (e) { body.replaceChildren(h('p', { class: 'center' }, e.message)); }
  }

  async function del(s) {
    if (!(await confirmDialog('Delete this story?', { ok: 'Delete', danger: true }))) { resume(); return; }
    try {
      await q(() => sb.from('stories').delete().eq('id', s.id));
      removeFiles([s.path, s.thumb_path]);
      const g = groups[gi];
      g.stories.splice(si, 1);
      toast('Story deleted');
      if (!g.stories.length) { groups.splice(gi, 1); si = 0; if (gi >= groups.length) return close(); return show(); }
      if (si >= g.stories.length) si = g.stories.length - 1;
      show();
    } catch (e) { toastError(e); }
  }

  show();
  viewer.focus();
  return close;
}

