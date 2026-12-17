// Edit profile + app settings (theme, notifications, install, log out).
import { sb, q } from '../core/supa.js';
import { state, isOwner, isUsMember, rememberProfile, emit } from '../core/store.js';
import { h, icon, topbar, toast, busy, mount } from '../core/ui.js';
import { avatar, pickFiles, compressPhoto, uploadBlob, newPath, removeFiles } from '../storage/media.js';

let installPrompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

export default async function render(root) {
  root.append(topbar({ title: 'Settings', back: '#/profile' }));
  const me = state.me;

  // ---- Profile ----
  const avatarBox = h('div', { style: { display: 'grid', placeItems: 'center', gap: '8px', padding: '16px' } });
  const changeBtn = h('button', { type: 'button', class: 'btn small' }, icon('camera'), 'Change photo');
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
      toast('New photo saved 📸', { type: 'ok' });
    });
    drawAvatar();
  };

  const name = h('input', { class: 'input', id: 'set-name', maxLength: 40, required: true, value: me.display_name, autocomplete: 'nickname' });
  const bio = h('textarea', { class: 'input', id: 'set-bio', maxLength: 160, rows: 3, value: me.bio || '', placeholder: 'A little something about you 🌷' });
  const bioCount = h('span', { class: 'hint' }, `${bio.value.length} / 160`);
  bio.addEventListener('input', () => { bioCount.textContent = `${bio.value.length} / 160`; });
  const saveBtn = h('button', { type: 'submit', class: 'btn primary block' }, 'Save profile');
  const form = h('form', {
    class: 'section', noValidate: true,
    onsubmit: (e) => {
      e.preventDefault();
      const n = name.value.trim();
      if (!n) { toast('Your name cannot be empty.', { type: 'err' }); name.focus(); return; }
      busy(saveBtn, async () => {
        await q(() => sb.from('profiles').update({ display_name: n, bio: bio.value.trim() }).eq('id', me.id));
        me.display_name = n; me.bio = bio.value.trim(); rememberProfile(me);
        toast('Profile saved 💖', { type: 'ok' });
      });
    },
  },
    h('div', { class: 'field' }, h('label', { for: 'set-name' }, 'Name'), name),
    h('div', { class: 'field' }, h('label', { for: 'set-bio' }, 'Bio'), bio, bioCount),
    saveBtn);

  // ---- Appearance ----
  const themeSel = h('select', { class: 'input', id: 'set-theme' },
    ['system', 'light', 'dark'].map(v => h('option', { value: v }, v === 'system' ? 'Same as my device' : v === 'light' ? 'Light 🌸' : 'Dark 🌙')));
  themeSel.value = localStorage.getItem('olh-theme') || 'system';
  themeSel.onchange = () => { localStorage.setItem('olh-theme', themeSel.value); applyTheme(); };

  // ---- Notifications ----
  const notifRow = h('div', { class: 'row between' });
  const drawNotif = () => {
    const supported = 'Notification' in window;
    const perm = supported ? Notification.permission : 'unsupported';
    const on = perm === 'granted' && localStorage.getItem('olh-browser-notify') !== 'off';
    const sw = h('input', { type: 'checkbox', class: 'switch', id: 'set-notif', checked: on, disabled: !supported || perm === 'denied' });
    sw.onchange = async () => {
      if (sw.checked) {
        const p = perm === 'granted' ? 'granted' : await Notification.requestPermission();
        if (p !== 'granted') { toast('Notifications are blocked in your browser settings.'); }
        localStorage.setItem('olh-browser-notify', p === 'granted' ? 'on' : 'off');
      } else localStorage.setItem('olh-browser-notify', 'off');
      drawNotif();
    };
    mount(notifRow,
      h('label', { for: 'set-notif', class: 'grow' }, h('div', { style: { fontWeight: 600 } }, 'Browser notifications'),
        h('div', { class: 'hint' }, perm === 'denied' ? 'Blocked — allow them in your browser settings.'
          : !supported ? 'Not supported on this browser.' : 'New messages, likes and comments while the app is open.')),
      sw);
  };
  drawNotif();

  // ---- Install ----
  const installBtn = h('button', { type: 'button', class: 'btn block', hidden: !installPrompt }, '📲 Install the app');
  installBtn.onclick = async () => { installPrompt?.prompt(); await installPrompt?.userChoice; installPrompt = null; installBtn.hidden = true; };

  const links = h('div', { class: 'menu card', style: { padding: 0, overflow: 'hidden', margin: '0 14px' } },
    isUsMember() ? h('a', { href: '#/us', class: 'list-item' }, h('span', { 'aria-hidden': 'true', style: { fontSize: '22px' } }, '💞'), h('span', { class: 'grow' }, 'Us space')) : null,
    isOwner() ? h('a', { href: '#/admin', class: 'list-item' }, icon('shield'), h('span', { class: 'grow' }, 'Admin: members & quiz')) : null,
    h('a', { href: '#/notifications', class: 'list-item' }, icon('bell'), h('span', { class: 'grow' }, 'Notifications')));

  const logout = h('button', { type: 'button', class: 'btn danger block' }, icon('logout'), 'Log out');
  logout.onclick = async () => { const { signOut } = await import('../app.js'); signOut(); };

  root.append(
    avatarBox, form,
    h('h2', { class: 'section-title' }, 'Appearance'),
    h('div', { class: 'section' }, h('div', { class: 'field' }, h('label', { for: 'set-theme' }, 'Theme'), themeSel)),
    h('h2', { class: 'section-title' }, 'Notifications'),
    h('div', { class: 'section' }, notifRow),
    h('h2', { class: 'section-title' }, 'More'),
    links,
    h('div', { class: 'section', style: { display: 'grid', gap: '10px', marginTop: '8px' } }, installBtn, logout),
    h('p', { class: 'center hint', style: { paddingBottom: '20px' } }, 'Our Little Home 💖 made with love'));
}

export function applyTheme() {
  const t = localStorage.getItem('olh-theme') || 'system';
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
