// Settings, grouped. Each group opens its own small page: #/settings/<section>.
import { sb, q } from '../core/supa.js';
import { state, isUsMember, rememberProfile, emit } from '../core/store.js';
import { h, icon, topbar, toast, toastError, busy, mount, sheet, spinner, empty, errorBox, confirmDialog, debounce, personLink } from '../core/ui.js';
import { avatar, pickFiles, compressPhoto, uploadBlob, newPath, removeFiles } from '../storage/media.js';
import { appearance, setAppearance, footer, brand } from '../core/brand.js';
import { getSettings, saveSettings } from '../core/settings-store.js';
import { savedAccounts, switchTo, addAccount, forgetAccount } from '../auth/accounts.js';

let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

const SECTIONS = {
  edit: ['Edit profile', editProfile],
  saved: ['Saved', (b) => postsPage(b, 'saved')],
  archive: ['Archive', (b) => postsPage(b, 'archive')],
  privacy: ['Account privacy', privacyPage],
  'close-friends': ['Close friends', closeFriendsPage],
  blocked: ['Blocked', (b) => relationPage(b, 'block')],
  restricted: ['Restricted accounts', (b) => relationPage(b, 'restrict')],
  muted: ['Muted accounts', (b) => relationPage(b, 'mute')],
  messages: ['Messages and story replies', messagesPage],
  tags: ['Tags and mentions', tagsPage],
  sharing: ['Sharing', sharingPage],
  'hidden-words': ['Hidden words', hiddenWordsPage],
  content: ['Content preferences', contentPage],
  accessibility: ['Accessibility', accessibilityPage],
  notifications: ['Notifications', notificationsPage],
  appearance: ['Switch appearance', appearancePage],
  help: ['Help', helpPage],
};

export default async function render(root, params = {}) {
  const sec = SECTIONS[params.section];
  if (sec) {
    root.append(topbar({ title: sec[0], back: '#/settings' }));
    const body = h('div', { class: 'settings-page' });
    root.append(body);
    try { await sec[1](body); } catch (e) { body.replaceChildren(errorBox(e)); }
    return;
  }
  root.append(topbar({ title: 'Settings and activity', back: '#/profile' }));
  const s = await getSettings();
  const me = state.me;
  const row = (ic, label, opts = {}) => h(opts.href ? 'a' : 'button', {
    class: `soft-row ${opts.danger ? 'danger' : ''}`, href: opts.href, type: opts.href ? undefined : 'button', onclick: opts.onclick, hidden: opts.hidden,
  }, h('span', { class: 'soft-ic', 'aria-hidden': 'true' }, icon(ic)), h('span', { class: 'grow' }, label),
    opts.value ? h('span', { class: 'row-value' }, opts.value) : null, opts.href ? icon('chevron', 'chev') : null);
  const group = (title, ...rows) => [h('h2', { class: 'section-title' }, title), h('nav', { class: 'soft-list', 'aria-label': title }, ...rows)];
  const themeLabel = { system: 'Device', light: 'Light', dark: 'Dark' }[appearance()];
  const installRow = row('download', 'Install the app', { hidden: !installPrompt, onclick: async () => { installPrompt?.prompt(); await installPrompt?.userChoice; installPrompt = null; installRow.hidden = true; } });

  root.append(
    h('a', { class: 'settings-me', href: '#/settings/edit' }, avatar(me, 52), h('div', { class: 'grow' }, h('b', null, me.display_name), h('div', { class: 'muted small' }, 'Edit profile, photo, birthday')), icon('chevron', 'chev')),
    ...group('Your account',
      row('swap', 'Switch account', { onclick: switchAccountSheet }),
      row('activity', 'Your activity', { href: '#/activity' }),
      row('bookmark', 'Saved', { href: '#/settings/saved' }),
      row('archive', 'Archive', { href: '#/settings/archive' })),
    ...group('How you use ' + brand().name,
      row('bell', 'Notifications', { href: '#/settings/notifications' }),
      row('palette', 'Switch appearance', { href: '#/settings/appearance', value: themeLabel })),
    ...group('Who can see your content',
      row('lock', 'Account privacy', { href: '#/settings/privacy', value: me.is_private ? 'Private' : 'Public' }),
      row('star', 'Close friends', { href: '#/settings/close-friends' }),
      row('ban', 'Blocked', { href: '#/settings/blocked' })),
    ...group('How others can interact with you',
      row('message', 'Messages and story replies', { href: '#/settings/messages' }),
      row('tag', 'Tags and mentions', { href: '#/settings/tags' }),
      row('repost', 'Sharing', { href: '#/settings/sharing' }),
      row('restrict', 'Restricted accounts', { href: '#/settings/restricted' }),
      row('filter', 'Hidden words', { href: '#/settings/hidden-words', value: s.hidden_words?.length ? String(s.hidden_words.length) : '' })),
    ...group('What you see',
      row('bellOff', 'Muted accounts', { href: '#/settings/muted' }),
      row('layers', 'Content preferences', { href: '#/settings/content' })),
    ...group('Your app and media',
      row('type', 'Accessibility', { href: '#/settings/accessibility' }),
      installRow),
    ...group('More',
      isUsMember() ? row('flower', 'Us space', { href: '#/us' }) : null,
      me.is_admin || me.is_moderator ? row('shield', me.is_admin ? 'Admin panel' : 'Moderation', { href: '#/admin' }) : null,
      row('album', 'Shared albums', { href: '#/albums' }),
      row('help', 'Help', { href: '#/settings/help' })),
    ...group('Login',
      row('userPlus', 'Add account', { onclick: addAccount }),
      savedAccounts().length > 1 ? row('trash', 'Remove an account from this device', { onclick: manageAccounts }) : null,
      row('logout', `Log out ${me.display_name}`, { danger: true, onclick: async () => { const { signOut } = await import('../app.js'); signOut(); } })),
    footer());
}

