// Profile: photo, name, bio (editable for me), posts / followers / following, highlights,
// and tabs: Posts · Reels · Reshares · Tagged (only when there are tags).
// Saved and Archive live in Settings now.
import { sb, q, read, rpc } from '../core/supa.js';
import { state, on, rememberProfile, emit } from '../core/store.js';
import { h, icon, iconBtn, topbar, spinner, empty, errorBox, busy, menu, toast, toastError, confirmDialog, promptDialog, plural } from '../core/ui.js';
import { avatar, mediaImg, signedUrl } from '../storage/media.js';
import { go } from '../core/router.js';
import { openUserStories, openHighlight } from '../stories/stories.js';
import { footer } from '../core/brand.js';

const PAGE = 24;
const ROLE_LABEL = { owner: 'Owner', partner: 'Partner' };
const TABS = [
  { id: 'posts', label: 'Posts', icon: 'layers' },
  { id: 'reels', label: 'Reels', icon: 'reels' },
  { id: 'reshares', label: 'Reshares', icon: 'repost' },
  { id: 'tagged', label: 'Tagged', icon: 'tag', onlyIf: (p) => p.tagged_count > 0 },
];

export default async function render(root, params) {
  const id = params.id || state.me.id;
  const mine = id === state.me.id;
  const titleEl = h('h1', null, mine ? state.me.display_name : 'Profile');
  const moreBtn = iconBtn('more', 'More options', (e) => openMenu(e.currentTarget));
  const actions = mine
    ? [iconBtn('plus', 'Create', async (e) => { const a = e.currentTarget; (await import('../feed/create-menu.js')).openCreate(a, { onStory: () => toast('Story shared') }); }),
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
  titleEl.replaceChildren(profile.is_private ? icon('lock', 'title-ic') : '', profile.display_name, profile.verified ? h('span', { class: 'verified', 'aria-label': 'Verified' }, icon('check')) : '');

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
    profile.suspended_until ? h('span', { class: 'pill danger' }, icon('clock'), `Suspended until ${new Date(profile.suspended_until).toLocaleDateString()}`) : null,
    profile.banned ? h('span', { class: 'pill danger' }, icon('ban'), 'Banned') : null,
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

  // Tags waiting for my OK
  const tagReview = mine && profile.pending_tags ? h('button', { type: 'button', class: 'tag-review-bar', onclick: reviewTags },
    icon('tag'), h('span', { class: 'grow' }, h('b', null, `${profile.pending_tags} ${profile.pending_tags === 1 ? 'tag' : 'tags'} to review`), h('small', null, 'Choose what shows on your profile')), icon('chevron', 'chev')) : null;
  async function reviewTags() {
    const { sheet } = await import('../core/ui.js');
    const box = h('div', { class: 'sheet-body' }, spinner());
    const s = sheet(box, { title: 'Photos you’re tagged in', wide: true, onClose: () => { if (changed) { root.replaceChildren(); render(root, params); } } });
    let changed = false;
    try {
      const list = await read('my_pending_tags');
      if (!list.length) { box.replaceChildren(h('p', { class: 'muted center' }, 'Nothing to review.')); return; }
      box.replaceChildren(...list.map(p => {
        const row = h('div', { class: 'tag-review' },
          h('a', { href: `#/post/${p.id}`, class: 'tr-thumb', onclick: () => s.close() }, tile(p)),
          h('div', { class: 'grow' }, h('b', null, p.author.display_name), h('div', { class: 'muted small' }, 'tagged you')),
          h('div', { class: 'tr-actions' }));
        const act = (action, label, cls) => h('button', { type: 'button', class: `btn small ${cls}`, onclick: (e) => busy(e.currentTarget, async () => {
          await rpc('respond_tag', { p_post: p.id, p_action: action }); changed = true;
          row.replaceChildren(h('span', { class: 'muted small' }, action === 'approve' ? 'Shown on your profile' : action === 'hide' ? 'Hidden from your profile' : 'Tag removed'));
        }) }, label);
        row.lastChild.append(act('approve', 'Show', 'primary'), act('hide', 'Hide', 'soft'), act('remove', 'Remove', 'soft'));
        return row;
      }));
    } catch (e) { box.replaceChildren(errorBox(e)); }
  }

  const head = h('section', { class: 'profile-head' },
    ring,
    h('div', { class: 'profile-info' },
      h('h2', { class: 'profile-name' }, profile.display_name, profile.verified ? h('span', { class: 'verified', title: 'Verified', 'aria-label': 'Verified' }, icon('check')) : null),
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
        const item = highlights.children[i];
        item?.classList.add('hl-item');
        item?.append(h('button', { type: 'button', class: 'hl-more', 'aria-label': `Options for ${hl.title}`, onclick: (e) => { e.stopPropagation(); hlMenu(hl, e.currentTarget); } }, icon('more')));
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
      { label: 'Change cover', icon: 'image', onClick: () => coverPicker(hl) },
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
  /** Pick a cover from the highlight's stories, or upload an image. */
  async function coverPicker(hl) {
    const { sheet } = await import('../core/ui.js');
    const { pickFiles, uploadPhotos } = await import('../storage/media.js');
    sheet((close) => {
      const set = async (path, btn) => busy(btn, async () => {
        await q(() => sb.from('highlights').update({ cover_path: path }).eq('id', hl.id));
        close(); toast('Cover changed'); loadHighlights();
      });
      const grid = h('div', { class: 'pick-grid' }, hl.stories.map(st => {
        const b = h('button', { type: 'button', class: 'pick', 'aria-pressed': String(hl.cover_path === st.thumb_path), 'aria-label': 'Use this story as cover' },
          mediaImg({ path: st.thumb_path || st.path, blur: st.blur, preferThumb: true, alt: '' }), h('span', { class: 'pick-check' }, icon('check')));
        b.onclick = () => set(st.thumb_path || st.path, b);
        return b;
      }));
      const upload = h('button', { type: 'button', class: 'btn soft block' }, icon('image'), 'Upload an image');
      upload.onclick = async () => {
        const [f] = await pickFiles();
        if (!f) return;
        await busy(upload, async () => {
          const [up] = await uploadPhotos([f], `stories/${state.me.id}`);
          await q(() => sb.from('highlights').update({ cover_path: up.thumb_path || up.path }).eq('id', hl.id));
          close(); toast('Cover changed'); loadHighlights();
        });
      };
      return h('div', { class: 'sheet-body' }, h('div', { class: 'hl-cover-preview' }, hlCover(hl)), grid, upload);
    }, { title: `Cover for “${hl.title}”`, wide: true });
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
  const tabs = TABS.filter(t => !t.onlyIf || t.onlyIf(profile));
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
  body.replaceChildren(head, tagReview || '', highlights, tabBar, grid, status, sentinel, footer());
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
    return read('feed', { p_author: id, p_limit: PAGE, p_before: before, p_before_id: last?.id ?? null, p_mode: tab });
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
    if (t === 'posts') return empty('image', mine ? 'Share your first photo' : 'No posts yet', mine ? 'Your posts will show up here.' : null, mine ? h('a', { class: 'btn primary', href: '#/new/photos' }, 'Add a post') : null);
    if (t === 'reels') return empty('reels', 'No reels yet', mine ? 'Share a short video as a reel.' : null, mine ? h('a', { class: 'btn primary', href: '#/new/reel' }, 'Create a reel') : null);
    if (t === 'reshares') return empty('repost', 'No reshares yet', mine ? 'Posts you reshare to your profile show up here.' : null);
    return empty('tag', 'No tagged posts', mine ? 'When you approve a tag, the post shows up here.' : null);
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
      profile.can_moderate && { label: 'Moderate this account', icon: 'shield', onClick: async () => { (await import('../admin/admin.js')).openUserAdmin(id, () => { root.replaceChildren(); render(root, params); }); } },
      { label: 'Report', icon: 'flag', onClick: async () => { const { reportDialog } = await import('./help.js'); reportDialog({ kind: 'person', target_user: id }); } },
      { label: profile.is_blocked ? 'Unblock' : 'Block', icon: 'ban', danger: !profile.is_blocked, onClick: async () => {
        if (!profile.is_blocked && !(await confirmDialog(`Block ${profile.display_name}?`, { ok: 'Block', danger: true, detail: "They won't be able to see your profile, posts or stories, or message you. We won't tell them." }))) return;
        relation('block', !profile.is_blocked);
      } },
    ].filter(Boolean), { anchor, title: profile.display_name });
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
