// Admin — master control. Every action is checked again in the database (update-3.sql):
//   Owner (master)  everything; nobody can remove, demote, suspend or edit the owner; only the owner adds/removes admins
//   Admin           everything else, but not on other admins or the owner
//   Moderator       reports, hide/remove content, suspensions up to 7 days, only on members
// Sections: Overview · Reports · Users · Announcements · App settings · Activity log · Removed
import { rpc, read } from '../core/supa.js';
import { state, isOwner } from '../core/store.js';
import { h, icon, topbar, sheet, spinner, empty, errorBox, confirmDialog, promptDialog, toast, toastError, busy, timeAgo, personLink, debounce } from '../core/ui.js';
import { avatar, mediaImg, removeFiles } from '../storage/media.js';
import { go } from '../core/router.js';

const ROLE_LABEL = { owner: 'Owner', partner: 'Partner', friend: 'Member' };
const LEVEL_LABEL = { 4: 'Owner', 3: 'Admin', 2: 'Moderator', 1: 'Member' };
const level = () => state.me?.staff_level || 0;
const isAdmin = () => level() >= 3;

const SECTIONS = [
  { id: 'overview', label: 'Overview', icon: 'shield', min: 2 },
  { id: 'reports', label: 'Reports', icon: 'flag', min: 2 },
  { id: 'users', label: 'Users', icon: 'users', min: 2 },
  { id: 'announcements', label: 'Announcements', icon: 'bell', min: 3 },
  { id: 'settings', label: 'App settings', icon: 'settings', min: 3 },
  { id: 'log', label: 'Activity log', icon: 'activity', min: 3 },
  { id: 'removed', label: 'Removed', icon: 'ban', min: 3 },
];