// ---- Switch account (also opened from the home page) ------------------------------------
export function switchAccountSheet() {
  sheet((close) => {
    const list = savedAccounts();
    return h('div', null,
      h('div', { class: 'menu' }, list.map(a => {
        const current = a.id === state.me.id;
        const b = h('button', { type: 'button', class: 'acc-row', 'aria-current': current ? 'true' : null, onclick: async () => {
          if (current) return close();
          b.disabled = true;
          const ok = await switchTo(a.id);
          if (!ok) { close(); toast(`Please log in as ${a.display_name} again.`); const { signOut } = await import('../app.js'); signOut(); }
        } }, avatar(a, 40), h('span', { class: 'grow' }, h('b', null, a.display_name), h('small', { class: 'muted' }, a.email)),
          current ? icon('check') : !a.signedIn ? h('span', { class: 'pill gray' }, 'Log in') : null);
        return b;
      })),
      h('div', { class: 'menu' },
        h('button', { type: 'button', onclick: () => { close(); addAccount(); } }, icon('userPlus'), h('span', null, 'Add account')),
        list.length > 1 ? h('button', { type: 'button', class: 'muted', onclick: () => { close(); manageAccounts(); } }, 'Remove an account from this device') : null));
  }, { title: 'Switch account' });
}
function manageAccounts() {
  sheet((close) => h('div', { class: 'menu' }, savedAccounts().filter(a => a.id !== state.me.id).map(a =>
    h('button', { type: 'button', onclick: () => { forgetAccount(a.id); close(); toast(`${a.display_name} removed from this device`); } }, avatar(a, 32), h('span', { class: 'grow' }, a.display_name), icon('trash')))),
  { title: 'Remove from this device' });
}

