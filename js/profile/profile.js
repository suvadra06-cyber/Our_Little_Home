// Profile: photo, name, bio (editable for me), posts / followers / following, highlights,
// and tabs: Posts · Reels · Tagged · Saved (only mine) · Archive (only mine).
import { sb, q, read, rpc } from '../core/supa.js';
import { state, on, rememberProfile, emit } from '../core/store.js';
import { h, icon, iconBtn, topbar, spinner, empty, errorBox, busy, menu, toast, toastError, confirmDialog, promptDialog, plural } from '../core/ui.js';
import { avatar, mediaImg, signedUrl } from '../storage/media.js';
import { go } from '../core/router.js';
import { openUserStories, openHighlight, addStory } from '../stories/stories.js';
import { footer } from '../core/brand.js';

const PAGE = 24;
const ROLE_LABEL = { owner: 'Owner', partner: 'Partner' };
const TABS = [
  { id: 'posts', label: 'Posts', icon: 'layers' },
  { id: 'reels', label: 'Reels', icon: 'reels' },
  { id: 'tagged', label: 'Tagged', icon: 'tag' },
  { id: 'saved', label: 'Saved', icon: 'bookmark', mine: true },
  { id: 'archive', label: 'Archive', icon: 'archive', mine: true },
];

export default async function render(root, params) {
  const id = params.id || state.me.id;
  const mine = id === state.me.id;
  const titleEl = h('h1', null, mine ? state.me.display_name : 'Profile');
  const moreBtn = iconBtn('more', 'More options', (e) => openMenu(e.currentTarget));
  const actions = mine
    ? [iconBtn('plus', 'Create', (e) => menu([
        { label: 'Post', icon: 'image', onClick: () => go('/new') },
        { label: 'Story', icon: 'sticker', onClick: () => addStory(e.currentTarget, () => toast('Story shared')) },
        { label: 'Shared album', icon: 'album', onClick: () => go('/albums') },
      ], { anchor: e.currentTarget, title: 'Create' })),
       h('a', { class: 'icon-btn', href: '#/settings', 'aria-label': 'Settings and activity' }, icon('settings'))]
    : [moreBtn];
  root.append(topbar({ title: titleEl, back: !mine, actions }));
  const body = h('div', { class: 'profile' }, spinner());
  root.append(body);

  let profile;
  try { profile = await loadProfile(id); }
  catch (e) { body.replaceChildren(errorBox(e, () => { root.replaceChildren(); render(root, params); })); return; }
  if (!profile) { body.replaceChildren(empty('users', 'Profile not found', "This person isn't a member any more, or their profile isn't available.", h('a', { class: 'btn', href: '#/search' }, 'Search people'))); return; }
  rememberProfile(profile);
  titleEl.replaceChildren(profile.is_private ? icon('lock', 'title-ic') : '', profile.display_name);

  // ---- header ----
  const ring = h('button', { type: 'button', class: 'profile-pic', 'aria-label': `${profile.display_name}'s photo` }, avatar(profile, 150));
  ring.onclick = async () => {
    try { if (await openUserStories(id)) return; } catch {}
    if (mine) go('/settings/edit');
  };
  read('story_tray').then((tray) => {
    const g = tray.find(x => x.author_id === id);
    if (g) { ring.classList.add('has-story', g.all_seen ? 'seen' : g.has_close_friends ? 'close' : 'unseen'); ring.setAttribute('aria-label', `${profile.display_name}'s story`); }
  }).catch(() => {});

  const stat = (n, label, href) => {
    const inner = [h('b', null, (n ?? 0).toLocaleString()), ' ', h('span', null, label)];
    return href && profile.can_view !== false ? h('a', { class: 'stat', href }, inner) : h('span', { class: 'stat' }, inner);
  };
  const stats = h('div', { class: 'profile-stats' });
  const drawStats = () => stats.replaceChildren(
    stat(profile.post_count, profile.post_count === 1 ? 'post' : 'posts'),
    stat(profile.followers, profile.followers === 1 ? 'follower' : 'followers', `#/people/${id}/followers`),
    stat(profile.following, 'following', `#/people/${id}/following`));
  drawStats();

  const bioEl = h('p', { class: 'profile-bio' });
  const drawBio = () => {
    bioEl.replaceChildren();
    if (profile.bio) bioEl.append(profile.bio);
    if (mine) bioEl.append(h('button', { type: 'button', class: 'linklike bio-edit', onclick: editBio }, profile.bio ? 'Edit bio' : 'Add a bio'));
    bioEl.hidden = !profile.bio && !mine;
  };
  drawBio();
  async function editBio() {
    const text = await promptDialog('Your bio', { value: profile.bio || '', multiline: true, maxLength: 160, placeholder: 'A few words about you' });
    if (text == null) return;
    try {
      await q(() => sb.from('profiles').update({ bio: text.trim() }).eq('id', state.me.id));
      profile.bio = text.trim(); state.me.bio = profile.bio; drawBio(); toast('Bio saved');
    } catch (e) { toastError(e); }
  }

  const birthday = profile.birthday ? h('p', { class: 'profile-meta' }, icon('gift'), new Date(profile.birthday + 'T12:00').toLocaleDateString(undefined, { day: 'numeric', month: 'long' })) : null;
  const badges = h('div', { class: 'profile-badges' },
    ROLE_LABEL[profile.role] ? h('span', { class: 'pill' }, ROLE_LABEL[profile.role]) : null,
    !mine && profile.follows_me ? h('span', { class: 'pill gray' }, 'Follows you') : null,
    !mine && profile.is_close_friend ? h('span', { class: 'pill leaf' }, icon('starFill'), 'Close friend') : null);

  // ---- buttons ----
  const followBtn = h('button', { type: 'button', class: 'btn' });
  const drawFollow = () => {
    const st = profile.follow_status;
    followBtn.className = `btn ${st ? 'soft' : 'primary'}`;
    followBtn.replaceChildren(st === 'accepted' ? 'Following' : st === 'pending' ? 'Requested' : profile.follows_me ? 'Follow back' : 'Follow');
    followBtn.setAttribute('aria-pressed', String(st === 'accepted'));
  };
  followBtn.onclick = async () => {
    const changed = await busy(followBtn, followAction);
    drawFollow(); drawStats();
    if (changed && profile.is_private) { root.replaceChildren(); render(root, params); }
  };
  const followAction = async () => {
    if (profile.follow_status) {
      if (profile.follow_status === 'accepted' && profile.is_private && !(await confirmDialog(`Unfollow ${profile.display_name}?`, { ok: 'Unfollow', detail: "Their account is private, so you'll need to ask again to see their posts." }))) return false;
      await rpc('unfollow_user', { p_user: id });
      if (profile.follow_status === 'accepted') profile.followers = Math.max(0, profile.followers - 1);
      profile.follow_status = null;
    } else {
      profile.follow_status = await rpc('follow_user', { p_user: id });
      if (profile.follow_status === 'accepted') profile.followers++;
      toast(profile.follow_status === 'pending' ? 'Request sent' : `You follow ${profile.display_name}`);
    }
    return true;
  };
  drawFollow();
  const msgBtn = h('button', { type: 'button', class: 'btn soft' }, 'Message');
  msgBtn.onclick = () => busy(msgBtn, async () => { const conv = await rpc('get_or_create_dm', { p_other: id }); go(`/chat/${conv}`); });

  const buttons = h('div', { class: 'profile-actions' },
    mine ? [h('a', { class: 'btn soft', href: '#/settings/edit' }, 'Edit profile'),
            h('button', { type: 'button', class: 'btn soft', onclick: shareProfile }, 'Share profile')]
         : profile.is_blocked ? [h('button', { type: 'button', class: 'btn soft', onclick: () => relation('block', false) }, 'Unblock')]
         : [followBtn, msgBtn]);

  const head = h('section', { class: 'profile-head' },
    ring,
    h('div', { class: 'profile-info' },
      h('h2', { class: 'profile-name' }, profile.display_name),
      stats, badges, bioEl, birthday, buttons));

  // ---- highlights ----
  const highlights = h('div', { class: 'highlights', role: 'list', 'aria-label': 'Story highlights' });
  async function loadHighlights() {
    if (profile.can_view === false) { highlights.hidden = true; return; }
    try {
      const list = await read('user_highlights', { p_user: id });
      highlights.replaceChildren(...[
        ...list.map(hl => h('div', { role: 'listitem' }, h('button', { type: 'button', class: 'hl', onclick: () => openHighlight(profile, hl, { onChanged: loadHighlights }),
          oncontextmenu: mine ? (e) => { e.preventDefault(); hlMenu(hl, e.currentTarget); } : null },
          hlCover(hl), h('span', { class: 'label' }, hl.title)))),
        mine ? h('div', { role: 'listitem' }, h('button', { type: 'button', class: 'hl new', onclick: newHighlight }, h('span', { class: 'hl-cover' }, icon('plus')), h('span', { class: 'label' }, 'New'))) : null].filter(Boolean));
      highlights.hidden = !list.length && !mine;
      if (mine) list.forEach((hl, i) => {
        const b = highlights.children[i]?.firstChild;
        b?.append(h('span', { class: 'hl-more', role: 'button', tabindex: '0', 'aria-label': `Options for ${hl.title}`, onclick: (e) => { e.stopPropagation(); hlMenu(hl, e.currentTarget); } }, icon('more')));
      });
    } catch { highlights.hidden = true; }
  }
  const hlCover = (hl) => {
    const c = h('span', { class: 'hl-cover' });
    if (hl.cover_path) signedUrl(hl.cover_path).then(u => c.append(h('img', { src: u, alt: '' }))).catch(() => c.append(icon('starFill')));
    else c.append(icon('starFill'));
    return c;
  };
  function hlMenu(hl, anchor) {
    menu([
      { label: 'Rename', icon: 'edit', onClick: async () => {
        const t = (await promptDialog('Rename highlight', { value: hl.title, maxLength: 30 }))?.trim();
        if (!t) return;
        try { await q(() => sb.from('highlights').update({ title: t }).eq('id', hl.id)); loadHighlights(); } catch (e) { toastError(e); }
      } },
      { label: 'Delete highlight', icon: 'trash', danger: true, onClick: async () => {
        if (!(await confirmDialog(`Delete "${hl.title}"?`, { ok: 'Delete', danger: true, detail: 'The stories in it are removed from your profile.' }))) return;
        try { await q(() => sb.from('highlights').delete().eq('id', hl.id)); loadHighlights(); } catch (e) { toastError(e); }
      } },
    ], { anchor, title: hl.title });
  }
  async function newHighlight() {
    let stories = [];
    try { stories = await read('my_story_archive'); } catch (e) { return toastError(e); }
    if (!stories.length) return toast('Share a story first — then you can keep it in a highlight.');
    const chosen = new Set();
    const { sheet } = await import('../core/ui.js');
    sheet((close) => {
      const title = h('input', { class: 'input', maxLength: 30, placeholder: 'Highlight name', 'aria-label': 'Highlight name' });
      const grid = h('div', { class: 'pick-grid' }, stories.map(s => {
        const b = h('button', { type: 'button', class: 'pick', 'aria-pressed': 'false', 'aria-label': `Story from ${new Date(s.created_at).toLocaleDateString()}` },
          mediaImg({ path: s.thumb_path || s.path, blur: s.blur, preferThumb: true, alt: '' }), h('span', { class: 'pick-check' }, icon('check')));
        b.onclick = () => { chosen.has(s.id) ? chosen.delete(s.id) : chosen.add(s.id); b.setAttribute('aria-pressed', String(chosen.has(s.id))); };
        return b;
      }));
      const save = h('button', { type: 'button', class: 'btn primary block' }, 'Save highlight');
      save.onclick = () => busy(save, async () => {
        const t = title.value.trim() || 'Highlights';
        if (!chosen.size) { toast('Choose at least one story.'); return; }
        const hl = await q(() => sb.from('highlights').insert({ title: t }).select('id').single());
        await q(() => sb.from('highlight_items').insert([...chosen].map(sid => ({ highlight_id: hl.id, story_id: sid }))));
        close(); toast('Highlight saved', { type: 'ok' }); loadHighlights();
      });
      return h('div', { class: 'sheet-body' }, title, h('p', { class: 'hint' }, 'Stories you keep here stay on your profile after 24 hours.'), grid, save);
    }, { title: 'New highlight', wide: true });
  }

  // ---- tabs + grid ----
  const tabs = TABS.filter(t => !t.mine || mine);
  let tab = 'posts';
  const tabBar = h('div', { class: 'profile-tabs', role: 'tablist', 'aria-label': 'Profile sections' },
    tabs.map(t => h('button', { type: 'button', role: 'tab', id: `ptab-${t.id}`, 'aria-label': t.label, 'aria-selected': String(t.id === tab), 'aria-controls': 'ppanel', onclick: () => switchTab(t.id) },
      icon(t.icon), h('span', null, t.label))));
  const grid = h('div', { class: 'grid', id: 'ppanel', role: 'tabpanel', 'aria-labelledby': 'ptab-posts' });
  const status = h('div');
  const sentinel = h('div', { class: 'sentinel' });

  if (profile.can_view === false) {
    body.replaceChildren(head, h('div', { class: 'private-note' }, empty('lock', 'This account is private',
      profile.follow_status === 'pending' ? "Your request is waiting. You'll see their posts once they accept." : 'Follow this account to see their photos and videos.')), footer());
    return;
  }
  body.replaceChildren(head, highlights, tabBar, grid, status, sentinel, footer());
  loadHighlights();

  let posts = [], done = false, loading = false, gen = 0;
  function switchTab(t) {
    if (t === tab) return;
    tab = t; gen++; posts = []; done = false; loading = false;
    [...tabBar.children].forEach(b => b.setAttribute('aria-selected', String(b.id === `ptab-${t}`)));
    grid.setAttribute('aria-labelledby', `ptab-${t}`);
    grid.replaceChildren(); status.replaceChildren();
    more();
  }
  async function fetchPage(last) {
    const before = last?.created_at ?? null;
    if (tab === 'tagged') return read('tagged_posts', { p_user: id, p_limit: PAGE, p_before: before });
    const mode = tab === 'reels' ? 'reels' : tab === 'saved' ? 'saved' : tab === 'archive' ? 'archive' : null;
    return read('feed', { p_author: mode === 'saved' ? null : id, p_limit: PAGE, p_before: before, p_before_id: last?.id ?? null, p_mode: mode });
  }
  async function more() {
    if (done || loading) return;
    loading = true; status.replaceChildren(spinner());
    const my = gen;
    try {
      const page = await fetchPage(posts[posts.length - 1]);
      if (my !== gen) return;
      posts.push(...page);
      if (page.length < PAGE) done = true;
      page.forEach(p => grid.append(tile(p)));
      status.replaceChildren();
      if (!posts.length) status.replaceChildren(emptyFor(tab));
    } catch (e) { if (my === gen) status.replaceChildren(errorBox(e, () => { loading = false; more(); })); }
    finally { if (my === gen) loading = false; }
  }
  function emptyFor(t) {
    if (t === 'posts') return empty('image', mine ? 'Share your first photo' : 'No posts yet', mine ? 'Your posts will show up here.' : null, mine ? h('a', { class: 'btn primary', href: '#/new' }, 'Add a post') : null);
    if (t === 'reels') return empty('reels', 'No reels yet', mine ? 'Share a short video as a reel.' : null, mine ? h('a', { class: 'btn primary', href: '#/new' }, 'Create a reel') : null);
    if (t === 'tagged') return empty('tag', 'No tagged posts', mine ? 'When people tag you in photos, they show up here.' : null);
    if (t === 'saved') return empty('bookmark', 'Nothing saved yet', 'Tap the bookmark under any post to save it. Only you can see what you save.');
    return empty('archive', 'Archive is empty', 'Posts you archive are hidden from others and kept here. You can show them again any time.');
  }

  const io = new IntersectionObserver((es) => es[0].isIntersecting && more(), { rootMargin: '800px' });
  io.observe(sentinel);

  function shareProfile() {
    const url = `${location.origin}${location.pathname}#/profile/${id}`;
    if (navigator.share) navigator.share({ title: profile.display_name, url }).catch(() => {});
    else navigator.clipboard?.writeText(url).then(() => toast('Profile link copied — only members can open it'));
  }

  async function relation(kind, value) {
    try {
      if (value) await q(() => sb.from('user_relations').insert({ target_id: id, kind }));
      else await q(() => sb.from('user_relations').delete().eq('target_id', id).eq('kind', kind).eq('owner_id', state.me.id));
      const msg = {
        block: value ? `Blocked. ${profile.display_name} can't find you or message you.` : 'Unblocked',
        mute: value ? `Muted. Their posts won't show in your feed.` : 'Unmuted',
        restrict: value ? 'Restricted. Their new comments are only seen by them and you.' : 'No longer restricted',
        close_friend: value ? 'Added to close friends' : 'Removed from close friends',
      }[kind];
      toast(msg);
      emit('relations-changed', { id, kind, value });
      if (kind === 'block') { if (value) go('/'); else { root.replaceChildren(); render(root, params); } }
      else { profile[{ mute: 'is_muted', restrict: 'is_restricted', close_friend: 'is_close_friend' }[kind]] = value; }
    } catch (e) { if (!/already exists/.test(e.message)) toastError(e); }
  }

  function openMenu(anchor) {
    menu([
      { label: profile.is_close_friend ? 'Remove from close friends' : 'Add to close friends', icon: 'star', onClick: () => relation('close_friend', !profile.is_close_friend) },
      { label: profile.is_muted ? 'Unmute' : 'Mute posts and stories', icon: 'bellOff', onClick: () => relation('mute', !profile.is_muted) },
      { label: profile.is_restricted ? 'Unrestrict' : 'Restrict', icon: 'restrict', onClick: () => relation('restrict', !profile.is_restricted) },
      profile.follows_me && { label: 'Remove follower', icon: 'user', onClick: async () => {
        if (!(await confirmDialog(`Remove ${profile.display_name} as a follower?`, { ok: 'Remove', detail: "We won't tell them." }))) return;
        try { await rpc('remove_follower', { p_follower: id }); profile.follows_me = false; toast('Follower removed'); } catch (e) { toastError(e); }
      } },
      { label: 'Copy profile link', icon: 'link', onClick: shareProfile },
      { label: 'Report', icon: 'flag', onClick: async () => { const { reportDialog } = await import('./help.js'); reportDialog({ kind: 'person', target_user: id }); } },
      { label: profile.is_blocked ? 'Unblock' : 'Block', icon: 'ban', danger: !profile.is_blocked, onClick: async () => {
        if (!profile.is_blocked && !(await confirmDialog(`Block ${profile.display_name}?`, { ok: 'Block', danger: true, detail: "They won't be able to see your profile, posts or stories, or message you. We won't tell them." }))) return;
        relation('block', !profile.is_blocked);
      } },
    ], { anchor, title: profile.display_name });
  }

  const offDel = on('post-deleted', (p) => grid.querySelector(`a[data-id="${p?.id}"]`)?.remove());
  return () => { io.disconnect(); offDel(); };
}

