// Reels: short videos, one per screen, swipe (or scroll) to the next. Plays the one on screen.
import { sb, q, read, rpc } from '../core/supa.js';
import { state } from '../core/store.js';
import { h, icon, iconBtn, spinner, empty, errorBox, toast, toastError, personLink, plural, busy } from '../core/ui.js';
import { signedUrl } from '../storage/media.js';
import { avatar } from '../storage/media.js';
import { heartBurst } from '../core/fx.js';

const PAGE = 6;
let soundOn = false;              // once you turn sound on, the next reels play with sound too

export default async function render(root, params) {
  root.classList.add('reels-screen');
  const list = h('div', { class: 'reels', role: 'feed', 'aria-label': 'Reels' });
  const back = h('a', { class: 'icon-btn reels-back', href: '#/', 'aria-label': 'Back to home' }, icon('back'));
  const title = h('h1', { class: 'reels-title' }, 'Reels');
  root.append(h('div', { class: 'reels-top' }, back, title, h('a', { class: 'icon-btn', href: '#/new/reel', 'aria-label': 'Create a reel' }, icon('camera'))), list);
  const status = h('div', { class: 'reels-status' }, spinner());
  list.append(status);

  const seen = new Set();
  let posts = [], done = false, loading = false;

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const v = e.target.querySelector('video');
      if (!v) continue;
      if (e.isIntersecting && e.intersectionRatio >= 0.6) {
        e.target._active = true;
        Promise.resolve(e.target._load?.()).then(() => {
          if (!e.target._active) return;                // scrolled away meanwhile
          v.muted = !soundOn;
          v.play().catch(() => {});
        });
        const i = [...list.children].indexOf(e.target);
        if (i >= list.children.length - 3) more();
        list.children[i + 1]?._load?.();          // get the next one ready
      } else { e.target._active = false; v.pause(); }
    }
  }, { root: list, threshold: [0, 0.6, 0.7] });

  async function more() {
    if (done || loading) return;
    loading = true;
    try {
      const last = posts[posts.length - 1];
      const page = await read('feed', { p_limit: PAGE, p_before: last?.created_at ?? null, p_before_id: last?.id ?? null, p_mode: 'reels' });
      if (page.length < PAGE) done = true;
      const add = page.filter(p => !seen.has(p.id));
      const firstPage = !list.querySelector('.reel');
      add.forEach(p => { seen.add(p.id); posts.push(p); status.before(reel(p)); });
      if (firstPage) list.scrollTop = 0;                 // always start on the first reel
      if (!posts.length) status.replaceChildren(empty('reels', 'No reels yet', 'Share a short video as a reel and it shows up here.', h('a', { class: 'btn primary', href: '#/new/reel' }, 'Create a reel')));
      else status.replaceChildren(done ? h('p', { class: 'end-note' }, "That's all the reels for now.") : '');
    } catch (e) { status.replaceChildren(errorBox(e, () => { loading = false; more(); })); }
    finally { loading = false; }
  }

  // Opened from a link to one reel: show it first.
  if (params.id) {
    try {
      const [p] = await read('feed', { p_post: params.id, p_limit: 1 });
      if (p) { seen.add(p.id); status.before(reel(p)); }
    } catch {}
  }
  more();

  function reel(p) {
    const m = p.images?.[0] || {};
    const el = h('article', { class: 'reel', 'aria-label': `Reel by ${p.author.display_name}` });
    const video = h('video', { class: 'reel-video', loop: true, playsInline: true, muted: true, preload: 'none', 'aria-label': p.caption || 'Reel' });
    video.setAttribute('playsinline', '');
    const ph = m.blur ? h('img', { class: 'reel-ph', src: m.blur, alt: '', 'aria-hidden': 'true' }) : null;
    const paused = h('span', { class: 'reel-paused', 'aria-hidden': 'true', hidden: true }, icon('play'));
    const sound = h('button', { type: 'button', class: 'reel-sound', 'aria-label': soundOn ? 'Turn sound off' : 'Turn sound on' }, icon(soundOn ? 'volume' : 'volumeOff'));
    sound.onclick = (e) => {
      e.stopPropagation();
      soundOn = !soundOn; video.muted = !soundOn;
      document.querySelectorAll('.reel-sound').forEach(b => { b.replaceChildren(icon(soundOn ? 'volume' : 'volumeOff')); b.setAttribute('aria-label', soundOn ? 'Turn sound off' : 'Turn sound on'); });
    };
    let loading = null;                               // one shared load, whoever asks first
    el._load = () => (loading ||= doLoad());
    const doLoad = async () => {
      try {
        if (m.poster_path || m.thumb_path) signedUrl(m.poster_path || m.thumb_path).then(u => { video.poster = u; }).catch(() => {});
        video.src = await signedUrl(m.path);
        video.preload = 'auto';
      } catch {
        loading = null;
        el.append(h('div', { class: 'media-err' }, h('span', null, "Couldn't load this reel"), h('button', { type: 'button', class: 'btn small soft', onclick: (ev) => { ev.target.parentNode.remove(); el._load(); } }, 'Retry')));
      }
    };
    // Tap: pause/play. Double tap: like.
    let lastTap = 0, tapTimer;
    const stage = h('div', { class: 'reel-stage' }, ph, video, paused, sound);
    stage.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const now = Date.now();
      if (now - lastTap < 300) { clearTimeout(tapTimer); like(true); heartBurst(stage); lastTap = 0; return; }
      lastTap = now;
      tapTimer = setTimeout(() => { if (video.paused) { video.play().catch(() => {}); paused.hidden = true; } else { video.pause(); paused.hidden = false; } }, 300);
    });

    const likeBtn = h('button', { type: 'button', class: 'reel-act', 'aria-pressed': String(!!p.liked), 'aria-label': 'Like' }, icon(p.liked ? 'heartFill' : 'heart'), h('span', null, (p.like_count || 0).toLocaleString()));
    likeBtn.onclick = () => like(!p.liked);
    let liking = false;
    async function like(v) {
      if (v === p.liked || liking) return; liking = true;
      p.liked = v; p.like_count += v ? 1 : -1;
      const draw = () => { likeBtn.setAttribute('aria-pressed', String(p.liked)); likeBtn.replaceChildren(icon(p.liked ? 'heartFill' : 'heart'), h('span', null, p.like_count.toLocaleString())); };
      draw();
      try {
        if (v) await q(() => sb.from('likes').insert({ post_id: p.id, user_id: state.me.id }));
        else await q(() => sb.from('likes').delete().eq('post_id', p.id).eq('user_id', state.me.id));
      } catch (e) { if (!/already exists/.test(e.message)) { p.liked = !v; p.like_count += v ? -1 : 1; draw(); toastError(e); } }
      finally { liking = false; }
    }
    const saveBtn = h('button', { type: 'button', class: 'reel-act', 'aria-pressed': String(!!p.saved), 'aria-label': 'Save' }, icon(p.saved ? 'bookmarkFill' : 'bookmark'));
    saveBtn.onclick = async () => {
      const v = !p.saved; p.saved = v; saveBtn.setAttribute('aria-pressed', String(v)); saveBtn.replaceChildren(icon(v ? 'bookmarkFill' : 'bookmark'));
      try {
        if (v) await q(() => sb.from('saves').insert({ post_id: p.id })); else await q(() => sb.from('saves').delete().eq('post_id', p.id).eq('user_id', state.me.id));
        toast(v ? 'Saved' : 'Removed from saved');
      } catch (e) { if (!/already exists/.test(e.message)) toastError(e); }
    };

    const followBtn = p.author_id !== state.me.id ? h('button', { type: 'button', class: 'btn small reel-follow' }, 'Follow') : null;
    if (followBtn) followBtn.onclick = async () => {
      const st = await busy(followBtn, () => rpc('follow_user', { p_user: p.author_id }));
      if (st) { followBtn.textContent = st === 'pending' ? 'Requested' : 'Following'; followBtn.disabled = true; }
    };

    el.append(stage,
      h('div', { class: 'reel-info' },
        h('div', { class: 'row' }, personLink(p.author_id, avatar(p.author, 32), { label: p.author.display_name }),
          personLink(p.author_id, h('b', null, p.author.display_name)), followBtn),
        p.caption ? h('p', { class: 'reel-cap' }, p.caption) : null),
      h('div', { class: 'reel-actions' },
        likeBtn,
        h('a', { class: 'reel-act', href: `#/post/${p.id}`, 'aria-label': `Comments, ${plural(p.comment_count || 0, 'comment')}` }, icon('comment'), h('span', null, (p.comment_count || 0).toLocaleString())),
        h('button', { type: 'button', class: 'reel-act', 'aria-label': 'Send in a message', onclick: async () => (await import('../chat/share-sheet.js')).sharePostSheet(p.id) }, icon('share')),
        saveBtn,
        iconBtn('more', 'More', async (e) => {
          const { menu } = await import('../core/ui.js');
          menu([
            { label: 'Copy link', icon: 'link', onClick: () => navigator.clipboard?.writeText(`${location.origin}${location.pathname}#/reels/${p.id}`).then(() => toast('Link copied')) },
            p.author_id !== state.me.id && { label: 'Report', icon: 'flag', onClick: async () => (await import('../profile/help.js')).reportDialog({ kind: 'post', post_id: p.id, target_user: p.author_id }) },
            { label: 'Open post', icon: 'image', onClick: () => { location.hash = `#/post/${p.id}`; } },
          ], { anchor: e.currentTarget, title: 'Reel' });
        })));
    io.observe(el);
    return el;
  }

  const onKey = (e) => {
    if (e.target.closest('input, textarea') || document.querySelector('.sheet-backdrop, .popover')) return;
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); list.scrollBy({ top: list.clientHeight, behavior: 'smooth' }); }
    if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); list.scrollBy({ top: -list.clientHeight, behavior: 'smooth' }); }
  };
  document.addEventListener('keydown', onKey);
  return () => { io.disconnect(); document.removeEventListener('keydown', onKey); list.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); }); };
}