// ---- Edit profile ------------------------------------------------------------------------------
async function editProfile(body) {
  const me = state.me;
  const avatarBox = h('div', { class: 'edit-avatar' });
  const changeBtn = h('button', { type: 'button', class: 'btn small soft' }, icon('camera'), 'Change photo');
  const drawAvatar = () => mount(avatarBox, avatar(me, 96), changeBtn);
  drawAvatar();
  changeBtn.onclick = async () => {
    const [file] = await pickFiles();
    if (!file) return;
    await busy(changeBtn, async () => {
      const { full } = await compressPhoto(file, { maxSide: 512, targetBytes: 80_000 });
      const path = newPath(`avatars/${me.id}`, full);
      await uploadBlob(path, full);
      const old = me.avatar_path;
      try { await q(() => sb.from('profiles').update({ avatar_path: path }).eq('id', me.id)); }
      catch (e) { removeFiles([path]); throw e; }
      me.avatar_path = path; rememberProfile(me);
      if (old) removeFiles([old]);
      emit('me-changed', { ...me, status: 'approved' });
      toast('New photo saved', { type: 'ok' });
    });
    drawAvatar();
  };
  let row = {};
  try { row = await q(() => sb.from('profiles').select('birthday,show_birthday').eq('id', me.id).maybeSingle()) || {}; } catch {}
  const name = h('input', { class: 'input', id: 'set-name', maxLength: 40, required: true, value: me.display_name, autocomplete: 'nickname' });
  const bio = h('textarea', { class: 'input', id: 'set-bio', maxLength: 160, rows: 3, value: me.bio || '', placeholder: 'A few words about you' });
  const bioCount = h('span', { class: 'hint' }, `${bio.value.length} / 160`);
  bio.addEventListener('input', () => { bioCount.textContent = `${bio.value.length} / 160`; });
  const bday = h('input', { class: 'input', id: 'set-bday', type: 'date', value: row.birthday || '', max: new Date().toISOString().slice(0, 10) });
  const showBday = h('input', { type: 'checkbox', class: 'switch', id: 'set-show-bday', checked: row.show_birthday !== false });
  const saveBtn = h('button', { type: 'submit', class: 'btn primary block' }, 'Save');
  body.append(avatarBox, h('form', {
    class: 'section', noValidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) { toast('Your name cannot be empty.', { type: 'err' }); name.focus(); return; }
      busy(saveBtn, async () => {
        const patch = { display_name: n, bio: bio.value.trim() };
        await q(() => sb.from('profiles').update(patch).eq('id', me.id));
        try { await q(() => sb.from('profiles').update({ birthday: bday.value || null, show_birthday: showBday.checked }).eq('id', me.id)); }
        catch (err) { if (!/column|schema cache/i.test(err.message)) throw err; }
        Object.assign(me, patch); rememberProfile(me);
        toast('Profile saved', { type: 'ok' });
      });
    },
  },
    h('div', { class: 'field' }, h('label', { for: 'set-name' }, 'Name'), name),
    h('div', { class: 'field' }, h('label', { for: 'set-bio' }, 'Bio'), bio, bioCount),
    h('div', { class: 'field' }, h('label', { for: 'set-bday' }, 'Birthday'), bday,
      h('span', { class: 'hint' }, 'Friends get a reminder on your birthday. The year is never shown.')),
    h('label', { class: 'toggle-row', for: 'set-show-bday' }, h('span', { class: 'grow' }, 'Show my birthday to others'), showBday),
    saveBtn));
}

// ---- Privacy ---------------------------------------------------------------------------------
async function privacyPage(body) {
  const me = state.me;
  const sw = h('input', { type: 'checkbox', class: 'switch', id: 'set-private', checked: !!me.is_private });
  sw.onchange = async () => {
    const v = sw.checked;
    if (!v && !(await confirmDialog('Make your account public?', { ok: 'Make public', detail: 'Everyone in the app will be able to see your posts and stories. Pending follow requests are accepted.' }))) { sw.checked = true; return; }
    try { await q(() => sb.from('profiles').update({ is_private: v }).eq('id', me.id)); me.is_private = v; toast(v ? 'Your account is private' : 'Your account is public'); }
    catch (e) { sw.checked = !v; toastError(e); }
  };
  body.append(h('div', { class: 'section' },
    h('label', { class: 'toggle-row', for: 'set-private' }, h('span', { class: 'grow' }, h('b', null, 'Private account')), sw),
    h('p', { class: 'hint' }, 'When your account is public, everyone in the app can see your profile and posts.'),
    h('p', { class: 'hint' }, "When it's private, only followers you approve can see what you share, your followers and following lists. Your name and photo stay visible."),
    h('a', { class: 'btn soft', href: `#/people/${me.id}/followers` }, 'See follow requests')));
}