async function loadProfile(id) {
  try {
    return await read('member_profile', { p_id: id });
  } catch (e) {
    if (!/member_profile|not find|PGRST202|404/i.test(String(e.cause?.message || e.cause?.code || e.message))) throw e;
    // Older database without member_profile(): two simple queries.
    const [p, count] = await Promise.all([
      q(() => sb.from('profiles').select('id,display_name,avatar_path,bio,role,created_at').eq('id', id).maybeSingle(), { retry: true }),
      sb.from('posts').select('id', { count: 'exact', head: true }).eq('author_id', id).then((r) => r.count ?? 0, () => 0),
    ]);
    return p && { ...p, post_count: count, followers: 0, following: 0, can_view: true };
  }
}

/** Grid tile: first photo (or video poster), badges, and like/comment counts on hover (computers). */
export function tile(p) {
  const src = p.original || p;
  const first = src.images?.[0] || {};
  const video = first.media_type === 'video';
  return h('a', { href: video && p.kind === 'reel' ? `#/reels/${p.id}` : `#/post/${p.id}`, dataset: { id: p.id },
    'aria-label': `${video ? 'Video' : 'Post'}${p.caption ? ': ' + p.caption.slice(0, 60) : ''}, ${plural(p.like_count || 0, 'like')}, ${plural(p.comment_count || 0, 'comment')}` },
    first.path && (!video || first.poster_path || first.thumb_path)
      ? mediaImg({ path: video ? (first.poster_path || first.thumb_path) : first.path, thumb: first.thumb_path, blur: first.blur, preferThumb: true, alt: '' })
      : h('div', { class: 'media tile-blank' }, icon(video ? 'reels' : 'image')),
    video ? icon('reels', 'multi') : src.images?.length > 1 ? icon('multi', 'multi') : p.original ? icon('repost', 'multi') : null,
    h('span', { class: 'tile-hover', 'aria-hidden': 'true' },
      h('span', null, icon('heartFill'), (p.like_count || 0).toLocaleString()),
      h('span', null, icon('comment'), (p.comment_count || 0).toLocaleString())));
}