export default async function render(root, params = {}) {
  root.append(topbar({ title: isAdmin() ? 'Admin' : 'Moderation', back: '#/settings' }));
  if (level() < 2) { root.append(empty('lock', 'Not available', 'This page does not exist.')); return; }
  const allowed = SECTIONS.filter(s => level() >= s.min);
  const current = allowed.find(s => s.id === params.section) || allowed[0];
  const bar = h('nav', { class: 'admin-tabs', 'aria-label': 'Admin sections' }, allowed.map(s =>
    h('a', { href: `#/admin/${s.id}`, class: 'admin-tab', 'aria-current': s === current ? 'page' : null }, icon(s.icon), h('span', null, s.label))));
  const panel = h('div', { class: 'admin-panel' }, spinner());
  root.append(h('div', { class: 'admin-role-line' }, h('span', { class: `pill ${level() >= 4 ? '' : 'leaf'}` }, LEVEL_LABEL[level()]),
    h('span', { class: 'muted small' }, level() >= 4 ? 'You are the owner: nobody can act on your account.' : level() >= 3 ? 'You can act on members and moderators.' : 'You can act on members.')), bar, panel);
  bar.querySelector('[aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  try { await PANELS[current.id](panel); } catch (e) { panel.replaceChildren(errorBox(e, () => { panel.replaceChildren(spinner()); PANELS[current.id](panel); })); }
}

const PANELS = {
  // ---------------- overview ----------------
  async overview(panel) {
    const [reports, users, settings] = await Promise.all([
      read('admin_list_reports', { p_status: 'open' }),
      read('admin_users', { p_filter: 'all', p_limit: 500 }),
      isAdmin() ? read('admin_app_settings').catch(() => null) : null,
    ]);
    const now = Date.now();
    const stat = (n, label, href, ic) => h('a', { class: 'stat-card', href }, h('span', { class: 'sc-ic' }, icon(ic)), h('b', null, String(n)), h('span', null, label));
    panel.replaceChildren(
      h('div', { class: 'stat-grid' },
        stat(reports.length, 'Open reports', '#/admin/reports', 'flag'),
        stat(users.length, 'Accounts', '#/admin/users', 'users'),
        stat(users.filter(u => new Date(u.created_at) > now - 7 * 864e5).length, 'New this week', '#/admin/users', 'userPlus'),
        stat(users.filter(u => u.suspended_until || u.banned).length, 'Suspended or banned', '#/admin/users', 'ban'),
        settings ? stat(`${settings.storage_mb} MB`, `Storage · ${settings.files} files`, '#/admin/settings', 'download') : null,
        settings ? stat(settings.signups_open ? 'Open' : 'Closed', 'Sign-ups', '#/admin/settings', 'lock') : null),
      h('h3', { class: 'section-title' }, 'Latest reports'),
      reports.length ? h('div', null, reports.slice(0, 3).map(r => reportCard(r, () => go('/admin/reports')))) : empty('check', 'No open reports', 'All clear.'));
  },

  // ---------------- reports ----------------
  async reports(panel) {
    let status = 'open';
    const filter = h('div', { class: 'chips', role: 'radiogroup', 'aria-label': 'Show' }, [['open', 'Open'], ['resolved', 'Handled'], ['all', 'All']].map(([v, l]) =>
      h('button', { type: 'button', class: 'chip-btn', role: 'radio', 'aria-checked': String(v === status), dataset: { v }, onclick: () => { status = v; filter.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v))); load(); } }, l)));
    const list = h('div');
    panel.replaceChildren(filter, list);
    async function load() {
      list.replaceChildren(spinner());
      try {
        const rows = await read('admin_list_reports', { p_status: status });
        list.replaceChildren(...(rows.length ? rows.map(r => reportCard(r, load)) : [empty('flag', status === 'open' ? 'No open reports' : 'Nothing here', 'Reports from the Report button on posts, stories, comments, messages and profiles show up here.')]));
      } catch (e) { list.replaceChildren(errorBox(e, load)); }
    }
    load();
  },

  // ---------------- users ----------------
  async users(panel) {
    const search = h('input', { class: 'input', type: 'search', placeholder: isAdmin() ? 'Search name or email' : 'Search name', 'aria-label': 'Search users' });
    let filter = 'all';
    const filters = [['all', 'All'], ['new', 'New'], ['reported', 'Reported'], ['staff', 'Staff'], ['verified', 'Verified'], ['private', 'Private'], ['suspended', 'Suspended'], ['banned', 'Banned']];
    const chips = h('div', { class: 'chips scroll-x', role: 'radiogroup', 'aria-label': 'Filter' }, filters.map(([v, l]) =>
      h('button', { type: 'button', class: 'chip-btn', role: 'radio', 'aria-checked': String(v === filter), dataset: { v }, onclick: () => { filter = v; chips.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === v))); load(); } }, l)));
    const list = h('div', { role: 'list' });
    panel.replaceChildren(h('div', { class: 'admin-search' }, search), chips, list);
    async function load() {
      list.replaceChildren(spinner());
      try {
        const rows = await read('admin_users', { p_search: search.value.trim() || null, p_filter: filter, p_limit: 200 });
        list.replaceChildren(...(rows.length ? rows.map(u => userRow(u, load)) : [empty('users', 'No one found')]));
      } catch (e) { list.replaceChildren(errorBox(e, load)); }
    }
    search.addEventListener('input', debounce(load, 250));
    load();
  },

  // ---------------- announcements ----------------
  async announcements(panel) {
    const title = h('input', { class: 'input', maxLength: 80, placeholder: 'Title', 'aria-label': 'Title' });
    const body = h('textarea', { class: 'input', rows: 3, maxLength: 1000, placeholder: 'Message (optional)', 'aria-label': 'Message' });
    const days = h('select', { class: 'input', 'aria-label': 'Show for' }, [[1, '1 day'], [3, '3 days'], [7, '1 week'], [30, '30 days']].map(([v, l]) => h('option', { value: v }, `Show for ${l}`)));
    days.value = '7';
    const send = h('button', { type: 'submit', class: 'btn primary' }, icon('send'), 'Send to everyone');
    const list = h('div');
    panel.replaceChildren(
      h('form', { class: 'admin-card', onsubmit: (e) => { e.preventDefault(); if (!title.value.trim()) return title.focus();
        busy(send, async () => {
          if (!(await confirmDialog('Send this announcement?', { ok: 'Send', detail: 'Everyone gets a notification, and it shows at the top of the home feed.' }))) return;
          await rpc('admin_announce', { p_title: title.value.trim(), p_body: body.value.trim(), p_days: +days.value });
          title.value = ''; body.value = ''; toast('Announcement sent', { type: 'ok' }); load();
        }); } },
        h('b', null, 'New announcement'), title, body, h('div', { class: 'row between' }, days, send)),
      h('h3', { class: 'section-title' }, 'Earlier'), list);
    const { sb, q } = await import('../core/supa.js');
    async function load() {
      const rows = await q(() => sb.from('announcements').select('*').order('created_at', { ascending: false }).limit(30));
      list.replaceChildren(...(rows.length ? rows.map(a => {
        const live = !a.ends_at || new Date(a.ends_at) > Date.now();
        return h('div', { class: 'admin-card' }, h('div', { class: 'row between' }, h('b', null, a.title), h('span', { class: `pill ${live ? 'leaf' : 'gray'}` }, live ? 'Showing' : 'Ended')),
          a.body ? h('p', { class: 'small', style: { margin: '4px 0' } }, a.body) : null,
          h('div', { class: 'row between' }, h('span', { class: 'muted small' }, timeAgo(a.created_at)),
            live ? h('button', { type: 'button', class: 'btn small soft', onclick: (e) => busy(e.currentTarget, async () => { await rpc('admin_end_announcement', { p_id: a.id }); load(); }) }, 'End now') : null));
      }) : [h('p', { class: 'muted small' }, 'No announcements yet.')]));
    }
    load();
  },

  // ---------------- app settings ----------------
  async settings(panel) {
    const s = await read('admin_app_settings');
    const signups = h('input', { type: 'checkbox', class: 'switch', id: 'as-signups', checked: s.signups_open });
    signups.onchange = async () => {
      try { await rpc('admin_set_app_settings', { p_signups_open: signups.checked }); toast(signups.checked ? 'Anyone can sign up' : 'Sign-ups are closed'); }
      catch (e) { signups.checked = !signups.checked; toastError(e); }
    };
    const size = h('select', { class: 'input', id: 'as-size' }, [10, 25, 50, 100, 200].map(n => h('option', { value: n }, `${n} MB`)));
    size.value = String(s.max_video_mb);
    size.onchange = async () => { try { await rpc('admin_set_app_settings', { p_max_video_mb: +size.value }); toast('Saved'); } catch (e) { toastError(e); } };
    panel.replaceChildren(h('div', { class: 'admin-card' },
      h('label', { class: 'toggle-row', for: 'as-signups' }, h('span', { class: 'grow' }, h('b', null, 'Sign-ups open'), h('small', { class: 'muted', style: { display: 'block' } }, 'Anyone with the link can make an account and use the app right away.')), signups),
      h('div', { class: 'field' }, h('label', { for: 'as-size' }, 'Largest file (videos)'), size, h('span', { class: 'hint' }, 'Applies to Supabase Storage. Photos are made small before upload anyway.')),
      h('div', { class: 'storage-meter' }, icon('download'), h('span', null, `${s.storage_mb} MB used in Supabase Storage · ${s.files} files · ${s.members} members`)),
      h('p', { class: 'hint' }, 'Supabase’s free plan includes 1 GB of storage. Extra storage on Cloudflare R2 is set up in js/config.js (see README).')));
  },

  // ---------------- activity log ----------------
  async log(panel) {
    const rows = await read('admin_activity', { p_limit: 200 });
    const say = (r) => {
      const t = r.target?.display_name || r.details?.name || '';
      const map = {
        set_role: `changed ${t}'s role to ${r.details?.to}`, verify: `verified ${t}`, unverify: `removed ${t}'s badge`,
        suspend: `suspended ${t}${r.details?.hours ? ` for ${r.details.hours} h` : ''}`, unsuspend: `lifted ${t}'s suspension`, ban: `banned ${t}`, unban: `unbanned ${t}`,
        delete_account: `deleted the account of ${t}`, edit_profile: `edited ${t}'s profile`, force_private: `made ${t} private`, force_public: `made ${t} public`,
        remove_follower: `removed a follower of ${t}`, announce: `sent “${r.details?.title}”`, end_announcement: 'ended an announcement', app_settings: 'changed app settings',
        remove_member: `removed ${t} from the app`, restore_member: `let ${t} back in`, resolve_report: 'handled a report', reopen_report: 'reopened a report',
      };
      if (map[r.action]) return map[r.action];
      const m = /^(hide|unhide|delete|report)_(\w+)$/.exec(r.action);
      if (m) return `${{ hide: 'hid', unhide: 'showed again', delete: 'removed', report: 'report:' }[m[1]]} ${m[1] === 'report' ? m[2] : `a ${m[2]}`}${t ? ` by ${t}` : ''}`;
      return r.action;
    };
    panel.replaceChildren(...(rows.length ? rows.map(r => h('div', { class: 'log-row' },
      h('span', { class: 'log-dot', 'aria-hidden': 'true' }),
      h('div', { class: 'grow' }, h('b', null, r.actor?.display_name || 'Someone'), ' ', say(r)),
      h('span', { class: 'muted small' }, timeAgo(r.created_at)))) : [empty('activity', 'Nothing yet', 'Everything done with admin tools is listed here.')]));
  },

  // ---------------- removed people ----------------
  async removed(panel) {
    const rows = (await read('admin_list_members')).filter(m => m.status === 'rejected');
    panel.replaceChildren(...(rows.length ? rows.map(m => h('div', { class: 'list-item' }, avatar(m, 42),
      h('div', { class: 'grow' }, h('b', null, m.display_name), h('div', { class: 'sub' }, m.email)),
      h('button', { type: 'button', class: 'btn small primary', onclick: (e) => busy(e.currentTarget, async () => { await rpc('admin_set_status', { p_user: m.id, p_status: 'approved' }); toast(`${m.display_name} is back`); PANELS.removed(panel); }) }, 'Let back in')))
      : [empty('users', 'Nobody removed', 'People you remove from the app show up here.')]));
  },
};