// ---- Close friends ---------------------------------------------------------------------------
async function closeFriendsPage(body) {
  body.append(h('p', { class: 'hint section' }, "Only your close friends see stories you share to Close friends. They see a green ring. We don't tell people when you add or remove them."));
  const search = h('input', { class: 'input', type: 'search', placeholder: 'Search', 'aria-label': 'Search people' });
  const list = h('div', { role: 'list' }, spinner());
  body.append(h('div', { class: 'section', style: { paddingTop: 0 } }, search), list);
  // Only people you follow can be close friends (like Instagram).
  const { read } = await import('../core/supa.js');
  const people = await read('my_following');
  const cf = new Set(people.filter(p => p.is_close_friend).map(p => p.id));
  if (!people.length) { list.replaceChildren(empty('star', 'Follow people first', 'Close friends are chosen from the people you follow.', h('a', { class: 'btn primary', href: '#/explore' }, 'Find people'))); return; }
  const draw = () => {
    const t = search.value.trim().toLowerCase();
    const rows = people.filter(p => !t || p.display_name.toLowerCase().includes(t)).sort((a, b) => (cf.has(b.id) - cf.has(a.id)));
    list.replaceChildren(...rows.map(p => {
      const id = `cf-${p.id}`;
      const cb = h('input', { type: 'checkbox', id, class: 'check round', checked: cf.has(p.id) });
      cb.onchange = async () => {
        try {
          if (cb.checked) { await q(() => sb.from('user_relations').insert({ target_id: p.id, kind: 'close_friend' })); cf.add(p.id); }
          else { await q(() => sb.from('user_relations').delete().eq('owner_id', state.me.id).eq('target_id', p.id).eq('kind', 'close_friend')); cf.delete(p.id); }
        } catch (e) { cb.checked = !cb.checked; if (!/already exists/.test(e.message)) toastError(e); }
      };
      return h('label', { class: 'list-item', for: id, role: 'listitem' }, avatar(p, 44), h('span', { class: 'grow name' }, p.display_name), cb);
    }));
  };
  search.addEventListener('input', debounce(draw, 120));
  draw();
}

// ---- Blocked / restricted / muted ------------------------------------------------------------
async function relationPage(body, kind) {
  const text = {
    block: ['Blocked people can’t find your profile, see your posts or stories, or message you.', 'Unblock', 'Nobody blocked'],
    restrict: ['New comments from restricted people are only visible to them and you. Their messages go to Requests.', 'Unrestrict', 'No restricted accounts'],
    mute: ["Muted people's posts and stories don't show in your feed. They aren't told.", 'Unmute', 'No muted accounts'],
  }[kind];
  body.append(h('p', { class: 'hint section' }, text[0]));
  const list = h('div', { role: 'list' }, spinner());
  body.append(list);
  const r = await q(() => sb.from('user_relations').select('target_id,created_at').eq('owner_id', state.me.id).eq('kind', kind).order('created_at', { ascending: false }), { retry: true });
  const { getProfiles } = await import('../core/store.js');
  const ps = await getProfiles(r.map(x => x.target_id));
  const rows = r.map(x => ({ ...x, profiles: ps.find(p => p.id === x.target_id) || { id: x.target_id, display_name: 'Member' } }));
  if (!rows.length) { list.replaceChildren(empty(kind === 'block' ? 'ban' : kind === 'mute' ? 'bellOff' : 'restrict', text[2])); return; }
  list.replaceChildren(...rows.map(r => {
    const p = r.profiles || { id: r.target_id, display_name: 'Member' };
    const b = h('button', { type: 'button', class: 'btn small soft' }, text[1]);
    const item = h('div', { class: 'list-item', role: 'listitem' }, personLink(p.id, avatar(p, 44)), h('span', { class: 'grow name' }, p.display_name), b);
    b.onclick = () => busy(b, async () => {
      await q(() => sb.from('user_relations').delete().eq('owner_id', state.me.id).eq('target_id', p.id).eq('kind', kind));
      item.remove(); toast('Done');
    });
    return item;
  }));
}

