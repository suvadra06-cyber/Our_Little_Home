// Stories: circles at the top of the feed, a full-screen viewer, "seen by",
// and adding a photo story that disappears after 24 hours.
import { sb, q, read } from '../core/supa.js';
import { state, rememberProfile } from '../core/store.js';
import { h, icon, iconBtn, sheet, menu, confirmDialog, toast, toastError, timeAgo, mount } from '../core/ui.js';
import { avatar, mediaImg, pickFiles, uploadPhotos, removeFiles, signedUrl } from '../storage/media.js';

const STORY_MS = 5000;

/** The tray. Returns { el, reload, destroy }. */
export function storiesTray() {
  const el = h('div', { class: 'stories', role: 'list', 'aria-label': 'Stories' });
  let groups = [];
  let alive = true;

  async function load() {
    if (!groups.length) el.replaceChildren(...Array.from({ length: 5 }, () => h('div', { class: 'story-skel skeleton', 'aria-hidden': 'true' })));
    try {
      groups = await read('story_tray');
      if (!alive) return;
      groups.forEach(g => rememberProfile({ id: g.author_id, display_name: g.display_name, avatar_path: g.avatar_path }));
      draw();
    } catch { if (alive) { groups = []; draw(); } }
  }

  function draw() {
    const mine = groups.find(g => g.is_me);
    const chips = [];
    // "Your story": tap to view (if any) — the + always adds one.
    const meRing = h('div', { class: `story-ring ${mine && !mine.all_seen ? 'unseen' : ''}` }, avatar(state.me, 62),
      h('span', { class: 'story-add', 'aria-hidden': 'true' }, '+'));
    chips.push(h('div', { role: 'listitem' }, h('button', {
      type: 'button', class: 'story-chip', 'aria-label': mine ? 'Your story' : 'Add to your story',
      onclick: () => mine ? menu([
        { label: 'View your story', icon: 'eye', onClick: () => openViewer(groups, groups.indexOf(mine), load) },
        { label: 'Add a new story', icon: 'plus', onClick: () => addStory(load) },
      ]) : addStory(load),
    }, meRing, h('span', { class: 'label' }, 'Your story'))));

    groups.filter(g => !g.is_me).forEach(g => {
      chips.push(h('div', { role: 'listitem' }, h('button', {
        type: 'button', class: 'story-chip', 'aria-label': `${g.display_name}'s story${g.all_seen ? '' : ', new'}`,
        onclick: () => openViewer(groups, groups.indexOf(g), load),
      }, h('div', { class: `story-ring ${g.all_seen ? '' : 'unseen'}` }, avatar(g, 62)), h('span', { class: 'label' }, g.display_name))));
    });
    el.replaceChildren(...chips);
  }

  load();
  return { el, reload: load, destroy: () => { alive = false; } };
}

/** Pick a photo, add an optional caption, upload with progress. */
export async function addStory(onDone) {
  const [file] = await pickFiles();
  if (!file) return;
  const preview = URL.createObjectURL(file);
  sheet((close) => {
    const caption = h('input', { class: 'input', maxLength: 200, placeholder: 'Add a caption (optional)', 'aria-label': 'Story caption' });
    const bar = h('i'); const progress = h('div', { class: 'progress', hidden: true, role: 'progressbar', 'aria-label': 'Upload progress' }, bar);
    const label = h('p', { class: 'hint center', 'aria-live': 'polite' });
    const btn = h('button', { type: 'button', class: 'btn primary block' }, 'Share to your story');
    btn.onclick = async () => {
      btn.disabled = true; progress.hidden = false;
      let uploaded;
      try {
        [uploaded] = await uploadPhotos([file], `stories/${state.me.id}`, (f, t) => { bar.style.width = `${Math.round(f * 100)}%`; label.textContent = t; });
        await q(() => sb.from('stories').insert({ path: uploaded.path, thumb_path: uploaded.thumb_path, blur: uploaded.blur, caption: caption.value.trim() }));
        close(); toast('Story shared ✨', { type: 'ok' }); onDone?.();
      } catch (e) {
        if (uploaded) removeFiles([uploaded.path, uploaded.thumb_path]);
        toastError(e); btn.disabled = false; progress.hidden = true; label.textContent = '';
      }
    };
    return h('div', { class: 'sheet-body' },
      h('img', { src: preview, alt: 'Story preview', style: { width: '100%', maxHeight: '50vh', objectFit: 'contain', borderRadius: '18px', marginBottom: '12px', background: 'var(--surface-2)' } }),
      h('div', { class: 'field' }, caption), progress, label, btn,
      h('p', { class: 'hint center' }, 'Stories disappear after 24 hours.'));
  }, { title: 'New story', onClose: () => URL.revokeObjectURL(preview) });
}