// ---------------- pieces ----------------
function reportCard(r, reload) {
  const kind = r.target_post ? 'post' : r.target_story ? 'story' : r.target_comment ? 'comment' : r.target_message ? 'message' : r.kind;
  const p = r.preview || {};
  const act = (label, cls, action, extra) => h('button', { type: 'button', class: `btn small ${cls}`, onclick: (e) => busy(e.currentTarget, async () => {
    if (action !== 'dismiss' && !(await confirmDialog(extra?.confirm || `${label}?`, { ok: label, danger: action !== 'dismiss', detail: extra?.detail }))) return;
    const files = await rpc('admin_report_action', { p_report: r.id, p_action: action, p_hours: extra?.hours ?? 24 });
    if (files?.length) removeFiles(files);
    toast(action === 'dismiss' ? 'Dismissed' : 'Done', { type: 'ok' }); reload();
  }) }, label);
  const t = r.target_user;
  const canAct = t ? t.level < level() : true;
  return h('article', { class: `report-card ${r.status !== 'open' ? 'done' : ''}` },
    h('div', { class: 'row between' },
      h('span', { class: 'pill' }, icon('flag'), kind), h('span', { class: 'muted small' }, timeAgo(r.created_at))),
    h('p', { class: 'report-text' }, r.details || '(no details)'),
    h('div', { class: 'muted small' }, 'From ', personLink(r.reporter.id, h('b', null, r.reporter.display_name)),
      t ? [' about ', personLink(t.id, h('b', null, t.display_name)), t.suspended ? ' · suspended' : '', t.banned ? ' · banned' : ''] : null),
    (p.text || p.image) ? h('div', { class: 'report-preview' },
      p.image ? mediaImg({ path: p.image, preferThumb: true, alt: 'Reported picture' }) : null,
      p.text ? h('p', null, p.text) : null,
      p.hidden ? h('span', { class: 'pill gray' }, 'hidden') : null, p.removed ? h('span', { class: 'pill gray' }, 'removed') : null) : null,
    r.target_post ? h('a', { class: 'small', href: `#/post/${r.target_post}` }, 'Open post') : null,
    r.status === 'open'
      ? h('div', { class: 'actions' },
          act('Dismiss', 'soft', 'dismiss'),
          canAct && kind !== 'person' && kind !== 'problem' ? act('Hide', '', 'hide', { detail: 'Only the author and moderators will see it.' }) : null,
          canAct && kind !== 'person' && kind !== 'problem' ? act('Remove', 'danger', 'remove', { detail: 'It is deleted for everyone. The author is told.' }) : null,
          canAct && t ? act('Suspend 24 h', 'danger', 'suspend', { hours: 24, confirm: `Suspend ${t.display_name} for 24 hours?` }) : null,
          canAct && t ? h('button', { type: 'button', class: 'btn small soft', onclick: () => openUserAdmin(t.id, reload) }, 'More…') : null,
          !canAct ? h('span', { class: 'muted small' }, 'This account is staff at your level or above.') : null)
      : h('div', { class: 'muted small' }, `${r.status === 'dismissed' ? 'Dismissed' : 'Handled'}${r.action && r.action !== 'dismiss' ? ` · ${r.action}` : ''} ${r.handled_at ? timeAgo(r.handled_at) : ''}`));
}