// ---- Choice helpers --------------------------------------------------------------------------
function choice(name, label, options, value, onChange, hint) {
  return h('fieldset', { class: 'choice' }, h('legend', null, label),
    options.map(([v, l]) => {
      const id = `${name}-${v}`;
      const input = h('input', { type: 'radio', name, id, value: v, checked: v === value, onchange: () => onChange(v) });
      return h('label', { class: 'radio-row', for: id }, input, h('span', null, l));
    }), hint ? h('p', { class: 'hint' }, hint) : null);
}
const saver = (key) => async (v) => { try { await saveSettings({ [key]: v }); toast('Saved'); } catch (e) { toastError(e); } };
function toggle(id, label, hint, checked, onChange) {
  const sw = h('input', { type: 'checkbox', class: 'switch', id, checked });
  sw.onchange = () => onChange(sw.checked, sw);
  return h('div', { class: 'toggle-block' }, h('label', { class: 'toggle-row', for: id }, h('span', { class: 'grow' }, label), sw), hint ? h('p', { class: 'hint' }, hint) : null);
}

async function messagesPage(body) {
  const s = await getSettings();
  body.append(h('div', { class: 'section' },
    choice('wcm', 'Who can message you', [['everyone', 'Everyone'], ['following', 'Only people I follow'], ['nobody', 'Nobody new']], s.who_can_message, saver('who_can_message'),
      'Messages from people you don’t follow go to Requests, where you can accept or decline them.'),
    choice('sr', 'Story replies', [['everyone', 'Everyone who can see my story'], ['following', 'Only people I follow'], ['off', 'Off']], s.story_replies, saver('story_replies')),
    h('a', { class: 'btn soft', href: '#/chats/requests' }, icon('inbox'), 'Message requests')));
}
async function tagsPage(body) {
  const s = await getSettings();
  body.append(h('div', { class: 'section' },
    choice('wct', 'Who can tag you in photos', [['everyone', 'Everyone'], ['following', 'Only people I follow'], ['nobody', 'Nobody']], s.who_can_tag, saver('who_can_tag'),
      'You can remove a tag of yourself from any post. Posts you’re tagged in show in the Tagged tab on your profile.'),
    h('a', { class: 'btn soft', href: '#/profile' }, icon('tag'), 'See posts you’re tagged in')));
}
async function sharingPage(body) {
  const s = await getSettings();
  body.append(h('div', { class: 'section' },
    toggle('set-reshare', 'Allow resharing of my posts', 'Others can reshare your posts to their profile, with credit to you.', s.allow_reshare, saver('allow_reshare')),
    toggle('set-storyshare', 'Allow sharing my stories in messages', null, s.allow_story_share, saver('allow_story_share'))));
}
async function hiddenWordsPage(body) {
  const s = await getSettings();
  let words = [...(s.hidden_words || [])];
  const chips = h('div', { class: 'tag-chips' });
  const input = h('input', { class: 'input', maxLength: 40, placeholder: 'Add a word or phrase', 'aria-label': 'Add a hidden word' });
  const save = async () => { try { await saveSettings({ hidden_words: words }); } catch (e) { toastError(e); } };
  const draw = () => chips.replaceChildren(...(words.length ? words.map((w, i) => h('span', { class: 'chip' }, w,
    h('button', { type: 'button', 'aria-label': `Remove ${w}`, onclick: () => { words.splice(i, 1); draw(); save(); } }, icon('close')))) : [h('p', { class: 'hint' }, 'No hidden words yet.')]));
  draw();
  body.append(h('div', { class: 'section' },
    h('p', { class: 'hint', style: { marginTop: 0 } }, 'Comments on your posts that contain these words are tucked away behind “Show hidden comments”. Message requests with them are hidden too.'),
    h('form', { class: 'row', onsubmit: (e) => { e.preventDefault(); const w = input.value.trim().toLowerCase(); if (w && !words.includes(w)) { words.push(w); draw(); save(); } input.value = ''; } },
      input, h('button', { type: 'submit', class: 'btn primary' }, 'Add')),
    chips));
}
async function contentPage(body) {
  const s = await getSettings();
  const c = { hide_like_counts: false, hide_reshares: false, autoplay: true, ...(s.content || {}) };
  const set = (k) => async (v) => { c[k] = v; applyContentPrefs(c); try { await saveSettings({ content: c }); } catch (e) { toastError(e); } };
  body.append(h('div', { class: 'section' },
    toggle('cp-likes', 'Hide like counts', 'You won’t see how many likes posts have.', c.hide_like_counts, set('hide_like_counts')),
    toggle('cp-reshares', 'Hide reshares in my feed', null, c.hide_reshares, set('hide_reshares')),
    toggle('cp-autoplay', 'Play videos automatically', 'Turn off to save data. Tap a video to play it.', c.autoplay, set('autoplay'))));
}
/** Applies content preferences on this device (also called at start-up). */
export function applyContentPrefs(c = {}) {
  document.documentElement.classList.toggle('hide-likes', !!c.hide_like_counts);
  document.documentElement.classList.toggle('no-autoplay', c.autoplay === false);
  try { localStorage.setItem('orbi-content', JSON.stringify(c)); } catch {}
}