/** Full-screen viewer starting at groups[gi]. */
function openViewer(groups, gi, onChange) {
  let si = 0, timer = null, startedAt = 0, elapsed = 0, paused = false, raf;
  const prevFocus = document.activeElement;
  const bars = h('div', { class: 'story-bars', 'aria-hidden': 'true' });
  const top = h('div', { class: 'story-top' });
  const stageMedia = h('div');
  const caption = h('div', { class: 'story-caption', 'aria-live': 'polite' });
  const foot = h('div', { class: 'story-foot' });
  const stage = h('div', { class: 'story-stage' }, stageMedia, bars, top, caption, foot,
    h('button', { type: 'button', class: 'story-tap prev', 'aria-label': 'Previous', onclick: () => step(-1) }),
    h('button', { type: 'button', class: 'story-tap next', 'aria-label': 'Next', onclick: () => step(1) }));
  const viewer = h('div', { class: 'story-viewer', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Stories' }, stage);

  // Hold to pause
  stage.addEventListener('pointerdown', () => { paused = true; elapsed += performance.now() - startedAt; });
  const resume = () => { if (paused) { paused = false; startedAt = performance.now(); } };
  stage.addEventListener('pointerup', resume);
  stage.addEventListener('pointercancel', resume);
  // Swipe down to close
  let sy = null;
  stage.addEventListener('touchstart', (e) => { sy = e.touches[0].clientY; }, { passive: true });
  stage.addEventListener('touchend', (e) => { if (sy != null && e.changedTouches[0].clientY - sy > 90) close(); sy = null; });

  const onKey = (e) => {
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === ' ') { e.preventDefault(); paused ? resume() : (paused = true, elapsed += performance.now() - startedAt); }
  };
  document.addEventListener('keydown', onKey);
  document.body.append(viewer);

  function close() {
    cancelAnimationFrame(raf); clearTimeout(timer);
    document.removeEventListener('keydown', onKey);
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
    bars.replaceChildren(...g.stories.map((_, i) => h('i', null, h('b', { style: { width: i < si ? '100%' : '0%' } }))));
    mount(top, avatar(g, 34),
      h('div', { class: 'grow' }, h('b', null, mine ? 'Your story' : g.display_name), ' ', h('span', { class: 'small', style: { opacity: .85 } }, timeAgo(s.created_at))),
      mine ? iconBtn('more', 'Story options', () => { paused = true; menu([{ label: 'Delete this story', icon: 'trash', danger: true, onClick: () => del(s) }]); }) : null,
      iconBtn('close', 'Close stories', close));
    stageMedia.replaceChildren(mediaImg({ path: s.path, thumb: s.thumb_path, blur: s.blur, eager: true, contain: true, alt: s.caption || `Story by ${g.display_name}` }));
    caption.textContent = s.caption || '';
    foot.replaceChildren();
    if (mine) {
      foot.append(h('button', { type: 'button', class: 'btn small', onclick: () => seenBy(s) }, icon('eye'), ` Seen by ${s.view_count ?? 0}`));
    } else if (!s.seen) {
      s.seen = true;
      // A duplicate (already seen on another device) is fine, so errors are ignored.
      sb.from('story_views').insert({ story_id: s.id, viewer_id: state.me.id }).then(() => {}, () => {});
      g.all_seen = g.stories.every(x => x.seen);
    }
    // Preload the next photo
    const nxt = g.stories[si + 1] || groups[gi + 1]?.stories[0];
    if (nxt) signedUrl(nxt.path).catch(() => {});
    // Timer with progress
    elapsed = 0; startedAt = performance.now(); paused = false;
    cancelAnimationFrame(raf);
    const fill = bars.children[si]?.firstChild;
    const tick = () => {
      const t = paused ? elapsed : elapsed + performance.now() - startedAt;
      if (fill) fill.style.width = `${Math.min(100, (t / STORY_MS) * 100)}%`;
      if (t >= STORY_MS) return step(1);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    viewer.focus?.();
  }

  async function seenBy(s) {
    paused = true; elapsed += performance.now() - startedAt;
    const body = h('div', null, h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    sheet(body, { title: 'Seen by', onClose: () => { paused = false; startedAt = performance.now(); } });
    try {
      const viewers = await read('story_viewers', { p_story: s.id });
      body.replaceChildren(viewers.length
        ? h('div', null, viewers.map(v => h('a', { class: 'list-item', href: `#/profile/${v.id}`, onclick: close }, avatar(v, 40),
            h('div', { class: 'grow' }, h('div', { class: 'name' }, v.display_name), h('div', { class: 'sub' }, timeAgo(v.viewed_at))))))
        : h('p', { class: 'center muted', style: { padding: '20px' } }, 'No one yet — give it a little time 💭'));
    } catch (e) { body.replaceChildren(h('p', { class: 'center' }, e.message)); }
  }

  async function del(s) {
    if (!(await confirmDialog('Delete this story?', { ok: 'Delete', danger: true }))) { paused = false; startedAt = performance.now(); return; }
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
  viewer.setAttribute('tabindex', '-1'); viewer.focus();
  return close;
}