function userRow(u, reload) {
  return h('button', { type: 'button', class: 'list-item user-row', role: 'listitem', onclick: () => openUserAdmin(u.id, reload, u) },
    avatar(u, 44),
    h('div', { class: 'grow' },
      h('div', { class: 'name' }, u.display_name, u.verified ? h('span', { class: 'verified', 'aria-label': 'Verified' }, icon('check')) : null),
      h('div', { class: 'sub ellipsis' }, [u.email, `joined ${timeAgo(u.created_at)}`, `${u.posts} posts`].filter(Boolean).join(' · '))),
    h('span', { class: 'row', style: { gap: '4px' } },
      u.level >= 2 ? h('span', { class: 'pill leaf' }, LEVEL_LABEL[u.level]) : null,
      u.open_reports ? h('span', { class: 'pill danger' }, `${u.open_reports} reports`) : null,
      u.banned ? h('span', { class: 'pill danger' }, 'Banned') : u.suspended_until ? h('span', { class: 'pill danger' }, 'Suspended') : null),
    icon('chevron', 'chev'));
}

/** Everything you can do to one account, in one sheet. Also opened from a profile's menu. */
export async function openUserAdmin(id, onChange, known) {
  let u = known;
  if (!u) {
    const rows = await read('admin_users', { p_limit: 500 }).catch(() => []);
    u = rows.find(x => x.id === id);
    if (!u) return toast('Account not found.');
  }
  const myLevel = level();
  const canAct = u.level < myLevel && u.id !== state.me.id;
  sheet((close) => {
    let closed = false;
    const shut = () => { if (!closed) { closed = true; close(); } };
    const done = (msg) => { toast(msg, { type: 'ok' }); shut(); onChange?.(); };
    const btn = (ic, label, fn, cls = '') => h('button', { type: 'button', class: `soft-row ${cls}`, onclick: (e) => busy(e.currentTarget, fn) },
      h('span', { class: 'soft-ic' }, icon(ic)), h('span', { class: 'grow' }, label));
    const rows = [];
    if (!canAct) {
      rows.push(h('p', { class: 'hint' }, u.id === state.me.id ? 'This is you.' : u.level >= 4 ? 'This is the owner. Nobody can act on the owner’s account.' : 'This account is staff at your level or above.'));
    } else {
      // suspend (moderators up to 7 days)
      if (u.suspended_until) rows.push(btn('clock', `Lift suspension (until ${new Date(u.suspended_until).toLocaleString()})`, async () => { await rpc('mod_unsuspend', { p_user: u.id }); done('Suspension lifted'); }));
      else rows.push(btn('clock', 'Suspend…', async () => {
        shut();                              // one pop-up at a time
        const opts = [[1, '1 hour'], [24, '1 day'], [72, '3 days'], [168, '7 days'], ...(myLevel >= 3 ? [[720, '30 days'], [null, 'Until I lift it']] : [])];
        const pick = await new Promise((res) => {
          let v;
          sheet((c2) => {
            const reason = h('input', { class: 'input', maxLength: 300, placeholder: 'Reason (they will see it)', 'aria-label': 'Reason' });
            return h('div', { class: 'sheet-body' }, reason, h('div', { class: 'menu' }, opts.map(([hrs, l]) => h('button', { type: 'button', onclick: () => { v = { hrs, reason: reason.value.trim() }; c2(); } }, icon('clock'), l))));
          }, { title: `Suspend ${u.display_name}`, onClose: () => setTimeout(() => res(v), 0) });
        });
        if (!pick) return;
        await rpc('mod_suspend', { p_user: u.id, p_hours: pick.hrs, p_reason: pick.reason || null });
        done(`${u.display_name} is suspended`);
      }, 'danger'));
      if (myLevel >= 3) {
        rows.push(btn('check', u.verified ? 'Remove verified badge' : 'Give verified badge', async () => { await rpc('admin_set_verified', { p_user: u.id, p_verified: !u.verified }); done(u.verified ? 'Badge removed' : 'Verified'); }));
        rows.push(btn('edit', 'Edit profile…', async () => {
          shut();
          const name = await promptDialog('Name', { value: u.display_name, maxLength: 40, ok: 'Next' });
          if (name == null) return;
          const bio = await promptDialog('Bio', { value: u.bio || '', maxLength: 160, ok: 'Save', multiline: true });
          if (bio == null) return;
          await rpc('admin_update_profile', { p_user: u.id, p_name: name, p_bio: bio });
          done('Profile saved');
        }));
        rows.push(btn('image', 'Reset profile photo', async () => {
          if (!(await confirmDialog(`Remove ${u.display_name}'s profile photo?`, { ok: 'Remove', danger: true }))) return;
          const old = await rpc('admin_update_profile', { p_user: u.id, p_reset_avatar: true });
          if (old) removeFiles([old]);
          done('Photo removed');
        }));
        rows.push(btn('lock', u.is_private ? 'Make account public' : 'Make account private', async () => { await rpc('admin_set_private', { p_user: u.id, p_private: !u.is_private }); done('Saved'); }));
        rows.push(btn('users', 'Remove a follower…', async () => {
          const fl = (await read('admin_followers', { p_user: u.id })).filter(f => f.status === 'accepted');
          if (!fl.length) return toast('No followers.');
          shut();
          sheet((c3) => h('div', { class: 'menu' }, fl.map(f => h('button', { type: 'button', onclick: async () => {
            try { await rpc('admin_remove_follow', { p_follower: f.id, p_followee: u.id }); c3(); toast(`${f.display_name} removed`); } catch (e) { toastError(e); }
          } }, avatar(f, 30), h('span', { class: 'grow' }, f.display_name), icon('close')))), { title: `${u.display_name}'s followers` });
        }));
        // roles
        if (isOwner()) {
          rows.push(h('div', { class: 'role-row' }, h('span', { class: 'soft-ic' }, icon('shield')), h('span', { class: 'grow' }, 'Role'), roleSelect(u, done)));
          rows.push(btn('flower', u.role === 'partner' ? 'Make member (not partner)' : 'Make partner (Us space)', async () => {
            if (u.role !== 'partner' && !(await confirmDialog(`Make ${u.display_name} your partner?`, { ok: 'Yes', detail: 'Partners see Our Little Home and the private Us space. Anyone who is partner now becomes a member.' }))) return;
            await rpc('admin_set_role', { p_user: u.id, p_role: u.role === 'partner' ? 'friend' : 'partner' }); done('Saved');
          }));
        } else if (u.level <= 2) {
          rows.push(btn('shield', u.level === 2 ? 'Remove moderator role' : 'Make moderator', async () => { await rpc('admin_set_staff_role', { p_user: u.id, p_role: u.level === 2 ? 'none' : 'moderator' }); done('Role changed'); }));
        }
        rows.push(btn('ban', u.banned ? 'Unban' : 'Ban…', async () => {
          if (!u.banned && !(await confirmDialog(`Ban ${u.display_name}?`, { ok: 'Ban', danger: true, detail: 'They can’t use the app at all until you unban them. Their posts are hidden.' }))) return;
          await rpc('admin_ban', { p_user: u.id, p_banned: !u.banned }); done(u.banned ? 'Unbanned' : 'Banned');
        }, 'danger'));
        rows.push(btn('logout', 'Remove from the app', async () => {
          if (!(await confirmDialog(`Remove ${u.display_name}?`, { ok: 'Remove', danger: true, detail: 'They lose access and leave all groups. You can let them back in under Removed.' }))) return;
          await rpc('admin_set_status', { p_user: u.id, p_status: 'rejected' }); done('Removed');
        }, 'danger'));
        rows.push(btn('trash', 'Delete account for good…', async () => {
          shut();
          const typed = await promptDialog(`Type DELETE to erase ${u.display_name}'s account, posts, messages and files.`, { placeholder: 'DELETE', ok: 'Delete', danger: true });
          if (typed !== 'DELETE') return;
          await rpc('admin_delete_account', { p_user: u.id }); done('Account deleted');
        }, 'danger'));
      }
    }
    return h('div', { class: 'sheet-body' },
      h('div', { class: 'admin-user-head' }, avatar(u, 56), h('div', { class: 'grow' },
        h('b', null, u.display_name), h('div', { class: 'muted small' }, [LEVEL_LABEL[u.level], ROLE_LABEL[u.role] !== 'Member' && u.level < 4 ? ROLE_LABEL[u.role] : null, u.email].filter(Boolean).join(' · ')),
        h('div', { class: 'muted small' }, `${u.posts} posts · ${u.followers} followers · joined ${timeAgo(u.created_at)}`)),
        h('a', { class: 'btn small soft', href: `#/profile/${u.id}`, onclick: () => close() }, 'Profile')),
      h('nav', { class: 'soft-list' }, rows));
  }, { title: 'Manage account', wide: true });
}

function roleSelect(u, done) {
  const cur = u.level >= 3 ? 'admin' : u.level === 2 ? 'moderator' : 'none';
  const sel = h('select', { class: 'input small-select', 'aria-label': `Role for ${u.display_name}` },
    [['none', 'Member'], ['moderator', 'Moderator'], ['admin', 'Admin']].map(([v, l]) => h('option', { value: v }, l)));
  sel.value = cur;
  sel.onchange = async () => {
    const v = sel.value;
    if (v === 'admin' && !(await confirmDialog(`Make ${u.display_name} an admin?`, { ok: 'Make admin', detail: 'Admins can do everything except change admins or act on you. They are told.' }))) { sel.value = cur; return; }
    try { await rpc('admin_set_staff_role', { p_user: u.id, p_role: v }); done('Role changed — they get a notification'); }
    catch (e) { sel.value = cur; toastError(e); }
  };
  return sel;
}