async function accessibilityPage(body) {
  const get = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
  body.append(h('div', { class: 'section' },
    choice('txt', 'Text size', [['normal', 'Normal'], ['large', 'Large'], ['larger', 'Larger']], get('orbi-text', 'normal'), (v) => { localStorage.setItem('orbi-text', v); applyA11y(); }),
    toggle('a11y-motion', 'Reduce motion', 'Turns off small animations.', get('orbi-motion', '') === 'reduce', (v) => { localStorage.setItem('orbi-motion', v ? 'reduce' : ''); applyA11y(); }),
    toggle('a11y-links', 'Underline links', null, get('orbi-underline', '') === '1', (v) => { localStorage.setItem('orbi-underline', v ? '1' : ''); applyA11y(); }),
    h('p', { class: 'hint' }, 'These settings are saved on this device.')));
}
export function applyA11y() {
  const d = document.documentElement;
  try {
    d.dataset.text = localStorage.getItem('orbi-text') || 'normal';
    d.classList.toggle('reduce-motion', localStorage.getItem('orbi-motion') === 'reduce');
    d.classList.toggle('underline-links', localStorage.getItem('orbi-underline') === '1');
  } catch {}
}

async function appearancePage(body) {
  body.append(h('div', { class: 'section' },
    choice('appearance', 'Appearance', [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as my device']], appearance(), (v) => setAppearance(v),
      'Same as my device switches between light and dark with your phone or computer.')));
}

async function notificationsPage(body) {
  const { pushSupported, pushState, enablePush, disablePush, isIOS, isStandalone } = await import('../notifications/push.js');
  const s = await getSettings();
  const box = h('div', { class: 'section' });
  body.append(box);
  const TYPES = [['messages', 'Messages', 'message'], ['likes', 'Likes and story reactions', 'heart'], ['comments', 'Comments and replies', 'comment'],
    ['follows', 'New followers and requests', 'userPlus'], ['tags', 'Tags and mentions', 'tag'], ['stories', 'Story replies and answers', 'sticker'],
    ['suggestions', 'People you may know', 'sprout']];
  async function draw() {
    const st = await pushState();
    const push = { enabled: true, ...(s.push || {}) };
    const master = toggle('push-enabled', h('span', null, h('b', null, 'Push notifications'), h('small', { class: 'muted', style: { display: 'block' } }, 'For all your devices')), null, push.enabled !== false, async (v) => {
      s.push = { ...push, enabled: v };
      try { await saveSettings({ push: s.push }); } catch (e) { toastError(e); }
      draw();
    });
    const device = h('button', { type: 'button', class: `btn small ${st === 'on' ? 'soft' : 'primary'}` }, st === 'on' ? 'Turn off on this device' : 'Turn on for this device');
    device.onclick = () => busy(device, async () => { if (st === 'on') await disablePush(); else await enablePush(); toast(st === 'on' ? 'Off on this device' : 'Notifications are on', { type: 'ok' }); draw(); });
    const iosHint = isIOS() && !isStandalone()
      ? h('div', { class: 'ios-hint' }, icon('download'), h('div', null, h('b', null, 'On iPhone or iPad'),
          h('p', null, 'Push works in the app installed on your Home Screen (iOS 16.4 or newer): tap Share ', h('span', { class: 'kbd' }, '⬆︎'), ' → ', h('b', null, 'Add to Home Screen'), ', open Orbi from there, then turn notifications on here.')))
      : null;
    const deviceText = !pushSupported() ? (isIOS() ? 'Add the app to your Home Screen first (see below).' : 'This browser can’t receive push notifications.')
      : st === 'blocked' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.'
      : st === 'on' ? 'This device gets notifications, even when the app is closed.'
      : st === 'not-configured' ? 'Push isn’t set up on the server yet.' : 'This device doesn’t get notifications yet.';
    mount(box,
      h('div', { class: 'push-card' }, h('span', { class: 'banner-ic' }, icon('bell')),
        h('div', { class: 'grow' }, master)),
      h('div', { class: 'push-device', hidden: push.enabled === false },
        h('p', { class: 'hint', style: { margin: 0 } }, deviceText),
        pushSupported() && st !== 'not-configured' && st !== 'blocked' ? device : null),
      iosHint,
      h('h3', { class: 'section-title', style: { margin: '18px 0 6px' } }, 'Notify me about'),
      h('div', { class: `push-types ${push.enabled === false ? 'off' : ''}` },
        ...TYPES.map(([k, l, ic]) => toggle(`push-${k}`, h('span', { class: 'row', style: { gap: '10px' } }, icon(ic, 'pt-ic'), l), null, push[k] !== false, async (v) => {
          s.push = { ...push, [k]: v };
          try { await saveSettings({ push: s.push }); } catch (e) { toastError(e); }
        }))),
      h('p', { class: 'hint' }, 'Your notifications page always shows everything. These switches only decide what pops up on your devices.'));
  }
  draw();
}

// ---- Saved / Archive (moved here from the profile) -------------------------------------------
async function postsPage(body, mode) {
  const { read } = await import('../core/supa.js');
  const { tile } = await import('./profile.js');
  const grid = h('div', { class: 'grid' });
  const status = h('div', null, spinner());
  body.append(h('p', { class: 'hint section', style: { paddingBottom: 0 } }, mode === 'saved'
    ? 'Only you can see what you save.' : 'Archived posts are hidden from everyone else. Open one and use the menu to show it on your profile again.'), grid, status);
  const PAGE = 30;
  let last = null, done = false, loading = false;
  const sentinel = h('div', { class: 'sentinel' });
  body.append(sentinel);
  async function more() {
    if (done || loading) return; loading = true;
    try {
      const page = await read('feed', { p_limit: PAGE, p_before: last?.created_at ?? null, p_before_id: last?.id ?? null, p_mode: mode, p_author: mode === 'archive' ? state.me.id : null });
      page.forEach(p => grid.append(tile(p)));
      last = page[page.length - 1] || last;
      if (page.length < PAGE) done = true;
      status.replaceChildren(!grid.children.length ? (mode === 'saved'
        ? empty('bookmark', 'Nothing saved yet', 'Tap the bookmark under any post to save it.')
        : empty('archive', 'Archive is empty', 'Posts you archive are kept here.')) : '');
    } catch (e) { status.replaceChildren(errorBox(e, () => { loading = false; more(); })); }
    finally { loading = false; }
  }
  const io = new IntersectionObserver((es) => es[0].isIntersecting && more(), { rootMargin: '600px' });
  io.observe(sentinel);
  more();
}

async function helpPage(body) {
  const { reportDialog } = await import('./help.js');
  const { memberPicker } = await import('../groups/member-picker.js');
  const row = (ic, label, onclick) => h('button', { type: 'button', class: 'soft-row', onclick }, h('span', { class: 'soft-ic' }, icon(ic)), h('span', { class: 'grow' }, label), icon('chevron', 'chev'));
  body.append(h('nav', { class: 'soft-list' },
    row('help', 'Report a problem', () => reportDialog({ kind: 'problem' })),
    row('flag', 'Report a person', () => sheet((close) => memberPicker({ single: true, onPick: ([p]) => { close(); reportDialog({ kind: 'person', target_user: p.id }); } }), { title: 'Who do you want to report?' }))),
  h('div', { class: 'section' },
    h('h3', { class: 'section-title', style: { margin: '6px 0' } }, 'Good to know'),
    h('ul', { class: 'help-list' },
      h('li', null, 'Reports are private. Only the admins can see who sent them.'),
      h('li', null, 'To hide a post without deleting it, use Archive in the post menu.'),
      h('li', null, 'Stories last 24 hours. Add them to a highlight to keep them on your profile.'),
      h('li', null, 'Something looks out of date? Close the app completely and open it again.'))),
  footer());
}

